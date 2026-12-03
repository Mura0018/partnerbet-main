"use client";

import React, { Suspense, useCallback, useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, History, Loader2, Lock, Unlock } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDateTime, formatPhone } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { StatusBadges } from "../../StatusBadges";
import { BlockDialog, type MoneyBlock } from "../../CustomerDialogs";

// =========================================================
// Mijoz tarixi — alohida sahifa (havola bilan ulashish mumkin).
// Manba: /api/admin/customers/timeline (customer_events + telegram_orders,
// API'da birlashtiriladi). Kursor (created_at, key) juftligi.
// Ruxsat: customers.verify YOKI customers.manage (middleware + API).
// =========================================================

type TItem =
  | { type: "event"; at: string; key: string; kind: string; summary: string; actorKind: string; actorName: string | null }
  | { type: "order"; at: string; key: string; orderType: string; amount: number; status: string; platform: string | null; actorKind: "customer" };

type Head = {
  full_name: string | null; phone: string; verificationStatus?: string | null; moneyBlock?: MoneyBlock;
  nameMismatch?: unknown; isHidden?: boolean;
};

const TYPES = ["all", "verification", "name", "block", "note", "order"] as const;

// useSearchParams Suspense chegarasi ichida bo'lishi shart (Next 14).
export default function CustomerHistoryPage() {
  return (
    <Suspense fallback={<div className="p-6"><Loader2 size={18} className="animate-spin text-muted" /></div>}>
      <CustomerHistoryInner />
    </Suspense>
  );
}

