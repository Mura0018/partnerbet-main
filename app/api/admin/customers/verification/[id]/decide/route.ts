import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomersVerify } from "@/lib/verification/admin";
import { sendTelegramMessage } from "@/lib/telegram/notify";
import { serverT } from "@/lib/i18n/server";
import { runDecision, validateDecision, type ClaimedRow } from "@/lib/verification/decide";
import { recordCustomerEvent } from "@/lib/customers/events";

// =========================================================
// Ariza bo'yicha qaror (customers.verify majburiy).
//  body: { decision: 'approved'|'rejected', reason?: string }
//  - rejected -> sabab MAJBURIY (>= 10 belgi), saqlanadi
//  - ATOMAR: faqat status='pending' yozuv yangilanadi (shartli UPDATE).
//    Ikki operator bir vaqtda bossa — ikkinchisi "already_decided".
//  - customers yangilanmasa ariza ORQAGA qaytariladi va 500 (mantiq:
//    lib/verification/decide.ts, offline test bilan qoplangan)
//  - approved -> customer_bet_accounts'ga player_id (source='customer')
//  - mijozga Telegram xabar; yiqilsa ham qaror saqlanadi
// =========================================================

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const check = await requireCustomersVerify();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const id = params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";

  const admin = createAdminClient();
  // Toifa tekshiruvi uchun arizaning name_match qiymati (0109: ism mos
  // kelmasa 'self' taqiqlangan).
  const { data: reqRow, error: reqErr } = await admin.from("customer_verification_requests").select("name_match").eq("id", id).maybeSingle();
  if (reqErr) {
    console.error("[verification-decide] ariza o'qilmadi:", reqErr.code);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
  if (!reqRow) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const v = validateDecision(body?.decision, reason, body?.category, (reqRow as { name_match: boolean | null }).name_match);
  if (!v.ok) return NextResponse.json(v.result.body, { status: v.result.status });
  const decision = v.decision;
  const category = v.category;

  const nowIso = new Date().toISOString();
  const log = (msg: string, code?: string) => console.error(`[verification-decide] ${msg}`, code ?? "");

  const result = await runDecision(decision, {
    claim: async () => {
      const base = { status: decision, reviewed_by: check.userId, reviewed_at: nowIso, reject_reason: decision === "rejected" ? reason : null };
      const run = (patch: Record<string, unknown>) =>
        admin
          .from("customer_verification_requests")
          .update(patch)
          .eq("id", id)
          .eq("status", "pending")
          .select("id, customer_id, player_id, api_name, api_currency_id");
      let { data, error } = await run({ ...base, approve_category: category });
      // 0109 qo'yilmagan (approve_category yo'q) — toifasiz saqlaymiz.
      if (error && error.code === "42703") ({ data, error } = await run(base));
      if (error) { log("ariza yangilanmadi:", error.code); return { kind: "error" }; }
      if (!data || data.length === 0) return { kind: "already_decided" };
      return { kind: "claimed", row: data[0] as ClaimedRow };
    },
    updateCustomer: async (row) => {
      const patch =
        decision === "approved"
          ? { verification_status: "approved", verified_at: nowIso, verified_by: check.userId }
          : { verification_status: "rejected" };
      const { data, error } = await admin.from("customers").update(patch).eq("id", row.customer_id).select("id");
      if (error) { log("mijoz holati yangilanmadi:", error.code); return false; }
      if (!data || data.length === 0) { log("mijoz topilmadi"); return false; }
      return true;
    },
    revert: async () => {
      // Shartli: faqat hali SHU qaror holatida bo'lsa (oralab boshqa birov
      // o'zgartirgan bo'lsa tegmaymiz).
      const base = { status: "pending", reviewed_by: null, reviewed_at: null, reject_reason: null };
      const run = (patch: Record<string, unknown>) =>
        admin.from("customer_verification_requests").update(patch).eq("id", id).eq("status", decision).select("id");
      let { data, error } = await run({ ...base, approve_category: null });
      if (error && error.code === "42703") ({ data, error } = await run(base));
      if (error) { log("qaytarish yiqildi:", error.code); return false; }
      return !!data && data.length > 0;
    },
    afterApproved: async (row) => {
      const { data: existing } = await admin
        .from("customer_bet_accounts")
        .select("id")
        .eq("customer_id", row.customer_id)
        .eq("player_id", row.player_id)
        .maybeSingle();
      if (existing) {
        const { error } = await admin
          .from("customer_bet_accounts")
          .update({ verified: true, source: "customer", player_name: row.api_name, currency_id: row.api_currency_id, name_checked_at: row.api_name ? nowIso : null })
          .eq("id", (existing as { id: string }).id);
        if (error) log("hisob yangilanmadi:", error.code);
      } else {
        const { count } = await admin.from("customer_bet_accounts").select("id", { count: "exact", head: true }).eq("customer_id", row.customer_id);
        const { error } = await admin.from("customer_bet_accounts").insert({
          customer_id: row.customer_id,
          player_id: row.player_id,
          player_name: row.api_name,
          currency_id: row.api_currency_id,
          verified: true,
          source: "customer",
          name_checked_at: row.api_name ? nowIso : null,
          is_primary: (count ?? 0) === 0,
        });
        if (error) log("hisob qo'shilmadi:", error.code);
      }
    },
    recordEvent: async (row) => {
      await recordCustomerEvent(admin, {
        customerId: row.customer_id,
        kind: decision === "approved" ? "verification_approved" : "verification_rejected",
        actorKind: "staff",
        actorId: check.userId,
        summary: decision === "approved" ? `Profil tasdiqlandi (toifa: ${category})` : `Ariza rad etildi: ${reason}`,
        details: { request_id: row.id, player_id: row.player_id, category, reason: decision === "rejected" ? reason : undefined },
      });
    },
    notify: async (row) => {
      const { data: cust } = await admin.from("customers").select("telegram_id").eq("id", row.customer_id).maybeSingle();
      const tgId = (cust as { telegram_id?: number | null } | null)?.telegram_id;
      if (!tgId) return;
      const text = decision === "approved" ? serverT("uz", "vrf.notifyApproved") : serverT("uz", "vrf.notifyRejected", { reason });
      await sendTelegramMessage(tgId, text);
    },
    log: (msg) => log(msg),
  });

  return NextResponse.json(result.body, { status: result.status });
}
