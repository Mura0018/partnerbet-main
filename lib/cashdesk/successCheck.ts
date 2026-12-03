// =====================================================================
//  KASSA API JAVOBI — "Success" TEKSHIRUVI (yagona manba).
//
//  1xBet CashdeskBotAPI xatoni ham HTTP 200 bilan qaytaradi; haqiqiy natija
//  javob ichidagi "Success" maydonida (PascalCase). Avval call() faqat
//  kichik harfli `success` ni tekshirardi — shuning uchun
//    {"Success": false, "Message": "Превышен лимит пополнения…", "MessageId": 102301}
//  muvaffaqiyat deb qabul qilinib, depozit 'success'/'completed' bo'lib
//  ketgan (pul o'yinchiga tushmagan).
//
//  Bu fayl TOZA (hech qanday import yo'q) — offline test
//  (successCheck.check.ts, `npm run test:success`) uni to'g'ridan-to'g'ri
//  kompilyatsiya qiladi. Imzo mantig'iga aloqasi yo'q.
//
//  Qoidalar:
//   money (Deposit/Add, Deposit/Payout) — FAQAT Success === true (boolean)
//     muvaffaqiyat. Success bor, lekin true emas (false, "false", 0, …) ->
//     "rejected" (API aniq rad etdi, pul harakat qilmagan). Success umuman
//     yo'q -> "ambiguous" (natija noma'lum — pul harakat qilgan bo'lishi
//     mumkin, chaqiruvchi 'pending'da qoldiradi, avtomatik qayta urinmaydi).
//   read (Balance, Users) — bu javoblarda Success maydoni bo'lmasligi
//     mumkin (jonli Balance javobi {Balance, Limit}). Success BOR va true
//     emas -> "rejected"; yo'q -> o'tadi (ma'lumot maydonlarini chaqiruvchi
//     tekshiradi).
// =====================================================================

export type CashdeskCallKind = "money" | "read";

export type SuccessVerdict =
  | { outcome: "success" }
  | { outcome: "rejected"; message: string | null; messageId: number | null }
  | { outcome: "ambiguous" };

function pick(d: Record<string, unknown>, pascal: string, camel: string): unknown {
  if (Object.prototype.hasOwnProperty.call(d, pascal)) return d[pascal];
  if (Object.prototype.hasOwnProperty.call(d, camel)) return d[camel];
  return undefined;
}

export function extractRejection(data: unknown): { message: string | null; messageId: number | null } {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const rawMsg = pick(d, "Message", "message");
  const rawId = pick(d, "MessageId", "messageId");
  const message = typeof rawMsg === "string" && rawMsg.trim() ? rawMsg.trim() : null;
  const idNum = rawId == null || rawId === "" ? NaN : Number(rawId);
  return { message, messageId: Number.isFinite(idNum) ? idNum : null };
}

export function classifyCashdeskResponse(data: unknown, kind: CashdeskCallKind): SuccessVerdict {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return kind === "money" ? { outcome: "ambiguous" } : { outcome: "rejected", message: null, messageId: null };
  }
  const d = data as Record<string, unknown>;
  const flag = pick(d, "Success", "success");

  if (flag === undefined) {
    return kind === "money" ? { outcome: "ambiguous" } : { outcome: "success" };
  }
  if (flag === true) return { outcome: "success" };
  return { outcome: "rejected", ...extractRejection(d) };
}

// 102301 — "Превышен лимит пополнения, можно внести на депозит не более X".
// Kassaning mavjud limiti tugagan. Matndan mavjud summa (X) olinadi.
export const LIMIT_EXCEEDED_MESSAGE_ID = 102301;

export function parseAvailableFromLimitMessage(message: string | null): number | null {
  if (!message) return null;
  const m = message.match(/(\d[\d\s]*(?:[.,]\d+)?)\s*$/) ?? message.match(/не более\s+(\d[\d\s]*(?:[.,]\d+)?)/i);
  if (!m) return null;
  const n = Number(m[1].replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : null;
}
