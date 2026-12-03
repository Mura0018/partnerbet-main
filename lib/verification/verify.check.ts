// =====================================================================
//  TASDIQLASH — OFFLINE TESTLAR (`npm run test:verify`, prebuild).
//   1) qaror mantig'i (decide.check.ts)
//   2) /admin/customers amal -> ruxsat xaritasi: faqat customers.verify bor
//      xodim o'zgartiruvchi amallarda 403 oladi
// =====================================================================
import * as assert from "node:assert/strict";
import { runDecideChecks } from "./decide.check";
import { canCustomerAction, type CustomerAction } from "../customers/access";
import { validateNameChange, validateBlockReason, validateNote, validateCustomerName, canCustomerEditOwnName, allowedCategories } from "../customers/control";

function runAccessChecks(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try { fn(); n++; } catch (e) { console.error(`[verify-check] YIQILDI: ${name}`); throw e; }
  };
  const VERIFY_ONLY = { manage: false, verify: true };
  const MANAGE = { manage: true, verify: false };
  const NONE = { manage: false, verify: false };
  const MUTATIONS: CustomerAction[] = ["edit", "hide", "delete", "export", "change_owner"];

  check("faqat customers.verify -> ko'rish ruxsat", () => {
    assert.equal(canCustomerAction("view", VERIFY_ONLY), true);
  });
  check("faqat customers.verify -> tahrir/yashirish/o'chirish/eksport/egalik 403", () => {
    for (const a of MUTATIONS) assert.equal(canCustomerAction(a, VERIFY_ONLY), false, `${a} ochiq qoldi`);
  });
  check("customers.manage -> hammasi ruxsat", () => {
    assert.equal(canCustomerAction("view", MANAGE), true);
    for (const a of MUTATIONS) assert.equal(canCustomerAction(a, MANAGE), true);
  });
  check("nazorat (ism/izoh/blok) -> manage YOKI verify; ruxsatsiz 403", () => {
    for (const a of ["edit_name", "note", "money_block"] as CustomerAction[]) {
      assert.equal(canCustomerAction(a, VERIFY_ONLY), true, `${a} verify'ga yopiq`);
      assert.equal(canCustomerAction(a, MANAGE), true);
      assert.equal(canCustomerAction(a, NONE), false, `${a} ruxsatsizga ochiq`);
    }
  });
  check("ruxsatsiz -> hech narsa", () => {
    assert.equal(canCustomerAction("view", NONE), false);
    for (const a of MUTATIONS) assert.equal(canCustomerAction(a, NONE), false);
  });
  return n;
}

function runControlChecks(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try { fn(); n++; } catch (e) { console.error(`[verify-check] YIQILDI: ${name}`); throw e; }
  };
  check("ism tahrirlashda sabab yo'q -> 400 reason_required", () => {
    const r1 = validateNameChange("Ali Valiyev", "");
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.deepEqual(r1.e, { status: 400, error: "reason_required" });
    const r2 = validateNameChange("Ali Valiyev", "qisqa");
    assert.equal(r2.ok, false);
    const r3 = validateNameChange("Ali Valiyev", undefined);
    assert.equal(r3.ok, false);
  });
  check("ism tahrirlash: noto'g'ri ism -> 400 invalid_name; to'g'ri -> ok", () => {
    const bad = validateNameChange("Ali", "Pasport bo'yicha tuzatildi");
    assert.equal(bad.ok, false);
    if (!bad.ok) assert.equal(bad.e.error, "invalid_name");
    const good = validateNameChange("  Ali   Valiyev ", "Pasport bo'yicha tuzatildi");
    assert.equal(good.ok, true);
    if (good.ok) assert.equal(good.fullName, "Ali Valiyev");
  });
  check("blok sababi >= 10, izoh 1..1000", () => {
    assert.equal(validateBlockReason("qisqa").ok, false);
    assert.equal(validateBlockReason("Shubhali faollik aniqlandi").ok, true);
    assert.equal(validateNote("").ok, false);
    assert.equal(validateNote("x".repeat(1001)).ok, false);
    assert.equal(validateNote("Mijoz qo'ng'iroqda tasdiqladi").ok, true);
  });
  check("mijoz o'z ismini faqat unverified/rejected da tuzatadi", () => {
    assert.equal(canCustomerEditOwnName("unverified"), true);
    assert.equal(canCustomerEditOwnName("rejected"), true);
    assert.equal(canCustomerEditOwnName("approved"), false);
    assert.equal(canCustomerEditOwnName("pending"), false);
    assert.equal(validateCustomerName("Ali"), null);
    assert.equal(validateCustomerName("Ali Valiyev"), "Ali Valiyev");
  });
  check("toifalar: ism mos emas -> 'self' yo'q", () => {
    assert.deepEqual(allowedCategories(false), ["name_fixed", "other_person"]);
    assert.deepEqual(allowedCategories(null), ["name_fixed", "other_person"]);
    assert.deepEqual(allowedCategories(true), ["self", "name_fixed", "other_person"]);
  });
  return n;
}

(async () => {
  try {
    const a = await runDecideChecks();
    const b = runAccessChecks();
    const c = runControlChecks();
    console.log(`[verify-check] Tasdiqlash: OK (qaror ${a} ta, ruxsat ${b} ta, nazorat ${c} ta holat)`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
})();
