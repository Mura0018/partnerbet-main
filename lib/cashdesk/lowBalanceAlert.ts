import type { SupabaseClient } from "@supabase/supabase-js";
import { notifyLowBalance, notifyLimitExceeded } from "@/lib/telegram/notifyLowBalance";

// =========================================================
// Past balans alerti — ATOMIK throttling.
//
// Balans sahifasi (/api/admin/cashdesks/[id]/balance) va soatlik cron
// (/api/cron/check-cashdesk-balances) bir vaqtda ishlasa ham BITTA xabar
// ketishi kerak. Shuning uchun "o'qib-tekshirib-yozish" o'rniga shartli
// UPDATE ishlatiladi:
//
//   update cashdesks set low_balance_notified_at = now()
//   where id = $1 and (low_balance_notified_at is null
//                      or low_balance_notified_at < now() - cooldown)
//   returning id
//
// Postgres qatorni qulflaydi: ikkinchi parallel UPDATE birinchisi commit
// bo'lgach WHERE'ni qayta baholaydi va yangi qiymatni ko'rib 0 qator
// qaytaradi. Faqat qator QAYTARGAN chaqiruv xabar yuboradi.
//
// Best-effort: xato hech qachon chaqiruvchini bloklamaydi.
// =========================================================

export const LOW_BALANCE_NOTIFY_COOLDOWN_MS = 6 * 60 * 60 * 1000;

// MUHIM: past qoldiq kassaning MAVJUD LIMITI (API "Limit" maydoni,
// snapshot'da credit_limit) bo'yicha hisoblanadi. API'ning "Balance" maydoni
// sarflanadigan pul EMAS — haqiqiy hodisada Balance 144 245 463,79 bo'lganda
// Limit 384,63 edi va depozit "можно внести не более 384.63" bilan rad etildi.
export type LowBalanceInput = {
  id: string;
  name: string;
  available: number | null; // API "Limit"
  threshold: number | null;
};

export function isLowBalance(available: number | null, threshold: number | null): boolean {
  return threshold != null && available != null && available < threshold;
}

// Atomik 6 soatlik qulf (pastdagi izoh) — past qoldiq VA limit tugashi
// xabarlari BITTA belgini (low_balance_notified_at) ishlatadi: ikkalasi bir
// hodisa (limit tugayapti), takroriy xabar bosmasin.
async function claimLowBalanceNotice(admin: SupabaseClient, id: string): Promise<"claimed" | "throttled" | "error"> {
  const nowIso = new Date().toISOString();
  const cutoffIso = new Date(Date.now() - LOW_BALANCE_NOTIFY_COOLDOWN_MS).toISOString();
  const { data, error } = await admin
    .from("cashdesks")
    .update({ low_balance_notified_at: nowIso })
    .eq("id", id)
    .or(`low_balance_notified_at.is.null,low_balance_notified_at.lt.${cutoffIso}`)
    .select("id");
  if (error) return "error";
  return data && data.length > 0 ? "claimed" : "throttled";
}

// Depozit 102301 bilan rad etilganda — darhol xabar (cooldown ichida takrorlanmaydi).
export async function handleLimitExceededAlert(
  admin: SupabaseClient,
  input: { id: string; name: string; available: number | null }
): Promise<LowBalanceOutcome> {
  try {
    const claim = await claimLowBalanceNotice(admin, input.id);
    if (claim !== "claimed") return claim;
    await notifyLimitExceeded(input.id, input.name, input.available);
    return "notified";
  } catch {
    return "error";
  }
}

// Natija: "notified" — shu chaqiruv xabar yubordi; "throttled" — boshqa
// chaqiruv yoki cooldown; "reset" — balans tiklandi, belgi tozalandi;
// "none" — hech narsa qilinmadi; "error" — DB xatosi (xabar ketmadi).
export type LowBalanceOutcome = "notified" | "throttled" | "reset" | "none" | "error";

export async function handleLowBalanceAlert(
  admin: SupabaseClient,
  input: LowBalanceInput
): Promise<LowBalanceOutcome> {
  try {
    if (isLowBalance(input.available, input.threshold)) {
      const claim = await claimLowBalanceNotice(admin, input.id);
      if (claim !== "claimed") return claim;
      await notifyLowBalance(input.id, input.name, input.available, input.threshold as number);
      return "notified";
    }

    // limit noma'lum yoki chegara qo'yilmagan — belgiga tegmaymiz (aks holda
    // chegarasiz kassada har soatlik cron belgini tozalab, 102301 limit
    // xabarining 6 soatlik cooldown'ini buzardi).
    if (input.available == null || input.threshold == null) return "none";

    // Balans tiklandi -> keyingi tushishda yana xabar berish uchun tozalanadi.
    const { data, error } = await admin
      .from("cashdesks")
      .update({ low_balance_notified_at: null })
      .eq("id", input.id)
      .not("low_balance_notified_at", "is", null)
      .select("id");
    if (error) return "error";
    return data && data.length > 0 ? "reset" : "none";
  } catch {
    return "error";
  }
}
