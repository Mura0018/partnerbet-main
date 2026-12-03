import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomersVerify } from "@/lib/verification/admin";
import { sendTelegramMessage } from "@/lib/telegram/notify";
import { serverT } from "@/lib/i18n/server";

// =========================================================
// Ariza bo'yicha qaror (customers.verify majburiy).
//  body: { decision: 'approved'|'rejected', reason?: string }
//  - rejected -> sabab MAJBURIY (>= 10 belgi), saqlanadi
//  - ATOMAR: faqat status='pending' yozuv yangilanadi (shartli UPDATE,
//    0104–0106 naqshi). Ikki operator bir vaqtda bossa — ikkinchisi
//    "already_decided" oladi.
//  - approved -> customers 'approved' + verified_at/verified_by;
//    customer_bet_accounts'ga player_id (source='customer', verified=true)
//  - mijozga Telegram xabar; yiqilsa ham qaror saqlanadi
// =========================================================

export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  const check = await requireCustomersVerify();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const id = params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const body = await req.json().catch(() => null);
  const decision = body?.decision;
  const reason = typeof body?.reason === "string" ? body.reason.trim().slice(0, 1000) : "";
  if (decision !== "approved" && decision !== "rejected") return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  if (decision === "rejected" && reason.length < 10) return NextResponse.json({ error: "reason_required" }, { status: 400 });

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();

  // ATOMAR: faqat pending yozuv. Qator qaytmasa — allaqachon hal qilingan.
  const { data: updated, error: updErr } = await admin
    .from("customer_verification_requests")
    .update({
      status: decision,
      reviewed_by: check.userId,
      reviewed_at: nowIso,
      reject_reason: decision === "rejected" ? reason : null,
    })
    .eq("id", id)
    .eq("status", "pending")
    .select("id, customer_id, player_id, api_name, api_currency_id");
  if (updErr) {
    console.error("[verification-decide] ariza yangilanmadi:", updErr.code);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }
  if (!updated || updated.length === 0) return NextResponse.json({ error: "already_decided" }, { status: 409 });

  const r = updated[0] as { id: string; customer_id: string; player_id: string; api_name: string | null; api_currency_id: string | null };

  // Mijoz holati.
  const custPatch =
    decision === "approved"
      ? { verification_status: "approved", verified_at: nowIso, verified_by: check.userId }
      : { verification_status: "rejected" };
  const { error: custErr } = await admin.from("customers").update(custPatch).eq("id", r.customer_id);
  if (custErr) console.error("[verification-decide] mijoz holati yangilanmadi:", custErr.code);

  // Tasdiqlangan 1xBet hisobi — unique(customer_id, player_id) hisobga olinadi.
  if (decision === "approved") {
    try {
      const { data: existing } = await admin
        .from("customer_bet_accounts")
        .select("id")
        .eq("customer_id", r.customer_id)
        .eq("player_id", r.player_id)
        .maybeSingle();
      if (existing) {
        const { error } = await admin
          .from("customer_bet_accounts")
          .update({ verified: true, source: "customer", player_name: r.api_name, currency_id: r.api_currency_id, name_checked_at: r.api_name ? nowIso : null })
          .eq("id", (existing as { id: string }).id);
        if (error) console.error("[verification-decide] hisob yangilanmadi:", error.code);
      } else {
        const { count } = await admin.from("customer_bet_accounts").select("id", { count: "exact", head: true }).eq("customer_id", r.customer_id);
        const { error } = await admin.from("customer_bet_accounts").insert({
          customer_id: r.customer_id,
          player_id: r.player_id,
          player_name: r.api_name,
          currency_id: r.api_currency_id,
          verified: true,
          source: "customer",
          name_checked_at: r.api_name ? nowIso : null,
          is_primary: (count ?? 0) === 0,
        });
        if (error) console.error("[verification-decide] hisob qo'shilmadi:", error.code);
      }
    } catch (e) {
      console.error("[verification-decide] hisob bosqichi yiqildi:", (e as Error)?.message ?? "");
    }
  }

  // Mijozga xabar — best-effort, qaror baribir saqlangan.
  try {
    const { data: cust } = await admin.from("customers").select("telegram_id").eq("id", r.customer_id).maybeSingle();
    const tgId = (cust as { telegram_id?: number | null } | null)?.telegram_id;
    if (tgId) {
      const text =
        decision === "approved"
          ? serverT("uz", "vrf.notifyApproved")
          : serverT("uz", "vrf.notifyRejected", { reason });
      await sendTelegramMessage(tgId, text);
    }
  } catch {
    /* xabar best-effort */
  }

  return NextResponse.json({ ok: true, status: decision });
}
