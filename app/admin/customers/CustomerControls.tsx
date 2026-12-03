"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Lock, Unlock, Pencil, StickyNote, History, Loader2, ShieldAlert } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDateTime } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { toast } from "@/lib/ui/toast";

// =========================================================
// Mijoz batafsil oynasi — nazorat bloklari (0109):
//  - ismni tahrirlash (sabab majburiy; "API ismi bilan bir xil qilish"
//    bir bosishli tugmasi ATAYLAB yo'q — API ismi faqat ko'rinadi)
//  - pul amallarini qo'lda yopish / ochish (sabab majburiy)
//  - izoh (tahrirlanmaydi, o'chirilmaydi)
//  - tarix (customer_events + buyurtmalar, 20 tadan, "ko'proq")
// Ruxsat: customers.verify YOKI customers.manage (server tekshiradi).
// =========================================================

export type MoneyBlock = { blocked: boolean; reason: string | null; at: string | null; by: string | null } | null;

type TItem =
  | { type: "event"; at: string; kind: string; summary: string; details: Record<string, unknown> | null; actorKind: string; actorName: string | null }
  | { type: "order"; at: string; orderType: string; amount: number; status: string; platform: string | null; actorKind: "customer" };

const box = "rounded-xl border border-subtle p-4 mb-4";
const input = "w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12.5px] outline-none focus:border-accent";

