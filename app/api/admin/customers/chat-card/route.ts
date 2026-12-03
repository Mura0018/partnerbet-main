import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabaseServer";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { shapeChatCard, type ChatCardFull } from "@/lib/verification/signals";

// =========================================================
// Support chatdagi mijoz kartasi (GET ?customerId=).
//  - Kirish: telegram_orders.manage (chat operatori) YOKI customers.verify /
//    customers.manage.
//  - customers.verify / customers.manage YO'Q bo'lsa — faqat ism va
//    buyurtmalar soni (shapeChatCard; blok SABABI va boshqasi qaytmaydi).
// =========================================================

export async function GET(req: NextRequest) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const [{ data: orders }, { data: verify }, { data: manage }] = await Promise.all([
    supabase.rpc("has_permission", { perm_key: "telegram_orders.manage" }),
    supabase.rpc("has_permission", { perm_key: "customers.verify" }),
    supabase.rpc("has_permission", { perm_key: "customers.manage" }),
  ]);
  const canControl = !!verify || !!manage;
  if (!orders && !canControl) return NextResponse.json({ error: "forbidden" }, { status: 403 });

  const customerId = req.nextUrl.searchParams.get("customerId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const admin = createAdminClient();
  const { data: c } = await admin.from("customers").select("id, full_name, created_at").eq("id", customerId).maybeSingle();
  if (!c) return NextResponse.json({ error: "not_found" }, { status: 404 });

  const { data: ords, count } = await admin
    .from("telegram_orders")
    .select("amount, status, created_at", { count: "exact" })
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(1000);
  const list = (ords ?? []) as { amount: number; status: string; created_at: string }[];
  const totalVolume = list.filter((o) => o.status === "completed").reduce((a, o) => a + Number(o.amount || 0), 0);

  let full: ChatCardFull = {
    customerId,
    name: (c as any).full_name ?? null,
    orderCount: count ?? list.length,
    totalVolume,
    lastOrder: list[0] ? { at: list[0].created_at, status: list[0].status } : null,
    registeredAt: (c as any).created_at ?? null,
    verificationStatus: null,
    nameMismatch: false,
    moneyBlock: null,
  };

  // Ichki ma'lumotlar faqat ruxsatli xodim uchun o'qiladi.
  if (canControl) {
    const { data: vs, error: vsErr } = await admin.from("customers").select("verification_status").eq("id", customerId).maybeSingle();
    if (!vsErr) full.verificationStatus = (vs as any)?.verification_status ?? null;
    const { data: mb, error: mbErr } = await admin
      .from("customers")
      .select("money_blocked, money_block_reason, money_blocked_at, money_blocked_by")
      .eq("id", customerId)
      .maybeSingle();
    if (!mbErr && mb) {
      let by: string | null = null;
      if ((mb as any).money_blocked_by) {
        const { data: p } = await admin.from("profiles").select("display_name, full_name").eq("id", (mb as any).money_blocked_by).maybeSingle();
        by = (p as any)?.display_name || (p as any)?.full_name || null;
      }
      full.moneyBlock = { blocked: (mb as any).money_blocked === true, reason: (mb as any).money_block_reason ?? null, at: (mb as any).money_blocked_at ?? null, by };
    }
    const { count: mm } = await admin.from("name_mismatch_flags").select("id", { count: "exact", head: true }).eq("customer_id", customerId).eq("status", "pending");
    full = { ...full, nameMismatch: (mm ?? 0) > 0 };
  }

  return NextResponse.json(shapeChatCard(full, canControl), { headers: { "Cache-Control": "no-store" } });
}
