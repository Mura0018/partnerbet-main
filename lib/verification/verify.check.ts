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
import { findHashDuplicates, summarizeViews, shapeChatCard, type ChatCardFull } from "./signals";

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
  check("name-mismatch (0091 override) -> manage YOKI verify; faqat telegram_orders.manage (customers.* siz) 403", () => {
    assert.equal(canCustomerAction("name_override", VERIFY_ONLY), true);
    assert.equal(canCustomerAction("name_override", MANAGE), true);
    // telegram_orders.manage customers.* xaritasida hisobga olinmaydi -> {manage:false, verify:false}
    const ORDERS_ONLY = { manage: false, verify: false };
    assert.equal(canCustomerAction("name_override", ORDERS_ONLY), false);
  });
  check("qarorlar jurnali -> FAQAT customers.manage; operator (verify) 403", () => {
    assert.equal(canCustomerAction("decisions_journal", VERIFY_ONLY), false);
    assert.equal(canCustomerAction("decisions_journal", MANAGE), true);
    assert.equal(canCustomerAction("decisions_journal", NONE), false);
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

function runSignalChecks(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try { fn(); n++; } catch (e) { console.error(`[verify-check] YIQILDI: ${name}`); throw e; }
  };
  const cur = { id: "r1", customerId: "c1", accountSha: "aaa", historySha: "hhh" };
  check("bir xil xesh boshqa mijozda -> ogohlantirish", () => {
    const d = findHashDuplicates(cur, [{ id: "r2", customerId: "c2", customerName: "Vali", submittedAt: "2026-12-01", accountSha: "aaa", historySha: "zzz" }]);
    assert.equal(d.length, 1);
    assert.deepEqual(d[0], { which: "account", requestId: "r2", customerId: "c2", customerName: "Vali", submittedAt: "2026-12-01" });
  });
  check("har xil xesh -> ogohlantirish yo'q", () => {
    assert.equal(findHashDuplicates(cur, [{ id: "r2", customerId: "c2", accountSha: "bbb", historySha: "ccc" }]).length, 0);
  });
  check("fayl boshqa maydonga yuklangan bo'lsa ham ushlanadi", () => {
    assert.equal(findHashDuplicates(cur, [{ id: "r3", customerId: "c3", accountSha: "hhh", historySha: null }]).length, 1);
  });
  check("o'sha mijozning o'z eski arizasi va null xesh -> ogohlantirish yo'q", () => {
    assert.equal(findHashDuplicates(cur, [{ id: "r0", customerId: "c1", accountSha: "aaa", historySha: "hhh" }]).length, 0);
    assert.equal(findHashDuplicates({ ...cur, accountSha: null, historySha: null }, [{ id: "r2", customerId: "c2", accountSha: null, historySha: null }]).length, 0);
  });
  check("ko'rishlar: oxirgi 5 ta + yana N", () => {
    const v = Array.from({ length: 7 }, (_, i) => ({ viewedAt: `2026-12-01T10:0${i}:00Z`, who: `x${i}` }));
    const s = summarizeViews(v);
    assert.equal(s.shown.length, 5);
    assert.equal(s.extra, 2);
    assert.equal(s.shown[0].who, "x6");
  });
  const full: ChatCardFull = {
    customerId: "c1", name: "Ali Valiyev", orderCount: 4, totalVolume: 500000,
    lastOrder: { at: "2026-12-01", status: "completed" }, registeredAt: "2026-11-01",
    verificationStatus: "approved", nameMismatch: true,
    moneyBlock: { blocked: true, reason: "Ichki sabab", at: "2026-12-02", by: "Rahbar" },
  };
  check("ruxsatsiz operator chat kartasida blok sababini va boshqasini olmaydi", () => {
    const c = shapeChatCard(full, false) as Record<string, unknown>;
    assert.deepEqual(c, { customerId: "c1", name: "Ali Valiyev", orderCount: 4, canControl: false });
    assert.equal("moneyBlock" in c, false);
    assert.equal(JSON.stringify(c).includes("Ichki sabab"), false);
  });
  check("ruxsatli xodim to'liq kartani oladi", () => {
    const c = shapeChatCard(full, true);
    assert.equal(c.canControl, true);
    if (c.canControl) assert.equal(c.moneyBlock?.reason, "Ichki sabab");
  });
  return n;
}

(async () => {
  try {
    const a = await runDecideChecks();
    const b = runAccessChecks();
    const c = runControlChecks();
    const s = runSignalChecks();
    console.log(`[verify-check] Tasdiqlash: OK (qaror ${a} ta, ruxsat ${b} ta, nazorat ${c} ta, belgilar ${s} ta holat)`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
})();
