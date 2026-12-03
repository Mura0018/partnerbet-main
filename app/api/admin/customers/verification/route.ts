import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomersVerify } from "@/lib/verification/admin";
import { findHashDuplicates, summarizeViews, type HashDuplicate } from "@/lib/verification/signals";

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

  // ---- Nazorat belgilari (faqat customerId so'rovida, eng so'nggi ariza uchun) ----
  let signals: {
    sharedId: { customerId: string; name: string | null }[];
    hashDuplicates: HashDuplicate[];
    hashCheck: "ok" | "unavailable" | "no_hash";
    views: { who: string; which: string; viewedAt: string }[];
    viewsExtra: number;
  } | null = null;
  if (customerId && rows.length) {
    const cur = rows[0];
    // 4.1 Bitta ID bir necha mijozda (customer_bet_accounts). TAQIQ emas —
    // do'stga to'ldirish ruxsat etilgan, faqat ma'lumot.
    const sharedId: { customerId: string; name: string | null }[] = [];
    {
      const { data: acc, error } = await admin.from("customer_bet_accounts").select("customer_id").eq("player_id", cur.player_id).neq("customer_id", customerId).limit(20);
      if (error) console.warn("[verification-admin] ID tekshiruvi yiqildi:", error.code);
      const ids = Array.from(new Set((acc ?? []).map((a: any) => a.customer_id)));
      if (ids.length) {
        const { data: cs } = await admin.from("customers").select("id, full_name").in("id", ids);
        for (const c of (cs ?? []) as { id: string; full_name: string | null }[]) sharedId.push({ customerId: c.id, name: c.full_name });
      }
    }

    // 4.2 Takrorlangan skrinshot (0110). Ustun yo'q bo'lsa — jimgina o'tkaziladi.
    let hashDuplicates: HashDuplicate[] = [];
    let hashCheck: "ok" | "unavailable" | "no_hash" = "ok";
    const { data: shaRow, error: shaErr } = await admin.from("customer_verification_requests").select("account_sha256, history_sha256").eq("id", cur.id).maybeSingle();
    if (shaErr) {
      hashCheck = "unavailable";
    } else {
      const a = (shaRow as any)?.account_sha256 ?? null;
      const h = (shaRow as any)?.history_sha256 ?? null;
      const hashes = [a, h].filter(Boolean) as string[];
      if (!hashes.length) {
        hashCheck = "no_hash";
      } else {
        const list = hashes.join(",");
        const { data: others, error: oErr } = await admin
          .from("customer_verification_requests")
          .select("id, customer_id, submitted_at, account_sha256, history_sha256")
          .or(`account_sha256.in.(${list}),history_sha256.in.(${list})`)
          .neq("customer_id", customerId)
          .limit(20);
        if (oErr) {
          hashCheck = "unavailable";
        } else {
          const oc = Array.from(new Set((others ?? []).map((o: any) => o.customer_id)));
          const names = new Map<string, string | null>();
          if (oc.length) {
            const { data: cs } = await admin.from("customers").select("id, full_name").in("id", oc);
            for (const c of (cs ?? []) as { id: string; full_name: string | null }[]) names.set(c.id, c.full_name);
          }
          hashDuplicates = findHashDuplicates(
            { id: cur.id, customerId, accountSha: a, historySha: h },
            ((others ?? []) as any[]).map((o) => ({
              id: o.id, customerId: o.customer_id, customerName: names.get(o.customer_id) ?? null, submittedAt: o.submitted_at,
              accountSha: o.account_sha256, historySha: o.history_sha256,
            }))
          );
        }
      }
    }

    // 4.3 Arizani kim ko'rgani (customer_verification_views — mavjud audit).
    let views: { who: string; which: string; viewedAt: string }[] = [];
    let viewsExtra = 0;
    {
      const { data: vs, error } = await admin
        .from("customer_verification_views")
        .select("viewer_id, which, viewed_at")
        .eq("request_id", cur.id)
        .order("viewed_at", { ascending: false })
        .limit(200);
      if (!error && vs?.length) {
        const vIds = Array.from(new Set(vs.map((v: any) => v.viewer_id)));
        const vn = new Map<string, string>();
        const { data: ps } = await admin.from("profiles").select("id, display_name, full_name").in("id", vIds);
        for (const p of (ps ?? []) as any[]) vn.set(p.id, p.display_name || p.full_name || "—");
        const sum = summarizeViews((vs as any[]).map((v) => ({ who: vn.get(v.viewer_id) ?? "—", which: v.which, viewedAt: v.viewed_at })));
        views = sum.shown;
        viewsExtra = sum.extra;
      }
    }
    signals = { sharedId, hashDuplicates, hashCheck, views, viewsExtra };
  }

  return NextResponse.json({
    signals,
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
