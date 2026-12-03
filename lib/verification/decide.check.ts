// =====================================================================
//  QAROR MANTIG'I — OFFLINE TEST (`npm run test:verify`, prebuild).
//  Asosiy holat: customers yangilanishi yiqilsa ariza pending'ga qaytishi
//  va 500 kelishi; ok:true HECH QACHON qaytmasligi.
// =====================================================================
import * as assert from "node:assert/strict";
import { runDecision, validateDecision, type DecideDeps, type ClaimedRow } from "./decide";

const ROW: ClaimedRow = { id: "r1", customer_id: "c1", player_id: "123", api_name: "Ali Valiyev", api_currency_id: "1" };

function fakeDeps(over: Partial<DecideDeps> & { trace?: string[] } = {}): DecideDeps & { trace: string[] } {
  const trace = over.trace ?? [];
  return {
    trace,
    claim: over.claim ?? (async () => { trace.push("claim"); return { kind: "claimed", row: ROW }; }),
    updateCustomer: over.updateCustomer ?? (async () => { trace.push("customer"); return true; }),
    revert: over.revert ?? (async () => { trace.push("revert"); return true; }),
    afterApproved: over.afterApproved ?? (async () => { trace.push("account"); }),
    recordEvent: over.recordEvent ?? (async () => { trace.push("event"); }),
    notify: over.notify ?? (async () => { trace.push("notify"); }),
    log: () => {},
  };
}

export async function runDecideChecks(): Promise<number> {
  let n = 0;
  const check = async (name: string, fn: () => Promise<void> | void) => {
    try { await fn(); n++; } catch (e) { console.error(`[verify-check] YIQILDI: ${name}`); throw e; }
  };

  await check("customers yiqilsa -> ariza pending'ga qaytadi + 500 save_failed", async () => {
    const trace: string[] = [];
    const d = fakeDeps({ trace, updateCustomer: async () => { trace.push("customer"); return false; } });
    const r = await runDecision("approved", d);
    assert.equal(r.status, 500);
    assert.deepEqual(r.body, { error: "save_failed" });
    assert.ok(trace.includes("revert"), "revert chaqirilmadi");
    assert.ok(!trace.includes("notify") && !trace.includes("account") && !trace.includes("event"), "xato holatda xabar/hisob/tarix bo'lmasligi kerak");
  });

  await check("qaytarish ham yiqilsa -> baribir 500, ok:true YO'Q", async () => {
    const d = fakeDeps({ updateCustomer: async () => false, revert: async () => false });
    const r = await runDecision("rejected", d);
    assert.equal(r.status, 500);
    assert.notEqual((r.body as { ok?: boolean }).ok, true);
  });

  await check("muvaffaqiyat (approved) -> 200, hisob + xabar", async () => {
    const d = fakeDeps();
    const r = await runDecision("approved", d);
    assert.equal(r.status, 200);
    assert.deepEqual(r.body, { ok: true, status: "approved" });
    assert.deepEqual(d.trace, ["claim", "customer", "account", "event", "notify"]);
  });

  await check("rejected -> hisob qo'shilmaydi", async () => {
    const d = fakeDeps();
    const r = await runDecision("rejected", d);
    assert.equal(r.status, 200);
    assert.ok(!d.trace.includes("account"));
  });

  await check("allaqachon hal qilingan -> 409, mijozga tegilmaydi", async () => {
    const d = fakeDeps({ claim: async () => ({ kind: "already_decided" }) });
    const r = await runDecision("approved", d);
    assert.equal(r.status, 409);
    assert.ok(!d.trace.includes("customer"));
  });

  await check("xabar yiqilsa ham qaror saqlanadi (200)", async () => {
    const d = fakeDeps({ notify: async () => { throw new Error("tg"); } });
    const r = await runDecision("approved", d);
    assert.equal(r.status, 200);
  });

  await check("rad etish sababi < 10 belgi -> 400 reason_required", () => {
    const v = validateDecision("rejected", "qisqa");
    assert.equal(v.ok, false);
    if (!v.ok) assert.deepEqual(v.result, { status: 400, body: { error: "reason_required" } });
    assert.equal(validateDecision("boshqa", "").ok, false);
  });

  await check("tasdiqlashda toifa majburiy; ism mos emas/noma'lum bo'lsa 'self' taqiqlangan", () => {
    const noCat = validateDecision("approved", "");
    assert.equal(noCat.ok, false);
    if (!noCat.ok) assert.equal(noCat.result.body.error, "category_required");
    const selfMismatch = validateDecision("approved", "", "self", false);
    assert.equal(selfMismatch.ok, false);
    if (!selfMismatch.ok) assert.equal(selfMismatch.result.body.error, "category_not_allowed");
    assert.equal(validateDecision("approved", "", "self", null).ok, false);
    assert.equal(validateDecision("approved", "", "self", true).ok, true);
    assert.equal(validateDecision("approved", "", "name_fixed", false).ok, true);
    assert.equal(validateDecision("approved", "", "other_person", false).ok, true);
  });

  return n;
}
