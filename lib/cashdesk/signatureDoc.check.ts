// =====================================================================
//  KASSA IMZOSI — VENDOR HUJJATI BO'YICHA OFFLINE TEST (CashdeskBotAPI).
//  Tarmoqqa chiqmaydi, kalit ishlatmaydi — faqat hujjatning rasmiy misollari.
//  Next build bu faylni IMPORT qilmaydi (prod'ga ta'sir yo'q); `tsc --noEmit`
//  uni typecheck qiladi.
//
//  Ishga tushirish: `npm run test:sign` (har `npm run build` dan oldin
//  avtomatik — package.json "prebuild"). Xato bo'lsa build TO'XTAYDI.
//
//  DIQQAT: hujjatda "cc8123f763fec8ca3624304756dd9991" yonida yozilgan matn
//  (summa=100&cashierpass=123123&cashdeskid=77) XATO terilgan — u boshqa MD5
//  beradi. MD5 QIYMATINING o'zi haqiqiy (yakuniy imzoni to'g'ri beradi),
//  shuning uchun testda matn emas, aynan shu qiymat ishlatiladi.
// =====================================================================
import * as assert from "node:assert/strict";
import { cashdeskConfirm, combineSign, __test } from "./signatureVariants";

const DOC_HASH = "fhd.ncbf9hf2ythr";

export function runSignatureDocChecks(): string[] {
  const warnings: string[] = [];

  // ---- confirm = MD5("{id}:{hash}") ----
  assert.equal(cashdeskConfirm(123, DOC_HASH), "1bfe48f17dc7f44c285870b66360e965");
  assert.equal(cashdeskConfirm(321, DOC_HASH), "adbdf3d79ac3fd4dcc9ad239698d9503");
  assert.equal(cashdeskConfirm(76, DOC_HASH), "c7fe6da2e22cd27895d46f5d851f1ae1");

  // ---- Deposit/Payout A (hujjat): hash={hash}&lng={lng}&userid={userid} ----
  const docA = __test.assemble([["hash", DOC_HASH], ["lng", "ru"], ["userid", "76"]], 1);
  assert.equal(docA, "hash=fhd.ncbf9hf2ythr&lng=ru&userid=76");
  const shaA = __test.sha256(docA);
  assert.equal(shaA, "2c85cd8b2667ef9d8d1afb8780f2129fc82eea84fdfc71f5cc6d6869c1eed901");

  // ---- sign = SHA256( SHA256(A) + MD5(B) ) ----
  assert.equal(
    combineSign(shaA, "cc8123f763fec8ca3624304756dd9991"),
    "2ef2aa7bdb3f2c54351a144cd8fd0869f468d7e261225bfab9792befa7bd272e"
  );

  // ---- Qatorlar shakli (1-variant, hujjatdagi tartib) ----
  assert.equal(
    __test.assemble([["hash", "H"], ["cashierpass", "P"], ["dt", "2024.01.02 03:04:05"]], 1),
    "hash=H&cashierpass=P&dt=2024.01.02 03:04:05"
  ); // Balance A
  assert.equal(
    __test.assemble([["dt", "D"], ["cashierpass", "P"], ["cashdeskid", "77"]], 1),
    "dt=D&cashierpass=P&cashdeskid=77"
  ); // Balance B
  assert.equal(
    __test.assemble([["hash", "H"], ["userid", "76"], ["cashdeskid", "77"]], 1),
    "hash=H&userid=76&cashdeskid=77"
  ); // Users A
  assert.equal(
    __test.assemble([["userid", "76"], ["cashierpass", "P"], ["hash", "H"]], 1),
    "userid=76&cashierpass=P&hash=H"
  ); // Users B

  // ---- MA'LUM TAFOVUT (tuzatish tasdiqlanmaguncha OGOHLANTIRISH, xato emas) ----
  // lib/cashdesk/client.ts Deposit/Payout A qatorida kalit "UserId" (katta
  // harflar), hujjatda "userid". Shu bilan imzo hujjat misolidan farq qiladi.
  const codeA = __test.assemble([["hash", DOC_HASH], ["lng", "ru"], ["UserId", "76"]], 1);
  if (__test.sha256(codeA) !== shaA) {
    warnings.push(
      'Deposit/Payout A: kodda "UserId", hujjatda "userid" — imzo hujjat misoliga mos KELMAYDI (lib/cashdesk/client.ts).'
    );
  }

  return warnings;
}

// To'g'ridan-to'g'ri ishga tushirilganda (npm run test:sign).
const warnings = runSignatureDocChecks();
for (const w of warnings) console.warn(`[sign-check] OGOHLANTIRISH: ${w}`);
console.log("[sign-check] Vendor hujjati misollari: OK");
