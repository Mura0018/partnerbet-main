import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// Bitta mijoz + buyurtma tarixi. Parol/maxfiy maydonlar qaytarilmaydi.
export async function GET(req: NextRequest) {
  // Ko'rish: customers.manage YOKI customers.verify (lib/customers/access.ts).
  const access = await requireCustomerAction("view");
  if (!access.ok) return access.response;

  const id = req.nextUrl.searchParams.get("id");
  if (!id) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const admin = createAdminClient();
  const { data: c } = await admin
    .from("customers")
    .select("id, full_name, phone, created_at, partner_id, telegram_id, owner_operator_id, name_override_by, name_override_at, name_override_reason")
    .eq("id", id)
    .maybeSingle();
  if (!c) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // W1.4: hali hal qilinmagan ism-nomuvofiqlik (bo'lsa — eng so'nggisi).
  const { data: pendingMismatch } = await admin
    .from("name_mismatch_flags")
    .select("id, registered_name, player_name, platform, account_id, created_at")
    .eq("customer_id", id)
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  let nameOverrideByName: string | null = null;
  if ((c as any).name_override_by) {
    const { data: op } = await admin.from("profiles").select("display_name, full_name").eq("id", (c as any).name_override_by).maybeSingle();
    nameOverrideByName = (op as any)?.display_name || (op as any)?.full_name || null;
  }

  let partnerName: string | null = null;
  if ((c as any).partner_id) {
    const { data: p } = await admin.from("partners").select("name").eq("id", (c as any).partner_id).maybeSingle();
    partnerName = (p?.name as string) ?? null;
  }

  // 2-BOSQICH: mijoz egasi (owner operator) nomi.
  let ownerName: string | null = null;
  if ((c as any).owner_operator_id) {
    const { data: op } = await admin
      .from("profiles")
      .select("display_name, full_name")
      .eq("id", (c as any).owner_operator_id)
      .maybeSingle();
    ownerName = (op as any)?.display_name || (op as any)?.full_name || null;
  }

  // 0108: tasdiqlash holati (alohida so'rov — ustun yo'q bo'lsa asosiy javob buzilmasin).
  let verificationStatus: string | null = null;
  {
    const { data: vs, error: vsErr } = await admin.from("customers").select("verification_status, verified_at").eq("id", id).maybeSingle();
    if (!vsErr) verificationStatus = (vs as any)?.verification_status ?? null;
  }
  // Yashirilganmi (belgi uchun).
  let isHidden = false;
  {
    const { data: h, error: hErr } = await admin.from("customers").select("is_hidden").eq("id", id).maybeSingle();
    if (!hErr) isHidden = (h as any)?.is_hidden === true;
  }

  // Eng so'nggi arizadagi API ismi (ismni tahrirlashda ma'lumot uchun ko'rinadi).
  let latestApiName: string | null = null;
  {
    const { data: lr, error: lrErr } = await admin
      .from("customer_verification_requests")
      .select("api_name")
      .eq("customer_id", id)
      .order("submitted_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!lrErr) latestApiName = (lr as any)?.api_name ?? null;
  }

  // 0109: qo'lda pul bloki (alohida so'rov — ustun yo'q bo'lsa javob buzilmasin).
  let moneyBlock: { blocked: boolean; reason: string | null; at: string | null; by: string | null } | null = null;
  {
    const { data: mb, error: mbErr } = await admin
      .from("customers")
      .select("money_blocked, money_block_reason, money_blocked_at, money_blocked_by")
      .eq("id", id)
      .maybeSingle();
    if (!mbErr && mb) {
      let byName: string | null = null;
      if ((mb as any).money_blocked_by) {
        const { data: op } = await admin.from("profiles").select("display_name, full_name").eq("id", (mb as any).money_blocked_by).maybeSingle();
        byName = (op as any)?.display_name || (op as any)?.full_name || null;
      }
      moneyBlock = { blocked: (mb as any).money_blocked === true, reason: (mb as any).money_block_reason ?? null, at: (mb as any).money_blocked_at ?? null, by: byName };
    }
  }

  const { data: orders } = await admin
    .from("telegram_orders")
    .select("id, type, amount, status, platform, created_at")
    .eq("customer_id", id)
    .order("created_at", { ascending: false })
    .limit(100);

  return NextResponse.json({
    customer: {
      id: (c as any).id,
      full_name: (c as any).full_name,
      phone: (c as any).phone,
      created_at: (c as any).created_at,
      telegram_id: (c as any).telegram_id,
      partnerName,
      ownerName,
      nameMismatch: pendingMismatch ?? null,
      verificationStatus,
      moneyBlock,
      latestApiName,
      isHidden,
      nameOverride: (c as any).name_override_by
        ? { by: nameOverrideByName, at: (c as any).name_override_at, reason: (c as any).name_override_reason }
        : null,
    },
    orders: (orders as any[]) ?? [],
  });
}
