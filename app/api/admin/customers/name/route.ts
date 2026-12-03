import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";
import { validateNameChange } from "@/lib/customers/control";
import { recordCustomerEvent } from "@/lib/customers/events";
import { matchCustomerName } from "@/lib/customers/nameMatch";

// =========================================================
// Operator mijozning full_name'ini o'zgartiradi (0109).
//  - Ruxsat: customers.verify YOKI customers.manage (access.ts: edit_name)
//  - body: { customerId, full_name, reason } — sabab MAJBURIY (>= 10)
//  - customer_events: kind='name_changed' (eski/yangi ism, sabab)
//  - shu mijozda 'pending' ariza bo'lsa name_match QAYTA hisoblanadi
//    (nameCheckGate'dagi matchCustomerName bilan)
//  - name_mismatch_flags tarixiga TEGILMAYDI
//
// "API ismi bilan bir xil qilish" bir bosishli tugmasi ATAYLAB yo'q —
// operator ismni qo'lda kiritadi va sabab yozadi (ishqalanish ataylab).
// =========================================================

export async function POST(req: NextRequest) {
  const access = await requireCustomerAction("edit_name");
  if (!access.ok) return access.response;

  const body = await req.json().catch(() => null);
  const customerId = typeof body?.customerId === "string" ? body.customerId : "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const v = validateNameChange(body?.full_name, body?.reason);
  if (!v.ok) return NextResponse.json({ error: v.e.error }, { status: v.e.status });

  const admin = createAdminClient();
  const { data: cust, error: readErr } = await admin.from("customers").select("full_name").eq("id", customerId).maybeSingle();
  if (readErr) {
    console.error("[customers-name] o'qilmadi:", readErr.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  if (!cust) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const oldName = (cust as { full_name: string | null }).full_name ?? null;
  if (oldName === v.fullName) return NextResponse.json({ error: "unchanged" }, { status: 400 });

  const { error: updErr } = await admin.from("customers").update({ full_name: v.fullName }).eq("id", customerId);
  if (updErr) {
    console.error("[customers-name] yangilanmadi:", updErr.code);
    return NextResponse.json({ error: "save_failed" }, { status: 500 });
  }

  // Kutilayotgan ariza bo'lsa — name_match qayta hisoblanadi (va
  // declared_name yangi ismga; eski ism hodisa tafsilotida saqlanadi).
  let recomputed: boolean | null | undefined;
  try {
    const { data: pending } = await admin
      .from("customer_verification_requests")
      .select("id, api_name")
      .eq("customer_id", customerId)
      .eq("status", "pending")
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (pending) {
      const m = matchCustomerName(v.fullName, (pending as { api_name: string | null }).api_name);
      recomputed = m === "no_reference" ? null : m === "matched";
      const { error } = await admin
        .from("customer_verification_requests")
        .update({ name_match: recomputed, declared_name: v.fullName })
        .eq("id", (pending as { id: string }).id)
        .eq("status", "pending");
      if (error) console.error("[customers-name] ariza qayta hisoblanmadi:", error.code);
    }
  } catch {
    /* qayta hisoblash best-effort */
  }

  await recordCustomerEvent(admin, {
    customerId,
    kind: "name_changed",
    actorKind: "staff",
    actorId: access.userId,
    summary: `Ism o'zgartirildi: "${oldName ?? "—"}" -> "${v.fullName}"`,
    details: { old_name: oldName, new_name: v.fullName, reason: v.reason, name_match_recomputed: recomputed ?? undefined },
  });

  return NextResponse.json({ ok: true, fullName: v.fullName, nameMatch: recomputed });
}
