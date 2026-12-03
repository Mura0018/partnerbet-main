import type { SupabaseClient } from "@supabase/supabase-js";
import { getCashdeskBalance } from "@/lib/cashdesk/client";
import type { Creds } from "@/lib/cashdesk/store";
import { startTimeout } from "@/lib/net/timeout";

// =========================================================
// Depozitdan OLDIN kassa limitini tekshirish (faqat o'qish — Balance).
//
// Manba: YANGI Balance so'rovi ("Limit" maydoni). Soatlik snapshot
// (cashdesk_balance_snapshots.credit_limit) ishlatilmaydi: limit har
// depozitda kamayadi va to'ldirilganda ko'tariladi — bir soatlik eski qiymat
// noto'g'ri to'sishi ham, noto'g'ri o'tkazishi ham mumkin.
//
// Natija noma'lum bo'lsa (timeout, xato, Limit yo'q) — TO'SILMAYDI: depozit
// odatdagidek yuboriladi va javobdagi Success tekshiruvi (successCheck.ts)
// rad etishni baribir ushlaydi. To'siq faqat aniq ma'lum limit summadan
// kichik bo'lganda.
// =========================================================

const LIMIT_CHECK_TIMEOUT_MS = 4000;

export type LimitCheck =
  | { status: "ok"; available: number }
  | { status: "insufficient"; available: number }
  | { status: "unknown" };

export async function checkDepositLimit(creds: Creds | undefined, amount: number): Promise<LimitCheck> {
  const tmo = startTimeout(LIMIT_CHECK_TIMEOUT_MS);
  try {
    const r = await getCashdeskBalance(creds, { signal: tmo.signal });
    if (!r.ok) return { status: "unknown" };
    const raw = r.data.Limit;
    const available = raw == null ? NaN : Number(raw);
    if (!Number.isFinite(available)) return { status: "unknown" };
    return amount > available ? { status: "insufficient", available } : { status: "ok", available };
  } catch {
    return { status: "unknown" };
  } finally {
    tmo.clear();
  }
}

// Buyurtma qaysi kassa qatori orqali bajarilgan: cashdesk_id bo'lsa o'sha,
// bo'lmasa getDefaultCashdeskCreds bilan bir xil tartibdagi birinchi aktiv
// kassa. Eski api_credentials (qatorsiz) holatda null.
export async function resolveCashdeskRow(admin: SupabaseClient, orderCashdeskId: string | null): Promise<{ id: string; name: string } | null> {
  try {
    if (orderCashdeskId) {
      const { data } = await admin.from("cashdesks").select("id, name").eq("id", orderCashdeskId).maybeSingle();
      return (data as { id: string; name: string } | null) ?? null;
    }
    const { data } = await admin
      .from("cashdesks")
      .select("id, name")
      .eq("is_active", true)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    return (data as { id: string; name: string } | null) ?? null;
  } catch {
    return null;
  }
}
