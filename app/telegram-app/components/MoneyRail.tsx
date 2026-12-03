"use client";

import React, { useEffect, useState } from "react";
import { useLocale } from "@/lib/i18n/LocaleProvider";

type RailOrder = {
  type: "topup" | "withdraw";
  status: "pending" | "completed" | "rejected" | "expired";
  operator_name?: string | null;
  created_at: string;
  // order_confirmations'da haqiqiy tasdiq bormi. Rail endi uni ishlatmaydi
  // (completed hammasini yoqadi) — maydon API mosligi uchun qoldirildi.
  payment_confirmed?: boolean;
};

// 4 bekatli pul yo'li:
//   1 Yuborildi            : pending & operator yo'q
//   2 Operator qabul qildi  : pending & operator bor
//   3 To'lov tasdiqlandi    : completed (yakuniy holat oldingi bekatlarni to'ldiradi)
//   4 1xbet hisobingizda    : completed
//   rejected                : qizil "Rad etildi"
// Yakuniy holat (completed) — undan oldingi BARCHA bekatlar yonadi:
// buyurtma tugallangan bo'lsa to'lov ham albatta tasdiqlangan. Eski
// buyurtmalarda order_confirmations yozuvi bo'lmasligi mumkin — avval shu
// sabab 3-bekat o'chiq qolib, mijozga "to'lov tasdiqlanmagan" kabi ko'rinardi.
// Oraliq holat (pending) ketma-ketligi o'zgarmagan.
export function MoneyRail({ order }: { order: RailOrder }) {
  const { t } = useLocale();
  const [elapsed, setElapsed] = useState("");

  const rejected = order.status === "rejected";
  // expired (to'lovsiz muddati o'tgan) — yakuniy holat: taymer to'xtaydi,
  // rail kulrang, "Muddati o'tdi" yorlig'i (avval pending kabi taymer cheksiz yurardi).
  const expired = order.status === "expired";
  const completed = order.status === "completed";
  const hasOp = !!order.operator_name;
  const lit: boolean[] = completed
    ? [true, true, true, true]
    : hasOp
    ? [true, true, false, false]
    : [true, false, false, false];
  const fill = completed ? 1 : hasOp ? 0.5 : 0.12; // 2-bekatda 3 tomon yarim (vizual)

  useEffect(() => {
    if (completed || rejected || expired) return;
    const tick = () => {
      const s = Math.max(0, Math.floor((Date.now() - new Date(order.created_at).getTime()) / 1000));
      const m = Math.floor(s / 60);
      setElapsed(m >= 60 ? `${Math.floor(m / 60)}s ${m % 60}m` : `${m}:${String(s % 60).padStart(2, "0")}`);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [order.created_at, completed, rejected, expired]);

  const STATIONS = [t("tg.rail1"), t("tg.rail2"), t("tg.rail3"), t("tg.rail4")];
  const trackColor = rejected ? "var(--red)" : "var(--em)";

  return (
    <div style={{ marginTop: 12 }}>
      {/* ETA / holat */}
      <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 6 }}>
        <span style={{ fontFamily: "var(--mono)", fontSize: 10.5, letterSpacing: 0.5, color: completed ? "var(--gold)" : rejected ? "var(--red)" : "var(--ink-3)" }}>
          {completed ? t("tg.railReady") : rejected ? t("tg.railRejected") : expired ? t("tg.railExpired") : elapsed}
        </span>
      </div>

      {/* track */}
      <div style={{ position: "relative", height: 3, borderRadius: 3, background: "rgba(255,255,255,.06)" }}>
        {!rejected && !expired && (
          <div
            style={{
              position: "absolute", left: 0, top: 0, bottom: 0, borderRadius: 3,
              width: `${(fill * 100).toFixed(0)}%`,
              background: "linear-gradient(90deg, var(--cy), var(--em))",
              boxShadow: "0 0 8px rgba(18,217,160,.5)",
              transition: "width .9s cubic-bezier(.4,0,.2,1)",
            }}
          />
        )}
        {rejected && <div style={{ position: "absolute", inset: 0, borderRadius: 3, background: "var(--red)", opacity: 0.5 }} />}
        {expired && <div style={{ position: "absolute", inset: 0, borderRadius: 3, background: "#2a3a52" }} />}

        {/* kometa (yakunlanmagan) */}
        {!completed && !rejected && !expired && (
          <div style={{ position: "absolute", top: "50%", left: `${(fill * 100).toFixed(0)}%`, transform: "translate(-50%, -50%)", width: 7, height: 7 }}>
            <span className="m-comet-ring" style={{ position: "absolute", top: "50%", left: "50%", width: 7, height: 7, borderRadius: 999, border: "2px solid rgba(255,255,255,.92)" }} />
            <span style={{ position: "absolute", top: "50%", left: "50%", transform: "translate(-50%, -50%)", width: 7, height: 7, borderRadius: 999, background: "rgba(255,255,255,.95)", boxShadow: "0 0 8px rgba(255,255,255,.7)" }} />
          </div>
        )}
      </div>

      {/* bekatlar */}
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: 7 }}>
        {STATIONS.map((label, i) => {
          const on = !rejected && !expired && lit[i];
          const isLast = i === 3;
          const dot = rejected ? (i === 0 ? "var(--red)" : "#2a3a52") : on ? (isLast && completed ? "var(--gold)" : trackColor) : "#2a3a52";
          return (
            <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", width: "24%" }}>
              <span style={{ width: 8, height: 8, borderRadius: 999, background: dot, boxShadow: on ? `0 0 7px ${dot}` : "none" }} />
              <span style={{ fontSize: 8.5, marginTop: 4, textAlign: "center", lineHeight: 1.15, color: on ? "var(--ink-2)" : "var(--ink-3)" }}>{label}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
