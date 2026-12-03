import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabaseServer";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { sendTelegramMessage, buildOrderResolvedMessage } from "@/lib/telegram/notify";
import { cashdeskDeposit, isCashdeskConfigured } from "@/lib/cashdesk/client";
import { getCashdeskCredsById, type Creds } from "@/lib/cashdesk/store";
import { enforceDebtLimit } from "@/lib/cashdesk/debt";
import { applyRating } from "@/lib/cashdesk/oversight";
import { recordDepositAttempt } from "@/lib/cashdesk/depositAttempts";
import { getClientIp } from "@/lib/security/rateLimit";
import { serverT } from "@/lib/i18n/server";
import { checkDepositLimit, resolveCashdeskRow } from "@/lib/cashdesk/limitGuard";
import { handleLimitExceededAlert } from "@/lib/cashdesk/lowBalanceAlert";
import { LIMIT_EXCEEDED_MESSAGE_ID, parseAvailableFromLimitMessage } from "@/lib/cashdesk/successCheck";

// BOSQICH D: depozit (Deposit) chaqiruvi uchun timeout — payout bilan bir
// xil (8s). Timeout'da buyurtma deposit_status='pending'da qoladi, avtomatik
// qayta urinilmaydi (ikki marta pul kirishidan himoya).
const DEPOSIT_TIMEOUT_MS = 8000;
function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([p, new Promise<"timeout">((resolve) => setTimeout(() => resolve("timeout"), ms))]);
}

async function requireOrdersManage() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, status: 401 };

  const { data: allowed } = await supabase.rpc("has_permission", { perm_key: "telegram_orders.manage" });
  if (!allowed) return { ok: false as const, status: 403 };

  return { ok: true as const, userId: user.id };
}

