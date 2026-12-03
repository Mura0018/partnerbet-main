"use client";

import React from "react";
import { CheckCircle2, AlertCircle } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";

// =========================================================
// Hisob ID tekshiruvi — to'ldirish (page.tsx) va pul yechish (WithdrawWizard)
// uchun UMUMIY qism. Avval ikkala oqim verify-player javobini o'zicha
// talqin qilardi: pul yechish ismni saqlab ko'rsatardi, to'ldirish esa
// javobdagi playerName'ni umuman o'qimasdi (ism hech qachon chiqmasdi).
//
// Natija turlari:
//   found      — ism topildi (ko'rsatiladi)
//   not_found  — kassa bu ID ni topmadi (xato matni, davom etilmaydi)
//   unverified — ismni tekshirib bo'lmadi (sozlanmagan / kassa javob bermadi /
//                javobda ism yo'q) -> ID qo'lda tasdiqlanadi, keyin sariq
//                ogohlantirish bilan davom etiladi (bloklanmaydi)
//   error      — so'rovning o'zi o'tmadi (sessiya, limit, tarmoq)
// =========================================================

export type PlayerVerifyResult =
  | { kind: "found"; name: string }
  | { kind: "not_found" }
  | { kind: "unverified" }
  | { kind: "error" };

export async function verifyPlayerId(initData: string, accountId: string): Promise<PlayerVerifyResult> {
  try {
    const res = await fetch("/api/telegram/miniapp/verify-player", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ initData, accountId: accountId.trim() }),
    });
    const d = await res.json().catch(() => null);
    const name = typeof d?.playerName === "string" ? d.playerName.trim() : "";
    if (res.ok && name) return { kind: "found", name };
    const e = d?.error;
    if (e === "not_found") return { kind: "not_found" };
    if (e === "not_configured" || e === "unavailable" || e === "no_name" || (res.ok && !e)) return { kind: "unverified" };
    return { kind: "error" };
  } catch {
    return { kind: "error" };
  }
}

// Summa qadamida: ism topilgan bo'lsa yashil qator, topilmagan bo'lsa sariq
// ogohlantirish ("ID ni qo'lda tekshiring") — jim qolmaydi.
export function PlayerNameNotice({ name }: { name: string }) {
  const { t } = useLocale();
  if (name) {
    return (
      <div className="flex items-center gap-2 mb-3 text-[13px] text-[var(--em)]">
        <CheckCircle2 size={15} className="shrink-0" /> {t("wz.player")} <b className="truncate">{name}</b>
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2 mb-3 text-[12px] text-[#F4C76A]">
      <AlertCircle size={14} className="shrink-0 mt-0.5" /> <span>{t("tg.nameUnavailable")}</span>
    </div>
  );
}
