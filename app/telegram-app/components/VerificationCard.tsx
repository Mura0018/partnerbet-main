"use client";

import React, { useEffect, useRef, useState } from "react";
import { ShieldCheck, Clock, XCircle, CheckCircle2, Upload, Loader2, RotateCcw } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";

// =========================================================
// Mijoz profilini tasdiqlash (0108) — mini app qismi.
//  - VerificationCard: Bosh sahifa ichida (mini app'da alohida "profil"
//    bo'limi yo'q — yangi sahifa yaratilmaydi). 4 holat.
//  - VerificationBlock: to'ldirish/yechish ekranida tasdiqlanmagan mijozga
//    generic "xatolik" o'rniga aniq ekran.
//
// Pasport/hujjat/karta rasmi SO'RALMAYDI. Faqat: o'yin hisobining shaxsiy
// ma'lumotlar sahifasi skrini va pul tushdi/yechildi tarixi skrini.
// =========================================================

export type VerificationInfo = {
  ready: boolean;
  status: "unverified" | "pending" | "approved" | "rejected";
  lastSubmittedAt: string | null;
  rejectReason: string | null;
  savedPlayerId: string | null;
  // 0109: xodim pul amallarini qo'lda yopgan (sabab mijozga ko'rsatilmaydi).
  moneyBlocked?: boolean;
  fullName?: string | null;
};

export const VERIFICATION_CARD_ID = "verification-card";

const ALLOWED = ["image/jpeg", "image/png", "image/webp"];
const MAX_BYTES = 5 * 1024 * 1024;
// Vercel funksiyasi so'rov tanasini ~4.5 MB bilan cheklaydi — ikkala fayl
// birga ketadi, shuning uchun katta rasm brauzerda siqiladi (server baribir
// har faylni 5 MB va magic bytes bo'yicha tekshiradi).
const TARGET_BYTES = 1_900_000;
const MAX_DIM = 2200;

async function compressIfNeeded(file: File): Promise<Blob> {
  if (file.size <= TARGET_BYTES) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, MAX_DIM / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    for (const q of [0.88, 0.78, 0.68]) {
      const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", q));
      if (blob && blob.size <= TARGET_BYTES) return blob;
    }
    const last = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.6));
    return last ?? file;
  } catch {
    return file;
  }
}

function FilePick({ label, hint, file, onPick, disabled }: { label: string; hint: string; file: File | null; onPick: (f: File | null) => void; disabled: boolean }) {
  const { t } = useLocale();
  const ref = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) { setPreview(null); return; }
    const u = URL.createObjectURL(file);
    setPreview(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return (
    <div className="mb-3">
      <div className="text-[12px] font-semibold mb-0.5">{label}</div>
      <div className="text-[11px] text-[#93a5ba] mb-1.5">{hint}</div>
      <input ref={ref} type="file" accept={ALLOWED.join(",")} className="hidden" disabled={disabled}
        onChange={(e) => { onPick(e.target.files?.[0] ?? null); e.target.value = ""; }} />
      {preview ? (
        <div className="flex items-center gap-3">
          <img src={preview} alt={label} className="w-16 h-16 object-cover rounded-lg border m-divider" />
          <button type="button" disabled={disabled} onClick={() => ref.current?.click()} className="text-[12px] text-[#7db8ff] disabled:opacity-50">
            {t("vrf.replace")}
          </button>
        </div>
      ) : (
        <button type="button" disabled={disabled} onClick={() => ref.current?.click()}
          className="w-full flex items-center justify-center gap-2 py-3 rounded-xl border border-dashed m-divider text-[12.5px] text-[#93a5ba] active:bg-white/[0.04] disabled:opacity-50">
          <Upload size={15} /> {t("vrf.pick")}
        </button>
      )}
    </div>
  );
}

