"use client";

import React, { useCallback, useEffect, useState } from "react";
import { ShieldCheck, CheckCircle2, XCircle, AlertTriangle, Loader2, Eye } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDate } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { toast } from "@/lib/ui/toast";
import { SignedImageViewer } from "@/lib/ui/SignedImageViewer";
import { dictionaries } from "@/lib/i18n/dictionaries";

// Rad etish shablonlari (0109). Ro'yxatdagi nom operator tilida; tanlanganda
// matn maydoniga O'ZBEKCHA matn tushadi (mijozga o'zbekcha boradi) va
// operator uni tahrirlay oladi (>= 10 belgi sharti saqlanadi).
const REJECT_TEMPLATES = ["rtUnreadable", "rtWrongPage", "rtHistoryIncomplete", "rtIdMismatch", "rtNameNoExplain", "rtForeignSource"] as const;
const UZ_CUS = (dictionaries.uz as unknown as { cus: Record<string, string> }).cus;
type Category = "self" | "name_fixed" | "other_person";

// =========================================================
// Mijoz tafsilot oynasi ichidagi "Tasdiqlash" bo'limi (0108).
// Faqat customers.verify ruxsati bor xodimga ko'rinadi (API 403 bo'lsa
// bo'lim umuman chizilmaydi). Skrinshotlar FAQAT "Ko'rish" bosilganda
// yuklanadi — har ko'rish serverda customer_verification_views'ga yoziladi.
// =========================================================

type Req = {
  id: string; status: "pending" | "approved" | "rejected"; playerId: string;
  declaredName: string | null; apiName: string | null; nameMatch: boolean | null; apiCheckFailed: boolean;
  submittedAt: string; reviewedBy: string | null; reviewedAt: string | null; rejectReason: string | null;
  approveCategory?: Category | null;
};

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

export function VerificationSection({ customerId, onDecided }: { customerId: string; onDecided: () => void }) {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const fmt = (s: string) => formatDate(s, { timeZone: tz });
  const [state, setState] = useState<"loading" | "hidden" | "error" | "ready">("loading");
  const [requests, setRequests] = useState<Req[]>([]);
  const [orderCount, setOrderCount] = useState<number | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<null | "approved" | "rejected">(null);
  const [category, setCategory] = useState<Category | "">("");

  const load = useCallback(async () => {
    setState("loading");
    try {
      const res = await fetch(`/api/admin/customers/verification?customerId=${encodeURIComponent(customerId)}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setState("hidden"); return; }
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) { setState("error"); return; }
      setRequests(d.requests ?? []);
      setOrderCount(d.orderCount ?? null);
      setState("ready");
    } catch {
      setState("error");
    }
  }, [customerId]);
  useEffect(() => { void load(); }, [load]);

  if (state === "hidden") return null;
  if (state === "loading") return <div className="py-3 text-center"><Loader2 size={16} className="animate-spin text-muted mx-auto" /></div>;
  if (state === "error") return <p className="text-[12px] text-[#FF6B85] mb-4">{t("cus.vLoadFailed")}</p>;
  if (requests.length === 0) {
    return (
      <div className="rounded-xl border border-subtle p-3.5 mb-4 text-[12px] text-muted flex items-center gap-2">
        <ShieldCheck size={15} /> {t("cus.vNoRequests")}
      </div>
    );
  }

  const current = requests[0];
  const older = requests.slice(1);

  const decide = async (decision: "approved" | "rejected") => {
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
      onDecided();
    } catch {
      toast.error(t("cus.tConnErr"));
    } finally {
      setBusy(null);
    }
  };

  const statusChip = (st: Req["status"]) =>
    st === "approved" ? <span className="text-[11px] font-semibold text-[#4ADE80]">{t("cus.vStApproved")}</span>
    : st === "rejected" ? <span className="text-[11px] font-semibold text-[#FF6B85]">{t("cus.vStRejected")}</span>
    : <span className="text-[11px] font-semibold text-[#F4C76A]">{t("cus.vStPending")}</span>;

  return (
    <div className="rounded-xl border border-subtle p-4 mb-4">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-2 font-semibold text-[13px]"><ShieldCheck size={15} className="text-accent" /> {t("cus.vTitle")}</div>
        {statusChip(current.status)}
      </div>

      <div className="grid grid-cols-2 gap-3 text-[12px] mb-2">
        <div className="min-w-0">
          <div className="text-[10px] text-muted uppercase tracking-wide">{t("cus.vDeclared")}</div>
          <div className="font-semibold break-words">{current.declaredName || "—"}</div>
        </div>
        <div className="min-w-0">
          <div className="text-[10px] text-muted uppercase tracking-wide">{t("cus.vApiName")}</div>
          <div className="font-semibold break-words">{current.apiName || "—"}</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11.5px] text-muted mb-3">
        <span>ID: <span className="font-mono text-white">{current.playerId}</span></span>
        {current.nameMatch === true && <span className="inline-flex items-center gap-1 text-[#4ADE80]"><CheckCircle2 size={12} /> {t("cus.vMatch")}</span>}
        {current.nameMatch === false && <span className="inline-flex items-center gap-1 text-[#F4C76A]"><AlertTriangle size={12} /> {t("cus.vNoMatch")}</span>}
        {orderCount != null && <span>{t("cus.vOrders", { n: orderCount })}</span>}
        <span>{fmt(current.submittedAt)}</span>
      </div>
      {current.apiCheckFailed && (
        <div className="rounded-lg border border-[#F4C76A]/30 bg-[#F4C76A]/10 px-3 py-2 text-[11.5px] text-[#F4C76A] mb-3 flex items-start gap-1.5">
          <AlertTriangle size={13} className="shrink-0 mt-0.5" /> {t("cus.vApiFailed")}
        </div>
      )}

      <div className="flex gap-3 mb-3">
        <Shot requestId={current.id} which="account" />
        <Shot requestId={current.id} which="history" />
      </div>

      {current.status === "pending" ? (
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

      {older.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-1.5">{t("cus.vHistory")} ({older.length})</div>
          <div className="space-y-1">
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
        </div>
      )}
    </div>
  );
}
