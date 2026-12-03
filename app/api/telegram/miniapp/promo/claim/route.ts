import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { resolveCustomerContext } from "@/lib/telegram/resolveCustomer";

// B7 (A): mijoz sovrin kartasini BIR MARTA oladi. 3D ko'rinish B-bosqichда
// shu API'ga ulanadi. Aksiya o'chiq bo'lsa (promo.enabled=false) ruxsat yo'q.

// Holat: aksiya yoniqmi + mijoz kartani olganmi.
export async function GET(req: NextRequest) {
  const initData = req.nextUrl.searchParams.get("initData");
  if (!initData) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const cc = await resolveCustomerContext(initData);
  if (!cc || cc.denied || !cc.customer) return NextResponse.json({ error: "not_registered" }, { status: 401 });

  const admin = createAdminClient();
  const { data: pRow } = await admin.from("site_settings").select("value").eq("key", "promo").maybeSingle();
  const enabled = !!(pRow?.value as any)?.enabled;
  const card = await findActiveCard(admin, cc.customer.id);

  return NextResponse.json({ enabled, card });
}

type Admin = ReturnType<typeof createAdminClient>;
type CardRow = { card_code: string; claimed_at: string };

// Mijozning aktiv kartasi. Xato endi jim yutilmaydi (log'ga kod). 42703
// (ustun yo'q — 0100 'status' qo'yilmagan muhit) bo'lsa, status filtrsiz
// qayta o'qiladi (loyihadagi "guarded fallback" naqshi).
async function findActiveCard(admin: Admin, customerId: string): Promise<CardRow | null> {
  const { data, error } = await admin.from("promo_cards").select("card_code, claimed_at").eq("customer_id", customerId).eq("status", "assigned").maybeSingle();
  if (!error) return (data as CardRow | null) ?? null;
  console.error("[promo/claim] karta o'qilmadi:", error.code, error.message);
  if (error.code === "42703") {
    const { data: legacy, error: e2 } = await admin.from("promo_cards").select("card_code, claimed_at").eq("customer_id", customerId).maybeSingle();
    if (e2) console.error("[promo/claim] zaxira o'qish ham yiqildi:", e2.code, e2.message);
    return (legacy as CardRow | null) ?? null;
  }
  return null;
}

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const { initData } = body ?? {};
  if (!initData) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const cc = await resolveCustomerContext(initData);
  if (!cc || cc.denied || !cc.customer) return NextResponse.json({ error: "not_registered" }, { status: 401 });

  const admin = createAdminClient();
  const { data: pRow } = await admin.from("site_settings").select("value").eq("key", "promo").maybeSingle();
  if (!(pRow?.value as any)?.enabled) return NextResponse.json({ ok: false, error: "promo_disabled" });

  // Idempotent — allaqachon olgan bo'lsa o'shani qaytaramiz.
  const existing = await findActiveCard(admin, cc.customer.id);
  if (existing) return NextResponse.json({ ok: true, card: existing, already: true });

  // Avval insert xatosi (sababi qanday bo'lmasin) log'siz yutilib, mijozga
  // umumiy "Xatolik" chiqardi — endi kod log'ga yoziladi. Kod to'qnashuvi
  // (23505, card_code unique) bo'lsa yangi kod bilan yana bir bor urinamiz;
  // 42703 (assigned_at ustuni yo'q — 0100 qo'yilmagan) bo'lsa ustunsiz.
  let lastError: { code?: string; message?: string } | null = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const code = crypto.randomBytes(5).toString("hex").toUpperCase();
    let { data: created, error } = await admin
      .from("promo_cards")
      .insert({ customer_id: cc.customer.id, card_code: code, assigned_at: new Date().toISOString() })
      .select("card_code, claimed_at")
      .maybeSingle();
    if (error && error.code === "42703") {
      console.error("[promo/claim] ustun yo'q (0100?):", error.message);
      ({ data: created, error } = await admin
        .from("promo_cards")
        .insert({ customer_id: cc.customer.id, card_code: code })
        .select("card_code, claimed_at")
        .maybeSingle());
    }
    if (!error && created) return NextResponse.json({ ok: true, card: created });
    lastError = error ?? { code: "no_row", message: "insert qator qaytarmadi" };
    console.error("[promo/claim] karta yaratilmadi:", lastError.code, lastError.message);

    // Poyga (bir vaqtda 2 marta bosildi) -> boshqa so'rov allaqachon yaratgan.
    const again = await findActiveCard(admin, cc.customer.id);
    if (again) return NextResponse.json({ ok: true, card: again, already: true });
    if (error?.code !== "23505") break; // faqat unique to'qnashuvida qayta urinish ma'noli
  }

  return NextResponse.json({ ok: false, error: "claim_failed", code: lastError?.code ?? null }, { status: 500 });
}