function CustomerHistoryInner() {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const router = useRouter();
  const params = useParams<{ id: string }>();
  const sp = useSearchParams();
  const customerId = String(params?.id ?? "");
  const initialType = (TYPES as readonly string[]).includes(sp.get("type") ?? "") ? (sp.get("type") as string) : "all";

  const [head, setHead] = useState<Head | null>(null);
  const [headState, setHeadState] = useState<"loading" | "ready" | "error" | "forbidden">("loading");
  const [type, setType] = useState(initialType);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [items, setItems] = useState<TItem[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "error">("loading");
  const [moreBusy, setMoreBusy] = useState(false);
  const [blockOpen, setBlockOpen] = useState(false);

  const loadHead = useCallback(async () => {
    try {
      const res = await fetch(`/api/admin/customers/detail?id=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setHeadState("forbidden"); return; }
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.customer) { setHeadState("error"); return; }
      setHead(d.customer);
      setHeadState("ready");
    } catch { setHeadState("error"); }
  }, [customerId]);

  const load = useCallback(async (reset: boolean, cur?: string | null) => {
    if (reset) setState("loading"); else setMoreBusy(true);
    try {
      const q = new URLSearchParams({ customerId, type });
      // Sana oralig'i: "dan" kun boshidan, "gacha" kun oxirigacha (shu kun kiradi).
      if (from) q.set("from", new Date(`${from}T00:00:00`).toISOString());
      if (to) { const e = new Date(`${to}T00:00:00`); e.setDate(e.getDate() + 1); q.set("to", e.toISOString()); }
      if (!reset && cur) q.set("cursor", cur);
      const res = await fetch(`/api/admin/customers/timeline?${q.toString()}`, { cache: "no-store" });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) { setState("error"); return; }
      setItems((prev) => (reset ? d.items : [...prev, ...d.items]));
      setCursor(d.nextCursor ?? null);
      setState("ready");
    } catch { setState("error"); } finally { setMoreBusy(false); }
  }, [customerId, type, from, to]);

  useEffect(() => { void loadHead(); }, [loadHead]);
  useEffect(() => { void load(true); }, [load]);

  const fmt = (s: string) => formatDateTime(s, { timeZone: tz });
  const actor = (it: TItem) =>
    it.actorKind === "staff" ? (it.type === "event" ? it.actorName ?? "—" : "—")
    : it.actorKind === "customer" ? t("cus.cActorCustomer") : t("cus.cActorSystem");
  const eventTitle = (kind: string) => { const k = `cus.ev_${kind}`; const s = t(k as any); return s === k ? kind : s; };
  const goBack = () => { if (typeof window !== "undefined" && window.history.length > 1) router.back(); else router.push("/admin/customers"); };

  if (headState === "forbidden") {
    return <div className="p-6 text-[13px] text-muted">{t("cus.uForbidden")}</div>;
  }

  const blocked = !!head?.moneyBlock?.blocked;

  return (
    <div className="p-4 sm:p-6 md:p-8 max-w-3xl mx-auto">
      <button onClick={goBack} className="flex items-center gap-1 text-[12.5px] text-muted hover:text-white mb-3">
        <ChevronLeft size={15} /> {t("cus.uBack")}
      </button>

      <div className="rounded-xl glass-card p-4 mb-4">
        {headState === "loading" ? (
          <Loader2 size={16} className="animate-spin text-muted" />
        ) : headState === "error" || !head ? (
          <p className="text-[12px] text-[#FF6B85]">{t("cus.cTimelineFailed")}</p>
        ) : (
          <>
            <div className="flex items-center gap-2 mb-1">
              <History size={18} className="text-accent" />
              <h1 className="text-[18px] font-bold">{head.full_name || "—"}</h1>
            </div>
            <div className="text-[12px] text-muted mb-2">{formatPhone(head.phone)}</div>
            <div className="flex flex-wrap items-center gap-1.5 mb-3"><StatusBadges c={head} /></div>
            {blocked && head.moneyBlock && (
              <div className="rounded-lg border border-[#FF6B85]/50 bg-[#FF6B85]/10 px-3 py-2 mb-3 text-[12px] text-[#FF6B85]">
                {head.moneyBlock.by ?? "—"} · {head.moneyBlock.at ? fmt(head.moneyBlock.at) : "—"}{head.moneyBlock.reason ? ` · ${head.moneyBlock.reason}` : ""}
              </div>
            )}
            <button onClick={() => setBlockOpen(true)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-[12px] ${blocked ? "border-[#4ADE80]/40 text-[#4ADE80]" : "border-[#FF6B85]/40 text-[#FF6B85]"}`}>
              {blocked ? <><Unlock size={13} /> {t("cus.uUnblock")}</> : <><Lock size={13} /> {t("cus.uBlock")}</>}
            </button>
          </>
        )}
      </div>

      {/* Filtrlar */}
      <div className="flex flex-wrap items-end gap-2 mb-4">
        <div className="flex flex-wrap gap-1.5">
          {TYPES.map((k) => (
            <button key={k} onClick={() => setType(k)}
              className={`px-3 py-1.5 rounded-full text-[12px] border ${type === k ? "bg-accent/20 border-accent text-white" : "border-subtle text-muted hover:text-white"}`}>
              {t(`cus.hf_${k}` as any)}
            </button>
          ))}
        </div>
        <label className="text-[11px] text-muted">{t("cus.hFrom")}
          <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="block bg-white/5 border border-subtle rounded-lg py-1.5 px-2 text-[12px] text-white" />
        </label>
        <label className="text-[11px] text-muted">{t("cus.hTo")}
          <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="block bg-white/5 border border-subtle rounded-lg py-1.5 px-2 text-[12px] text-white" />
        </label>
      </div>

      {state === "loading" ? (
        <div className="py-8 text-center"><Loader2 size={18} className="animate-spin text-muted mx-auto" /></div>
      ) : state === "error" ? (
        <p className="text-[12px] text-[#FF6B85]">{t("cus.cTimelineFailed")}</p>
      ) : items.length === 0 ? (
        <p className="text-[12px] text-muted">{t("cus.cTimelineEmpty")}</p>
      ) : (
        <div className="space-y-1.5">
          {items.map((it) => (
            <div key={it.key} className="rounded-lg glass-card px-3 py-2 text-[12.5px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold">
                  {it.type === "order"
                    ? `${it.orderType === "topup" ? t("cus.topupLabel") : t("cus.withdrawLabel")} · ${Number(it.amount).toLocaleString("ru-RU")} · ${t(`cus.ost_${it.status}` as any)}`
                    : eventTitle(it.kind)}
                </span>
                <span className="text-[11px] text-[#5b6f85] shrink-0">{fmt(it.at)}</span>
              </div>
              {it.type === "event" && <div className="text-white/80 mt-0.5 break-words">{it.summary}</div>}
              <div className="text-[11px] text-muted mt-0.5">{actor(it)}</div>
            </div>
          ))}
          {cursor && (
            <button onClick={() => load(false, cursor)} disabled={moreBusy}
              className="w-full py-2 rounded-lg border border-subtle text-[12px] text-muted hover:text-white disabled:opacity-50">
              {moreBusy ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("cus.cMore")}
            </button>
          )}
        </div>
      )}

      {blockOpen && <BlockDialog customerId={customerId} blocked={blocked} onClose={() => setBlockOpen(false)} onDone={() => { void loadHead(); void load(true); }} />}
    </div>
  );
}
