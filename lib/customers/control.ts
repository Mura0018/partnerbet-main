// =========================================================
// Mijozlar nazorati — TOZA validatsiya (import yo'q; offline test:
// lib/verification/verify.check.ts, `npm run test:verify`).
// =========================================================

export const REASON_MIN = 10;
export const NOTE_MAX = 1000;
export const NAME_MAX = 150;

export type ValidationError = { status: 400; error: string };

// Operator ismni tahrirlaydi: yangi ism (>= 2 so'z, <= 150) + sabab (>= 10).
export function validateNameChange(fullName: unknown, reason: unknown): { ok: true; fullName: string; reason: string } | { ok: false; e: ValidationError } {
  const name = typeof fullName === "string" ? fullName.trim().replace(/\s+/g, " ") : "";
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < REASON_MIN) return { ok: false, e: { status: 400, error: "reason_required" } };
  if (!name || name.length > NAME_MAX || name.split(" ").filter(Boolean).length < 2) return { ok: false, e: { status: 400, error: "invalid_name" } };
  return { ok: true, fullName: name, reason: why.slice(0, 1000) };
}

// Mijoz o'zi ismini tuzatadi (sababsiz) — faqat unverified/rejected holatda.
export function validateCustomerName(fullName: unknown): string | null {
  const name = typeof fullName === "string" ? fullName.trim().replace(/\s+/g, " ") : "";
  if (!name || name.length > NAME_MAX || name.split(" ").filter(Boolean).length < 2) return null;
  return name;
}

export function canCustomerEditOwnName(status: string): boolean {
  return status === "unverified" || status === "rejected";
}

export function validateBlockReason(reason: unknown): { ok: true; reason: string } | { ok: false; e: ValidationError } {
  const why = typeof reason === "string" ? reason.trim() : "";
  if (why.length < REASON_MIN) return { ok: false, e: { status: 400, error: "reason_required" } };
  return { ok: true, reason: why.slice(0, 1000) };
}

export function validateNote(text: unknown): { ok: true; text: string } | { ok: false; e: ValidationError } {
  const t = typeof text === "string" ? text.trim() : "";
  if (!t) return { ok: false, e: { status: 400, error: "empty_note" } };
  if (t.length > NOTE_MAX) return { ok: false, e: { status: 400, error: "note_too_long" } };
  return { ok: true, text: t };
}

// Tasdiqlash toifasi: ism ANIQ mos kelgandagina (name_match === true) 'self'
// ochiq; mos emas yoki noma'lum bo'lsa — faqat 'name_fixed' / 'other_person'.
export type ApproveCategory = "self" | "name_fixed" | "other_person";
export function allowedCategories(nameMatch: boolean | null): ApproveCategory[] {
  return nameMatch === true ? ["self", "name_fixed", "other_person"] : ["name_fixed", "other_person"];
}
