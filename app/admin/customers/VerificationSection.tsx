"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, CheckCircle2, XCircle, AlertTriangle, Loader2, Eye, ChevronDown, ChevronRight, Users, Copy } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDate, formatDateTime, formatTime } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { toast } from "@/lib/ui/toast";
import { SignedImageViewer } from "@/lib/ui/SignedImageViewer";
import { dictionaries } from "@/lib/i18n/dictionaries";
import { NameEditor } from "./CustomerDialogs";

// Rad etish shablonlari (0109). Ro'yxatdagi nom operator tilida; tanlanganda
// matn maydoniga O'ZBEKCHA matn tushadi (mijozga o'zbekcha boradi) va
// operator uni tahrirlay oladi (>= 10 belgi sharti saqlanadi).
const REJECT_TEMPLATES = ["rtUnreadable", "rtWrongPage", "rtHistoryIncomplete", "rtIdMismatch", "rtNameNoExplain", "rtForeignSource"] as const;
const UZ_CUS = (dictionaries.uz as unknown as { cus: Record<string, string> }).cus;
type Category = "self" | "name_fixed" | "other_person";

// =========================================================
// Mijoz oynasidagi YAGONA "Tasdiqlash" bloki. Ichida hammasi:
//  - ro'yxatdagi va platformadagi (API) ism yonma-yon, mos/nomos belgisi
//  - ism tahriri (sabab majburiy; "API ismini qo'y" tugmasi YO'Q)
//  - eski 0091 "Ismni tasdiqlash" override: kutilayotgan ariza BOR bo'lsa
//    ko'rinmaydi (nomuvofiqlik qaror toifasi orqali hal qilinadi); ariza
//    YO'Q bo'lsa shu blok ichida ko'rinadi
//  - nazorat belgilari: bitta ID bir necha mijozda, takrorlangan skrinshot,
//    arizani kim ko'rgani
//  - skrinshotlar (faqat "Ko'rish" bosilganda — har ko'rish auditga yoziladi)
//  - toifa, shablon, Tasdiqlash / Rad etish
//  - "Oldingi arizalar (N)" — yopiq holda
// customers.verify YO'Q xodim (masalan faqat customers.manage) — arizalar,
// skrinshot va qarorlarsiz qisqa ko'rinish (ism, tahrir, override).
// =========================================================

type Req = {
  id: string; status: "pending" | "approved" | "rejected"; playerId: string;
  declaredName: string | null; apiName: string | null; nameMatch: boolean | null; apiCheckFailed: boolean;
  submittedAt: string; reviewedBy: string | null; reviewedAt: string | null; rejectReason: string | null;
  approveCategory?: Category | null;
};
type Signals = {
  sharedId: { customerId: string; name: string | null }[];
  hashDuplicates: { which: "account" | "history"; requestId: string; customerId: string; customerName: string | null; submittedAt: string | null }[];
  hashCheck: "ok" | "unavailable" | "no_hash";
  views: { who: string; which: string; viewedAt: string }[];
  viewsExtra: number;
};
export type NameMismatchFlag = { id: string; registered_name: string; player_name: string; created_at: string } | null;

function Shot({ requestId, which }: { requestId: string; which: "account" | "history" }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <div className="flex-1 min-w-0">
      <div className="text-[11px] text-muted mb-1">{which === "account" ? t("cus.vAccountShot") : t("cus.vHistoryShot")}</div>
      {open ? (
        <SignedImageViewer
          urlEndpoint={`/api/admin/customers/verification/${requestId}/file?which=${which}`}
          alt={which === "account" ? t("cus.vAccountShot") : t("cus.vHistoryShot")}
          loadingText={t("cus.vShotLoading")}
          failedText={t("cus.vShotFailed")}
          imgFailedText={t("cus.vShotFailed")}
          thumbClassName="w-full max-h-40"
        />
      ) : (
        <button type="button" onClick={() => setOpen(true)}
          className="w-full flex items-center justify-center gap-1.5 py-6 rounded-lg border border-dashed border-subtle text-[12px] text-muted hover:text-white">
          <Eye size={14} /> {t("cus.vView")}
        </button>
      )}
    </div>
  );
}

