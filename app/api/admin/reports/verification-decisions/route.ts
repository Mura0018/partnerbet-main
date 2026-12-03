import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// =========================================================
// Qarorlar jurnali (Hisobotlar bo'limi ichida — yangi menyu bandi yo'q).
//  GET ?from=<iso>&to=<iso>&reviewer=<uuid>&decision=approved|rejected&category=self|name_fixed|other_person
//  Ruxsat: FAQAT customers.manage (admin, super_admin). Jurnal operatorlar
//  qarorini nazorat qilish uchun — customers.verify (operator) bilan 403.
//  Skrinshot / fayl yo'li bu yerda QAYTARILMAYDI.
// =========================================================

const REASON_PREVIEW = 120;

export async function GET(req: NextRequest) {
  const access = await requireCustomerAction("decisions_journal");
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  const isoOrNull = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const from = isoOrNull(sp.get("from"));
  const to = isoOrNull(sp.get("to"));
  const reviewer = sp.get("reviewer");
  const decision = sp.get("decision");
  const category = sp.get("category");
  if (reviewer && !/^[0-9a-f-]{36}$/i.test(reviewer)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  if (decision && !["approved", "rejected"].includes(decision)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  if (category && !["self", "name_fixed", "other_person"].includes(category)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const admin = createAdminClient();
  const build = (withCategory: boolean) => {
    let q = admin
      .from("customer_verification_requests")
      .select(withCategory ? "id, customer_id, status, reviewed_by, reviewed_at, reject_reason, approve_category" : "id, customer_id, status, reviewed_by, reviewed_at, reject_reason")
      .in("status", decision ? [decision] : ["approved", "rejected"])
      .not("reviewed_at", "is", null)
      .order("reviewed_at", { ascending: false })
      .limit(500);
    if (from) q = q.gte("reviewed_at", from);
    if (to) q = q.lt("reviewed_at", to);
    if (reviewer) q = q.eq("reviewed_by", reviewer);
    if (withCategory && category) q = q.eq("approve_category", category);
    return q;
  };
  // approve_category (0109) — ustun yo'q bo'lsa toifa filtri/ustunisiz.
  let { data, error } = await build(true);
  if (error && error.code === "42703") ({ data, error } = await build(false));
  if (error) {
    console.error("[decisions] o'qilmadi:", error.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  const rows = (data ?? []) as unknown as { id: string; customer_id: string; status: string; reviewed_by: string | null; reviewed_at: string; reject_reason: string | null; approve_category?: string | null }[];

  const custIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const revIds = Array.from(new Set(rows.map((r) => r.reviewed_by).filter(Boolean))) as string[];
  // Filtr uchun: qaror qilgan barcha xodimlar (oxirgi 2000 qaror ichidan).
  const { data: allRev } = await admin.from("customer_verification_requests").select("reviewed_by").not("reviewed_by", "is", null).limit(2000);
  const reviewerIds = Array.from(new Set([...revIds, ...((allRev ?? []) as any[]).map((r) => r.reviewed_by)]));

  const [cRes, pRes] = await Promise.all([
    custIds.length ? admin.from("customers").select("id, full_name, phone").in("id", custIds) : Promise.resolve({ data: [] as any[] }),
    reviewerIds.length ? admin.from("profiles").select("id, display_name, full_name").in("id", reviewerIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const cust = new Map<string, { name: string | null; phone: string | null }>();
  for (const c of (cRes.data ?? []) as any[]) cust.set(c.id, { name: c.full_name, phone: c.phone });
  const prof = new Map<string, string>();
  for (const p of (pRes.data ?? []) as any[]) prof.set(p.id, p.display_name || p.full_name || "—");

  return NextResponse.json({
    rows: rows.map((r) => ({
      id: r.id,
      at: r.reviewed_at,
      customerId: r.customer_id,
      customerName: cust.get(r.customer_id)?.name ?? null,
      customerPhone: cust.get(r.customer_id)?.phone ?? null,
      decision: r.status,
      category: r.approve_category ?? null,
      reviewer: r.reviewed_by ? prof.get(r.reviewed_by) ?? "—" : null,
      reason: r.reject_reason ? (r.reject_reason.length > REASON_PREVIEW ? `${r.reject_reason.slice(0, REASON_PREVIEW)}…` : r.reject_reason) : null,
    })),
    reviewers: reviewerIds.map((id) => ({ id, name: prof.get(id) ?? "—" })),
  });
}
