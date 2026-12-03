// =====================================================================
//  KASSA API "Success" TEKSHIRUVI — OFFLINE REGRESSIYA TESTI.
//  Tarmoqqa chiqmaydi. Next build bu faylni import qilmaydi.
//
//  Ishga tushirish: `npm run test:success` (har `npm run build` dan oldin
//  avtomatik — package.json "prebuild"). Biror tekshiruv yiqilsa exit 1,
//  build TO'XTAYDI.
//
//  Fon: 1xBet CashdeskBotAPI xatoni ham HTTP 200 bilan qaytaradi. Haqiqiy
//  hodisada {"Success": false, …, "MessageId": 102301} muvaffaqiyat deb
//  qabul qilingan va pul tushmagan depozit "bajarildi" bo'lgan.
// =====================================================================
import * as assert from "node:assert/strict";
import {
  classifyCashdeskResponse,
  parseAvailableFromLimitMessage,
  LIMIT_EXCEEDED_MESSAGE_ID,
} from "./successCheck";

const REAL_LIMIT_REJECTION = {
  Success: false,
  Message: "Превышен лимит пополнения, можно внести на депозит не более 384.63",
  MessageId: 102301,
};
const REAL_SUCCESS = {
  Success: true,
  Summa: 5000,
  Message: "Операция прошла успешно",
  OperationId: 8341212613,
};

function isSuccess(data: unknown, kind: "money" | "read" = "money"): boolean {
  return classifyCashdeskResponse(data, kind).outcome === "success";
}

export function runSuccessChecks(): number {
  let n = 0;
  const check = (name: string, fn: () => void) => {
    try {
      fn();
      n++;
    } catch (e) {
      console.error(`[success-check] YIQILDI: ${name}`);
      throw e;
    }
  };

  // ---- Pul metodlari (Deposit/Add, Deposit/Payout) ----
  check("Success:false -> muvaffaqiyatsiz", () => {
    assert.equal(isSuccess({ Success: false, Message: "x", MessageId: 1 }), false);
  });
  check("Success:true -> muvaffaqiyat", () => {
    assert.equal(isSuccess({ Success: true, Summa: 100 }), true);
  });
  check("Success maydoni yo'q -> muvaffaqiyatsiz (noma'lum)", () => {
    assert.equal(isSuccess({ Summa: 100, Message: "ok" }), false);
    assert.equal(classifyCashdeskResponse({ Summa: 100 }, "money").outcome, "ambiguous");
  });
  check('Success:"false" (matn) -> muvaffaqiyatsiz', () => {
    assert.equal(isSuccess({ Success: "false" }), false);
    assert.equal(classifyCashdeskResponse({ Success: "false" }, "money").outcome, "rejected");
  });
  check('Success:"true" (matn) -> muvaffaqiyat EMAS (faqat boolean true)', () => {
    assert.equal(isSuccess({ Success: "true" }), false);
  });
  check("haqiqiy 102301 javobi -> muvaffaqiyatsiz, Message/MessageId olinadi", () => {
    const v = classifyCashdeskResponse(REAL_LIMIT_REJECTION, "money");
    assert.equal(v.outcome, "rejected");
    if (v.outcome !== "rejected") return;
    assert.equal(v.messageId, LIMIT_EXCEEDED_MESSAGE_ID);
    assert.equal(v.message, REAL_LIMIT_REJECTION.Message);
    assert.equal(parseAvailableFromLimitMessage(v.message), 384.63);
  });
  check("haqiqiy OperationId 8341212613 javobi -> muvaffaqiyat", () => {
    assert.equal(isSuccess(REAL_SUCCESS), true);
  });
  check("kichik harfli success:false ham rad etiladi", () => {
    assert.equal(isSuccess({ success: false, message: "x" }), false);
  });
  check("bo'sh/obyekt bo'lmagan javob -> muvaffaqiyatsiz", () => {
    assert.equal(isSuccess(null), false);
    assert.equal(isSuccess("ok"), false);
    assert.equal(isSuccess([]), false);
  });

  // ---- O'qish metodlari (Balance, Users) ----
  check("Balance javobi (Success yo'q) -> o'tadi", () => {
    assert.equal(isSuccess({ Balance: 144245463.79, Limit: 384.63 }, "read"), true);
  });
  check("Users/Balance Success:false -> rad etiladi", () => {
    assert.equal(isSuccess({ Success: false, Message: "x" }, "read"), false);
    assert.equal(isSuccess({ Success: "false" }, "read"), false);
  });

  // ---- Limit matnidan mavjud summa ----
  check("limit matnidan summa (vergul/bo'shliq)", () => {
    assert.equal(parseAvailableFromLimitMessage("… не более 1 250,50"), 1250.5);
    assert.equal(parseAvailableFromLimitMessage(null), null);
    assert.equal(parseAvailableFromLimitMessage("boshqa xato"), null);
  });

  return n;
}

try {
  const n = runSuccessChecks();
  console.log(`[success-check] Kassa API Success tekshiruvi: OK (${n} ta holat)`);
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
