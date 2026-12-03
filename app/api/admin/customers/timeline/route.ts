import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// =========================================================
// Mijoz tarixi (timeline, 0109). Manba: customer_events + telegram_orders
// (buyurtmalar customer_events'ga NUSXALANMAYDI — shu yerda birlashtiriladi).
//  GET ?customerId=<uuid>&before=<iso>  -> eng yangisi tepada, 20 tadan
//  Ruxsat: customers.verify YOKI customers.manage (ko'rish).
// =========================================================

const PAGE = 20;

type Item =
  | { type: "event"; at: string; kind: string; summary: string; details: Record<string, unknown> | null; actorKind: string; actorName: string | null }
  | { type: "order"; at: string; orderType: string; amount: number; status: string; platform: string | null; actorKind: "customer" };

export async function GET(req: NextRequest) {
  const access = await requireCustomerAction("view");
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  const customerId = sp.get("customerId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const beforeRaw = sp.get("before");
  const before = beforeRaw && !Number.isNaN(Date.parse(beforeRaw)) ? new Date(beforeRaw).toISOString() : null;

  const admin = createAdminClient();
  let evQ = admin
    .from("customer_events")
    .select("kind, actor_kind, actor_id, summary, details, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(PAGE);
  let orQ = admin
    .from("telegram_orders")
    .select("type, amount, status, platform, created_at")
    .eq("customer_id", customerId)
    .order("created_at", { ascending: false })
    .limit(PAGE);
  if (before) {
    evQ = evQ.lt("created_at", before);
    orQ = orQ.lt("created_at", before);
  }
  const [evRes, orRes] = await Promise.all([evQ, orQ]);
  // customer_events yo'q (0109 qo'yilmagan) — faqat buyurtmalar ko'rsatiladi.
  if (evRes.error) console.warn("[timeline] hodisalar o'qilmadi:", evRes.error.code);
  if (orRes.error) {
    console.error("[timeline] buyurtmalar o'qilmadi:", orRes.error.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  const events = (evRes.error ? [] : evRes.data ?? []) as { kind: string; actor_kind: string; actor_id: string | null; summary: string; details: Record<string, unknown> | null; created_at: string }[];
  const orders = (orRes.data ?? []) as { type: string; amount: number; status: string; platform: string | null; created_at: string }[];

  const actorIds = Array.from(new Set(events.map((e) => e.actor_id).filter(Boolean))) as string[];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: profs } = await admin.from("profiles").select("id, display_name, full_name").in("id", actorIds);
    for (const p of (profs ?? []) as { id: string; display_name: string | null; full_name: string | null }[]) names.set(p.id, p.display_name || p.full_name || "—");
  }

  const items: Item[] = [
    ...events.map((e): Item => ({
      type: "event",
      at: e.created_at,
      kind: e.kind,
      summary: e.summary,
      details: e.details,
      actorKind: e.actor_kind,
      actorName: e.actor_id ? names.get(e.actor_id) ?? "—" : null,
    })),
    ...orders.map((o): Item => ({
      type: "order",
      at: o.created_at,
      orderType: o.type,
      amount: Number(o.amount),
      status: o.status,
      platform: o.platform,
      actorKind: "customer",
    })),
  ].sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));

  const page = items.slice(0, PAGE);
  const hasMore = items.length > PAGE || events.length === PAGE || orders.length === PAGE;
  return NextResponse.json({ items: page, nextBefore: hasMore && page.length ? page[page.length - 1].at : null });
}
