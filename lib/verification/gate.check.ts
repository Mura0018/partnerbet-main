// =====================================================================
//  PUL AMALLARI TO'SIG'I — OFFLINE TEST (`npm run test:gate`, prebuild).
//  Tasdiqlanmagan YOKI qo'lda yopilgan mijoz to'ldirish/yechish buyurtmasi
//  yarata olmasligi kerak.
// =====================================================================
import * as assert from "node:assert/strict";
import { moneyGate } from "./gate";

function run(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try { fn(); n++; } catch (e) { console.error(`[gate-check] YIQILDI: ${name}`); throw e; }
  };

  check("unverified -> to'siladi (403)", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "unverified" }), { allowed: false, reason: "verification", status: "unverified" });
  });
  check("pending -> to'siladi", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "pending" }), { allowed: false, reason: "verification", status: "pending" });
  });
  check("rejected -> to'siladi", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "rejected" }), { allowed: false, reason: "verification", status: "rejected" });
  });
  check("noma'lum holat -> to'siladi", () => {
    assert.equal(moneyGate({ ready: true, status: "boshqa" }).allowed, false);
  });
  check("approved -> ruxsat", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "approved" }), { allowed: true });
    assert.deepEqual(moneyGate({ ready: true, status: "approved", moneyBlocked: false }), { allowed: true });
  });
  check("approved + money_blocked -> to'siladi (qo'lda blok ustun)", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "approved", moneyBlocked: true }), { allowed: false, reason: "money_blocked" });
  });
  check("unverified + money_blocked -> 'money_blocked' sababi (alohida xabar)", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "unverified", moneyBlocked: true }), { allowed: false, reason: "money_blocked" });
  });
  check("0108 qo'yilmagan (ready=false) -> ruxsat (eski xatti-harakat)", () => {
    assert.deepEqual(moneyGate({ ready: false }), { allowed: true });
  });
  return n;
}

try {
  const n = run();
  console.log(`[gate-check] Pul amallari to'sig'i: OK (${n} ta holat)`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