export function VerificationSection({ customerId, fullName, latestApiName, nameMismatch, onChanged, onOpenCustomer }: {
  customerId: string;
  fullName: string | null;
  latestApiName: string | null;
  nameMismatch: NameMismatchFlag;
  onChanged: () => void;
  onOpenCustomer: (id: string) => void;
}) {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const fmt = (s: string) => formatDate(s, { timeZone: tz });
  const fmtTime = (s: string) => formatDateTime(s, { timeZone: tz });
  const [state, setState] = useState<"loading" | "limited" | "error" | "ready">("loading");
  const [requests, setRequests] = useState<Req[]>([]);
  const [signals, setSignals] = useState<Signals | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<null | "approved" | "rejected">(null);
  const [category, setCategory] = useState<Category | "">("");
  const [olderOpen, setOlderOpen] = useState(false);
  const [overrideReason, setOverrideReason] = useState("");
  const [overrideBusy, setOverrideBusy] = useState(false);

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch(`/api/admin/customers/verification?customerId=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setState("limited"); return; }
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) { setState("error"); return; }
      setRequests(d.requests ?? []);
      setSignals(d.signals ?? null);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [customerId]);
  useEffect(() => { void load(); }, [load]);

  const current = requests[0] ?? null;
  const older = requests.slice(1);
  const hasPending = current?.status === "pending";
  const apiName = current?.apiName ?? latestApiName;
  const nameMatch = current ? current.nameMatch : null;

  const decide = async (decision: "approved" | "rejected") => {
    if (!current) return;
    if (decision === "rejected" && reason.trim().length < 10) { toast.error(t("cus.vReasonMin")); return; }
    if (decision === "approved" && !category) { toast.error(t("cus.vCategoryRequired")); return; }
    setBusy(decision);
    try {
      const res = await fetch(`/api/admin/customers/verification/${current.id}/decide`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ decision, reason: decision === "rejected" ? reason.trim() : undefined, category: decision === "approved" ? category : undefined }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (d.error === "already_decided") toast.error(t("cus.vAlreadyDecided"));
        else if (d.error === "reason_required") toast.error(t("cus.vReasonMin"));
        else if (d.error === "category_required" || d.error === "category_not_allowed") toast.error(t("cus.vCategoryRequired"));
        else toast.error(t("cus.vDecideFailed"));
        await load();
        return;
      }
      toast.success(decision === "approved" ? t("cus.vApprovedToast") : t("cus.vRejectedToast"));
      setReason("");
      setCategory("");
      await load();
      onChanged();
    } catch {
      toast.error(t("cus.tConnErr"));
    } finally {
      setBusy(null);
    }
  };

  // Eski 0091 mexanizmi (o'zgarmagan marshrut) — faqat kutilayotgan ariza yo'q bo'lsa.
  const confirmOverride = async () => {
    if (!overrideReason.trim()) { toast.error(t("cus.reasonRequired")); return; }
    setOverrideBusy(true);
    try {
      const res = await fetch("/api/admin/customers/name-mismatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ customerId, reason: overrideReason.trim() }),
      });
      if (!res.ok) { toast.error(t("cus.tConfirmFailed")); return; }
      toast.success(t("cus.tConfirmed"));
      setOverrideReason("");
      onChanged();
    } catch { toast.error(t("cus.tConnErr")); } finally { setOverrideBusy(false); }
  };

  const statusChip = (st: Req["status"]) =>
    st === "approved" ? <span className="text-[11px] font-semibold text-[#4ADE80]">{t("cus.vStApproved")}</span>
    : st === "rejected" ? <span className="text-[11px] font-semibold text-[#FF6B85]">{t("cus.vStRejected")}</span>
    : <span className="text-[11px] font-semibold text-[#F4C76A]">{t("cus.vStPending")}</span>;

  return (
    <div className="rounded-xl border border-subtle p-4 mb-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 font-semibold text-[13px]"><ShieldCheck size={15} className="text-accent" /> {t("cus.vTitle")}</div>
        {current && statusChip(current.status)}
      </div>

      {/* Ismlar yonma-yon + tahrir */}
      <div className="grid grid-cols-2 gap-3 text-[12px] mb-1">
        <div className="min-w-0">
          <div className="text-[10px] text-muted uppercase tracking-wide">{t("cus.vDeclared")}</div>
          <div className="font-semibold break-words">{fullName || "—"}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] text-muted uppercase tracking-wide">{t("cus.vApiName")}</div>
          {/* API ismi faqat KO'RINADI (belgilab nusxalash mumkin) — bir bosishli moslashtirish yo'q */}
          <div className="font-semibold break-words select-all">{apiName || "—"}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted mb-1">
        {current && <span>ID: <span className="font-mono text-white">{current.playerId}</span></span>}
        {nameMatch === true && <span className="inline-flex items-center gap-1 text-[#4ADE80]"><CheckCircle2 size={12} /> {t("cus.vMatch")}</span>}
        {nameMatch === false && <span className="inline-flex items-center gap-1 text-[#F4C76A]"><AlertTriangle size={12} /> {t("cus.vNoMatch")}</span>}
        {current && <span>{fmt(current.submittedAt)}</span>}
      </div>
      <NameEditor customerId={customerId} fullName={fullName} onDone={() => { onChanged(); void load(); }} />

      {/* 0091 override — faqat kutilayotgan ariza YO'Q bo'lsa */}
      {nameMismatch && !hasPending && (
        <div className="mt-3 rounded-lg border border-[#F4C76A]/30 bg-[#F4C76A]/5 p-3">
          <div className="flex items-center gap-1.5 text-[12px] text-[#F4C76A] font-semibold mb-1"><AlertTriangle size={13} /> {t("cus.nameMismatchTitle")}</div>
          <div className="text-[11.5px] text-white/85 mb-2">{t("cus.playerNameLab")}: <span className="font-semibold">{nameMismatch.player_name}</span></div>
          <textarea rows={2} value={overrideReason} onChange={(e) => setOverrideReason(e.target.value)} placeholder={t("cus.reasonPh")}
            className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2" />
          <button onClick={confirmOverride} disabled={overrideBusy || !overrideReason.trim()}
            className="w-full py-1.5 rounded-lg bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80] font-semibold text-[12px] disabled:opacity-50 flex items-center justify-center gap-1.5">
            {overrideBusy ? <Loader2 size={13} className="animate-spin" /> : <CheckCircle2 size={13} />} {t("cus.confirmName")}
          </button>
        </div>
      )}

      {state === "loading" && <div className="py-3 text-center"><Loader2 size={16} className="animate-spin text-muted mx-auto" /></div>}
      {state === "error" && <p className="text-[12px] text-[#FF6B85] mt-3">{t("cus.vLoadFailed")}</p>}
      {state === "ready" && !current && <p className="text-[12px] text-muted mt-3">{t("cus.vNoRequests")}</p>}

      {state === "ready" && current && (
        <>
          {current.apiCheckFailed && (
            <div className="mt-3 rounded-lg border border-[#F4C76A]/30 bg-[#F4C76A]/10 px-3 py-2 text-[11.5px] text-[#F4C76A] flex items-start gap-1.5">
              <AlertTriangle size={13} className="shrink-0 mt-0.5" /> {t("cus.vApiFailed")}
            </div>
          )}

          {/* 4.2 Takrorlangan skrinshot — qizil */}
          {signals && signals.hashDuplicates.length > 0 && (
            <div className="mt-3 rounded-lg border border-[#FF6B85]/40 bg-[#FF6B85]/10 px-3 py-2 text-[11.5px] text-[#FF6B85]">
              <div className="flex items-center gap-1.5 font-semibold mb-1"><Copy size={13} /> {t("cus.sHashDup")}</div>
              {signals.hashDuplicates.map((d, i) => (
                <div key={`${d.requestId}-${i}`}>
                  <button onClick={() => onOpenCustomer(d.customerId)} className="underline">{d.customerName || "—"}</button>
                  {" · "}{d.which === "account" ? t("cus.vAccountShot") : t("cus.vHistoryShot")}{d.submittedAt ? ` · ${fmtTime(d.submittedAt)}` : ""}
                </div>
              ))}
              <div className="text-[10.5px] text-white/60 mt-1">{t("cus.sHashNote")}</div>
            </div>
          )}

          {/* 4.1 Bitta ID bir necha mijozda — ma'lumot (taqiq emas) */}
          {signals && signals.sharedId.length > 0 && (
            <div className="mt-3 rounded-lg border border-[#F4C76A]/30 bg-[#F4C76A]/5 px-3 py-2 text-[11.5px] text-[#F4C76A]">
              <div className="flex items-center gap-1.5 font-semibold mb-1"><Users size={13} /> {t("cus.sSharedId", { n: signals.sharedId.length })}</div>
              <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                {signals.sharedId.map((s) => (
                  <button key={s.customerId} onClick={() => onOpenCustomer(s.customerId)} className="underline">{s.name || "—"}</button>
                ))}
              </div>
              <div className="text-[10.5px] text-white/60 mt-1">{t("cus.sSharedIdNote")}</div>
            </div>
          )}

          <div className="flex gap-3 mt-3 mb-3">
            <Shot requestId={current.id} which="account" />
            <Shot requestId={current.id} which="history" />
          </div>

          {hasPending ? (
            <>
              {/* Tasdiqlash toifasi (majburiy). Ism ANIQ mos kelmasa 'self' yopiq. */}
              <div className="text-[11px] text-muted mb-1">{t("cus.vCategory")}</div>
              <div className="flex flex-col gap-1 mb-3">
                {(["self", "name_fixed", "other_person"] as Category[]).map((c) => {
                  const disabled = c === "self" && current.nameMatch !== true;
                  return (
                    <label key={c} className={`flex items-center gap-2 text-[12px] ${disabled ? "opacity-40" : "cursor-pointer"}`}>
                      <input type="radio" name={`cat-${current.id}`} value={c} disabled={disabled} checked={category === c} onChange={() => setCategory(c)} className="accent-accent" />
                      {t(`cus.vCat_${c}` as any)}
                    </label>
                  );
                })}
              </div>
              <div className="text-[11px] text-muted mb-1">{t("cus.vTemplates")}</div>
              <select value="" onChange={(e) => { const k = e.target.value; if (k && UZ_CUS[k]) setReason(UZ_CUS[k]); }}
                className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2">
                <option value="">{t("cus.vTemplatePick")}</option>
                {REJECT_TEMPLATES.map((k) => <option key={k} value={k}>{t(`cus.${k}` as any)}</option>)}
              </select>
              <textarea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("cus.vReasonPh")}
                className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2" />
              <div className="flex gap-2">
                <button onClick={() => decide("approved")} disabled={!!busy || !category}
                  className="flex-1 py-2 rounded-lg bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80] font-semibold text-[12.5px] disabled:opacity-50 flex items-center justify-center gap-1.5">
                  {busy === "approved" ? <Loader2 size={14} className="animate-spin" /> : <CheckCircle2 size={14} />} {t("cus.vApprove")}
                </button>
                <button onClick={() => decide("rejected")} disabled={!!busy || reason.trim().length < 10}
                  className="flex-1 py-2 rounded-lg bg-[#FF6B85]/15 border border-[#FF6B85]/40 text-[#FF6B85] font-semibold text-[12.5px] disabled:opacity-50 flex items-center justify-center gap-1.5">
                  {busy === "rejected" ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />} {t("cus.vReject")}
                </button>
              </div>
            </>
          ) : (
            <div className="text-[11.5px] text-muted">
              {t("cus.vDecidedBy", { who: current.reviewedBy ?? "—", when: current.reviewedAt ? fmt(current.reviewedAt) : "—" })}
              {current.status === "approved" && current.approveCategory && <div className="mt-0.5">{t("cus.vCategory")}: <span className="text-white">{t(`cus.vCat_${current.approveCategory}` as any)}</span></div>}
              {current.rejectReason && <div className="text-[#FF6B85] mt-1">{t("cus.vReason")}: {current.rejectReason}</div>}
            </div>
          )}

          {/* 4.3 Arizani kim ko'rgani */}
          {signals && signals.views.length > 0 && (
            <div className="mt-3 text-[11px] text-muted">
              {t("cus.sViewed")}: {signals.views.map((v) => `${v.who} ${formatTime(v.viewedAt, { timeZone: tz })}`).join(", ")}
              {signals.viewsExtra > 0 && <> · {t("cus.sViewedMore", { n: signals.viewsExtra })}</>}
            </div>
          )}

          {older.length > 0 && (
            <div className="mt-3">
              <button onClick={() => setOlderOpen((v) => !v)} className="flex items-center gap-1 text-[11px] font-semibold text-muted uppercase tracking-wide hover:text-white">
                {olderOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {t("cus.vHistory")} ({older.length})
              </button>
              {olderOpen && (
                <div className="space-y-1 mt-1.5">
                  {older.map((r) => (
                    <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg glass-card px-3 py-1.5 text-[11.5px]">
                      <span className="text-muted">{fmt(r.submittedAt)} · ID <span className="font-mono">{r.playerId}</span></span>
                      <span className="text-right">
                        {statusChip(r.status)}
                        {r.rejectReason && <span className="block text-[10.5px] text-muted truncate max-w-[180px]">{r.rejectReason}</span>}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
