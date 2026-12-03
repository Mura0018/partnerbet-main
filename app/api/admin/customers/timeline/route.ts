import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// =========================================================
// Mijoz tarixi (timeline). Manba: customer_events + telegram_orders
// (buyurtmalar customer_events'ga NUSXALANMAYDI — shu yerda birlashtiriladi).
//  GET ?customerId=<uuid>
//      &type=all|verification|name|block|note|order
//      &from=<iso>&to=<iso>              (sana oralig'i, ixtiyoriy)
//      &cursor=<created_at>|<key>         (sahifalash)
//      &limit=20 (maks 50)
//  Kursor (created_at, key) JUFTLIGI — faqat vaqt bo'yicha bo'lsa bir xil
//  vaqtli yozuv sahifa chegarasida tushib qolishi mumkin edi. key:
//  hodisa "e:<id>", buyurtma "o:<uuid>"; tartib: created_at desc, key desc.
//  Ruxsat: customers.verify YOKI customers.manage (ko'rish).
// =========================================================

const EXTRA = 50; // bir xil vaqtli yozuvlar uchun zaxira

const KIND_GROUPS: Record<string, string[] | null> = {
  all: null,
  verification: ["verification_submitted", "verification_approved", "verification_rejected"],
  name: ["name_changed"],
  block: ["money_blocked", "money_unblocked"],
  note: ["note"],
  order: [],
};

type Item =
  | { type: "event"; at: string; key: string; kind: string; summary: string; details: Record<string, unknown> | null; actorKind: string; actorName: string | null }
  | { type: "order"; at: string; key: string; orderType: string; amount: number; status: string; platform: string | null; actorKind: "customer" };

// Vaqtni MIKROSEKUND aniqligida solishtiriladigan satrga aylantiradi
// (Date.parse millisekunddan keyingisini kesadi — bir ms ichidagi ikki yozuv
// teng ko'rinib, kursor chegarasida tushib qolardi).
function sortableTs(s: string): string {
  const frac = (s.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(0, 6);
  const base = Date.parse(s.replace(/\.\d+/, ""));
  return `${String(Number.isNaN(base) ? 0 : base).padStart(15, "0")}${frac}`;
}

function eventKey(id: number | string): string {
  return `e:${String(id).padStart(20, "0")}`;
}

export async function GET(req: NextRequest) {
  const access = await requireCustomerAction("view");
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  const customerId = sp.get("customerId") ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const type = sp.get("type") ?? "all";
  if (!(type in KIND_GROUPS)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const limit = Math.min(50, Math.max(1, parseInt(sp.get("limit") ?? "20", 10) || 20));
  const isoOrNull = (v: string | null) => (v && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
  const from = isoOrNull(sp.get("from"));
  const to = isoOrNull(sp.get("to"));

  // Kursor: "<created_at>|<key>". created_at bazadan kelgan matn ko'rinishida
  // qaytariladi (ikkala jadval ham timestamptz — format bir xil).
  let cursorAt: string | null = null;
  let cursorKey: string | null = null;
  const cursor = sp.get("cursor");
  if (cursor) {
    const i = cursor.lastIndexOf("|");
    if (i <= 0 || Number.isNaN(Date.parse(cursor.slice(0, i)))) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
    cursorAt = cursor.slice(0, i);
    cursorKey = cursor.slice(i + 1);
  }

  const admin = createAdminClient();
  const kinds = KIND_GROUPS[type];
  const wantEvents = type !== "order";
  const wantOrders = type === "all" || type === "order";

  const evPromise = wantEvents
    ? (() => {
        let q = admin
          .from("customer_events")
          .select("id, kind, actor_kind, actor_id, summary, details, created_at")
          .eq("customer_id", customerId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit + EXTRA);
        if (kinds) q = q.in("kind", kinds);
        if (from) q = q.gte("created_at", from);
        if (to) q = q.lt("created_at", to);
        if (cursorAt) q = q.lte("created_at", cursorAt);
        return q;
      })()
    : Promise.resolve({ data: [], error: null } as any);
  const orPromise = wantOrders
    ? (() => {
        let q = admin
          .from("telegram_orders")
          .select("id, type, amount, status, platform, created_at")
          .eq("customer_id", customerId)
          .order("created_at", { ascending: false })
          .order("id", { ascending: false })
          .limit(limit + EXTRA);
        if (from) q = q.gte("created_at", from);
        if (to) q = q.lt("created_at", to);
        if (cursorAt) q = q.lte("created_at", cursorAt);
        return q;
      })()
    : Promise.resolve({ data: [], error: null } as any);

  const [evRes, orRes] = await Promise.all([evPromise, orPromise]);
  // customer_events yo'q (0109 qo'yilmagan) — faqat buyurtmalar.
  if (evRes.error) console.warn("[timeline] hodisalar o'qilmadi:", evRes.error.code);
  if (orRes.error) {
    console.error("[timeline] buyurtmalar o'qilmadi:", orRes.error.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  const events = (evRes.error ? [] : evRes.data ?? []) as { id: number; kind: string; actor_kind: string; actor_id: string | null; summary: string; details: Record<string, unknown> | null; created_at: string }[];
  const orders = (orRes.data ?? []) as { id: string; type: string; amount: number; status: string; platform: string | null; created_at: string }[];

  const actorIds = Array.from(new Set(events.map((e) => e.actor_id).filter(Boolean))) as string[];
  const names = new Map<string, string>();
  if (actorIds.length) {
    const { data: profs } = await admin.from("profiles").select("id, display_name, full_name").in("id", actorIds);
    for (const p of (profs ?? []) as { id: string; display_name: string | null; full_name: string | null }[]) names.set(p.id, p.display_name || p.full_name || "—");
  }

  const ts = sortableTs;
  let items: Item[] = [
    ...events.map((e): Item => ({
      type: "event", at: e.created_at, key: eventKey(e.id), kind: e.kind, summary: e.summary, details: e.details,
      actorKind: e.actor_kind, actorName: e.actor_id ? names.get(e.actor_id) ?? "—" : null,
    })),
    ...orders.map((o): Item => ({
      type: "order", at: o.created_at, key: `o:${o.id}`, orderType: o.type, amount: Number(o.amount), status: o.status, platform: o.platform, actorKind: "customer",
    })),
  ];
  // Kursordan qat'iy keyingilari: (at < cAt) yoki (at == cAt va key < cKey).
  if (cursorAt && cursorKey !== null) {
    const cT = ts(cursorAt);
    items = items.filter((it) => ts(it.at) < cT || (ts(it.at) === cT && it.key < cursorKey!));
  }
  items.sort((a, b) => {
    const ta = ts(a.at), tb = ts(b.at);
    if (ta !== tb) return ta < tb ? 1 : -1;
    return a.key < b.key ? 1 : a.key > b.key ? -1 : 0;
  });

  const page = items.slice(0, limit);
  const hasMore = items.length > limit || events.length === limit + EXTRA || orders.length === limit + EXTRA;
  const last = page[page.length - 1];
  return NextResponse.json({ items: page, nextCursor: hasMore && last ? `${last.at}|${last.key}` : null });
}