export function VerificationCard({ info, getInitData, onChanged, inputCls, buttonCls }: {
  info: VerificationInfo | null;
  getInitData: () => string;
  onChanged: () => void;
  inputCls: string;
  buttonCls: string;
}) {
  const { t } = useLocale();
  const [playerId, setPlayerId] = useState("");
  // 0109: mijoz ismini o'zi tuzatadi (faqat unverified / rejected holatda).
  const [fullName, setFullName] = useState("");
  const [account, setAccount] = useState<File | null>(null);
  const [history, setHistory] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [resubmit, setResubmit] = useState(false);
  const sendingRef = useRef(false);

  useEffect(() => {
    if (info?.savedPlayerId && !playerId) setPlayerId(info.savedPlayerId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.savedPlayerId]);
  useEffect(() => {
    if (info?.fullName && !fullName) setFullName(info.fullName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info?.fullName]);

  if (!info || !info.ready || info.status === "approved") {
    if (info?.ready && info.status === "approved") {
      return (
        <div id={VERIFICATION_CARD_ID} className="mt-3.5 rounded-2xl bg-[var(--surf-2)] border m-divider px-4 py-3 flex items-center gap-2.5">
          <CheckCircle2 size={17} className="text-[var(--em)] shrink-0" />
          <span className="text-[13px] font-semibold">{t("vrf.approved")}</span>
        </div>
      );
    }
    return null;
  }

  const pickChecked = (set: (f: File | null) => void) => (f: File | null) => {
    setError("");
    if (!f) return set(null);
    if (!ALLOWED.includes(f.type)) { setError(t("vrf.eType")); return; }
    if (f.size > MAX_BYTES) { setError(t("vrf.eSize")); return; }
    set(f);
  };

  const submit = async () => {
    if (sendingRef.current) return;
    setError("");
    if (!/^\d{1,20}$/.test(playerId.trim())) { setError(t("vrf.eId")); return; }
    if (!account || !history) { setError(t("vrf.eFiles")); return; }
    if (fullName.trim().split(/\s+/).filter(Boolean).length < 2) { setError(t("vrf.eName")); return; }
    sendingRef.current = true;
    setBusy(true);
    try {
      const [a, h] = await Promise.all([compressIfNeeded(account), compressIfNeeded(history)]);
      const fd = new FormData();
      fd.append("initData", getInitData());
      fd.append("playerId", playerId.trim());
      fd.append("fullName", fullName.trim());
      fd.append("account", a, "account");
      fd.append("history", h, "history");
      const res = await fetch("/api/telegram/miniapp/verification", { method: "POST", body: fd });
      const d = await res.json().catch(() => null);
      if (!res.ok || !d?.ok) {
        const e = d?.error;
        setError(
          e === "player_not_found" ? t("vrf.ePlayerNotFound")
          : e === "invalid_name" ? t("vrf.eName")
          : e === "name_locked" ? t("vrf.eNameLocked")
          : e === "daily_limit" ? t("vrf.eDaily")
          : e === "already_pending" ? t("vrf.pendingTitle")
          : e === "file_too_large" ? t("vrf.eSize")
          : e === "invalid_file_type" || e === "invalid_file" ? t("vrf.eType")
          : e === "rate_limited" ? t("vrf.eDaily")
          : t("vrf.eSubmit")
        );
        return;
      }
      setAccount(null);
      setHistory(null);
      setResubmit(false);
      onChanged();
    } catch {
      setError(t("vrf.eSubmit"));
    } finally {
      sendingRef.current = false;
      setBusy(false);
    }
  };

  const showForm = info.status === "unverified" || (info.status === "rejected" && resubmit);

  return (
    <div id={VERIFICATION_CARD_ID} className="mt-3.5 rounded-2xl bg-gradient-to-br from-[var(--surf-2)] to-[var(--surf)] border m-divider p-4">
      <div className="flex items-center gap-2 mb-2">
        {info.status === "pending" ? <Clock size={17} className="text-[#F4C76A]" />
          : info.status === "rejected" ? <XCircle size={17} className="text-[#FF6B85]" />
          : <ShieldCheck size={17} className="text-[#7db8ff]" />}
        <span className="text-[14px] font-bold">
          {info.status === "pending" ? t("vrf.pendingTitle") : info.status === "rejected" ? t("vrf.rejectedTitle") : t("vrf.title")}
        </span>
      </div>

      {info.status === "pending" && <p className="text-[12px] text-[#93a5ba]">{t("vrf.pendingSub")}</p>}

      {info.status === "rejected" && !resubmit && (
        <>
          {info.rejectReason && <p className="text-[12px] text-[#FF6B85] mb-2">{t("vrf.reason")}: {info.rejectReason}</p>}
          <button type="button" onClick={() => setResubmit(true)} className={`${buttonCls} flex items-center justify-center gap-1.5`}>
            <RotateCcw size={14} /> {t("vrf.resubmit")}
          </button>
        </>
      )}

      {showForm && (
        <>
          <p className="text-[12px] text-[#93a5ba] mb-1">{t("vrf.sub")}</p>
          <ol className="text-[12px] text-[#93a5ba] list-decimal pl-4 mb-3 space-y-0.5">
            <li>{t("vrf.step1")}</li>
            <li>{t("vrf.step2")}</li>
          </ol>
          <label className="block text-[12px] text-[#93a5ba] mb-1.5">{t("vrf.fullName")}</label>
          <input className={`${inputCls} mb-1`} value={fullName} disabled={busy} maxLength={150}
            onChange={(e) => setFullName(e.target.value)} placeholder={t("tg.phFullNameReq")} />
          <p className="text-[10.5px] text-[#93a5ba] mb-3">{t("vrf.fullNameHint")}</p>
          <label className="block text-[12px] text-[#93a5ba] mb-1.5">{t("vrf.playerId")}</label>
          <input className={`${inputCls} mb-3`} inputMode="numeric" placeholder={t("tg.accIdPh")} value={playerId} disabled={busy}
            onChange={(e) => setPlayerId(e.target.value.replace(/\D/g, "").slice(0, 20))} />
          <FilePick label={t("vrf.accountLabel")} hint={t("vrf.accountHint")} file={account} onPick={pickChecked(setAccount)} disabled={busy} />
          <FilePick label={t("vrf.historyLabel")} hint={t("vrf.historyHint")} file={history} onPick={pickChecked(setHistory)} disabled={busy} />
          {error && <p className="text-[12px] text-[#FF6B85] mb-2">{error}</p>}
          <button type="button" onClick={submit} disabled={busy} className={buttonCls}>
            {busy ? <Loader2 size={16} className="animate-spin mx-auto" /> : t("vrf.submit")}
          </button>
        </>
      )}

      <p className="text-[10.5px] text-[#5b7089] mt-3">
        {t("vrf.privacyNote")}{" "}
        <a href="/legal/privacy-policy" target="_blank" rel="noopener noreferrer" className="underline text-[#7db8ff]">{t("vrf.privacyLink")}</a>
      </p>
    </div>
  );
}

// To'ldirish/yechish ekranida — tasdiqlanmagan mijozga aniq holat.
export function VerificationBlock({ status, rejectReason, onGoProfile, buttonCls }: {
  status: string;
  rejectReason: string | null;
  onGoProfile: () => void;
  buttonCls: string;
}) {
  const { t } = useLocale();
  return (
    <div className="rounded-2xl bg-[var(--surf-2)] border m-divider p-4 text-center">
      {status === "money_blocked" ? (
        <>
          <XCircle size={26} className="mx-auto text-[#FF6B85] mb-2" />
          <div className="text-[14px] font-bold mb-1">{t("vrf.moneyBlockedTitle")}</div>
          <p className="text-[12px] text-[#93a5ba]">{t("vrf.moneyBlockedSub")}</p>
        </>
      ) : status === "pending" ? (
        <>
          <Clock size={26} className="mx-auto text-[#F4C76A] mb-2" />
          <div className="text-[14px] font-bold mb-1">{t("vrf.pendingTitle")}</div>
          <p className="text-[12px] text-[#93a5ba]">{t("vrf.pendingSub")}</p>
        </>
      ) : status === "rejected" ? (
        <>
          <XCircle size={26} className="mx-auto text-[#FF6B85] mb-2" />
          <div className="text-[14px] font-bold mb-1">{t("vrf.rejectedTitle")}</div>
          {rejectReason && <p className="text-[12px] text-[#FF6B85] mb-3">{t("vrf.reason")}: {rejectReason}</p>}
          <button type="button" onClick={onGoProfile} className={buttonCls}>{t("vrf.resubmit")}</button>
        </>
      ) : (
        <>
          <ShieldCheck size={26} className="mx-auto text-[#7db8ff] mb-2" />
          <div className="text-[14px] font-bold mb-3">{t("vrf.requiredTitle")}</div>
          <button type="button" onClick={onGoProfile} className={buttonCls}>{t("vrf.goProfile")}</button>
        </>
      )}
    </div>
  );
}
