// =========================================================
// Tasdiqlash arizasi bo'yicha qaror — TOZA mantiq (import yo'q). Supabase
// chaqiruvlari `deps` orqali beriladi (decide/route.ts), offline test esa
// soxta deps bilan ishlaydi (decide.check.ts, `npm run test:verify`).
//
// Qoida: ariza holati va mijoz holati HECH QACHON ajralib qolmaydi.
//  1) ariza ATOMAR olinadi (faqat status='pending')
//  2) customers yangilanishi yiqilsa — ariza ORQAGA qaytariladi
//     (shartli: faqat hali shu qaror holatida bo'lsa) va 500 save_failed.
//     Aks holda ariza "hal qilingan", mijoz esa bloklangan qolardi va
//     qayta urinish 409 already_decided berardi — chiqib bo'lmas holat.
//  3) qaytarish ham yiqilsa — 500 (log chaqiruvchida); ok:true HECH QACHON.
// =========================================================

export type Decision = "approved" | "rejected";
export type ApproveCategory = "self" | "name_fixed" | "other_person";

export type ClaimedRow = { id: string; customer_id: string; player_id: string; api_name: string | null; api_currency_id: string | null };

export type DecideDeps = {
  // status='pending' bo'lsa qaror yoziladi; qator qaytsa claimed.
  claim: () => Promise<{ kind: "claimed"; row: ClaimedRow } | { kind: "already_decided" } | { kind: "error" }>;
  updateCustomer: (row: ClaimedRow) => Promise<boolean>;
  // Faqat ariza hali shu qaror holatida bo'lsa pending'ga qaytaradi.
  revert: () => Promise<boolean>;
  afterApproved: (row: ClaimedRow) => Promise<void>;
  // customer_events (0109) — best-effort, qaror saqlangandan KEYIN.
  recordEvent: (row: ClaimedRow) => Promise<void>;
  notify: (row: ClaimedRow) => Promise<void>;
  log: (msg: string) => void;
};

export type DecideResult = { status: number; body: Record<string, unknown> };

// Tasdiqlashda toifa MAJBURIY (0109). Ism ANIQ mos kelgandagina
// (nameMatch === true) 'self' ochiq; aks holda faqat name_fixed/other_person.
export function validateDecision(
  decision: unknown,
  reason: string,
  category?: unknown,
  nameMatch?: boolean | null
): { ok: true; decision: Decision; category: ApproveCategory | null } | { ok: false; result: DecideResult } {
  if (decision !== "approved" && decision !== "rejected") return { ok: false, result: { status: 400, body: { error: "invalid_request" } } };
  if (decision === "rejected") {
    if (reason.trim().length < 10) return { ok: false, result: { status: 400, body: { error: "reason_required" } } };
    return { ok: true, decision, category: null };
  }
  const allowed: ApproveCategory[] = nameMatch === true ? ["self", "name_fixed", "other_person"] : ["name_fixed", "other_person"];
  if (typeof category !== "string" || !["self", "name_fixed", "other_person"].includes(category)) {
    return { ok: false, result: { status: 400, body: { error: "category_required" } } };
  }
  if (!allowed.includes(category as ApproveCategory)) return { ok: false, result: { status: 400, body: { error: "category_not_allowed" } } };
  return { ok: true, decision, category: category as ApproveCategory };
}

export async function runDecision(decision: Decision, deps: DecideDeps): Promise<DecideResult> {
  const claim = await deps.claim();
  if (claim.kind === "already_decided") return { status: 409, body: { error: "already_decided" } };
  if (claim.kind === "error") return { status: 500, body: { error: "save_failed" } };

  const row = claim.row;
  const customerOk = await deps.updateCustomer(row);
  if (!customerOk) {
    const reverted = await deps.revert();
    deps.log(reverted ? "mijoz holati yangilanmadi — ariza pending'ga qaytarildi" : "mijoz holati yangilanmadi VA ariza qaytarilmadi — qo'lda tekshirish kerak");
    return { status: 500, body: { error: "save_failed" } };
  }

  if (decision === "approved") {
    try { await deps.afterApproved(row); } catch { deps.log("hisob bosqichi yiqildi"); }
  }
  try { await deps.recordEvent(row); } catch { deps.log("tarix yozuvi yiqildi"); }
  try { await deps.notify(row); } catch { /* xabar best-effort, qaror saqlangan */ }

  return { status: 200, body: { ok: true, status: decision } };
}
