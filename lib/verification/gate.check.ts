// =====================================================================
//  PUL AMALLARI TO'SIG'I — OFFLINE TEST (`npm run test:gate`, prebuild).
//  Tasdiqlanmagan mijoz to'ldirish/yechish buyurtmasi yarata olmasligi kerak.
// =====================================================================
import * as assert from "node:assert/strict";
import { moneyGate } from "./gate";

function run(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try { fn(); n++; } catch (e) { console.error(`[gate-check] YIQILDI: ${name}`); throw e; }
  };

  check("unverified -> to'siladi (403)", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "unverified" }), { allowed: false, status: "unverified" });
  });
  check("pending -> to'siladi", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "pending" }), { allowed: false, status: "pending" });
  });
  check("rejected -> to'siladi", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "rejected" }), { allowed: false, status: "rejected" });
  });
  check("noma'lum holat -> to'siladi", () => {
    assert.equal(moneyGate({ ready: true, status: "boshqa" }).allowed, false);
  });
  check("approved -> ruxsat", () => {
    assert.deepEqual(moneyGate({ ready: true, status: "approved" }), { allowed: true });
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
