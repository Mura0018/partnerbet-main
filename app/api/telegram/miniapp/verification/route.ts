import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { getApiCredential } from "@/lib/auth/apiCredentials";
import { resolveCustomerContext } from "@/lib/telegram/resolveCustomer";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { checkAndRecordRateLimit, getClientIp } from "@/lib/security/rateLimit";
import { findCashdeskPlayer } from "@/lib/cashdesk/client";
import { extractPlayerFields } from "@/lib/cashdesk/playerFields";
import { matchCustomerName } from "@/lib/customers/nameMatch";
import { validateCustomerName, canCustomerEditOwnName } from "@/lib/customers/control";
import { recordCustomerEvent } from "@/lib/customers/events";
import {
  VERIFICATION_BUCKET,
  VERIFICATION_DAILY_LIMIT,
  VERIFICATION_MAX_BYTES,
  detectImageType,
  readVerificationStatus,
  verificationPath,
} from "@/lib/verification/server";

// =========================================================
// Mijoz profilini tasdiqlash arizasi (mini app).
//  POST — multipart: initData, playerId, account (fayl), history (fayl)
//  GET  — ?initData= : holat, oxirgi ariza vaqti, rad sababi, saqlangan ID
//
// MAXFIYLIK: fayllar to'g'ridan-to'g'ri Storage'ga emas, SHU marshrut orqali
// o'tadi; yo'lni server belgilaydi. Skrinshot yo'li/nomi/mazmuni log'ga
// tushmaydi. Mijozga ichki xato matni qaytmaydi (faqat kod).
// =========================================================

const USERS_TIMEOUT_MS = 8000;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | "timeout"> {
  return Promise.race([p, new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms))]);
}

