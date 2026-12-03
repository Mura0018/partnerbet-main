import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

const PAGE_SIZE = 50;


// Mijozlar ro'yxati (sahifalash, qidiruv, hamkor filtri). Maxfiy maydonlar
// (password_hash) HECH QACHON qaytarilmaydi.
export async function GET(req: NextRequest) {
  // Ko'rish: customers.manage YOKI customers.verify (lib/customers/access.ts).
  const access = await requireCustomerAction("view");
  if (!access.ok) return access.response;

  const sp = req.nextUrl.searchParams;
  // PostgREST or() sintaksisini buzmaslik/injection uchun tozalaymiz.
  const search = (sp.get("search") ?? "").trim().replace(/[,()*%]/g, "").slice(0, 60);
  const partnerId = sp.get("partnerId") ?? "all";
  const showHidden = sp.get("hidden") === "1"; // standart: yashiringanlar KO'RINMAYDI
  const nameMismatch = sp.get("nameMismatch") === "1"; // W1.4: "Tasdiq kutayotganlar" filtri (ism nomuvofiqligi)
  // 0108: profil tasdiqlash holati filtri — ism nomuvofiqligi filtridan ALOHIDA, ikkalasi birga ishlaydi.
  const verificationRaw = sp.get("verification") ?? "all";
  const verification = ["pending", "approved", "rejected", "unverified"].includes(verificationRaw) ? verificationRaw : "all";
  const page = Math.max(0, parseInt(sp.get("page") ?? "0", 10) || 0);

  const admin = createAdminClient();

  // W1.4: faqat ism mos kelmagani sababli hali qaror qabul qilinmagan
  // mijozlarni ko'rsatish (name_mismatch_flags'da pending yozuvi bor).
  let mismatchCustomerIds: string[] | null = null;
  if (nameMismatch) {
    const { data: flags } = await admin.from("name_mismatch_flags").select("customer_id").eq("status", "pending");
    mismatchCustomerIds = Array.from(new Set((flags ?? []).map((f: any) => f.customer_id)));
    if (mismatchCustomerIds.length === 0) {
      return NextResponse.json({ customers: [], total: 0, page, pageSize: PAGE_SIZE, partners: [] });
    }
  }

  // 1xBet ID bo'yicha qidiruv (to'liq + prefix): customer_bet_accounts.player_id
  // VA telegram_orders.account_id. Faqat raqam kiritilsa — telefon va ID
  // ikkalasida. Qiymat yuqorida tozalangan; PostgREST filtrlari parametrli.
  let idMatchCustomerIds: string[] = [];
  const digitsOnly = /^\d+$/.test(search);
  if (search && digitsOnly) {
    const [accRes, ordRes] = await Promise.all([
      admin.from("customer_bet_accounts").select("customer_id").like("player_id", `${search}%`).limit(200),
      admin.from("telegram_orders").select("customer_id").like("account_id", `${search}%`).limit(200),
    ]);
    if (accRes.error) console.warn("[customers] ID qidiruvi (hisoblar) yiqildi:", accRes.error.code);
    if (ordRes.error) console.warn("[customers] ID qidiruvi (buyurtmalar) yiqildi:", ordRes.error.code);
    idMatchCustomerIds = Array.from(new Set([...(accRes.data ?? []), ...(ordRes.data ?? [])].map((r: any) => r.customer_id).filter(Boolean)));
  }

  // level 2: + verification_status + money_blocked (0108+0109); 1: + verification_status (0108); 0: eski.
  const COLS = [
    "id, full_name, phone, created_at, partner_id, is_hidden",
    "id, full_name, phone, created_at, partner_id, is_hidden, verification_status",
    "id, full_name, phone, created_at, partner_id, is_hidden, verification_status, money_blocked",
  ];
  // NUQSON TUZATILDI (0109): "tasdiq kutayotganlar" filtrida yashirilgan
  // mijozlar HAM ko'rinadi (belgi bilan) — aks holda ularning arizasi mangu
  // kutib qolardi.
  const includeHidden = verification === "pending";
  const buildQuery = (level: 0 | 1 | 2) => {
    let q = admin.from("customers").select(COLS[level], { count: "exact" });
    if (!includeHidden) q = q.eq("is_hidden", showHidden);
    if (search) {
      const parts = digitsOnly ? [`phone.ilike.%${search}%`] : [`full_name.ilike.%${search}%`, `phone.ilike.%${search}%`];
      if (idMatchCustomerIds.length) parts.push(`id.in.(${idMatchCustomerIds.join(",")})`);
      q = q.or(parts.join(","));
    }
    if (partnerId === "platform") q = q.is("partner_id", null);
    else if (partnerId !== "all") q = q.eq("partner_id", partnerId);
    if (mismatchCustomerIds) q = q.in("id", mismatchCustomerIds);
    if (level >= 1 && verification !== "all") q = q.eq("verification_status", verification);
    return q.order("created_at", { ascending: false }).range(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE - 1);
  };
  let { data: customers, count, error: listErr } = await buildQuery(2);
  if (listErr) {
    // 0109 (money_blocked) yoki 0108 (verification_status) hali qo'yilmagan.
    console.warn("[customers] to'liq ustunlar bilan so'rov yiqildi:", listErr.code);
    ({ data: customers, count, error: listErr } = await buildQuery(1));
    if (listErr) ({ data: customers, count } = await buildQuery(0));
  }

  const list = (customers as any[]) ?? [];

  // W1.4: shu sahifadagi qaysi mijozlarda hali hal qilinmagan ism-nomuvofiqlik
  // borligini bitta so'rov bilan aniqlaymiz (badge uchun; filtr faol bo'lsa
  // hammasi true bo'ladi, lekin baribir hisoblab qo'yamiz — kod soddaligi uchun).
  const idsForBadge = list.map((c) => c.id);
  const mismatchSet = new Set<string>(mismatchCustomerIds ?? []);
  if (!nameMismatch && idsForBadge.length) {
    const { data: flags } = await admin.from("name_mismatch_flags").select("customer_id").eq("status", "pending").in("customer_id", idsForBadge);
    for (const f of (flags ?? []) as any[]) mismatchSet.add(f.customer_id);
  }

  // Hamkor nomlari
  const pids = Array.from(new Set(list.map((c) => c.partner_id).filter(Boolean)));
  const nameById: Record<string, string> = {};
  if (pids.length) {
    const { data: partners } = await admin.from("partners").select("id, name").in("id", pids);
    for (const p of (partners ?? []) as any[]) nameById[p.id] = p.name;
  }

  // Buyurtma soni (faqat shu sahifadagi mijozlar uchun). Har mijoz uchun
  // alohida COUNT so'rov — PAGE_SIZE kichik (50) bo'lgani uchun ishlaydi;
  // sahifa hajmi sezilarli oshsa, bitta group-by RPC'ga o'tish kerak bo'ladi.
  const ids = list.map((c) => c.id);
  const orderCount: Record<string, number> = {};
  if (ids.length) {
    const counts = await Promise.all(
      ids.map((id) => admin.from("telegram_orders").select("id", { count: "exact", head: true }).eq("customer_id", id))
    );
    ids.forEach((id, i) => { orderCount[id] = counts[i].count ?? 0; });
  }

  // Filtr uchun barcha hamkorlar (kichik ro'yxat)
  const { data: allPartners } = await admin.from("partners").select("id, name").order("name");

  return NextResponse.json({
    customers: list.map((c) => ({
      id: c.id,
      full_name: c.full_name,
      phone: c.phone,
      created_at: c.created_at,
      partnerName: c.partner_id ? (nameById[c.partner_id] ?? "—") : null,
      orderCount: orderCount[c.id] ?? 0,
      nameMismatchPending: mismatchSet.has(c.id),
      verificationStatus: c.verification_status ?? null,
      moneyBlocked: c.money_blocked === true,
      isHidden: c.is_hidden === true,
    })),
    total: count ?? 0,
    page,
    pageSize: PAGE_SIZE,
    partners: (allPartners as any[]) ?? [],
  });
}