// Routed through this endpoint (rather than a direct client-side RLS
// update) specifically so a status change always (a) calls the real
// cashdesk Deposit/Payout API when "completed" and credentials are
// configured, and (b) triggers the customer's Telegram notification —
// the admin UI never updates order status any other way.
export async function POST(req: NextRequest) {
  const check = await requireOrdersManage();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const body = await req.json().catch(() => null);
  const { orderId, status, note } = body ?? {};
  if (!orderId || (status !== "completed" && status !== "rejected")) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  // Rad etish uchun SABAB majburiy — mijoz nima uchun rad etilganини bilsin.
  if (status === "rejected" && (!note || !String(note).trim())) {
    return NextResponse.json({ error: "reason_required" }, { status: 400 });
  }

  const admin = createAdminClient();

  // Look up the order first (without mutating it) so we know what to
  // send to the cashdesk API before committing to "completed".
  const { data: pendingOrder } = await admin
    .from("telegram_orders")
    .select("id, type, amount, account_id, withdraw_code, status, customer_id")
    .eq("id", orderId)
    .maybeSingle();

  if (!pendingOrder || pendingOrder.status !== "pending") {
    return NextResponse.json({ error: "not_found_or_already_resolved" }, { status: 409 });
  }

  let autoProcessed = false;
  let operatorNote = note ? String(note).trim().slice(0, 500) : null;

  // 3-BOSQICH: buyurtmaga biriktirilgan kassa kalitlari bilan bajarish.
  // cashdesk_id bo'sh (eski buyurtma) / ustun yo'q / kassa topilmasa ->
  // orderCreds undefined -> client default kassaga tushadi (orqaga moslik).
  let orderCreds: Creds | undefined = undefined;
  let orderCashdeskId: string | null = null;
  let handoffFrom: string | null = null; // 6-BOSQICH: takeover bo'lган bo'lsa asl owner
  let payoutStatus = "none"; // W2: withdraw uchun payout holat-mashinasi
  // BOSQICH D: deposit_status ham HIMOYALANGAN (try/catch) o'qiladi —
  // payout_status kabi. Migratsiya (0097) qo'yilmagan bo'lsa (ustun yo'q),
  // so'rov xato beradi va "none"da qoladi (W2-tipidagi jim regressiyaning
  // oldini olish — pastda ustun bo'lmasa eski oqimga tushamiz).
  let depositStatus = "none";
  let richReadOk = false;
  try {
    const { data: cdRow, error: cdErr } = await admin
      .from("telegram_orders")
      .select("cashdesk_id, handoff_from_operator_id, payout_status, deposit_status")
      .eq("id", orderId)
      .maybeSingle();
    if (cdErr) throw cdErr;
    richReadOk = true;
    orderCashdeskId = (cdRow as any)?.cashdesk_id ?? null;
    handoffFrom = (cdRow as any)?.handoff_from_operator_id ?? null;
    payoutStatus = (cdRow as any)?.payout_status ?? "none";
    depositStatus = (cdRow as any)?.deposit_status ?? "none";
  } catch {
    /* payout_status/deposit_status ustuni yo'q (migratsiya kutilmoqda) */
  }
  // Yuqoridagi so'rov ustun yo'qligi sabab xato bergan bo'lsa — kassa
  // kalitlarini ALOHIDA (faqat mavjud ustunlar bilan) o'qiymiz, aks holda
  // default kassaga tushib qolardi (noto'g'ri kassadan depozit xavfi).
  if (!richReadOk) {
    try {
      const { data: cdOnly } = await admin
        .from("telegram_orders")
        .select("cashdesk_id, handoff_from_operator_id")
        .eq("id", orderId)
        .maybeSingle();
      orderCashdeskId = (cdOnly as any)?.cashdesk_id ?? null;
      handoffFrom = (cdOnly as any)?.handoff_from_operator_id ?? null;
    } catch {
      /* cashdesk_id ustuni ham yo'q -> default kassa */
    }
  }
  if (orderCashdeskId) {
    const c = await getCashdeskCredsById(orderCashdeskId);
    if (c) orderCreds = c;
  }

  // W2.2/W2.6: withdraw uchun "Mijozga pul yuborish" (shu endpoint,
  // status=completed) "1xbetdan yechib olish" (alohida
  // /api/admin/telegram-orders/payout endpointi) MUVAFFAQIYATLI
  // bo'lmaguncha OCHILMAYDI. Mijoz ham, operator ham cashdeskPayout'ni
  // endi shu yerdan HECH QACHON chaqira olmaydi (faqat o'sha alohida
  // endpoint chaqiradi).
  if (status === "completed" && pendingOrder.type === "withdraw" && payoutStatus !== "success") {
    return NextResponse.json({ error: "payout_not_done", payoutStatus }, { status: 400 });
  }

  if (status === "completed" && (await isCashdeskConfigured())) {
    if (pendingOrder.type === "withdraw") {
      // payoutStatus === "success" ekani yuqorida allaqachon tekshirildi —
      // pul ALLAQACHON /api/admin/telegram-orders/payout orqali ketgan,
      // shuning uchun cashdeskPayout bu yerda QAYTA CHAQIRILMAYDI (ikki
      // marta pul chiqmasin). Operator faqat mijozga to'lovni tasdiqladi.
      operatorNote = operatorNote
        ? `${operatorNote} ("Platformadan yechib olish" tugmasi orqali bajarilgan)`
        : "Platformadan yechilgan, operator to'lovni tasdiqladi";
    } else {
      // Topup (Deposit) — BOSQICH D: idempotentlik. Payout (0092/0093 +
      // payout/route.ts) naqshining ko'zgusi. Atomik lock ikki marta bosish /
      // tarmoq qayta-yuborishidan himoya qiladi (aks holda ikki marta depozit).
      const customerId = (pendingOrder as any).customer_id as string;
      const playerId = String(pendingOrder.account_id);
      const clientIp = getClientIp(req.headers);

      if (depositStatus === "success") {
        // Idempotent no-op: depozit ALLAQACHON muvaffaqiyatli bajarilgan
        // (masalan super_admin qo'lda hal qilgan) — qayta chaqirmaymiz,
        // to'g'ridan-to'g'ri buyurtmani yakunlashga o'tamiz.
        autoProcessed = true;
      } else {
        // OLDINDAN TO'SIQ: so'ralgan summa kassaning MAVJUD limitidan katta
        // bo'lsa API'ga umuman murojaat qilinmaydi (aks holda 102301 bilan rad
        // etiladi). Holat o'zgarmaydi (lock olinmaydi). Limit noma'lum
        // bo'lsa to'silmaydi — Success tekshiruvi baribir ushlaydi.
        const limitCheck = await checkDepositLimit(orderCreds, Number(pendingOrder.amount));
        if (limitCheck.status === "insufficient") {
          return NextResponse.json(
            { error: "insufficient_cashdesk_limit", available: limitCheck.available, amount: Number(pendingOrder.amount) },
            { status: 409 }
          );
        }

        // ATOMIK: faqat 'none' bo'lsa 'pending'ga o'tkazamiz + urinish
        // sanog'ini oshiramiz — IKKALASI bitta UPDATE ichida, xuddi shu
        // WHERE deposit_status='none' bilan qo'riqlanadi. Qator yangilanmasa —
        // boshqa urinish davom etyapti (yoki noaniq pending) — TO'XTA.
        const { data: curRow } = await admin
          .from("telegram_orders")
          .select("deposit_attempt_count")
          .eq("id", orderId)
          .maybeSingle();
        const nextAttempts = ((curRow as any)?.deposit_attempt_count ?? 0) + 1;

        // 'failed' ham qulflanadi: 'failed' = API ANIQ rad etgan (Success:false)
        // yoki so'rov avtorizatsiyada rad etilgan — ikkalasida ham pul harakat
        // qilmagan, operator qayta urinishi mumkin. 'pending' (noma'lum natija)
        // QULFLANMAYDI — super_admin qo'lda hal qiladi.
        const { data: locked, error: lockErr } = await admin
          .from("telegram_orders")
          .update({ deposit_status: "pending", deposit_attempt_count: nextAttempts })
          .eq("id", orderId)
          .in("deposit_status", ["none", "failed"])
          .select("id");

        if (lockErr) {
          // deposit_status ustuni hali YO'Q (migratsiya 0097 qo'yilmagan) —
          // ESKI oqimga tushamiz: to'g'ridan-to'g'ri Deposit, holat
          // mashinasiz (aynan D-dan oldingi xatti-harakat, jim regressiya
          // yo'q). Migratsiyadan keyin bu shox hech qachon ishlamaydi.
          const legacy = await cashdeskDeposit(pendingOrder.account_id, Number(pendingOrder.amount), orderCreds, orderCashdeskId ?? undefined);
          if (!legacy.ok) return NextResponse.json({ error: "cashdesk_failed", detail: legacy.error }, { status: 502 });
          if ((legacy as any).dryRun) return NextResponse.json({ error: "dry_run_active", detail: "cashdesk_dry_run yoqiq — real Deposit chaqirilmadi" }, { status: 409 });
          autoProcessed = true;
        } else if (!locked || locked.length === 0) {
          return NextResponse.json({ error: "deposit_in_progress", depositStatus }, { status: 409 });
        } else {
        const outcome = await withTimeout(
          cashdeskDeposit(pendingOrder.account_id, Number(pendingOrder.amount), orderCreds, orderCashdeskId ?? undefined),
          DEPOSIT_TIMEOUT_MS
        );
        const nowIso = new Date().toISOString();

        // 1) JAVOB KELMADI (timeout) — 'pending'da QOLDIRAMIZ, avtomatik
        // qayta urinmaymiz. Buyurtma completed QILINMAYDI. Super_admin
        // balansni tekshirib deposit-resolve-stuck orqali hal qiladi.
        if (outcome === "timeout") {
          await admin.from("telegram_orders").update({ deposit_response: { timeout: true }, deposit_at: nowIso }).eq("id", orderId);
          return NextResponse.json({ error: "timeout_check_status", depositStatus: "pending" }, { status: 202 });
        }

        const result = outcome;

        // 2) QURUQ REJIM yoqiq — real pul KO'CHMAGAN. Qulfni bo'shatib
        // ('none'), aniq xabar bilan qaytaramiz (buyurtma completed emas).
        if (result.ok && (result as any).dryRun) {
          await admin.from("telegram_orders").update({ deposit_status: "none", deposit_response: { dryRun: true } }).eq("id", orderId);
          return NextResponse.json({ error: "dry_run_active", detail: "cashdesk_dry_run yoqiq — real Deposit chaqirilmadi" }, { status: 409 });
        }

        // 3) MUVAFFAQIYAT — pul kirdi.
        if (result.ok) {
          await admin
            .from("telegram_orders")
            .update({ deposit_status: "success", deposit_at: nowIso, deposit_response: result.data as any })
            .eq("id", orderId);
          await recordDepositAttempt({ orderId, customerId, playerId, amount: Number(pendingOrder.amount), ok: true, error: null, ip: clientIp });
          autoProcessed = true;
        } else {
          const failure = result;
          const attemptError = failure.error === "api_rejected" ? `api_rejected:${failure.messageId ?? "?"}` : failure.error;
          await recordDepositAttempt({ orderId, customerId, playerId, amount: Number(pendingOrder.amount), ok: false, error: attemptError, ip: clientIp });

          // A) API ANIQ RAD ETDI (HTTP 200, Success !== true) — pul harakat
          // qilmagan. 'failed' + to'liq javob (Message, MessageId). Buyurtma
          // completed EMAS. Operator qayta urinishi mumkin; avtomatik qayta
          // urinish YO'Q. Log'da faqat buyurtma id + Message/MessageId
          // (mijoz ismi/telefoni/account_id yozilmaydi).
          if (failure.error === "api_rejected") {
            console.error("[deposit] kassa rad etdi:", `order=${orderId}`, `messageId=${failure.messageId ?? "?"}`, failure.message ?? "");
            await admin.from("telegram_orders").update({ deposit_status: "failed", deposit_at: nowIso, deposit_response: (failure.response ?? { error: failure.error }) as any }).eq("id", orderId);
            // 102301 — kassa limiti tugagan: adminlar + shu kassaning
            // to'ldiruvchilariga darhol xabar (6 soatlik cooldown, best-effort).
            if (failure.messageId === LIMIT_EXCEEDED_MESSAGE_ID) {
              try {
                const row = await resolveCashdeskRow(admin, orderCashdeskId);
                if (row) {
                  await handleLimitExceededAlert(admin, { id: row.id, name: row.name, available: parseAvailableFromLimitMessage(failure.message ?? null) });
                } else {
                  console.error("[deposit] 102301: kassa qatori topilmadi, ogohlantirish yuborilmadi");
                }
              } catch (e) {
                console.error("[deposit] 102301 ogohlantirishi yiqildi:", (e as Error)?.message ?? "");
              }
            }
            // Mijozga neytral xabar — ichki xato matni KO'RSATILMAYDI.
            try {
              const { data: cust } = await admin.from("customers").select("telegram_id").eq("id", customerId).maybeSingle();
              if ((cust as any)?.telegram_id) await sendTelegramMessage((cust as any).telegram_id, serverT("uz", "cdx.depositNotDoneCustomer"));
            } catch {
              /* xabar best-effort */
            }
            return NextResponse.json(
              { error: "cashdesk_failed", detail: "api_rejected", apiMessage: failure.message ?? null, apiMessageId: failure.messageId ?? null, depositStatus: "failed" },
              { status: 502 }
            );
          }

          // B) Avtorizatsiya/sozlama darajasidagi ANIQ rad (imzo 401/403,
          // kalit yo'q, HTTP xato) — so'rov qayta ishlanmagan, 'failed'.
          const TRANSPORT_ERRORS = ["signature_error_401", "signature_error_403", "request_failed", "not_configured"];
          if (TRANSPORT_ERRORS.includes(failure.error)) {
            await admin.from("telegram_orders").update({ deposit_status: "failed", deposit_at: nowIso, deposit_response: { error: failure.error } }).eq("id", orderId);
            return NextResponse.json({ error: "cashdesk_failed", detail: failure.error, depositStatus: "failed" }, { status: 502 });
          }

          // C) NATIJA NOMA'LUM — tarmoq xatosi (so'rov yetib borgan bo'lishi
          // mumkin) yoki HTTP 200 bo'lib Success maydoni yo'q javob. Pul
          // harakat qilgan bo'lishi MUMKIN -> 'pending'da QOLADI (timeout
          // bilan bir xil qoida), avtomatik qayta urinish YO'Q, super_admin
          // deposit-resolve-stuck orqali hal qiladi.
          console.error("[deposit] natija noma'lum, pending qoldi:", `order=${orderId}`, failure.error);
          await admin
            .from("telegram_orders")
            .update({ deposit_at: nowIso, deposit_response: { error: failure.error, response: failure.response ?? null } as any })
            .eq("id", orderId);
          return NextResponse.json({ error: "timeout_check_status", detail: failure.error, depositStatus: "pending" }, { status: 202 });
        }
        } // deposit_status ustuni mavjud bo'lsa (lock muvaffaqiyatli) — holat mashinasi tugadi
      }

      operatorNote = operatorNote
        ? `${operatorNote} (API orqali avtomatik bajarildi)`
        : "API orqali avtomatik bajarildi";
    }
  }

  const { data: order, error } = await admin
    .from("telegram_orders")
    .update({
      status,
      operator_id: check.userId,
      operator_note: operatorNote,
      auto_processed: autoProcessed,
    })
    .eq("id", orderId)
    .eq("status", "pending") // still guards against a concurrent resolve between our read and this write
    .select("id, type, amount, customer_id, customers(telegram_id)")
    .single();

  if (error || !order) {
    return NextResponse.json({ error: "not_found_or_already_resolved" }, { status: 409 });
  }

  // 2-BOSQICH: mijoz egaligini birinchi BAJARILGAN buyurtmada o'rnatish.
  // Faqat completed va faqat egasi BO'SH bo'lsa (.is(...,null) bilan atomik) —
  // birinchi egasi doim qoladi. Best-effort: bu yerdagi xato resolve oqimini
  // buzmaydi (pul allaqachon ko'chgan bo'lishi mumkin).
  if (status === "completed" && (order as any).customer_id) {
    try {
      await admin
        .from("customers")
        .update({ owner_operator_id: check.userId })
        .eq("id", (order as any).customer_id)
        .is("owner_operator_id", null);
    } catch {
      /* egalik biriktirish best-effort */
    }
    // W1.3: mijoz buyurtmani muvaffaqiyatli yakunladi — abandon-streak nolga.
    try {
      await admin.from("customers").update({ abandoned_streak: 0 }).eq("id", (order as any).customer_id);
    } catch {
      /* streak-reset best-effort */
    }
  }

  // 6-BOSQICH: QARZ. Buyurtma takeover bilan olingan (handoffFrom bор) VA uni
  // bajargan operator (check.userId) asl owner'dan boshqa bo'lsa -> pul
  // bajargan operator (creditor) kassasidan ketdi -> asl owner (debtor)
  // qarzdor. Owner o'zi bajarsa handoffFrom bo'sh -> qarz yo'q. Avtomatik,
  // best-effort (asosiy oqimni buzmaydi). order_id unique -> dublikat bo'lmaydi.
  if (status === "completed" && handoffFrom && handoffFrom !== check.userId) {
    try {
      await admin.from("operator_debts").insert({
        debtor_operator_id: handoffFrom,
        creditor_operator_id: check.userId,
        order_id: orderId,
        amount: Number(pendingOrder.amount),
        cashdesk_id: orderCashdeskId,
        status: "open",
      });
      await enforceDebtLimit(admin, handoffFrom);
    } catch {
      /* qarz yozish best-effort */
    }
  }

  // 7-BOSQICH: REYTING (best-effort).
  //  - completed -> buyurtmani bajargan operatorga +1 (vaqtida ish).
  //  - rejected  -> agar telefon tasdiqида "Ha" degan qayd bор bo'lsa,
  //    tasdiqlagan operatorga -5 (yolg'on tasdiq: tasdiqlagan buyurtma rad etildi).
  try {
    if (status === "completed") {
      await applyRating(admin, check.userId, 1, orderId, "Buyurtma bajarildi");
    } else if (status === "rejected") {
      const { data: conf } = await admin
        .from("order_confirmations")
        .select("operator_id")
        .eq("order_id", orderId)
        .eq("confirmed", true)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      const confirmer = (conf as any)?.operator_id;
      if (confirmer) await applyRating(admin, confirmer, -5, orderId, "Yolg'on tasdiq (tasdiqlangan buyurtma rad etildi)");
    }
  } catch {
    /* reyting best-effort */
  }

  const telegramId = (order as any).customers?.telegram_id;
  if (telegramId) {
    await sendTelegramMessage(telegramId, buildOrderResolvedMessage(order.type, Number(order.amount), status, note));
  }

  return NextResponse.json({ success: true, autoProcessed });
}
