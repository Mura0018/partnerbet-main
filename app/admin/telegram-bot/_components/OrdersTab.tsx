"use client";

import React, { useEffect, useRef, useState } from "react";
import { formatPhone, formatAccountId, formatDateTime } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import Link from "next/link";
import { Wallet, Users as UsersIcon, MapPin, MessageCircle, Send, CreditCard, Check, Loader2, X, Headset, CheckCircle2, AlertCircle, UserCheck, Search, Paperclip, ChevronLeft, ChevronRight, Mic, Trash2, Reply, Palette, Lock, ZoomIn, ZoomOut } from "lucide-react";
import { createClient } from "@/lib/supabase";
import { Can, useCurrentProfile } from "@/lib/auth/permissions";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { useHistoryNav } from "@/lib/nav/useHistoryNav";
import { Appear, useDelayedFlag } from "@/lib/ui/appear";
import { startTimeout } from "@/lib/net/timeout";
import { matchCustomerName } from "@/lib/customers/nameMatch";
import { useVoiceRecorder, blobToBase64, formatDuration } from "@/lib/audio/useVoiceRecorder";
import { LuxuryCard } from "@/lib/ui/LuxuryCard";
import { chatThemeGradient } from "@/lib/ui/chatThemes";
import { ThemePicker } from "@/lib/ui/ThemePicker";
import { toast } from "@/lib/ui/toast";
import { Select } from "@/lib/ui/Select";

const REJECT_REASON_KEYS = ["ord.rt1", "ord.rt2", "ord.rt3", "ord.rt4", "ord.rt5"];


type Order = {
  id: string;
  type: "topup" | "withdraw";
  platform: string;
  account_id: string;
  amount: number;
  payment_method: string;
  withdraw_code: string | null;
  payout_details: string | null;
  recipient_name: string | null;
  receipt_path: string | null;
  status: "pending" | "completed" | "rejected";
  operator_note: string | null;
  operator_id: string | null;
  claimed_by: string | null;
  payment_operator_id: string | null;
  received_account_number: string | null;
  received_holder_name: string | null;
  player_name: string | null;
  auto_processed: boolean;
  payout_status: "none" | "pending" | "success" | "failed";
  payout_attempt_count: number;
  deposit_status: "none" | "pending" | "success" | "failed";
  handoff_open: boolean;
  sla_deadline: string | null;
  created_at: string;
  customers: { phone: string; full_name: string | null } | null;
};

const ORDER_STATUS_FILTERS: { id: "pending" | "completed" | "rejected" | "all"; labelKey: string }[] = [
  { id: "pending", labelKey: "ord.fPending" },
  { id: "completed", labelKey: "ord.fCompleted" },
  { id: "rejected", labelKey: "ord.fRejected" },
  { id: "all", labelKey: "ord.fAll" },
];

// Chek ko'ruvchi — SupportImage (SupportTab) naqshi: xato bo'lsa aniq xabar +
// qayta urinish, abadiy "yuklanmoqda" yo'q. Qo'shimcha: imzolangan URL so'rovi
// 10 s timeout bilan; rasm o'zi ochilmasa (onError — fayl buzilgan yoki 5 daq.
// lik havola muddati o'tgan) ham xabar chiqadi; to'liq ekranda kattalashtirish
// (tugmalar yoki rasmni bosish), yopish tugmasi, Esc va fonni bosish bilan yopish.
const RECEIPT_ZOOMS = [1, 1.5, 2, 3];

function ReceiptViewer({ path }: { path: string }) {
  const { t } = useLocale();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState<null | "url" | "image">(null);
  const [attempt, setAttempt] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [zoom, setZoom] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    setFailed(null);
    const tmo = startTimeout(10000);
    fetch(`/api/admin/telegram-orders/receipt-url?path=${encodeURIComponent(path)}`, { signal: tmo.signal, cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (cancelled) return;
        if (r.ok && data?.url) setUrl(data.url);
        else setFailed("url");
      })
      .catch(() => { if (!cancelled) setFailed("url"); })
      .finally(() => tmo.clear());
    return () => { cancelled = true; tmo.clear(); };
  }, [path, attempt]);
  const showLoading = useDelayedFlag(!url && !failed);

  const close = () => { setExpanded(false); setZoom(0); };
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  // Xato: yangi imzolangan havola bilan qayta urinish (muddati o'tgan bo'lsa ham).
  const retry = () => { close(); setAttempt((a) => a + 1); };

  if (failed) {
    return (
      <p className="text-[12px] text-[#FF6B85]">
        {failed === "image" ? t("ord.receiptImgFailed") : t("ord.receiptFailed")}{" "}
        <button type="button" onClick={retry} className="underline text-muted hover:text-white">
          {t("ord.receiptRetry")}
        </button>
      </p>
    );
  }
  if (!url) return showLoading ? <p className="text-[12px] text-muted">{t("ord.receiptLoading")}</p> : null;

  const scale = RECEIPT_ZOOMS[zoom];
  const zoomed = zoom > 0;
  const btn = "w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white disabled:opacity-30";

  return (
    <>
      <img
        src={url}
        alt={t("ord.receipt")}
        onClick={() => setExpanded(true)}
        onError={() => setFailed("image")}
        className="w-full max-h-56 object-contain rounded-lg border border-subtle cursor-zoom-in bg-black/20 transition-transform active:scale-[0.98]"
      />
      {expanded && (
        <div className="fixed inset-0 bg-black/85 z-[60]" onClick={close} role="dialog" aria-modal="true">
          <div className="absolute top-3 right-3 z-10 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} aria-label={t("ord.receiptZoomOut")} title={t("ord.receiptZoomOut")}>
              <ZoomOut size={17} />
            </button>
            <span className="text-[11px] text-white/70 font-mono w-9 text-center">{Math.round(scale * 100)}%</span>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.min(RECEIPT_ZOOMS.length - 1, z + 1))} disabled={zoom === RECEIPT_ZOOMS.length - 1} aria-label={t("ord.receiptZoomIn")} title={t("ord.receiptZoomIn")}>
              <ZoomIn size={17} />
            </button>
            <button type="button" className={btn} onClick={close} aria-label={t("ord.receiptClose")} title={t("ord.receiptClose")}>
              <X size={18} />
            </button>
          </div>
          <div className={`w-full h-full overflow-auto p-5 ${zoomed ? "" : "flex items-center justify-center"}`}>
            <img
              src={url}
              alt={t("ord.receipt")}
              onClick={(e) => { e.stopPropagation(); setZoom((z) => (z === 0 ? 2 : 0)); }}
              onError={() => setFailed("image")}
              style={zoomed ? { height: `${scale * 100}%`, width: "auto", maxWidth: "none", maxHeight: "none" } : undefined}
              className={`rounded-lg ${zoomed ? "mx-auto cursor-zoom-out" : "max-w-full max-h-full object-contain cursor-zoom-in"}`}
            />
          </div>
        </div>
      )}
    </>
  );
}

