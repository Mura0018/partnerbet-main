"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ChevronDown, ChevronRight, Lock, Unlock, History, ExternalLink, UserRound } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDate } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { BlockDialog } from "@/app/admin/customers/CustomerDialogs";

// =========================================================
// Support chatdagi mijoz kartasi (yozishma ochilganda, chat oynasi tepasida).
// Ma'lumot /api/admin/customers/chat-card'dan; server customers.verify /
// customers.manage YO'Q operatorga faqat ism va buyurtmalar sonini beradi
// (blok sababi va tugmalar unga umuman kelmaydi).
// =========================================================

type Card =
  | { canControl: false; customerId: string; name: string | null; orderCount: number }
  | {
      canControl: true; customerId: string; name: string | null; orderCount: number; totalVolume: number;
      lastOrder: { at: string; status: string } | null; registeredAt: string | null;
      verificationStatus: string | null; nameMismatch: boolean;
      moneyBlock: { blocked: boolean; reason: string | null; at: string | null; by: string | null } | null;
    };

export function SupportCustomerCard({ customerId }: { customerId: string }) {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const [card, setCard] = useState<Card | null>(null);
  const [open, setOpen] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/customers/chat-card?customerId=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      const d = await res.json().catch(() => null);
      if (res.ok && d) setCard(d as Card);
      else setCard(null);
    } catch { setCard(null); }
  }, [customerId]);
  useEffect(() => { setOpen(false); void load(); }, [load]);

  if (!card) return null;
  const fmt = (s: string) => formatDate(s, { timeZone: tz });

  if (!card.canControl) {
    return (
      <div className="px-4 py-1.5 border-b border-subtle text-[11.5px] text-muted flex items-center gap-2 shrink-0">
        <UserRound size={12} /> <span className="text-white">{card.name || "—"}</span> · {t("cus.ccOrders", { n: card.orderCount })}
      </div>
    );
  }

  const blocked = !!card.moneyBlock?.blocked;
  const vs = card.verificationStatus;
  const vsLabel = vs === "approved" ? t("cus.vBadgeApproved") : vs === "pending" ? t("cus.vBadgePending") : vs === "rejected" ? t("cus.vBadgeRejected") : t("cus.uUnverified");
  const vsCls = vs === "approved" ? "text-[#4ADE80]" : vs === "pending" ? "text-[#7db8ff]" : vs === "rejected" ? "text-[#FF6B85]" : "text-muted";

  return (
    <div className={`border-b shrink-0 ${blocked ? "border-[#FF6B85]/40 bg-[#FF6B85]/5" : "border-subtle"}`}>
      <button onClick={() => setOpen((v) => !v)} className="w-full px-4 py-1.5 flex items-center gap-2 text-[11.5px] text-left">
        {open ? <ChevronDown size={13} className="text-muted" /> : <ChevronRight size={13} className="text-muted" />}
        <span className="text-white font-semibold truncate">{card.name || "—"}</span>
        <span className={vsCls}>· {vsLabel}</span>
        {blocked && <span className="text-[#FF6B85] font-semibold inline-flex items-center gap-1">· <Lock size={11} /> {t("cus.cBadgeBlocked")}</span>}
        {card.nameMismatch && <span className="text-[#F4C76A]">· {t("cus.nameMismatchBadge")}</span>}
        <span className="text-muted ml-auto shrink-0">{t("cus.ccOrders", { n: card.orderCount })}</span>
      </button>
      {open && (
        <div className="px-4 pb-3 text-[11.5px]">
          {blocked && card.moneyBlock && (
            <div className="rounded-lg border border-[#FF6B85]/40 bg-[#FF6B85]/10 px-3 py-1.5 mb-2 text-[#FF6B85]">
              {card.moneyBlock.reason && <div>{t("cus.vReason")}: {card.moneyBlock.reason}</div>}
              <div className="text-white/70">{card.moneyBlock.by ?? "—"} · {card.moneyBlock.at ? fmt(card.moneyBlock.at) : "—"}</div>
            </div>
          )}
          <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted mb-2">
            <span>{t("cus.ccVolume")}: <span className="text-white">{Math.round(card.totalVolume).toLocaleString("ru-RU")}</span></span>
            <span>{t("cus.ccLastOrder")}: <span className="text-white">{card.lastOrder ? `${fmt(card.lastOrder.at)} · ${t(`cus.ost_${card.lastOrder.status}` as any)}` : "—"}</span></span>
            <span>{t("cus.registered")} <span className="text-white">{card.registeredAt ? fmt(card.registeredAt) : "—"}</span></span>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/customers?open=${card.customerId}`} className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-subtle hover:bg-white/5">
              <ExternalLink size={12} /> {t("cus.ccOpen")}
            </Link>
            <button onClick={() => setBlockOpen(true)}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg border ${blocked ? "border-[#4ADE80]/40 text-[#4ADE80]" : "border-[#FF6B85]/40 text-[#FF6B85]"}`}>
              {blocked ? <><Unlock size={12} /> {t("cus.uUnblock")}</> : <><Lock size={12} /> {t("cus.uBlock")}</>}
            </button>
            <Link href={`/admin/customers/${card.customerId}/history`} className="flex items-center gap-1 px-2.5 py-1 rounded-lg border border-subtle hover:bg-white/5">
              <History size={12} /> {t("cus.uHistory")}
            </Link>
          </div>
        </div>
      )}
      {blockOpen && <BlockDialog customerId={card.customerId} blocked={blocked} onClose={() => setBlockOpen(false)} onDone={() => void load()} />}
    </div>
  );
}