export function CustomerControls({ customerId, fullName, apiName, moneyBlock, onChanged }: {
  customerId: string;
  fullName: string | null;
  apiName: string | null;
  moneyBlock: MoneyBlock;
  onChanged: () => void;
}) {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const fmt = (s: string) => formatDateTime(s, { timeZone: tz });

  // ---- Ism ----
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState(fullName ?? "");
  const [nameReason, setNameReason] = useState("");
  const [nameBusy, setNameBusy] = useState(false);
  useEffect(() => { setNewName(fullName ?? ""); }, [fullName]);

  const saveName = async () => {
    if (nameReason.trim().length < 10) { toast.error(t("cus.cReasonMin")); return; }
    setNameBusy(true);
    try {
      const res = await fetch("/api/admin/customers/name", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, full_name: newName, reason: nameReason.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error === "invalid_name" ? t("cus.cInvalidName") : d.error === "unchanged" ? t("cus.cUnchanged") : d.error === "reason_required" ? t("cus.cReasonMin") : t("cus.cSaveFailed"));
        return;
      }
      toast.success(t("cus.cNameSaved"));
      setEditingName(false);
      setNameReason("");
      onChanged();
      void loadTimeline(true);
    } catch { toast.error(t("cus.tConnErr")); } finally { setNameBusy(false); }
  };

  // ---- Pul bloki ----
  const [blockReason, setBlockReason] = useState("");
  const [blockBusy, setBlockBusy] = useState(false);
  const blocked = !!moneyBlock?.blocked;
  const toggleBlock = async () => {
    if (blockReason.trim().length < 10) { toast.error(t("cus.cReasonMin")); return; }
    setBlockBusy(true);
    try {
      const res = await fetch("/api/admin/customers/money-block", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, blocked: !blocked, reason: blockReason.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error === "already" ? t("cus.cAlready") : d.error === "not_ready" ? t("cus.cNotReady") : t("cus.cSaveFailed"));
        onChanged();
        return;
      }
      toast.success(blocked ? t("cus.cUnblockedToast") : t("cus.cBlockedToast"));
      setBlockReason("");
      onChanged();
      void loadTimeline(true);
    } catch { toast.error(t("cus.tConnErr")); } finally { setBlockBusy(false); }
  };

  // ---- Izoh ----
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const saveNote = async () => {
    if (!note.trim()) return;
    setNoteBusy(true);
    try {
      const res = await fetch("/api/admin/customers/note", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, text: note.trim() }),
      });
      if (!res.ok) { toast.error(t("cus.cSaveFailed")); return; }
      setNote("");
      toast.success(t("cus.cNoteSaved"));
      void loadTimeline(true);
    } catch { toast.error(t("cus.tConnErr")); } finally { setNoteBusy(false); }
  };

  // ---- Tarix ----
  const [items, setItems] = useState<TItem[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [tlState, setTlState] = useState<"loading" | "ready" | "error" | "hidden">("loading");
  const [moreBusy, setMoreBusy] = useState(false);
  const loadTimeline = useCallback(async (reset: boolean, before?: string | null) => {
    if (reset) setTlState("loading"); else setMoreBusy(true);
    try {
      const q = new URLSearchParams({ customerId });
      if (!reset && before) q.set("before", before);
      const res = await fetch(`/api/admin/customers/timeline?${q.toString()}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setTlState("hidden"); return; }
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) { setTlState("error"); return; }
      setItems((prev) => (reset ? d.items : [...prev, ...d.items]));
      setNextBefore(d.nextBefore ?? null);
      setTlState("ready");
    } catch { setTlState("error"); } finally { setMoreBusy(false); }
  }, [customerId]);
  useEffect(() => { void loadTimeline(true); }, [loadTimeline]);

  if (tlState === "hidden") return null;

  const actorLabel = (it: TItem) =>
    it.actorKind === "staff" ? (it.type === "event" ? it.actorName ?? "—" : "—")
    : it.actorKind === "customer" ? t("cus.cActorCustomer") : t("cus.cActorSystem");

  const eventTitle = (kind: string) => {
    const k = `cus.ev_${kind}`;
    const s = t(k as any);
    return s === k ? kind : s;
  };

  return (
    <>
      {/* Ism */}
      <div className={box}>
        <div className="flex items-center justify-between mb-2">
          <div className="flex items-center gap-2 font-semibold text-[13px]"><Pencil size={14} className="text-accent" /> {t("cus.cNameTitle")}</div>
          {!editingName && (
            <button onClick={() => setEditingName(true)} className="text-[12px] text-[#7db8ff]">{t("cus.cEdit")}</button>
          )}
        </div>
        <div className="text-[12.5px]"><span className="text-muted">{t("cus.cCurrentName")}:</span> <span className="font-semibold">{fullName || "—"}</span></div>
        {/* API ismi faqat KO'RINADI — bir bosishli moslashtirish ataylab yo'q */}
        <div className="text-[12.5px] mt-0.5"><span className="text-muted">{t("cus.cApiName")}:</span> <span className="font-semibold select-all">{apiName || "—"}</span></div>
        {editingName && (
          <div className="mt-3 space-y-2">
            <input className={input} value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t("cus.cNewNamePh")} maxLength={150} />
            <textarea rows={2} className={input} value={nameReason} onChange={(e) => setNameReason(e.target.value)} placeholder={t("cus.cReasonPh")} />
            <div className="flex gap-2">
              <button onClick={saveName} disabled={nameBusy || nameReason.trim().length < 10}
                className="flex-1 py-2 rounded-lg bg-accent/15 border border-accent/40 text-white font-semibold text-[12.5px] disabled:opacity-50 flex items-center justify-center gap-1.5">
                {nameBusy && <Loader2 size={14} className="animate-spin" />} {t("cus.cSave")}
              </button>
              <button onClick={() => { setEditingName(false); setNewName(fullName ?? ""); setNameReason(""); }} className="px-4 py-2 rounded-lg border border-subtle text-[12.5px] text-muted">{t("cus.cCancel")}</button>
            </div>
          </div>
        )}
      </div>

      {/* Pul amallari bloki */}
      <div className={`${box} ${blocked ? "border-[#FF6B85]/40 bg-[#FF6B85]/5" : ""}`}>
        <div className="flex items-center gap-2 font-semibold text-[13px] mb-2">
          {blocked ? <Lock size={14} className="text-[#FF6B85]" /> : <ShieldAlert size={14} className="text-accent" />}
          {blocked ? t("cus.cBlockedTitle") : t("cus.cBlockTitle")}
        </div>
        {blocked && moneyBlock && (
          <div className="text-[12px] text-white/85 mb-2">
            {moneyBlock.reason && <div>{t("cus.vReason")}: {moneyBlock.reason}</div>}
            <div className="text-muted">{moneyBlock.by ?? "—"} · {moneyBlock.at ? fmt(moneyBlock.at) : "—"}</div>
          </div>
        )}
        <textarea rows={2} className={`${input} mb-2`} value={blockReason} onChange={(e) => setBlockReason(e.target.value)} placeholder={t("cus.cReasonPh")} />
        <button onClick={toggleBlock} disabled={blockBusy || blockReason.trim().length < 10}
          className={`w-full py-2 rounded-lg font-semibold text-[12.5px] disabled:opacity-50 flex items-center justify-center gap-1.5 border ${blocked ? "bg-[#4ADE80]/15 border-[#4ADE80]/40 text-[#4ADE80]" : "bg-[#FF6B85]/15 border-[#FF6B85]/40 text-[#FF6B85]"}`}>
          {blockBusy ? <Loader2 size={14} className="animate-spin" /> : blocked ? <Unlock size={14} /> : <Lock size={14} />}
          {blocked ? t("cus.cUnblockBtn") : t("cus.cBlockBtn")}
        </button>
      </div>

      {/* Izoh */}
      <div className={box}>
        <div className="flex items-center gap-2 font-semibold text-[13px] mb-2"><StickyNote size={14} className="text-accent" /> {t("cus.cNoteTitle")}</div>
        <textarea rows={2} className={`${input} mb-1`} value={note} maxLength={1000} onChange={(e) => setNote(e.target.value)} placeholder={t("cus.cNotePh")} />
        <div className="flex items-center justify-between">
          <span className="text-[10.5px] text-muted">{note.length}/1000 · {t("cus.cNoteHint")}</span>
          <button onClick={saveNote} disabled={noteBusy || !note.trim()} className="px-4 py-1.5 rounded-lg bg-accent/15 border border-accent/40 text-[12px] font-semibold disabled:opacity-50">
            {noteBusy ? <Loader2 size={13} className="animate-spin" /> : t("cus.cSave")}
          </button>
        </div>
      </div>

      {/* Tarix */}
      <div className={box}>
        <div className="flex items-center gap-2 font-semibold text-[13px] mb-2"><History size={14} className="text-accent" /> {t("cus.cTimeline")}</div>
        {tlState === "loading" ? (
          <div className="py-3 text-center"><Loader2 size={16} className="animate-spin text-muted mx-auto" /></div>
        ) : tlState === "error" ? (
          <p className="text-[12px] text-[#FF6B85]">{t("cus.cTimelineFailed")}</p>
        ) : items.length === 0 ? (
          <p className="text-[12px] text-muted">{t("cus.cTimelineEmpty")}</p>
        ) : (
          <div className="space-y-1.5">
            {items.map((it, i) => (
              <div key={`${it.at}-${i}`} className="rounded-lg glass-card px-3 py-2 text-[12px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    {it.type === "order"
                      ? `${it.orderType === "topup" ? t("cus.topupLabel") : t("cus.withdrawLabel")} · ${Number(it.amount).toLocaleString("ru-RU")} · ${t(`cus.ost_${it.status}` as any)}`
                      : eventTitle(it.kind)}
                  </span>
                  <span className="text-[10.5px] text-[#5b6f85] shrink-0">{fmt(it.at)}</span>
                </div>
                {it.type === "event" && <div className="text-white/80 mt-0.5 break-words">{it.summary}</div>}
                <div className="text-[10.5px] text-muted mt-0.5">{actorLabel(it)}</div>
              </div>
            ))}
            {nextBefore && (
              <button onClick={() => loadTimeline(false, nextBefore)} disabled={moreBusy}
                className="w-full py-1.5 rounded-lg border border-subtle text-[12px] text-muted hover:text-white disabled:opacity-50">
                {moreBusy ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("cus.cMore")}
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}
