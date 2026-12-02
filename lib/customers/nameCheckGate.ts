import { createAdminClient } from "@/lib/supabaseAdmin";
import { matchCustomerName } from "@/lib/customers/nameMatch";

export type NameCheckResult =
  | { allowed: true; flagged?: boolean }
  | { allowed: false; reason: "full_name_required" };

// W1.4 — buyurtma yaratishdan OLDIN chaqiriladi (playerName cashdesk'dan
// olingandan keyin). Operator override qo'yilgan mijoz uchun tekshiruv
// butunlay o'tkazib yuboriladi.
//
// MUHIM (mahsulot qoidasi): ism mos kelmasligi buyurtmani RAD ETMAYDI.
// Mijoz boshqa odamning (do'sti, qarindoshi) hisobini to'ldirishi oddiy va
// ruxsat etilgan holat. Nomuvofiqlik faqat BELGI qo'yadi — name_mismatch_flags
// (0091) ga yoziladi, /admin/customers da "Ism nomuvofiq" nishoni chiqadi,
// operator kartasida ikkala ism yonma-yon ko'rinadi. Qaror operatorniki.
export async function checkCustomerNameMatch(
  customerId: string,
  fullName: string | null,
  playerName: string | null,
  platform: string,
  accountId: string
): Promise<NameCheckResult> {
  const admin = createAdminClient();

  const { data: cust } = await admin
    .from("customers")
    .select("name_override_by")
    .eq("id", customerId)
    .maybeSingle();
  if ((cust as any)?.name_override_by) return { allowed: true };

  const result = matchCustomerName(fullName, playerName);

  if (result === "no_reference") {
    // full_name bo'sh -> mijozdan bir marta so'raladi (eski mijozlar
    // bloklanmasin — playerName bo'sh bo'lsa solishtirish umuman
    // mumkin emas, bu holatda ham tekshiruv o'tkazib yuboriladi).
    if (!fullName || !fullName.trim()) return { allowed: false, reason: "full_name_required" };
    return { allowed: true };
  }

  if (result === "mismatched") {
    // Belgi best-effort: xato bo'lsa ham buyurtma yaratilaveradi. Shu mijoz +
    // hisob uchun kutilayotgan belgi allaqachon bo'lsa, takror yozilmaydi
    // (har buyurtmada ro'yxat to'lib ketmasin).
    try {
      const { data: existing } = await admin
        .from("name_mismatch_flags")
        .select("id")
        .eq("customer_id", customerId)
        .eq("account_id", accountId)
        .eq("status", "pending")
        .limit(1);
      if (!existing || existing.length === 0) {
        const { error } = await admin.from("name_mismatch_flags").insert({
          customer_id: customerId,
          registered_name: fullName ?? "",
          player_name: playerName ?? "",
          platform,
          account_id: accountId,
        });
        if (error) console.warn("[nameCheck] belgi yozilmadi:", error.code, error.message);
      }
    } catch {
      /* belgi best-effort — buyurtma baribir yaratiladi */
    }
    return { allowed: true, flagged: true };
  }

  return { allowed: true };
}
