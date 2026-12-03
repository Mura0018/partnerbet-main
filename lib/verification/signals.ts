// =========================================================
// Tasdiqlash nazorat belgilari — TOZA mantiq (import yo'q; offline test:
// verify.check.ts, `npm run test:verify`).
// =========================================================

// ---- 4.2 Takrorlangan skrinshot (sha256, 0110) ----
// CHEKLOV: faqat AYNAN bir xil faylni ushlaydi (qayta siqish/kesish xeshni
// o'zgartiradi). null xesh (eski ariza yoki 0110 yo'q) e'tiborga olinmaydi.
// Fayl ikkinchi arizada boshqa maydonga yuklangan bo'lsa ham ushlanadi
// (shaxsiy ma'lumotlar skrini <-> tarix skrini).
export type HashRow = {
  id: string;
  customerId: string;
  customerName?: string | null;
  submittedAt?: string;
  accountSha: string | null;
  historySha: string | null;
};
export type HashDuplicate = { which: "account" | "history"; requestId: string; customerId: string; customerName: string | null; submittedAt: string | null };

export function findHashDuplicates(current: HashRow, others: HashRow[]): HashDuplicate[] {
  const out: HashDuplicate[] = [];
  const mine: { which: "account" | "history"; sha: string }[] = [];
  if (current.accountSha) mine.push({ which: "account", sha: current.accountSha });
  if (current.historySha) mine.push({ which: "history", sha: current.historySha });
  if (mine.length === 0) return out;
  for (const o of others) {
    if (o.id === current.id || o.customerId === current.customerId) continue; // faqat BOSHQA mijoz
    for (const m of mine) {
      if ((o.accountSha && o.accountSha === m.sha) || (o.historySha && o.historySha === m.sha)) {
        out.push({ which: m.which, requestId: o.id, customerId: o.customerId, customerName: o.customerName ?? null, submittedAt: o.submittedAt ?? null });
      }
    }
  }
  return out;
}

// ---- 4.3 Arizani kim ko'rgani: oxirgi 5 ta + "yana N" ----
export function summarizeViews<T extends { viewedAt: string }>(views: T[], max = 5): { shown: T[]; extra: number } {
  const sorted = [...views].sort((a, b) => (a.viewedAt < b.viewedAt ? 1 : a.viewedAt > b.viewedAt ? -1 : 0));
  return { shown: sorted.slice(0, max), extra: Math.max(0, sorted.length - max) };
}

// ---- 5. Support chatdagi mijoz kartasi ----
// customers.verify / customers.manage YO'Q operator faqat ism va buyurtmalar
// sonini oladi — blok SABABI, kim/qachon, tasdiq holati va tugmalar YO'Q.
export type ChatCardFull = {
  customerId: string;
  name: string | null;
  orderCount: number;
  totalVolume: number;
  lastOrder: { at: string; status: string } | null;
  registeredAt: string | null;
  verificationStatus: string | null;
  nameMismatch: boolean;
  moneyBlock: { blocked: boolean; reason: string | null; at: string | null; by: string | null } | null;
};
export type ChatCardLimited = { customerId: string; name: string | null; orderCount: number; canControl: false };
export type ChatCard = (ChatCardFull & { canControl: true }) | ChatCardLimited;

export function shapeChatCard(full: ChatCardFull, canControl: boolean): ChatCard {
  if (!canControl) return { customerId: full.customerId, name: full.name, orderCount: full.orderCount, canControl: false };
  return { ...full, canControl: true };
}
