import type { SupabaseClient } from "@supabase/supabase-js";

// =========================================================
// Mijoz profilini tasdiqlash — server yordamchilari (0108).
//
// MAXFIYLIK: skrinshot yo'li, nomi va mazmuni HECH QACHON log qilinmaydi;
// signed URL ham log qilinmaydi. Log'ga faqat xato KODI tushadi.
// =========================================================

export const VERIFICATION_BUCKET = "customer-verification";
export const VERIFICATION_MAX_BYTES = 5 * 1024 * 1024;
export const VERIFICATION_DAILY_LIMIT = 5;
export const VERIFICATION_SIGNED_URL_TTL = 60; // soniya

export type VerificationStatus = "unverified" | "pending" | "approved" | "rejected";

// MIME sarlavhasiga ishonilmaydi — fayl boshidagi magic bytes tekshiriladi.
export function detectImageType(buf: Uint8Array): { mime: string; ext: string } | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { mime: "image/jpeg", ext: "jpg" };
  }
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buf.length >= 8 && png.every((b, i) => buf[i] === b)) {
    return { mime: "image/png", ext: "png" };
  }
  // RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
    buf[8] === 0x57 && buf[9] === 0x45 && buf[10] === 0x42 && buf[11] === 0x50
  ) {
    return { mime: "image/webp", ext: "webp" };
  }
  return null;
}

export function verificationPath(customerId: string, requestId: string, which: "account" | "history", ext: string): string {
  return `verification/${customerId}/${requestId}/${which}.${ext}`;
}

// Mijozning tasdiqlash holati. 0108 qo'yilmagan bo'lsa (ustun yo'q, 42703)
// -> { ready: false }: chaqiruvchi to'siqni qo'llamaydi (eski xatti-harakat),
// ariza qabul qilinmaydi.
export async function readVerificationStatus(
  admin: SupabaseClient,
  customerId: string
): Promise<{ ready: true; status: VerificationStatus } | { ready: false }> {
  const { data, error } = await admin.from("customers").select("verification_status").eq("id", customerId).maybeSingle();
  if (error) {
    console.error("[verification] holat o'qilmadi:", error.code);
    return { ready: false };
  }
  const st = (data as { verification_status?: string } | null)?.verification_status;
  const valid: VerificationStatus[] = ["unverified", "pending", "approved", "rejected"];
  return { ready: true, status: valid.includes(st as VerificationStatus) ? (st as VerificationStatus) : "unverified" };
}
