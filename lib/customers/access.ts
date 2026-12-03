// =========================================================
// /admin/customers — amal -> ruxsat xaritasi (TOZA, import yo'q; offline
// test: lib/verification/verify.check.ts).
//
//  KO'RISH (ro'yxat, qidiruv, filtrlar, batafsil oyna):
//      customers.manage  YOKI  customers.verify
//  TASDIQLASH bo'limi (arizalar, skrinshot, qaror):
//      customers.verify  (alohida marshrutlar — lib/verification/admin.ts)
//  O'ZGARTIRUVCHI amallar (tahrirlash, yashirish/bloklash, o'chirish,
//  eksport, egalikni o'zgartirish):
//      FAQAT customers.manage — customers.verify bularni HECH QACHON ochmaydi.
// =========================================================

export type CustomerAction = "view" | "edit" | "hide" | "delete" | "export" | "change_owner";

export type CustomerPerms = { manage: boolean; verify: boolean };

export function canCustomerAction(action: CustomerAction, p: CustomerPerms): boolean {
  if (action === "view") return p.manage || p.verify;
  return p.manage;
}