export async function POST(req: NextRequest) {
  const botToken = await getApiCredential("telegram_bot_token");
  if (!botToken) return NextResponse.json({ error: "not_configured" }, { status: 500 });

  const ip = getClientIp(req.headers);
  const { allowed } = await checkAndRecordRateLimit(`verification-submit:${ip}`, 60, 10);
  if (!allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const form = await req.formData().catch(() => null);
  if (!form) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const initData = String(form.get("initData") ?? "");
  const playerId = String(form.get("playerId") ?? "").trim();
  const account = form.get("account");
  const history = form.get("history");
  // 0109: mijoz ismini o'zi tuzatishi mumkin (faqat unverified/rejected holatda).
  const fullNameRaw = form.get("fullName");
  if (!initData || !/^\d{1,20}$/.test(playerId) || !(account instanceof Blob) || !(history instanceof Blob)) {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }

  const cc = await resolveCustomerContext(initData);
  if (!cc || cc.denied || !cc.customer) return NextResponse.json({ error: "not_registered" }, { status: 401 });
  const customer = cc.customer;

  // Fayllar: hajm (<=5 MB) va magic bytes (jpeg/png/webp).
  if (account.size === 0 || history.size === 0) return NextResponse.json({ error: "invalid_file" }, { status: 400 });
  if (account.size > VERIFICATION_MAX_BYTES || history.size > VERIFICATION_MAX_BYTES) {
    return NextResponse.json({ error: "file_too_large" }, { status: 400 });
  }
  const accountBuf = Buffer.from(await account.arrayBuffer());
  const historyBuf = Buffer.from(await history.arrayBuffer());
  const accountType = detectImageType(accountBuf);
  const historyType = detectImageType(historyBuf);
  if (!accountType || !historyType) return NextResponse.json({ error: "invalid_file_type" }, { status: 400 });

  const admin = createAdminClient();

  const current = await readVerificationStatus(admin, customer.id);
  if (!current.ready) return NextResponse.json({ error: "not_ready" }, { status: 503 });
  if (current.status === "pending") return NextResponse.json({ error: "already_pending" }, { status: 409 });
  if (current.status === "approved") return NextResponse.json({ error: "already_approved" }, { status: 409 });

  // Sutkada maksimum 5 ta ariza (bir mijozga).
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const { count: todayCount, error: countErr } = await admin
    .from("customer_verification_requests")
    .select("id", { count: "exact", head: true })
    .eq("customer_id", customer.id)
    .gte("submitted_at", since);
  if (countErr) {
    console.error("[verification] sanoq o'qilmadi:", countErr.code);
    return NextResponse.json({ error: "submit_failed" }, { status: 500 });
  }
  if ((todayCount ?? 0) >= VERIFICATION_DAILY_LIMIT) return NextResponse.json({ error: "daily_limit" }, { status: 429 });

  // Ismni tuzatish (ixtiyoriy maydon). Holat pending/approved bo'lsa yuqorida
  // 409 bilan to'xtagan — bu yerga faqat unverified/rejected yetadi.
  let newName: string | null = null;
  if (typeof fullNameRaw === "string" && fullNameRaw.trim()) {
    newName = validateCustomerName(fullNameRaw);
    if (!newName) return NextResponse.json({ error: "invalid_name" }, { status: 400 });
    if (!canCustomerEditOwnName(current.status)) return NextResponse.json({ error: "name_locked" }, { status: 409 });
    if (newName === (customer.full_name ?? "").trim()) newName = null;
  }

  // 1) Kassa Users so'rovi — fayllar Storage'ga yuklanishidan OLDIN (rad
  // etilgan arizadan omborda rasm qolmasin). MAVJUD findCashdeskPlayer +
  // playerFields (verify-player bilan bir xil).
  //  - api_rejected (Success:false — o'yinchi yo'q / ID noto'g'ri) — ANIQ
  //    natija: ariza YARATILMAYDI, fayl yuklanmaydi, 400 player_not_found.
  //  - tarmoq xatosi / timeout / noma'lum javob / kalit yo'q — ariza
  //    O'TAVERADI, api_check_failed=true, operator qo'lda qaraydi.
  let apiName: string | null = null;
  let apiCurrency: string | null = null;
  let apiFailed = false;
  try {
    const lookup = await withTimeout(findCashdeskPlayer(playerId), USERS_TIMEOUT_MS);
    if (lookup !== "timeout" && !lookup.ok && lookup.error === "api_rejected") {
      return NextResponse.json({ error: "player_not_found" }, { status: 400 });
    }
    if (lookup !== "timeout" && lookup.ok) {
      const f = extractPlayerFields(lookup.data);
      apiName = f.name;
      apiCurrency = f.currencyId;
      if (!apiName) apiFailed = true;
    } else {
      apiFailed = true;
      console.warn("[verification] kassa Users tekshiruvi bajarilmadi; kod:", lookup === "timeout" ? "timeout" : lookup.error);
    }
  } catch {
    apiFailed = true;
  }
  const oldName = customer.full_name?.trim() || null;
  const declaredName = newName ?? oldName;
  // nameCheckGate'dagi MAVJUD normalizatsiya (matchCustomerName).
  const match = matchCustomerName(declaredName, apiName);

  // 2) Ariza yozuvi (pending) — yo'llar server tomonida belgilanadi.
  const requestId = crypto.randomUUID();
  const accountPath = verificationPath(customer.id, requestId, "account", accountType.ext);
  const historyPath = verificationPath(customer.id, requestId, "history", historyType.ext);

  // 0110: har faylning sha256 xeshi (takrorlangan skrinshotni aniqlash uchun).
  // Ustunlar yo'q bo'lsa (0110 qo'yilmagan) — xeshsiz yoziladi.
  const accountSha = crypto.createHash("sha256").update(accountBuf).digest("hex");
  const historySha = crypto.createHash("sha256").update(historyBuf).digest("hex");
  const baseRow = {
    id: requestId,
    customer_id: customer.id,
    status: "pending",
    player_id: playerId,
    account_path: accountPath,
    history_path: historyPath,
    declared_name: declaredName,
    api_name: apiName,
    api_currency_id: apiCurrency,
    name_match: match === "no_reference" ? null : match === "matched",
    api_check_failed: apiFailed,
  };
  let { error: insErr } = await admin
    .from("customer_verification_requests")
    .insert({ ...baseRow, account_sha256: accountSha, history_sha256: historySha });
  if (insErr && insErr.code === "42703") ({ error: insErr } = await admin.from("customer_verification_requests").insert(baseRow));
  if (insErr) {
    console.error("[verification] ariza yozilmadi:", insErr.code);
    return NextResponse.json({ error: "submit_failed" }, { status: 500 });
  }

  // 3) Fayllar shu request_id ostiga. Qisman yiqilsa — yuklanganlari va
  // yozuv tozalanadi (yarim yozuv qolmaydi).
  const bucket = admin.storage.from(VERIFICATION_BUCKET);
  const uploaded: string[] = [];
  const cleanup = async () => {
    if (uploaded.length) await bucket.remove(uploaded).catch(() => null);
    await admin.from("customer_verification_requests").delete().eq("id", requestId);
  };
  for (const [path, buf, type] of [
    [accountPath, accountBuf, accountType],
    [historyPath, historyBuf, historyType],
  ] as const) {
    const { error: upErr } = await bucket.upload(path, buf, { contentType: type.mime, upsert: false });
    if (upErr) {
      console.error("[verification] fayl yuklanmadi:", (upErr as { statusCode?: string }).statusCode ?? "unknown");
      await cleanup();
      return NextResponse.json({ error: "upload_failed" }, { status: 500 });
    }
    uploaded.push(path);
  }

  // 4) Mijoz holati -> pending (va kerak bo'lsa tuzatilgan ism).
  const custPatch: Record<string, unknown> = { verification_status: "pending" };
  if (newName) custPatch.full_name = newName;
  const { error: custErr } = await admin.from("customers").update(custPatch).eq("id", customer.id);
  if (custErr) {
    console.error("[verification] mijoz holati yangilanmadi:", custErr.code);
    await cleanup();
    return NextResponse.json({ error: "submit_failed" }, { status: 500 });
  }

  // 5) Tarix (0109, best-effort).
  if (newName) {
    await recordCustomerEvent(admin, {
      customerId: customer.id,
      kind: "name_changed",
      actorKind: "customer",
      summary: `Mijoz ismini tuzatdi: "${oldName ?? "—"}" -> "${newName}"`,
      details: { old_name: oldName, new_name: newName },
    });
  }
  await recordCustomerEvent(admin, {
    customerId: customer.id,
    kind: "verification_submitted",
    actorKind: "customer",
    summary: `Tasdiqlash arizasi yuborildi (ID ${playerId})`,
    details: { request_id: requestId, player_id: playerId, api_check_failed: apiFailed, name_match: match === "no_reference" ? null : match === "matched" },
  });

  return NextResponse.json({ ok: true, status: "pending" });
}

export async function GET(req: NextRequest) {
  const initData = req.nextUrl.searchParams.get("initData");
  if (!initData) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const cc = await resolveCustomerContext(initData);
  if (!cc || cc.denied || !cc.customer) return NextResponse.json({ error: "not_registered" }, { status: 401 });

  const admin = createAdminClient();
  const current = await readVerificationStatus(admin, cc.customer.id);
  if (!current.ready) return NextResponse.json({ ready: false, status: "approved" });

  const { data: last } = await admin
    .from("customer_verification_requests")
    .select("status, player_id, submitted_at, reject_reason")
    .eq("customer_id", cc.customer.id)
    .order("submitted_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  // 1xBet ID oldindan to'ldirish: asosiy saqlangan hisob, bo'lmasa oxirgi ariza.
  let savedPlayerId: string | null = (last as { player_id?: string } | null)?.player_id ?? null;
  if (!savedPlayerId) {
    const { data: acc } = await admin
      .from("customer_bet_accounts")
      .select("player_id")
      .eq("customer_id", cc.customer.id)
      .order("is_primary", { ascending: false })
      .limit(1)
      .maybeSingle();
    savedPlayerId = (acc as { player_id?: string } | null)?.player_id ?? null;
  }

  return NextResponse.json({
    ready: true,
    status: current.status,
    moneyBlocked: current.moneyBlocked,
    fullName: cc.customer.full_name ?? null,
    lastSubmittedAt: (last as { submitted_at?: string } | null)?.submitted_at ?? null,
    rejectReason: current.status === "rejected" ? ((last as { reject_reason?: string | null } | null)?.reject_reason ?? null) : null,
    savedPlayerId,
  });
}
