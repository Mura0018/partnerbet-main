"use client";

import React, { useEffect, useState } from "react";
import { Lock, Unlock, Loader2, X } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { toast } from "@/lib/ui/toast";

// =========================================================
// Mijoz oynasi va tarix sahifasi uchun umumiy kichik dialoglar:
//  - BlockDialog: pul amallarini yopish / ochish (sabab >= 10)
//  - NoteDialog : operator izohi (tahrirlanmaydi, o'chirilmaydi, <= 1000)
//  - NameEditor : ismni sabab bilan tahrirlash ("Tasdiqlash" bloki ichida).
//    "API ismini qo'y" bir bosishli tugmasi ATAYLAB yo'q.
// Server ruxsatni alohida tekshiradi (customers.verify YOKI customers.manage).
// =========================================================

export type MoneyBlock = { blocked: boolean; reason: string | null; at: string | null; by: string | null } | null;

const input = "w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12.5px] outline-none focus:border-accent";

function Shell({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { t } = useLocale();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-center justify-center p-5" onClick={onClose}>
      <div className="w-full max-w-sm rounded-2xl border border-subtle bg-panel p-5" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-3">
          <h3 className="font-bold text-[14px]">{title}</h3>
          <button onClick={onClose} aria-label={t("cus.close")}><X size={16} /></button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function BlockDialog({ customerId, blocked, onClose, onDone }: { customerId: string; blocked: boolean; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (reason.trim().length < 10) { toast.error(t("cus.cReasonMin")); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/customers/money-block", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, blocked: !blocked, reason: reason.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error === "already" ? t("cus.cAlready") : d.error === "not_ready" ? t("cus.cNotReady") : t("cus.cSaveFailed"));
        onDone();
        return;
      }
      toast.success(blocked ? t("cus.cUnblockedToast") : t("cus.cBlockedToast"));
      onDone();
      onClose();
    } catch { toast.error(t("cus.tConnErr")); } finally { setBusy(false); }
  };
  return (
    <Shell title={blocked ? t("cus.cUnblockBtn") : t("cus.cBlockBtn")} onClose={onClose}>
      <textarea rows={3} autoFocus className={`${input} mb-3`} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("cus.cReasonPh")} />
      <button onClick={submit} disabled={busy || reason.trim().length < 10}
        className={`w-full py-2 rounded-lg font-semibold text-[12.5px] disabled:opacity-50 flex items-center justify-center gap-1.5 border ${blocked ? "bg-[#4ADE80]/15 border-[#4ADE80]/40 text-[#4ADE80]" : "bg-[#FF6B85]/15 border-[#FF6B85]/40 text-[#FF6B85]"}`}>
        {busy ? <Loader2 size={14} className="animate-spin" /> : blocked ? <Unlock size={14} /> : <Lock size={14} />}
        {blocked ? t("cus.cUnblockBtn") : t("cus.cBlockBtn")}
      </button>
    </Shell>
  );
}

export function NoteDialog({ customerId, onClose, onDone }: { customerId: string; onClose: () => void; onDone?: () => void }) {
  const { t } = useLocale();
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (!note.trim()) return;
    setBusy(true);
    try {
      const res = await fetch("/api/admin/customers/note", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, text: note.trim() }),
      });
      if (!res.ok) { toast.error(t("cus.cSaveFailed")); return; }
      toast.success(t("cus.cNoteSaved"));
      onDone?.();
      onClose();
    } catch { toast.error(t("cus.tConnErr")); } finally { setBusy(false); }
  };
  return (
    <Shell title={t("cus.cNoteTitle")} onClose={onClose}>
      <textarea rows={4} autoFocus maxLength={1000} className={`${input} mb-1`} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("cus.cNotePh")} />
      <div className="text-[10.5px] text-muted mb-3">{note.length}/1000 · {t("cus.cNoteHint")}</div>
      <button onClick={submit} disabled={busy || !note.trim()}
        className="w-full py-2 rounded-lg bg-accent/15 border border-accent/40 text-[12.5px] font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5">
        {busy && <Loader2 size={14} className="animate-spin" />} {t("cus.cSave")}
      </button>
    </Shell>
  );
}

export function NameEditor({ customerId, fullName, onDone }: { customerId: string; fullName: string | null; onDone: () => void }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(fullName ?? "");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { setName(fullName ?? ""); }, [fullName]);
  if (!open) {
    return <button onClick={() => setOpen(true)} className="text-[11.5px] text-[#7db8ff]">{t("cus.cEditName")}</button>;
  }
  const save = async () => {
    if (reason.trim().length < 10) { toast.error(t("cus.cReasonMin")); return; }
    setBusy(true);
    try {
      const res = await fetch("/api/admin/customers/name", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, full_name: name, reason: reason.trim() }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(d.error === "invalid_name" ? t("cus.cInvalidName") : d.error === "unchanged" ? t("cus.cUnchanged") : d.error === "reason_required" ? t("cus.cReasonMin") : t("cus.cSaveFailed"));
        return;
      }
      toast.success(t("cus.cNameSaved"));
      setOpen(false);
      setReason("");
      onDone();
    } catch { toast.error(t("cus.tConnErr")); } finally { setBusy(false); }
  };
  return (
    <div className="mt-2 space-y-2">
      <input className={input} value={name} onChange={(e) => setName(e.target.value)} placeholder={t("cus.cNewNamePh")} maxLength={150} />
      <textarea rows={2} className={input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("cus.cReasonPh")} />
      <div className="flex gap-2">
        <button onClick={save} disabled={busy || reason.trim().length < 10}
          className="flex-1 py-1.5 rounded-lg bg-accent/15 border border-accent/40 text-[12px] font-semibold disabled:opacity-50 flex items-center justify-center gap-1.5">
          {busy && <Loader2 size={13} className="animate-spin" />} {t("cus.cSave")}
        </button>
        <button onClick={() => { setOpen(false); setName(fullName ?? ""); setReason(""); }} className="px-3 py-1.5 rounded-lg border border-subtle text-[12px] text-muted">{t("cus.cCancel")}</button>
      </div>
    </div>
  );
}
