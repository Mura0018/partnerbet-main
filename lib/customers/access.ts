// =========================================================
// /admin/customers — amal -> ruxsat xaritasi (TOZA, import yo'q; offline
// test: lib/verification/verify.check.ts).
//
//  KO'RISH (ro'yxat, qidiruv, filtrlar, batafsil oyna, tarix):
//      customers.manage  YOKI  customers.verify
//  NAZORAT (ismni sabab bilan tahrirlash, izoh, pul amallarini yopish/ochish,
//  0091 ism nomuvofiqligini tasdiqlash — name-mismatch):
//      customers.manage  YOKI  customers.verify   (0109)
//  TASDIQLASH bo'limi (arizalar, skrinshot, qaror):
//      customers.verify  (alohida marshrutlar — lib/verification/admin.ts)
//  O'ZGARTIRUVCHI amallar (umumiy tahrirlash, yashirish/bloklash, o'chirish,
//  eksport, egalikni o'zgartirish):
//      FAQAT customers.manage — customers.verify bularni HECH QACHON ochmaydi.
//  QARORLAR JURNALI (operatorlar qarorini nazorat qilish vositasi):
//      FAQAT customers.manage (admin, super_admin) — operator (customers.verify)
//      jurnalni o'qimaydi.
// =========================================================

export type CustomerAction =
  | "view"
  | "edit_name"
  | "note"
  | "money_block"
  | "name_override"
  | "edit"
  | "hide"
  | "delete"
  | "export"
  | "change_owner"
  | "decisions_journal";

export type CustomerPerms = { manage: boolean; verify: boolean };

const MANAGE_OR_VERIFY: CustomerAction[] = ["view", "edit_name", "note", "money_block", "name_override"];

export function canCustomerAction(action: CustomerAction, p: CustomerPerms): boolean {
  if (MANAGE_OR_VERIFY.includes(action)) return p.manage || p.verify;
  return p.manage;
}
