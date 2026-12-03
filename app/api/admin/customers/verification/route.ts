import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomersVerify } from "@/lib/verification/admin";

// =========================================================
// Tasdiqlash arizalari (customers.verify majburiy).
//  ?status=pending|approved|rejected  — ro'yxat (eng eskisi birinchi — navbat)
//  ?customerId=<uuid>                 — bitta mijozning arizalar tarixi
// Skrinshot YO'LLARI javobda YUBORILMAYDI (faqat id; fayl alohida
// /[id]/file marshruti orqali, 60 s signed URL bilan).
// =========================================================

const SAFE_COLUMNS =
  "id, customer_id, status, player_id, declared_name, api_name, api_currency_id, name_match, api_check_failed, submitted_at, reviewed_by, reviewed_at, reject_reason";

type ReqRow = {
  id: string; customer_id: string; status: string; player_id: string; declared_name: string | null; api_name: string | null;
  api_currency_id: string | null; name_match: boolean | null; api_check_failed: boolean; submitted_at: string;
  reviewed_by: string | null; reviewed_at: string | null; reject_reason: string | null;
  approve_category?: string | null;
};

export async function GET(req: NextRequest) {
  const check = await requireCustomersVerify();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const admin = createAdminClient();
  const sp = req.nextUrl.searchParams;
  const customerId = sp.get("customerId");
  const status = sp.get("status") ?? "pending";

  if (!customerId && !["pending", "approved", "rejected"].includes(status)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const build = (cols: string) => {
    const q = admin.from("customer_verification_requests").select(cols);
    return customerId
      ? q.eq("customer_id", customerId).order("submitted_at", { ascending: false }).limit(50)
      : q.eq("status", status).order("submitted_at", { ascending: status === "pending" }).limit(200);
  };
  // approve_category (0109) — ustun yo'q bo'lsa usiz.
  let { data, error } = await build(`${SAFE_COLUMNS}, approve_category`);
  if (error && error.code === "42703") ({ data, error } = await build(SAFE_COLUMNS));
  if (error) {
    console.error("[verification-admin] ro'yxat o'qilmadi:", error.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  const rows = (data ?? []) as unknown as ReqRow[];

  // Mijoz ismi/telefoni va qaror qilgan xodim nomi.
  const custIds = Array.from(new Set(rows.map((r) => r.customer_id)));
  const reviewerIds = Array.from(new Set(rows.map((r) => r.reviewed_by).filter(Boolean))) as string[];
  const [custRes, revRes] = await Promise.all([
    custIds.length ? admin.from("customers").select("id, full_name, phone").in("id", custIds) : Promise.resolve({ data: [] as any[] }),
    reviewerIds.length ? admin.from("profiles").select("id, display_name, full_name").in("id", reviewerIds) : Promise.resolve({ data: [] as any[] }),
  ]);
  const custById = new Map<string, { full_name: string | null; phone: string | null }>();
  for (const c of (custRes.data ?? []) as any[]) custById.set(c.id, { full_name: c.full_name, phone: c.phone });
  const revById = new Map<string, string>();
  for (const p of (revRes.data ?? []) as any[]) revById.set(p.id, p.display_name || p.full_name || "—");

  // Kontekst: mijozning buyurtmalar soni (faqat customerId so'rovida — bitta mijoz).
  let orderCount: number | null = null;
  if (customerId) {
    const { count } = await admin.from("telegram_orders").select("id", { count: "exact", head: true }).eq("customer_id", customerId);
    orderCount = count ?? 0;
  }

  return NextResponse.json({
    requests: rows.map((r) => ({
      id: r.id,
      customerId: r.customer_id,
      customerName: custById.get(r.customer_id)?.full_name ?? null,
      customerPhone: custById.get(r.customer_id)?.phone ?? null,
      status: r.status,
      playerId: r.player_id,
      declaredName: r.declared_name,
      apiName: r.api_name,
      apiCurrencyId: r.api_currency_id,
      nameMatch: r.name_match,
      apiCheckFailed: r.api_check_failed,
      submittedAt: r.submitted_at,
      reviewedBy: r.reviewed_by ? revById.get(r.reviewed_by) ?? "—" : null,
      reviewedAt: r.reviewed_at,
      rejectReason: r.reject_reason,
      approveCategory: r.approve_category ?? null,
    })),
    orderCount,
  });
}