// 5-BOSQICH: telefon tasdiqi. Operator mijozга qo'ng'iroq qilib "shuncha
// summa qabul qildingizmi?" deб so'raganда javobни qayd qiladi (Ha/Yo'q +
// summa + izoh). Qaydlar tarix (dalil) — o'chirilmaydi. Ixtiyoriy: buyurtma
// bajarilishini bloklamaydi, alohida bo'lim.
function PhoneConfirmSection({ order, operatorNames }: { order: Order; operatorNames: Record<string, string> }) {
  const supabase = createClient();
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const [rows, setRows] = useState<{ id: string; operator_id: string | null; confirmed: boolean; amount: number | null; note: string | null; created_at: string }[]>([]);
  const [amount, setAmount] = useState(String(order.amount));
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState<"yes" | "no" | null>(null);
  const [err, setErr] = useState("");

  const load = async () => {
    const { data } = await supabase
      .from("order_confirmations")
      .select("id, operator_id, confirmed, amount, note, created_at")
      .eq("order_id", order.id)
      .order("created_at", { ascending: false });
    setRows((data as any[]) ?? []);
  };
  useEffect(() => { load(); }, [order.id]);

  const submit = async (confirmed: boolean) => {
    setErr("");
    setSubmitting(confirmed ? "yes" : "no");
    try {
      const res = await fetch("/api/admin/telegram-orders/confirm-phone", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, confirmed, amount: confirmed ? Number(amount) || null : null, note: note.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setErr(data.error === "not_responsible" ? t("ord.notResponsible") : t("ord.confirmFailed"));
        return;
      }
      setNote("");
      load();
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="rounded-xl glass-card p-3.5 mb-4">
      <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2.5">📞 {t("ord.phoneConfirm")}</div>
      <div className="flex items-center gap-2 mb-2">
        <input
          type="number"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          placeholder={t("ord.amount")}
          className="w-36 bg-white/5 border border-subtle rounded-lg py-1.5 px-2.5 text-[12px] outline-none focus:border-accent"
        />
        <span className="text-[11px] text-muted">{t("ord.receivedQ")}</span>
      </div>
      <textarea
        rows={2}
        value={note}
        onChange={(e) => setNote(e.target.value)}
        placeholder={t("ord.noteOptional")}
        className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2"
      />
      {err && <div className="rounded-lg bg-[#FF6B85]/10 border border-[#FF6B85]/30 text-[#FF6B85] text-[11px] px-3 py-2 mb-2">{err}</div>}
      <div className="flex gap-2">
        <button
          onClick={() => submit(true)}
          disabled={submitting !== null}
          className="flex-1 py-2 rounded-lg bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80] font-semibold text-[12px] disabled:opacity-50"
        >
          {submitting === "yes" ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("ord.yesReceived")}
        </button>
        <button
          onClick={() => submit(false)}
          disabled={submitting !== null}
          className="flex-1 py-2 rounded-lg bg-[#FF6B85]/15 border border-[#FF6B85]/40 text-[#FF6B85] font-semibold text-[12px] disabled:opacity-50"
        >
          {submitting === "no" ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("ord.no")}
        </button>
      </div>
      {rows.length > 0 && (
        <div className="mt-3 space-y-1.5 border-t border-subtle pt-2.5">
          {rows.map((r) => (
            <div key={r.id} className="text-[11px] text-muted">
              <span className={r.confirmed ? "text-[#4ADE80]" : "text-[#FF6B85]"}>
                {r.confirmed ? `✅ ${t("ord.yesShort")}${r.amount != null ? `, ${Number(r.amount).toLocaleString("ru-RU")} ${t("common.som")}` : ""}` : `❌ ${t("ord.noShort")}`}
              </span>
              {" · "}
              {r.operator_id ? (operatorNames[r.operator_id] ?? t("ord.operator")) : t("ord.operator")}
              {" · "}
              {formatDateTime(r.created_at, { timeZone: tz })}
              {r.note ? ` · ${r.note}` : ""}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ResolveModal({ order, operatorNames, isSuperAdmin, currentUserId, onClose, onDone }: { order: Order; operatorNames: Record<string, string>; isSuperAdmin: boolean; currentUserId: string | null; onClose: () => void; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState<"completed" | "rejected" | null>(null);
  const [apiError, setApiError] = useState("");
  const { t } = useLocale();

  // W2.6: withdraw uchun ikki bosqichli payout — "[1] 1xbetdan yechib
  // olish" muvaffaqiyatli bo'lgach ("payoutState"), "[2] Mijozga pul
  // yuborish" (mavjud "Bajarildi"/completed) ochiladi. payoutState
  // order.payout_status'dan boshlanadi, muvaffaqiyatli chaqiruvdan
  // keyin modal yopilmasdan lokal yangilanadi.
  const [payoutState, setPayoutState] = useState(order.payout_status);
  const [payoutBusy, setPayoutBusy] = useState(false);
  const [payoutError, setPayoutError] = useState("");
  const [manualMode, setManualMode] = useState(false);
  // W2 qo'shimcha: mijoz/hisob avtomatik urinishlarda bloklangan bo'lsa —
  // qizil ogohlantirish (manual rejimda ham, chunki bu faqat KO'RSATISH,
  // qo'lda tasdiqlashni to'smaydi).
  const [blockedWarning, setBlockedWarning] = useState<{ reason?: string; until?: string } | null>(null);

  // BOSQICH D: topup depozit holat-mashinasi (payout ko'zgusi). "Bajarildi"
  // bosilганda status/route.ts atomik lock + Deposit qiladi; timeout bo'lsa
  // depositState 'pending'da qoladi va super_admin uchun qo'lda hal qilish
  // (deposit-resolve-stuck) ko'rinadi.
  const [depositState, setDepositState] = useState(order.deposit_status ?? "none");
  const [depStuckOutcome, setDepStuckOutcome] = useState<"success" | "failed" | null>(null);
  const [depStuckReason, setDepStuckReason] = useState("");
  const [depStuckBusy, setDepStuckBusy] = useState(false);
  const [depStuckError, setDepStuckError] = useState("");

  // W2: rekvizit endi mas'ul operatorga (yoki super_adminga) DOIM ko'rinadi
  // — payout_status'ga bog'liq emas. Boshqa operator (mas'ul bo'lmagan)
  // uchun niqoblangan qoladi.
  const isResponsible = isSuperAdmin || (!!currentUserId && order.claimed_by === currentUserId);

  // W2: rekvizit OCHILGANDA (mas'ul operator ko'rganda) requisite_reveals'ga
  // qayd etiladi — topup bilan bir xil "har ko'rsatish qayd etiladi" naqshi.
  useEffect(() => {
    if (order.type === "withdraw" && isResponsible && order.payout_details) {
      fetch("/api/admin/telegram-orders/reveal-requisite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id }),
      }).catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [order.id, isResponsible]);

  // W2 qo'shimcha (super_admin, pending-stuck): "Payout holatini qo'lda hal qilish".
  const [stuckOutcome, setStuckOutcome] = useState<"success" | "failed" | null>(null);
  const [stuckReason, setStuckReason] = useState("");
  const [stuckBusy, setStuckBusy] = useState(false);
  const [stuckError, setStuckError] = useState("");

  const resolveStuckPayout = async () => {
    if (!stuckOutcome || !stuckReason.trim()) { setStuckError(t("ord.reasonRequired")); return; }
    setStuckBusy(true);
    setStuckError("");
    try {
      const res = await fetch("/api/admin/telegram-orders/payout-resolve-stuck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, outcome: stuckOutcome, reason: stuckReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setStuckError(data.error ?? t("ord.genericError")); return; }
      setPayoutState(data.payoutStatus);
      setStuckOutcome(null);
      setStuckReason("");
    } catch {
      setStuckError(t("ord.genericError"));
    } finally {
      setStuckBusy(false);
    }
  };

  // BOSQICH D: super_admin osilib qolgan (pending) topup depozitini qo'lda
  // hal qiladi — payout resolveStuckPayout ko'zgusi.
  const resolveStuckDeposit = async () => {
    if (!depStuckOutcome || !depStuckReason.trim()) { setDepStuckError(t("ord.reasonRequired")); return; }
    setDepStuckBusy(true);
    setDepStuckError("");
    try {
      const res = await fetch("/api/admin/telegram-orders/deposit-resolve-stuck", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, outcome: depStuckOutcome, reason: depStuckReason.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setDepStuckError(data.error ?? t("ord.genericError")); return; }
      setDepositState(data.depositStatus);
      setDepStuckOutcome(null);
      setDepStuckReason("");
    } catch {
      setDepStuckError(t("ord.genericError"));
    } finally {
      setDepStuckBusy(false);
    }
  };

  const CASHDESK_ERROR_LABELS: Record<string, string> = {
    not_configured: t("ord.cd_not_configured"),
    network_error: t("ord.cd_network"),
    request_failed: t("ord.cd_request"),
    signature_error_401: t("ord.cd_sign401"),
    signature_error_403: t("ord.cd_sign403"),
  };

  const triggerPayout = async (manual = false) => {
    setPayoutError("");
    setPayoutBusy(true);
    try {
      const res = await fetch("/api/admin/telegram-orders/payout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, manual: manual || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (data.blocked) setBlockedWarning(data.blocked);
      if (!res.ok) {
        if (data.error === "not_configured") { setManualMode(true); return; }
        if (data.error === "already_in_progress") { setPayoutError(t("ord.payoutInProgress")); return; }
        if (data.error === "payout_blocked") { setPayoutError(t("ord.payoutBlocked")); setBlockedWarning({ reason: data.reason, until: data.until }); return; }
        if (data.error === "code_invalid") {
          // Operator uchun kassa javobi to'liq (Message + MessageId) — yashirilmaydi.
          const detail = data.apiMessage || data.apiMessageId != null ? ` ${t("ord.cd_apiRejected", { msg: data.apiMessage ?? "—", id: data.apiMessageId ?? "—" })}` : "";
          setPayoutError(`${t("ord.payoutCodeInvalid")}${detail}`);
          setPayoutState("none");
          return;
        }
        if (data.payoutStatus === "pending") { setPayoutError(t("ord.payoutCheckStatus")); setPayoutState("pending"); return; }
        if (data.payoutStatus === "failed") {
          if (!CASHDESK_ERROR_LABELS[data.error]) console.error("[orders] payout xatosi:", data.error);
          setPayoutError(CASHDESK_ERROR_LABELS[data.error] ?? t("ord.genericError"));
          setPayoutState("failed");
          return;
        }
        setPayoutError(t("ord.genericError"));
        return;
      }
      setPayoutState("success");
      setManualMode(false);
    } catch {
      setPayoutError(t("ord.genericError"));
    } finally {
      setPayoutBusy(false);
    }
  };

  const resolve = async (status: "completed" | "rejected") => {
    setApiError("");
    setSubmitting(status);
    try {
      const res = await fetch("/api/admin/telegram-orders/status", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: order.id, status, note: note.trim() || undefined }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        // BOSQICH D: topup depozit idempotentligi javoblari.
        if (data.error === "timeout_check_status") { setApiError(t("ord.depositCheckStatus")); setDepositState("pending"); return; }
        if (data.error === "deposit_in_progress") { setApiError(t("ord.depositInProgress")); if (data.depositStatus) setDepositState(data.depositStatus); return; }
        if (data.error === "dry_run_active") { setApiError(t("ord.dryRunActive")); return; }
        if (data.error === "insufficient_cashdesk_limit") {
          setApiError(t("ord.insufficientLimit", { available: Number(data.available).toLocaleString("ru-RU"), amount: Number(data.amount).toLocaleString("ru-RU") }));
          return;
        }
        if (data.error === "cashdesk_failed") {
          if (data.depositStatus) setDepositState(data.depositStatus);
          if (data.detail === "api_rejected") {
            // Kassa HTTP 200 bilan ANIQ rad etdi (Success:false) — operatorga to'liq sabab.
            setApiError(t("ord.cd_apiRejected", { msg: data.apiMessage ?? "—", id: data.apiMessageId ?? "—" }));
          } else {
            if (!CASHDESK_ERROR_LABELS[data.detail]) console.error("[orders] kassa xatosi:", data.detail);
            setApiError(CASHDESK_ERROR_LABELS[data.detail] ?? t("ord.cd_error"));
          }
        } else if (data.error === "reason_required") {
          setApiError(t("ord.reasonRequired"));
        } else {
          setApiError(t("ord.genericError"));
        }
        return;
      }
      onDone();
    } finally {
      setSubmitting(null);
    }
  };

  const Row = ({ label, value, highlight }: { label: string; value: React.ReactNode; highlight?: boolean }) => (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-subtle last:border-0">
      <span className="text-[12px] text-muted shrink-0">{label}</span>
      <span className={`text-[13px] text-right ${highlight ? "font-semibold text-white" : ""}`}>{value}</span>
    </div>
  );

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-5">
      <div className="w-full max-w-md rounded-2xl border border-subtle bg-panel p-6 max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between mb-1">
          <h2 className="font-bold text-[16px]">{order.type === "topup" ? t("ord.topup") : t("ord.withdraw")}</h2>
          <button onClick={onClose} aria-label="Yopish"><X size={18} /></button>
        </div>
        <div className="text-[22px] font-extrabold mb-4">{Number(order.amount).toLocaleString("ru-RU")} {t("common.som")}</div>

        {order.type === "withdraw" && payoutState === "success" && (
          <div className="rounded-lg bg-[#4ADE80]/10 border border-[#4ADE80]/30 text-[#4ADE80] text-[12px] px-3 py-2.5 mb-4">
            {t("ord.payoutSuccess")}
          </div>
        )}

        {/* Verification checks — the things an operator must actually look at */}
        <div className="rounded-xl glass-card p-3.5 mb-4">
          <div className="text-[11px] font-semibold text-muted uppercase tracking-wide mb-2.5">{t("ord.checks")}</div>

          <div className="flex items-center gap-2 mb-3">
            {order.player_name ? (
              <>
                <CheckCircle2 size={15} className="text-[#4ADE80] shrink-0" />
                <span className="text-[13px]">
                  {t("ord.player")}: <span className="font-semibold text-[#4ADE80]">{order.player_name}</span>
                  <span className="text-[10px] text-[#5b6f85] ml-1">{t("ord.verifiedApi")}</span>
                </span>
              </>
            ) : (
              <>
                <AlertCircle size={15} className="text-[#F4C76A] shrink-0" />
                <span className="text-[13px] text-[#F4C76A]">{t("ord.playerUnverified")}</span>
              </>
            )}
          </div>

          {/* Ism nomuvofiqligi — to'siq emas, faqat belgi. Mijoz boshqa
              odamning hisobini to'ldirayotgan bo'lishi mumkin; qaror operatorniki. */}
          {matchCustomerName(order.customers?.full_name, order.player_name) === "mismatched" && (
            <div className="rounded-lg border border-[#F4C76A]/30 bg-[#F4C76A]/10 px-3 py-2.5 mb-3">
              <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[#F4C76A] mb-2">
                <AlertCircle size={14} className="shrink-0" />
                {t("ord.nameMismatchTitle")}
              </div>
              <div className="grid grid-cols-2 gap-2 text-[12px]">
                <div className="min-w-0">
                  <div className="text-[10px] text-muted uppercase tracking-wide">{t("ord.nameRegistered")}</div>
                  <div className="font-semibold break-words">{order.customers?.full_name}</div>
                </div>
                <div className="min-w-0">
                  <div className="text-[10px] text-muted uppercase tracking-wide">{t("ord.namePlatform")}</div>
                  <div className="font-semibold break-words">{order.player_name}</div>
                </div>
              </div>
              <p className="text-[11px] text-muted mt-2">{t("ord.nameMismatchHint")}</p>
            </div>
          )}

          {order.type === "topup" && (
            <div className="mb-3 rounded-lg bg-accent/10 border border-accent/25 px-3 py-2.5">
              <div className="text-[11px] text-accent font-semibold mb-1">{t("ord.paymentPlace")}</div>
              {order.received_account_number ? (
                <div className="text-[13px]">
                  <span className="font-semibold">{order.received_account_number}</span>
                  {order.received_holder_name && <span className="text-muted"> — {order.received_holder_name}</span>}
                  <div className="text-[11px] text-muted mt-0.5">
                    {t("ord.operator")}: <span className="font-semibold text-white">
                      {order.payment_operator_id ? (operatorNames[order.payment_operator_id] ?? t("ord.unknown")) : t("ord.unknown")}
                    </span>
                  </div>
                </div>
              ) : (
                <p className="text-[12px] text-[#F4C76A]">{t("ord.notRecorded")}</p>
              )}
            </div>
          )}

          {order.type === "topup" && (
            <div>
              <div className="text-[12px] text-muted mb-1.5">{t("ord.receipt")}</div>
              {order.receipt_path ? (
                <ReceiptViewer path={order.receipt_path} />
              ) : (
                <p className="text-[12px] text-[#FF6B85]">{t("ord.noReceipt")}</p>
              )}
            </div>
          )}

          {order.type === "withdraw" && (
            <div className="flex items-center gap-2">
              <UserCheck size={15} className="text-accent shrink-0" />
              <span className="text-[13px]">
                {/* W2 qo'shimcha: rekvizit mas'ul operatorga (yoki
                    super_adminga) DOIM ko'rinadi — payout_status'ga bog'liq
                    emas. Boshqa operator uchun niqoblangan. */}
                {isResponsible ? (
                  <>{t("ord.recipient")}: <span className="font-semibold">{order.recipient_name || "—"}</span></>
                ) : (
                  <span className="text-muted">{t("ord.recipient")}: ●●●●●●●</span>
                )}
              </span>
            </div>
          )}
        </div>

        {/* Order details */}
        <div className="rounded-xl glass-card p-3.5 mb-4">
          <Row label={t("ord.customer")} value={order.customers?.full_name || formatPhone(order.customers?.phone)} />
          <Row label={t("ord.platform")} value={order.platform} />
          <Row label={t("ord.accountId")} value={order.account_id} />
          <Row label={t("ord.method")} value={order.payment_method} />
          {order.withdraw_code && <Row label={t("ord.withdrawCode")} value={<span className="font-mono">{order.withdraw_code}</span>} highlight />}
          {order.payout_details && (order.type !== "withdraw" || isResponsible) && (
            <Row label={t("ord.recipientNum")} value={order.payout_details} highlight />
          )}
        </div>

        {/* 5-BOSQICH: telefon tasdiqi — pending va hal qilingan buyurtmalar uchun ham (dalil) */}
        <PhoneConfirmSection order={order} operatorNames={operatorNames} />

        {order.status === "pending" ? (
        <>
        {/* W2.6: withdraw uchun ikki ketma-ket tugma — [2] faqat [1]
            muvaffaqiyatli bo'lgandan keyin ochiladi. */}
        {order.type === "withdraw" && (
          <div className="mb-3">
            {/* W2 qo'shimcha: bloklangan mijoz/hisob — qizil ogohlantirish,
                manual rejimda ham (bu faqat ko'rsatish, to'smaydi). */}
            {blockedWarning && (
              <div className="rounded-lg bg-[#FF6B85]/15 border border-[#FF6B85]/40 text-[#FF6B85] text-[12px] px-3 py-2.5 mb-2.5 font-semibold">
                ⚠️ {t("ord.payoutBlocked")} {blockedWarning.reason ? `(${blockedWarning.reason})` : ""}
              </div>
            )}
            {payoutError && (
              <div className="rounded-lg bg-[#FF6B85]/10 border border-[#FF6B85]/30 text-[#FF6B85] text-[12px] px-3 py-2.5 mb-2.5">
                {payoutError}
              </div>
            )}
            {manualMode ? (
              <div className="rounded-lg bg-[#F4C76A]/10 border border-[#F4C76A]/30 text-[#F4C76A] text-[12px] px-3 py-2.5 mb-2.5">
                {t("ord.manualPrompt")}
              </div>
            ) : null}
            <button
              onClick={() => triggerPayout(manualMode)}
              disabled={payoutBusy || payoutState === "success" || payoutState === "pending"}
              className={`w-full py-2.5 rounded-lg font-semibold text-[13px] disabled:opacity-50 flex items-center justify-center gap-1.5 ${
                payoutState === "success" ? "bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80]" : "bg-white/10 border border-subtle text-white"
              }`}
            >
              {payoutBusy ? <Loader2 size={14} className="animate-spin" /> : payoutState === "success" ? <CheckCircle2 size={14} /> : null}
              {payoutState === "success" ? t("ord.payoutSuccess") : manualMode ? t("ord.manualConfirmBtn") : t("ord.payoutBtn1")}
            </button>

            {/* W2 qo'shimcha: "osilib qolgan" (timeout) payout — FAQAT
                super_admin, 1xbet/kassa balansini QO'LDA tekshirgandan keyin. */}
            {payoutState === "pending" && isSuperAdmin && (
              <div className="mt-2.5 rounded-lg bg-white/[0.04] border border-subtle p-3">
                <div className="flex items-center gap-1.5 text-[11.5px] text-[#F4C76A] mb-2 font-semibold">
                  <AlertCircle size={13} className="shrink-0" /> {t("ord.stuckWarning")}
                </div>
                <div className="flex gap-1.5 mb-2">
                  <button
                    type="button"
                    onClick={() => setStuckOutcome("success")}
                    className={`flex-1 py-1.5 rounded-lg text-[12px] font-semibold border ${stuckOutcome === "success" ? "bg-[#4ADE80]/20 border-[#4ADE80]/50 text-[#4ADE80]" : "bg-white/5 border-subtle text-muted"}`}
                  >
                    {t("ord.stuckSuccess")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setStuckOutcome("failed")}
                    className={`flex-1 py-1.5 rounded-lg text-[12px] font-semibold border ${stuckOutcome === "failed" ? "bg-[#FF6B85]/20 border-[#FF6B85]/50 text-[#FF6B85]" : "bg-white/5 border-subtle text-muted"}`}
                  >
                    {t("ord.stuckFailed")}
                  </button>
                </div>
                {stuckOutcome && (
                  <>
                    <textarea
                      rows={2}
                      value={stuckReason}
                      onChange={(e) => setStuckReason(e.target.value)}
                      placeholder={t("ord.stuckReasonPh")}
                      className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2"
                    />
                    {stuckError && <p className="text-[11px] text-[#FF6B85] mb-2">{stuckError}</p>}
                    <button
                      onClick={resolveStuckPayout}
                      disabled={stuckBusy || !stuckReason.trim()}
                      className="w-full py-2 rounded-lg bg-white/10 border border-subtle text-white font-semibold text-[12px] disabled:opacity-50"
                    >
                      {stuckBusy ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("ord.stuckConfirm")}
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
        )}
        {/* BOSQICH D: topup depozit "osilib qolgan" (timeout) — FAQAT
            super_admin, 1xbet/kassa balansini QO'LDA tekshirgandan keyin.
            payout stuck-resolution ko'zgusi. */}
        {order.type === "topup" && depositState === "pending" && isSuperAdmin && (
          <div className="mb-3 rounded-lg bg-white/[0.04] border border-subtle p-3">
            <div className="flex items-center gap-1.5 text-[11.5px] text-[#F4C76A] mb-2 font-semibold">
              <AlertCircle size={13} className="shrink-0" /> {t("ord.stuckWarning")}
            </div>
            <div className="flex gap-1.5 mb-2">
              <button
                type="button"
                onClick={() => setDepStuckOutcome("success")}
                className={`flex-1 py-1.5 rounded-lg text-[12px] font-semibold border ${depStuckOutcome === "success" ? "bg-[#4ADE80]/20 border-[#4ADE80]/50 text-[#4ADE80]" : "bg-white/5 border-subtle text-muted"}`}
              >
                {t("ord.depStuckSuccess")}
              </button>
              <button
                type="button"
                onClick={() => setDepStuckOutcome("failed")}
                className={`flex-1 py-1.5 rounded-lg text-[12px] font-semibold border ${depStuckOutcome === "failed" ? "bg-[#FF6B85]/20 border-[#FF6B85]/50 text-[#FF6B85]" : "bg-white/5 border-subtle text-muted"}`}
              >
                {t("ord.depStuckFailed")}
              </button>
            </div>
            {depStuckOutcome && (
              <>
                <textarea
                  rows={2}
                  value={depStuckReason}
                  onChange={(e) => setDepStuckReason(e.target.value)}
                  placeholder={t("ord.stuckReasonPh")}
                  className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[12px] outline-none focus:border-accent mb-2"
                />
                {depStuckError && <p className="text-[11px] text-[#FF6B85] mb-2">{depStuckError}</p>}
                <button
                  onClick={resolveStuckDeposit}
                  disabled={depStuckBusy || !depStuckReason.trim()}
                  className="w-full py-2 rounded-lg bg-white/10 border border-subtle text-white font-semibold text-[12px] disabled:opacity-50"
                >
                  {depStuckBusy ? <Loader2 size={13} className="animate-spin mx-auto" /> : t("ord.stuckConfirm")}
                </button>
              </>
            )}
          </div>
        )}
        <div className="flex gap-1.5 mb-2 overflow-x-auto min-w-0">
          {REJECT_REASON_KEYS.map((tpl, i) => (
            <button
              key={i}
              type="button"
              onClick={() => setNote(t(tpl as any))}
              className="shrink-0 text-[11px] px-2.5 py-1.5 rounded-full bg-white/5 border border-subtle text-muted hover:text-white hover:border-accent/40 whitespace-nowrap"
            >
              {t(tpl as any)}
            </button>
          ))}
        </div>
        <textarea
          rows={2}
          className="w-full bg-white/5 border border-subtle rounded-lg py-2 px-3 text-[13px] outline-none focus:border-accent mb-3"
          placeholder={t("ord.rejPlaceholder")}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        {apiError && (
          <div className="rounded-lg bg-[#FF6B85]/10 border border-[#FF6B85]/30 text-[#FF6B85] text-[12px] px-3 py-2.5 mb-3">
            {apiError}
          </div>
        )}
        <div className="flex gap-2.5">
          <button
            onClick={() => resolve("rejected")}
            disabled={submitting !== null || !note.trim()}
            title={!note.trim() ? t("ord.rejReasonHint") : undefined}
            className="flex-1 py-2.5 rounded-lg bg-[#FF6B85]/15 border border-[#FF6B85]/40 text-[#FF6B85] font-semibold text-[13px] disabled:opacity-50"
          >
            {submitting === "rejected" ? <Loader2 size={14} className="animate-spin mx-auto" /> : t("ord.reject")}
          </button>
          <button
            onClick={() => resolve("completed")}
            disabled={submitting !== null || (order.type === "withdraw" && payoutState !== "success")}
            title={order.type === "withdraw" && payoutState !== "success" ? t("ord.payoutBtn1") : undefined}
            className="flex-1 py-2.5 rounded-lg bg-gradient-to-r from-accent to-accent-dim font-semibold text-[13px] disabled:opacity-50"
          >
            {submitting === "completed" ? <Loader2 size={14} className="animate-spin mx-auto" /> : order.type === "withdraw" ? t("ord.payoutBtn2") : t("ord.done")}
          </button>
        </div>
        </>
        ) : (
          <div className="rounded-lg glass-card px-3.5 py-3 text-[13px]">
            <span className={`font-semibold ${order.status === "completed" ? "text-[#4ADE80]" : "text-[#FF6B85]"}`}>
              {order.status === "completed" ? t("ord.doneOrder") : t("ord.rejectedOrder")}
            </span>
            {order.operator_note && <div className="text-[12px] text-muted mt-1.5">{t("ord.note")}: {order.operator_note}</div>}
          </div>
        )}
      </div>
    </div>
  );
}

function CashdeskBalanceBadge() {
  const { t } = useLocale();
  const [state, setState] = useState<{ configured: boolean; balance?: number | null; limit?: number | null } | null>(null);

  useEffect(() => {
    fetch("/api/admin/telegram-orders/balance")
      .then((r) => r.json())
      .then(setState)
      .catch(() => setState({ configured: false }));
  }, []);

  if (!state || !state.configured) return null;

  return (
    <Appear>
    <div className="mb-4 rounded-lg glass-card px-3.5 py-2.5 flex items-baseline gap-x-4 gap-y-1 flex-wrap">
      {/* Asosiy — MAVJUD limit (depozit shundan oshsa rad etiladi). API "Balance"
          sarflanadigan pul emas — kichik, ikkinchi darajali, boshqa nom bilan. */}
      <span className="text-[12px] text-muted">{t("ord.cdAvailable")}</span>
      <span className="text-[16px] font-bold text-white">{state.limit != null ? Number(state.limit).toLocaleString("ru-RU") : "—"}</span>
      {state.balance != null && (
        <span className="text-[11px] text-muted">
          {t("ord.cdApiAccount")} {Number(state.balance).toLocaleString("ru-RU")}
        </span>
      )}
    </div>
    </Appear>
  );
}

function LimitsEditor() {
  const { t } = useLocale();
  const [values, setValues] = useState({ max_order_amount: "", daily_customer_limit: "" });
  const [loading, setLoading] = useState(true);
  const supabase = createClient();

  useEffect(() => {
    (async () => {
      const { data } = await supabase.from("site_settings").select("value").eq("key", "betcore_pay_limits").maybeSingle();
      const v = (data?.value as any) ?? {};
      setValues({
        max_order_amount: v.max_order_amount != null ? String(v.max_order_amount) : "",
        daily_customer_limit: v.daily_customer_limit != null ? String(v.daily_customer_limit) : "",
      });
      setLoading(false);
    })();
  }, []);

  if (loading) return null;

  return (
    <Appear>
    <div className="mb-4 rounded-lg glass-card px-3.5 py-3">
      <div className="text-[11px] text-muted mb-2">{t("wid.limitsTitle")}</div>
      <div className="flex flex-wrap items-end gap-4">
        <div>
          <label className="block text-[10px] text-[#5b6f85] mb-1">{t("wid.maxOrder")}</label>
          <div className="text-[13px] font-semibold">{values.max_order_amount || "—"}</div>
        </div>
        <div>
          <label className="block text-[10px] text-[#5b6f85] mb-1">{t("wid.dailyLimit")}</label>
          <div className="text-[13px] font-semibold">{values.daily_customer_limit || "—"}</div>
        </div>
        <Link href="/admin/control" className="text-[12px] text-accent hover:underline">
          {t("wid.goToControl")}
        </Link>
      </div>
    </div>
    </Appear>
  );
}

// 4-BOSQICH: operator band holati (is_busy + sabab). is_online dan alohida.
// (is_online holatini o'zgartirish endi sidebar'dagi ShellCard'ga ko'chirildi.)
// Band bo'lganда — buyurtmalari SLA/cron orqali boshqa operatorga o'tishi mumkin.
function MyBusyToggle() {
  const { t } = useLocale();
  const [isBusy, setIsBusy] = useState(false);
  const [reason, setReason] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const supabase = createClient();

  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) { setLoading(false); return; }
      const { data } = await supabase.from("profiles").select("is_busy, busy_reason").eq("id", user.id).maybeSingle();
      if (data) { setIsBusy((data as any).is_busy ?? false); setReason((data as any).busy_reason ?? ""); }
      setLoading(false);
    });
  }, []);

  const toggle = async () => {
    setSaving(true);
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) { setSaving(false); return; }
    const next = !isBusy;
    const { data: profile } = await supabase.from("profiles").select("display_name, full_name").eq("id", user.id).maybeSingle();
    const name = profile?.display_name || profile?.full_name || "Operator";
    const nextReason = next ? reason.trim() : "";

    const { error } = await supabase.from("profiles").update({ is_busy: next, busy_reason: nextReason || null }).eq("id", user.id);
    if (error) {
      console.error("[orders] holat saqlanmadi:", error);
      toast.error(t("wid.saveFailed2"));
      setSaving(false);
      return;
    }
    await supabase.from("team_chat_messages").insert({
      sender_id: user.id,
      is_system: true,
      event_type: "status",
      message: next
        ? `⛔ ${name} ${t("wid.busyMarked")}${nextReason ? ` (${nextReason})` : ""} ${t("wid.ordersMayMove")}`
        : `✅ ${name} ${t("wid.nowFree")}`,
    });
    setIsBusy(next);
    setSaving(false);
  };

  // Yuklanayotganda HAM shu joyni band qilib turadigan skeleton — `return null`
  // butun panelni bir lahzaga yo'qotib, ma'lumot kelgach qayta chizardi
  // ("2 tugma yonib-o'chishi"). Endi tashqi konteyner doim bir xil o'lchamda.
  return (
    <div className={`mb-4 rounded-lg px-3.5 py-2.5 border ${loading ? "bg-white/[0.03] border-subtle" : isBusy ? "bg-[#FF6B85]/10 border-[#FF6B85]/25" : "bg-white/[0.02] border-subtle"}`}>
      <div className="flex items-center justify-between gap-3">
        {loading ? (
          <div className="h-[15px] w-40 rounded bg-white/10 animate-pulse" />
        ) : (
          <div className="flex items-center gap-2">
            <span className={`w-2.5 h-2.5 rounded-full ${isBusy ? "bg-[#FF6B85]" : "bg-[#4ADE80]"}`} />
            <span className={`text-[12px] ${isBusy ? "text-[#FF6B85]" : "text-muted"}`}>
              {t("wid.busyLabel")} <span className="font-semibold">{isBusy ? t("wid.busyMan") : t("wid.freeMan")}</span>
              {isBusy && reason ? <span className="text-[11px]"> — {reason}</span> : null}
            </span>
          </div>
        )}
        {loading ? (
          <div className="shrink-0 h-[26px] w-20 rounded-lg bg-white/10 animate-pulse" />
        ) : (
          <button
            onClick={toggle}
            disabled={saving}
            className="shrink-0 text-[11px] px-3 py-1.5 rounded-lg bg-white/10 text-white hover:bg-white/15 disabled:opacity-50"
          >
            {saving ? "…" : isBusy ? t("wid.markFree") : t("wid.markBusyMan")}
          </button>
        )}
      </div>
      {!loading && !isBusy && (
        <input
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t("wid.busyReasonPh")}
          className="mt-2 w-full bg-white/5 border border-subtle rounded-lg py-1.5 px-2.5 text-[12px] outline-none focus:border-accent"
        />
      )}
    </div>
  );
}

// 6-BOSQICH: qarzlar. Operator o'z qarzlarini ko'radi (menga haq / men
// qarzdor / sof balans) va ikki tomon tasdig'i (To'ladim / Oldim). Qarz
// bo'lmasa umuman ko'rinmaydi.
function DebtsSection() {
  const { t } = useLocale();
  const [data, setData] = useState<{ me: string; debts: any[]; summary: { iOwe: number; owedToMe: number; net: number } } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [announcing, setAnnouncing] = useState(false);

  const load = async () => {
    try {
      const res = await fetch("/api/admin/operator-debts");
      const d = await res.json();
      if (res.ok) setData(d);
    } catch {
      /* jim */
    }
  };
  useEffect(() => { load(); }, []);

  const confirm = async (debtId: string) => {
    setBusyId(debtId);
    try {
      await fetch("/api/admin/operator-debts/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ debtId }),
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const announce = async () => {
    setAnnouncing(true);
    try {
      await fetch("/api/admin/operator-debts/announce", { method: "POST" });
    } finally {
      setAnnouncing(false);
    }
  };

  if (!data || data.debts.length === 0) return null;
  const fmt = (n: number) => Number(n || 0).toLocaleString("ru-RU");

  return (
    <Appear>
    <div className="mb-4 rounded-lg glass-card px-3.5 py-3">
      <div className="flex items-center justify-between mb-2">
        <div className="text-[12px] font-semibold">💳 {t("wid.debts")}</div>
        <button onClick={announce} disabled={announcing} className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 disabled:opacity-50">
          {announcing ? "…" : t("wid.endShift")}
        </button>
      </div>
      <div className="flex flex-wrap gap-4 text-[11px] mb-2.5">
        <span className="text-[#4ADE80]">{t("wid.owedToMe")} {fmt(data.summary.owedToMe)}</span>
        <span className="text-[#FF6B85]">{t("wid.iOwe")} {fmt(data.summary.iOwe)}</span>
        <span className={data.summary.net >= 0 ? "text-[#4ADE80]" : "text-[#FF6B85]"}>{t("wid.net")} {fmt(data.summary.net)}</span>
      </div>
      <div className="space-y-1.5">
        {data.debts.map((d: any) => {
          const paid = d.status === "paid";
          const canPay = d.i_am_debtor && !d.debtor_confirmed_at && !paid;
          const canReceive = d.i_am_creditor && !d.creditor_confirmed_at && !paid;
          const statusLabel = paid
            ? t("wid.closed")
            : d.status === "debtor_confirmed"
            ? t("wid.debtorConfirmed")
            : d.status === "creditor_confirmed"
            ? t("wid.creditorConfirmed")
            : t("wid.open");
          return (
            <div key={d.id} className="flex items-center justify-between gap-2 text-[11px] border-b border-subtle pb-1.5 last:border-0">
              <div className="min-w-0">
                <span className={d.i_am_debtor ? "text-[#FF6B85]" : "text-[#4ADE80]"}>
                  {`${d.i_am_debtor ? d.creditor_name : d.debtor_name}: ${fmt(d.amount)} ${t("common.som")}`}
                </span>
                <span className="text-muted"> · {statusLabel}</span>
              </div>
              <div className="flex gap-1 shrink-0">
                {canPay && (
                  <button onClick={() => confirm(d.id)} disabled={busyId === d.id} className="px-2 py-1 rounded-lg bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80] disabled:opacity-50">
                    {t("wid.iPaid")}
                  </button>
                )}
                {canReceive && (
                  <button onClick={() => confirm(d.id)} disabled={busyId === d.id} className="px-2 py-1 rounded-lg bg-[#4ADE80]/15 border border-[#4ADE80]/40 text-[#4ADE80] disabled:opacity-50">
                    {t("wid.iReceived")}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
    </Appear>
  );
}

// 7-BOSQICH: operator o'z ishonch reytingini ko'radi (ixtiyoriy; asosiy
// nazorat super_admin panelida /admin/operator-rating).
function MyRatingBadge() {
  const { t } = useLocale();
  const [rating, setRating] = useState<number | null>(null);
  const supabase = createClient();
  useEffect(() => {
    supabase.auth.getUser().then(async ({ data: { user } }) => {
      if (!user) return;
      const { data } = await supabase.from("profiles").select("rating").eq("id", user.id).maybeSingle();
      if (data) setRating((data as any).rating ?? 0);
    });
  }, []);
  if (rating === null) return null;
  return (
    <Appear>
    <div className="mb-4 rounded-lg glass-card px-3.5 py-2 text-[12px] flex items-center gap-2">
      <span className="text-muted">{t("wid.trustRating")}</span>
      <span className={`font-semibold ${rating > 0 ? "text-[#4ADE80]" : rating < 0 ? "text-[#FF6B85]" : "text-white"}`}>
        {rating > 0 ? `+${rating}` : rating}
      </span>
    </div>
    </Appear>
  );
}

function TelegramLinkWidget() {
  const { t } = useLocale();
  const [linked, setLinked] = useState<boolean | null>(null);
  const [statusError, setStatusError] = useState(false);
  const [code, setCode] = useState("");
  const [generating, setGenerating] = useState(false);
  const [unlinking, setUnlinking] = useState(false);

  const checkStatus = () => {
    setStatusError(false);
    fetch("/api/admin/telegram-link")
      .then((r) => r.json())
      .then((data) => setLinked(!!data.linked))
      .catch(() => { setLinked(null); setStatusError(true); });
  };

  useEffect(() => { checkStatus(); }, []);

  const generate = async () => {
    setGenerating(true);
    try {
      const res = await fetch("/api/admin/telegram-link", { method: "POST" });
      const data = await res.json();
      if (data.code) setCode(data.code);
    } finally {
      setGenerating(false);
    }
  };

  const unlink = async () => {
    setUnlinking(true);
    try {
      await fetch("/api/admin/telegram-link", { method: "DELETE" });
      setCode("");
      checkStatus();
    } finally {
      setUnlinking(false);
    }
  };

  // Holat noma'lum (so'rov hali qaytmagan) — hech narsa chizilmaydi: tez
  // qaytgan so'rovda "tekshirilmoqda…" bloki chaqnab o'tib sahifani
  // silkitardi. Natija kelgach blok <Appear> bilan yumshoq ochiladi.
  if (linked === null && !statusError) return null;

  if (linked === true) {
    return (
      <Appear>
        <div className="mb-4 rounded-lg bg-[#4ADE80]/10 border border-[#4ADE80]/25 px-3.5 py-2.5 text-[12px] text-[#4ADE80] flex items-center justify-between gap-3">
          <span>{t("wid.tgLinked")}</span>
          <button onClick={unlink} disabled={unlinking} className="shrink-0 text-[11px] px-2.5 py-1 rounded-lg bg-white/5 border border-subtle text-muted hover:text-white">
            {unlinking ? "…" : t("wid.unlink")}
          </button>
        </div>
      </Appear>
    );
  }

  if (statusError) {
    return (
      <Appear>
        <div className="mb-4 rounded-lg glass-card px-3.5 py-2.5 text-[12px] text-muted">
          {t("wid.tgCheckFailed")}
        </div>
      </Appear>
    );
  }

  return (
    <Appear>
    <div className="mb-4 rounded-lg bg-[#F4C76A]/10 border border-[#F4C76A]/25 px-3.5 py-2.5 text-[12px] text-[#F4C76A]">
      <div className="mb-2">{t("wid.tgNotLinked")}</div>
      {code ? (
        <div className="text-white/90">
          {t("wid.sendToBot")} <span className="font-mono font-bold">/link {code}</span> {t("wid.codeTtl")}
        </div>
      ) : (
        <button onClick={generate} disabled={generating} className="px-3 py-1.5 rounded-lg bg-[#F4C76A]/20 border border-[#F4C76A]/40 text-[11px] font-semibold">
          {generating ? "…" : t("wid.getCode")}
        </button>
      )}
    </div>
    </Appear>
  );
}

const ORDERS_PAGE_SIZE = 100;

export function OrdersTab() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  // Birinchi natija kelganmi. Keyingi qayta yuklashlarda (filtr/qidiruv/
  // sahifa/amal) eski ro'yxat o'rnida qoladi — "Yuklanmoqda…"ga almashib
  // sahifa sakramaydi. Matn faqat birinchi yuklash cho'zilsa chiqadi.
  const [loadedOnce, setLoadedOnce] = useState(false);
  const showInitialLoading = useDelayedFlag(loading && !loadedOnce);
  const [filter, setFilter] = useState<"pending" | "completed" | "rejected" | "all">("pending");
  const [selected, setSelected] = useState<Order | null>(null);
  const [operatorNames, setOperatorNames] = useState<Record<string, string>>({});
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [operatorFilter, setOperatorFilter] = useState<string>("all");
  const [onlyToday, setOnlyToday] = useState(false);
  const [onlyUnclaimed, setOnlyUnclaimed] = useState(false);
  const [search, setSearch] = useState("");
  const supabase = createClient();
  const { profile } = useCurrentProfile();
  const { t } = useLocale();
  const isSuperAdmin = profile?.roles?.key === "super_admin";

  // Qidiruv/filtr server tomonda (#16) — ilgari .limit(200) olib, qidiruv
  // va filtrlarni FAQAT shu 200 qator ustida qilardi; 200 tadan eski
  // buyurtma hech qanday filtr bilan topilmasdi.
  const load = async (p = page) => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        status: filter,
        page: String(p),
        onlyToday: onlyToday ? "1" : "0",
        onlyUnclaimed: onlyUnclaimed ? "1" : "0",
        operatorId: operatorFilter,
        search,
      });
      const res = await fetch(`/api/admin/telegram-orders/list?${params.toString()}`);
      const data = await res.json();
      if (res.ok) {
        setOrders((data.orders as any[]) ?? []);
        setTotal(data.total ?? 0);
      }
    } catch { /* ignore */ }
    setLoading(false);
    setLoadedOnce(true);
  };

  // Qidiruv/filtr o'zgarganda 0-sahifadan qayta yuklaymiz (customers/page.tsx
  // bilan bir xil naqsh — 300ms debounce, har tugma bosilganda emas).
  // Birinchi mount'da BU effekt ham, pastdagi [page] effekti ham ishga
  // tushardi (ikkalasi ham "yangi" deps bilan) — ya'ni har sahifa
  // ochilganda/refresh qilinganda ikkita bir xil so'rov ketardi: birinchisi
  // ro'yxatni ko'rsatardi, 300ms'dan keyin ikkinchisi `loading`ni qayta
  // true qilib ro'yxatni "Yuklanmoqda…" matiniga almashtirardi (miltillash).
  // didMountRef mount paytidagi ishga tushishni o'tkazib yuboradi.
  const didMountRef = useRef(false);
  useEffect(() => {
    if (!didMountRef.current) { didMountRef.current = true; return; }
    const tm = setTimeout(() => { setPage(0); load(0); }, 300);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, operatorFilter, onlyToday, onlyUnclaimed, search]);

  useEffect(() => { load(page); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [page]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data: { user } }) => setCurrentUserId(user?.id ?? null));
    fetch("/api/admin/telegram-orders/operators-list")
      .then((r) => r.json())
      .then((data) => {
        const map: Record<string, string> = {};
        for (const op of data.operators ?? []) map[op.id] = op.name;
        setOperatorNames(map);
      })
      .catch(() => {});
  }, []);

  const openOrder = async (o: Order) => {
    if (o.status !== "pending") { setSelected(o); return; }
    setSelected(o);
    try {
      const res = await fetch("/api/admin/telegram-orders/claim", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: o.id }),
      });
      const data = await res.json();
      if (data.claimedBy) {
        setOrders((prev) => prev.map((x) => (x.id === o.id ? { ...x, claimed_by: data.claimedBy } : x)));
        setSelected((prev) => (prev && prev.id === o.id ? { ...prev, claimed_by: data.claimedBy } : prev));
      }
    } catch {}
  };

  // 4-BOSQICH: handoff'ga chiqqan buyurtmani atomik "Olaman". Server WHERE
  // handoff_open=true bilan lock qiladi — ikki operator bosса bittasi yutadi.
  const takeover = async (o: Order) => {
    try {
      const res = await fetch("/api/admin/telegram-orders/takeover", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: o.id }),
      });
      const data = await res.json();
      if (!data.ok) toast.error(t("wid.takeoverTaken"));
    } catch {
      /* tarmoq xatosi — jim */
    } finally {
      load();
    }
  };

  const lastPage = Math.max(0, Math.ceil(total / ORDERS_PAGE_SIZE) - 1);

  return (
    <div>
      {/* Ish holati va Telegram xabarnomasi — faqat xodimlar uchun (super admin buyurtma qayta ishlamaydi) */}
      {!isSuperAdmin && <MyBusyToggle />}
      {!isSuperAdmin && <MyRatingBadge />}
      {!isSuperAdmin && <DebtsSection />}
      {!isSuperAdmin && <TelegramLinkWidget />}
      <Can permission="telegram_operators.manage"><LimitsEditor /></Can>
      <CashdeskBalanceBadge />

      {/* Minimal boshqaruv paneli: qidiruv + filtrlar */}
      <div className="rounded-xl glass-card p-3 mb-4">
        <div className="relative mb-2.5">
          <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted pointer-events-none" />
          <input
            className="w-full bg-white/5 border border-subtle rounded-lg py-2 pl-9 pr-3 text-[13px] outline-none focus:border-accent"
            placeholder={t("ord.searchOrders")}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {ORDER_STATUS_FILTERS.map((f) => (
            <button
              key={f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${
                filter === f.id ? "bg-accent/20 text-white" : "text-muted hover:text-white hover:bg-white/5"
              }`}
            >
              {t(f.labelKey as any)}
            </button>
          ))}

          <span className="mx-0.5 h-4 w-px bg-white/10 hidden sm:block" />

          <button
            onClick={() => setOnlyToday((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${onlyToday ? "bg-accent/20 text-white" : "text-muted hover:text-white hover:bg-white/5"}`}
          >
            {t("ord.today")}
          </button>
          <button
            onClick={() => setOnlyUnclaimed((v) => !v)}
            className={`px-3 py-1.5 rounded-lg text-[12px] font-medium transition-colors ${onlyUnclaimed ? "bg-accent/20 text-white" : "text-muted hover:text-white hover:bg-white/5"}`}
          >
            {t("ord.unclaimed")}
          </button>
          <Select
            value={operatorFilter}
            onChange={setOperatorFilter}
            className="ml-auto bg-white/5 border border-subtle rounded-lg py-1.5 px-2.5 text-[12px] flex items-center justify-between gap-2"
            options={[
              { value: "all", label: t("ord.allOperators") },
              ...(currentUserId ? [{ value: currentUserId, label: t("ord.onlyMine") }] : []),
              ...Object.entries(operatorNames).filter(([id]) => id !== currentUserId).map(([id, name]) => ({ value: id, label: name })),
            ]}
          />
        </div>
      </div>

      {!loadedOnce ? (
        showInitialLoading ? <p className="text-[13px] text-muted">{t("common.loading")}</p> : null
      ) : orders.length === 0 ? (
        <div className="rounded-xl glass-card p-8 text-center text-[13px] text-muted">
          {t("ord.noOrders")}
        </div>
      ) : (
        <div className={`space-y-2.5 transition-opacity ${loading ? "opacity-60" : ""}`}>
          {orders.map((o) => {
            const owner = o.status === "pending" ? o.claimed_by : o.operator_id;
            const ownerName = owner ? operatorNames[owner] : null;
            return (
              <button
                key={o.id}
                onClick={() => openOrder(o)}
                className="w-full flex items-center justify-between gap-3 rounded-xl glass-card p-4 text-left hover:border-accent/40 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold flex items-center gap-1.5">
                    {o.type === "topup" ? t("ord.topup") : t("ord.withdraw")} · {o.platform}
                    {o.auto_processed && (
                      <span className="text-[9px] px-1.5 py-0.5 rounded-full bg-accent/15 text-accent border border-accent/30">API</span>
                    )}
                  </div>
                  <div className="text-[11px] text-muted mt-0.5">
                    {o.customers?.full_name || formatPhone(o.customers?.phone)} · {o.player_name ? `${o.player_name} (${formatAccountId(o.account_id)})` : formatAccountId(o.account_id)} · {o.payment_method}
                  </div>
                  {o.type === "topup" && o.payment_operator_id && (
                    <div className="text-[10px] text-[#F4C76A] mt-0.5">
                      💳 {operatorNames[o.payment_operator_id] ?? t("ord.unknown")} {t("ord.paidToCard")}
                    </div>
                  )}
                  {ownerName && (
                    <div className="text-[10px] text-accent mt-1">
                      {o.status === "pending" ? `🔵 ${ownerName} ${t("ord.reviewing")}` : `${ownerName} ${t("ord.didIt")}`}
                    </div>
                  )}
                  {o.status === "pending" && o.handoff_open && o.claimed_by !== currentUserId && (
                    <span
                      role="button"
                      tabIndex={0}
                      onClick={(e) => { e.stopPropagation(); takeover(o); }}
                      className="inline-flex items-center gap-1 mt-1.5 text-[11px] px-2.5 py-1 rounded-lg bg-[#F4C76A]/15 border border-[#F4C76A]/40 text-[#F4C76A] font-semibold cursor-pointer hover:bg-[#F4C76A]/25"
                    >
                      {t("ord.takeoverBtn")}
                    </span>
                  )}
                </div>
                <div className="text-right shrink-0">
                  <div className="text-[13px] font-bold">{Number(o.amount).toLocaleString("ru-RU")}</div>
                  <div
                    className={`text-[11px] font-medium ${
                      o.status === "pending" ? "text-[#F4C76A]" : o.status === "completed" ? "text-[#4ADE80]" : "text-[#FF6B85]"
                    }`}
                  >
                    {o.status === "pending" ? t("ord.statusPending") : o.status === "completed" ? t("ord.statusCompleted") : t("ord.statusRejected")}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {loadedOnce && total > ORDERS_PAGE_SIZE && (
        <div className="flex items-center justify-between mt-3 text-[12px]">
          <span className="text-muted">{page * ORDERS_PAGE_SIZE + 1}–{Math.min((page + 1) * ORDERS_PAGE_SIZE, total)} / {total}</span>
          <div className="flex gap-1.5">
            <button disabled={page <= 0} onClick={() => setPage((p) => Math.max(0, p - 1))} className="p-2 rounded-lg border border-subtle disabled:opacity-30 hover:bg-white/5"><ChevronLeft size={15} /></button>
            <button disabled={page >= lastPage} onClick={() => setPage((p) => Math.min(lastPage, p + 1))} className="p-2 rounded-lg border border-subtle disabled:opacity-30 hover:bg-white/5"><ChevronRight size={15} /></button>
          </div>
        </div>
      )}

      {selected && (
        <ResolveModal
          order={selected}
          operatorNames={operatorNames}
          isSuperAdmin={isSuperAdmin}
          currentUserId={profile?.id ?? null}
          onClose={() => setSelected(null)}
          onDone={() => { setSelected(null); load(); }}
        />
      )}
    </div>
  );
}

