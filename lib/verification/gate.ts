// =========================================================
// Pul amallari to'sig'i — TOZA qaror funksiyasi (import yo'q, offline
// test: gate.check.ts, `npm run test:gate`).
//
// Faqat 'approved' mijoz to'ldirish/yechish buyurtmasi yarata oladi.
// 0108 qo'yilmagan bo'lsa (ready=false) to'siq qo'llanmaydi — eski
// xatti-harakat (migratsiyasiz deploy hamma pul amallarini to'xtatib
// qo'ymasin).
// =========================================================

export type GateInput = { ready: false } | { ready: true; status: string };

export type GateDecision = { allowed: true } | { allowed: false; status: string };

export function moneyGate(input: GateInput): GateDecision {
  if (!input.ready) return { allowed: true };
  if (input.status === "approved") return { allowed: true };
  return { allowed: false, status: input.status };
}
