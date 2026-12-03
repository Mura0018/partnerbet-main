// =========================================================
// Pul amallari to'sig'i — TOZA qaror funksiyasi (import yo'q, offline
// test: gate.check.ts, `npm run test:gate`).
//
// Pul amali YOPIQ, agar:
//   - xodim qo'lda yopgan bo'lsa (money_blocked = true, 0109)  -> "money_blocked"
//   - YOKI verification_status != 'approved' (0108)             -> "verification"
// Qo'lda blok ustun turadi (tasdiqlangan mijoz ham yopiladi). Mijozga ikki
// holat uchun boshqa-boshqa xabar ko'rsatiladi.
//
// 0108 qo'yilmagan bo'lsa (ready=false) to'siq qo'llanmaydi — eski
// xatti-harakat (migratsiyasiz deploy hamma pul amallarini to'xtatmasin).
// =========================================================

export type GateInput = { ready: false } | { ready: true; status: string; moneyBlocked?: boolean };

export type GateDecision =
  | { allowed: true }
  | { allowed: false; reason: "money_blocked" }
  | { allowed: false; reason: "verification"; status: string };

export function moneyGate(input: GateInput): GateDecision {
  if (!input.ready) return { allowed: true };
  if (input.moneyBlocked === true) return { allowed: false, reason: "money_blocked" };
  if (input.status === "approved") return { allowed: true };
  return { allowed: false, reason: "verification", status: input.status };
}
