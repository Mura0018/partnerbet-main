// =====================================================================
//  TASDIQLASH — OFFLINE TESTLAR (`npm run test:verify`, prebuild).
//   1) qaror mantig'i (decide.check.ts)
//   2) /admin/customers amal -> ruxsat xaritasi: faqat customers.verify bor
//      xodim o'zgartiruvchi amallarda 403 oladi
// =====================================================================
import * as assert from "node:assert/strict";
import { runDecideChecks } from "./decide.check";
import { canCustomerAction, type CustomerAction } from "../customers/access";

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
  check("ruxsatsiz -> hech narsa", () => {
    assert.equal(canCustomerAction("view", NONE), false);
    for (const a of MUTATIONS) assert.equal(canCustomerAction(a, NONE), false);
  });
  return n;
}

(async () => {
  try {
    const a = await runDecideChecks();
    const b = runAccessChecks();
    console.log(`[verify-check] Tasdiqlash: OK (qaror ${a} ta, ruxsat ${b} ta holat)`);
  } catch (e) {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  }
})();
