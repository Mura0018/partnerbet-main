import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";
import { validateBlockReason } from "@/lib/customers/control";
import { recordCustomerEvent } from "@/lib/customers/events";

// =========================================================
// Pul amallarini qo'lda yopish / ochish (0109).
//  - Ruxsat: customers.verify YOKI customers.manage
//  - body: { customerId, blocked: boolean, reason } — sabab MAJBURIY (>= 10)
//  - yopish: money_blocked=true + sabab/vaqt/kim; ochish: tozalanadi
//  - customer_events: money_blocked / money_unblocked (sabab bilan)
//  - shartli UPDATE: faqat holat haqiqatan o'zgarayotgan bo'lsa (ikki xodim
//    bir vaqtda bossa ikkinchisi "already" oladi)
//  0090 dagi blocked_until (abandon avto-bloki) ga TEGILMAYDI.
// =========================================================

export async function POST(req: NextRequest) {
  const access = await requireCustomerAction("money_block");
  if (!access.ok) return access.response;

  const body = await req.json().catch(() => null);
  const customerId = typeof body?.customerId === "string" ? body.customerId : "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId) || typeof body?.blocked !== "boolean") {
    return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  }
  const blocked: boolean = body.blocked;
  const v = validateBlockReason(body?.reason);
  if (!v.ok) return NextResponse.json({ error: v.e.error }, { status: v.e.status });

  const admin = createAdminClient();
  const nowIso = new Date().toISOString();
  const patch = blocked
    ? { money_blocked: true, money_block_reason: v.reason, money_blocked_at: nowIso, money_blocked_by: access.userId }
    : { money_blocked: false, money_block_reason: null, money_blocked_at: null, money_blocked_by: null };

  const { data, error } = await admin
    .from("customers")
    .update(patch)
    .eq("id", customerId)
    .eq("money_blocked", !blocked)
    .select("id");
  if (error) {
    console.error("[money-block] yangilanmadi:", error.code);
    return NextResponse.json({ error: error.code === "42703" ? "not_ready" : "save_failed" }, { status: error.code === "42703" ? 503 : 500 });
  }
  if (!data || data.length === 0) return NextResponse.json({ error: "already" }, { status: 409 });

  await recordCustomerEvent(admin, {
    customerId,
    kind: blocked ? "money_blocked" : "money_unblocked",
    actorKind: "staff",
    actorId: access.userId,
    summary: blocked ? `Pul amallari yopildi: ${v.reason}` : `Pul amallari ochildi: ${v.reason}`,
    details: { reason: v.reason },
  });

  return NextResponse.json({ ok: true, moneyBlocked: blocked });
}
