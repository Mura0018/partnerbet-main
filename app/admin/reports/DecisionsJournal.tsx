"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ClipboardCheck, Loader2 } from "lucide-react";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { formatDateTime } from "@/lib/format";
import { useSiteTimezone } from "@/lib/site/SiteTimezoneProvider";
import { usePermission } from "@/lib/auth/permissions";

// =========================================================
// Qarorlar jurnali — "Hisobotlar" ichidagi bo'lim (yangi menyu bandi yo'q).
// Ruxsat: FAQAT customers.manage (admin, super_admin). Ruxsat yo'q xodimga
// bo'lim umuman ko'rinmaydi va so'rov ham yuborilmaydi; server ham alohida
// tekshiradi (403). Skrinshot bu yerda KO'RSATILMAYDI.
export function DecisionsJournal() {
  const allowed = usePermission("customers.manage");
  if (allowed !== true) return null;
  return <DecisionsJournalInner />;
}
// =========================================================

type Row = { id: string; at: string; customerId: string; customerName: string | null; customerPhone: string | null; decision: string; category: string | null; reviewer: string | null; reason: string | null };

function DecisionsJournalInner() {
  const { t } = useLocale();
  const tz = useSiteTimezone();
  const [state, setState] = useState<"loading" | "ready" | "error" | "hidden">("loading");
  const [rows, setRows] = useState<Row[]>([]);
  const [reviewers, setReviewers] = useState<{ id: string; name: string }[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [decision, setDecision] = useState("");
  const [category, setCategory] = useState("");

  const load = useCallback(async () => {
    setState((s) => (s === "hidden" ? s : "loading"));
    try {
      const q = new URLSearchParams();
      if (from) q.set("from", new Date(`${from}T00:00:00`).toISOString());
      if (to) { const e = new Date(`${to}T00:00:00`); e.setDate(e.getDate() + 1); q.set("to", e.toISOString()); }
      if (reviewer) q.set("reviewer", reviewer);
      if (decision) q.set("decision", decision);
      if (category) q.set("category", category);
      const res = await fetch(`/api/admin/reports/verification-decisions?${q.toString()}`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { setState("hidden"); return; }
      const d = await res.json().catch(() => null);
      if (!res.ok || !d) { setState("error"); return; }
      setRows(d.rows ?? []);
      setReviewers(d.reviewers ?? []);
      setState("ready");
    } catch { setState("error"); }
  }, [from, to, reviewer, decision, category]);
  useEffect(() => { void load(); }, [load]);

  if (state === "hidden") return null;
  const sel = "bg-white/5 border border-subtle rounded-lg py-1.5 px-2 text-[12px]";

  return (
    <div className="rounded-xl border border-subtle p-4 mt-6">
      <div className="flex items-center gap-2 mb-3">
        <ClipboardCheck size={17} className="text-accent" />
        <h2 className="font-semibold text-[15px]">{t("rep.djTitle")}</h2>
      </div>
      <div className="flex flex-wrap items-end gap-2 mb-3">
        <label className="text-[11px] text-muted">{t("cus.hFrom")}<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={`block ${sel}`} /></label>
        <label className="text-[11px] text-muted">{t("cus.hTo")}<input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={`block ${sel}`} /></label>
        <select value={reviewer} onChange={(e) => setReviewer(e.target.value)} className={sel}>
          <option value="">{t("rep.djAllStaff")}</option>
          {reviewers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <select value={decision} onChange={(e) => setDecision(e.target.value)} className={sel}>
          <option value="">{t("rep.djAllDecisions")}</option>
          <option value="approved">{t("cus.vStApproved")}</option>
          <option value="rejected">{t("cus.vStRejected")}</option>
        </select>
        <select value={category} onChange={(e) => setCategory(e.target.value)} className={sel}>
          <option value="">{t("rep.djAllCategories")}</option>
          <option value="self">{t("cus.vCat_self")}</option>
          <option value="name_fixed">{t("cus.vCat_name_fixed")}</option>
          <option value="other_person">{t("cus.vCat_other_person")}</option>
        </select>
      </div>
      {state === "loading" ? (
        <div className="py-6 text-center"><Loader2 size={16} className="animate-spin text-muted mx-auto" /></div>
      ) : state === "error" ? (
        <p className="text-[12px] text-[#FF6B85]">{t("rep.djFailed")}</p>
      ) : rows.length === 0 ? (
        <p className="text-[12px] text-muted">{t("rep.djEmpty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px] text-[12.5px]">
            <thead className="text-[11px] text-muted uppercase tracking-wide">
              <tr className="border-b border-subtle">
                <th className="text-left py-2 pr-3 font-medium">{t("rep.djDate")}</th>
                <th className="text-left py-2 pr-3 font-medium">{t("rep.djCustomer")}</th>
                <th className="text-left py-2 pr-3 font-medium">{t("rep.djDecision")}</th>
                <th className="text-left py-2 pr-3 font-medium">{t("rep.djCategory")}</th>
                <th className="text-left py-2 pr-3 font-medium">{t("rep.djStaff")}</th>
                <th className="text-left py-2 font-medium">{t("rep.djReason")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-b border-subtle last:border-0">
                  <td className="py-2 pr-3 whitespace-nowrap text-muted">{formatDateTime(r.at, { timeZone: tz })}</td>
                  <td className="py-2 pr-3"><Link href={`/admin/customers?open=${r.customerId}`} className="text-[#7db8ff]">{r.customerName || "—"}</Link></td>
                  <td className={`py-2 pr-3 font-medium ${r.decision === "approved" ? "text-[#4ADE80]" : "text-[#FF6B85]"}`}>{r.decision === "approved" ? t("cus.vStApproved") : t("cus.vStRejected")}</td>
                  <td className="py-2 pr-3">{r.category ? t(`cus.vCat_${r.category}` as any) : "—"}</td>
                  <td className="py-2 pr-3">{r.reviewer ?? "—"}</td>
                  <td className="py-2 text-muted max-w-[260px] truncate" title={r.reason ?? ""}>{r.reason ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
