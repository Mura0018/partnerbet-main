"use client";

import React, { useEffect, useState } from "react";
import { X, ZoomIn, ZoomOut } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { useDelayedFlag } from "@/lib/ui/appear";
import { startTimeout } from "@/lib/net/timeout";

// =========================================================
// Imzolangan (signed) URL orqali rasm ko'ruvchi — UMUMIY komponent.
// Avval OrdersTab ichidagi ReceiptViewer edi; endi buyurtma cheki VA mijoz
// tasdiqlash skrinshotlari shuni ishlatadi (nusxa yo'q).
//
//  - urlEndpoint: GET -> { url } qaytaradigan server marshruti (ruxsatni
//    server tekshiradi; URL qisqa muddatli). URL HECH QAYERGA log qilinmaydi.
//  - SupportImage naqshi: xato bo'lsa aniq xabar + qayta urinish, abadiy
//    "yuklanmoqda" yo'q (URL so'rovi 10 s timeout).
//  - Rasm o'zi ochilmasa (onError — fayl buzilgan yoki havola muddati
//    o'tgan) ham xabar; qayta urinish yangi havola so'raydi.
//  - To'liq ekran: kattalashtirish (tugmalar yoki rasmni bosish), yopish
//    tugmasi, Esc va fonni bosish bilan yopish.
// =========================================================

const ZOOMS = [1, 1.5, 2, 3];

export function SignedImageViewer({
  urlEndpoint,
  alt,
  loadingText,
  failedText,
  imgFailedText,
  thumbClassName = "w-full max-h-56",
}: {
  urlEndpoint: string;
  alt: string;
  loadingText: string;
  failedText: string;
  imgFailedText: string;
  thumbClassName?: string;
}) {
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
    fetch(urlEndpoint, { signal: tmo.signal, cache: "no-store" })
      .then(async (r) => {
        const data = await r.json().catch(() => null);
        if (cancelled) return;
        if (r.ok && data?.url) setUrl(data.url);
        else setFailed("url");
      })
      .catch(() => { if (!cancelled) setFailed("url"); })
      .finally(() => tmo.clear());
    return () => { cancelled = true; tmo.clear(); };
  }, [urlEndpoint, attempt]);
  const showLoading = useDelayedFlag(!url && !failed);

  const close = () => { setExpanded(false); setZoom(0); };
  useEffect(() => {
    if (!expanded) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [expanded]);

  // Xato: yangi havola bilan qayta urinish (muddati o'tgan bo'lsa ham).
  const retry = () => { close(); setAttempt((a) => a + 1); };

  if (failed) {
    return (
      <p className="text-[12px] text-[#FF6B85]">
        {failed === "image" ? imgFailedText : failedText}{" "}
        <button type="button" onClick={retry} className="underline text-muted hover:text-white">
          {t("ord.receiptRetry")}
        </button>
      </p>
    );
  }
  if (!url) return showLoading ? <p className="text-[12px] text-muted">{loadingText}</p> : null;

  const scale = ZOOMS[zoom];
  const zoomed = zoom > 0;
  const btn = "w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white disabled:opacity-30";

  return (
    <>
      <img
        src={url}
        alt={alt}
        onClick={() => setExpanded(true)}
        onError={() => setFailed("image")}
        className={`${thumbClassName} object-contain rounded-lg border border-subtle cursor-zoom-in bg-black/20 transition-transform active:scale-[0.98]`}
      />
      {expanded && (
        <div className="fixed inset-0 bg-black/85 z-[60]" onClick={close} role="dialog" aria-modal="true">
          <div className="absolute top-3 right-3 z-10 flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.max(0, z - 1))} disabled={zoom === 0} aria-label={t("ord.receiptZoomOut")} title={t("ord.receiptZoomOut")}>
              <ZoomOut size={17} />
            </button>
            <span className="text-[11px] text-white/70 font-mono w-9 text-center">{Math.round(scale * 100)}%</span>
            <button type="button" className={btn} onClick={() => setZoom((z) => Math.min(ZOOMS.length - 1, z + 1))} disabled={zoom === ZOOMS.length - 1} aria-label={t("ord.receiptZoomIn")} title={t("ord.receiptZoomIn")}>
              <ZoomIn size={17} />
            </button>
            <button type="button" className={btn} onClick={close} aria-label={t("ord.receiptClose")} title={t("ord.receiptClose")}>
              <X size={18} />
            </button>
          </div>
          <div className={`w-full h-full overflow-auto p-5 ${zoomed ? "" : "flex items-center justify-center"}`}>
            <img
              src={url}
              alt={alt}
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
