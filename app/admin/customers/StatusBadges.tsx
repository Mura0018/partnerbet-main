"use client";

import React from "react";
import { useLocale } from "@/lib/i18n/LocaleProvider";

// Mijoz holat belgilari — oyna tepasi va tarix sahifasida bir xil:
// Tasdiqlangan / Kutilmoqda / Rad etilgan / Tasdiqlanmagan, Bloklangan,
// Ism nomuvofiq, Yashirilgan.
export function StatusBadges({ c }: {
  c: { verificationStatus?: string | null; moneyBlock?: { blocked: boolean } | null; nameMismatch?: unknown; isHidden?: boolean };
}) {
  const { t } = useLocale();
  const chip = (cls: string, text: string) => <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${cls}`}>{text}</span>;
  const vs = c.verificationStatus;
  return (
    <>
      {vs === "approved" && chip("bg-[#4ADE80]/15 text-[#4ADE80]", t("cus.vBadgeApproved"))}
      {vs === "pending" && chip("bg-[#7db8ff]/15 text-[#7db8ff]", t("cus.vBadgePending"))}
      {vs === "rejected" && chip("bg-[#FF6B85]/15 text-[#FF6B85]", t("cus.vBadgeRejected"))}
      {vs === "unverified" && chip("bg-white/10 text-muted", t("cus.uUnverified"))}
      {c.moneyBlock?.blocked && chip("bg-[#FF6B85]/15 text-[#FF6B85]", t("cus.cBadgeBlocked"))}
      {!!c.nameMismatch && chip("bg-[#F4C76A]/15 text-[#F4C76A]", t("cus.nameMismatchBadge"))}
      {c.isHidden && chip("bg-white/10 text-muted", t("cus.cBadgeHidden"))}
    </>
  );
}
