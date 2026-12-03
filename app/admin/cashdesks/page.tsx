"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Landmark, Plus, Loader2, Pencil, Trash2, X, RefreshCw, DownloadCloud, AlertTriangle, ShieldCheck, Users } from "lucide-react";
import { toast } from "@/lib/ui/toast";
import { useLocale } from "@/lib/i18n/LocaleProvider";
import { useCurrentProfile } from "@/lib/auth/permissions";
import { Select } from "@/lib/ui/Select";
import { useConfirm } from "@/lib/ui/useConfirm";

type Operator = { id: string; full_name: string | null; email: string | null };
type Cashdesk = {
  id: string;
  name: string;
  cashdesk_id: string;
  login: string;
  owner_operator_id: string | null;
  is_active: boolean;
  region: string | null;
  low_balance_threshold: number | null;
  note: string | null;
  created_at: string;
};
// 6b — kassa to'ldiruvchilar (biriktirish).
type FillerCandidate = { id: string; name: string; roleKey: string | null; hasTelegram: boolean; notifyOn: boolean };
type FillerData = { candidates: FillerCandidate[]; assignments: { cashdesk_id: string; user_id: string }[] };
// available = MAVJUD limit (API "Limit") — asosiy; balance = API "Balance" (sarflanmaydi).
type BalState = { loading: boolean; ok?: boolean; balance?: number | null; available?: number | null; low?: boolean; error?: string };

// W3.2/W3.3/W3.4 — "Imzo diagnostikasi" natijasi (bitta sinov = bitta qator).
type DiagRow = {
  variant: number;
  dtOffsetHours: number;
  httpStatus: number | null;
  networkError: boolean;
  rawResponse: any;
  aMasked: string;
  bMasked: string;
};
const DT_OFFSETS = [
  { hours: 0, label: "UTC" },
  { hours: 3, label: "UTC+3 (Moskva)" },
  { hours: 5, label: "UTC+5 (Toshkent)" },
];
const SIGNATURE_VARIANT_LABELS: Record<number, string> = {
  1: "1 — joriy (o'zgarmas)",
  2: "2 — registr (Kalit=Qiymat)",
  3: "3 — tartib (A/B teskari)",
  4: "4 — ajratuvchi (;)",
};

const fmtSum = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("ru-RU"));

type FormState = {
  id?: string;
  name: string;
  cashdesk_id: string;
  login: string;
  pass: string;
  hash: string;
  owner_operator_id: string;
  region: string;
  low_balance_threshold: string;
  note: string;
  is_active: boolean;
};

const emptyForm: FormState = {
  name: "", cashdesk_id: "", login: "", pass: "", hash: "",
  owner_operator_id: "", region: "", low_balance_threshold: "", note: "", is_active: true,
};

export default function CashdesksManager() {
  const { t } = useLocale();
  const { profile } = useCurrentProfile();
  const isSuperAdmin = profile?.roles?.key === "super_admin";
  const [rows, setRows] = useState<Cashdesk[]>([]);
  const [operators, setOperators] = useState<Operator[]>([]);
  const [loading, setLoading] = useState(true);
  const [balances, setBalances] = useState<Record<string, BalState>>({});
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const { confirm, confirmDialog } = useConfirm();

  // 6b — to'ldiruvchilar. Yuklanmasa (0102 yo'q / xato) bo'lim ko'rinmaydi.
  const [fillers, setFillers] = useState<FillerData | null>(null);
  const [fillerDeskId, setFillerDeskId] = useState<string | null>(null);
  const [fillerBusy, setFillerBusy] = useState(false);

  // Yuklanmasa sahifa ishlayveradi: bo'lim bo'sh ko'rinadi va qisqa xabar chiqadi.
  const [fillersError, setFillersError] = useState(false);
  const loadFillers = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/cashdesk-fillers", { cache: "no-store" });
      if (!res.ok) { setFillers(null); setFillersError(true); return; }
      setFillers((await res.json()) as FillerData);
      setFillersError(false);
    } catch {
      setFillers(null);
      setFillersError(true);
    }
  }, []);

  useEffect(() => { loadFillers(); }, [loadFillers]);

  const isAssigned = (deskId: string, userId: string) =>
    !!fillers?.assignments.some((a) => a.cashdesk_id === deskId && a.user_id === userId);

  const toggleFiller = async (deskId: string, userId: string) => {
    if (!fillers) return;
    const on = isAssigned(deskId, userId);
    const prev = fillers;
    setFillers({
      ...fillers,
      assignments: on
        ? fillers.assignments.filter((a) => !(a.cashdesk_id === deskId && a.user_id === userId))
        : [...fillers.assignments, { cashdesk_id: deskId, user_id: userId }],
    });
    setFillerBusy(true);
    try {
      const res = await fetch("/api/admin/cashdesk-fillers", {
        method: on ? "DELETE" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cashdeskId: deskId, userId }),
      });
      if (!res.ok) { setFillers(prev); toast.error(t("csh.tFillerSaveErr")); }
    } catch {
      setFillers(prev);
      toast.error(t("csh.tFillerSaveErr"));
    } finally {
      setFillerBusy(false);
    }
  };

  // W3.2 — "Imzo diagnostikasi" (faqat super_admin, faqat Balance).
  const [diagCashdeskId, setDiagCashdeskId] = useState("");
  const [diagVariant, setDiagVariant] = useState(1);
  const [diagOffset, setDiagOffset] = useState(0);
  const [diagBusy, setDiagBusy] = useState(false);
  const [diagError, setDiagError] = useState("");
  const [diagRows, setDiagRows] = useState<DiagRow[]>([]);

  // 2-sinov: "Поиск игрока" (Users) — faqat o'qish; kassa/variant tanlovi umumiy.
  const [diagUserId, setDiagUserId] = useState("");
  const [diagUserRows, setDiagUserRows] = useState<
    { userIdLast4: string; variant: number; httpStatus: number | null; networkError: boolean; name: string | null; currencyId: number | null }[]
  >([]);

  const diagTestUser = async () => {
    setDiagError("");
    if (!diagCashdeskId) { setDiagError(t("csh.diagPickCashdesk")); return; }
    const uid = diagUserId.trim();
    if (!/^\d{1,20}$/.test(uid)) { setDiagError(t("csh.diagUserIdInvalid")); return; }
    setDiagBusy(true);
    try {
      const res = await fetch(`/api/admin/cashdesks/${diagCashdeskId}/diagnose-users`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: uid, variant: diagVariant }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDiagError(
          data.error === "rate_limited" ? t("csh.diagRateLimited")
          : data.error === "not_found_or_inactive" ? t("csh.diagNotFound")
          : data.error === "invalid_user_id" ? t("csh.diagUserIdInvalid")
          : t("csh.diagFailed")
        );
        return;
      }
      setDiagUserRows((r) => [
        { userIdLast4: uid.slice(-4), variant: data.variant, httpStatus: data.httpStatus, networkError: !!data.networkError, name: data.name ?? null, currencyId: data.currencyId ?? null },
        ...r,
      ]);
    } catch {
      setDiagError(t("csh.diagFailed"));
    } finally {
      setDiagBusy(false);
    }
  };

  const runDiagnose = async (variant: number, dtOffsetHours: number) => {
    if (!diagCashdeskId) { setDiagError("Avval kassani tanlang."); return null; }
    try {
      const res = await fetch(`/api/admin/cashdesks/${diagCashdeskId}/diagnose`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variant, dtOffsetHours }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setDiagError(data.error === "rate_limited" ? "Juda ko'p urinish — bir daqiqadan keyin qayta urining." : data.error === "not_found_or_inactive" ? "Kassa topilmadi." : (data.error ?? "Xatolik"));
        return null;
      }
      const row: DiagRow = {
        variant: data.variant, dtOffsetHours: data.dtOffsetHours, httpStatus: data.httpStatus,
        networkError: data.networkError, rawResponse: data.rawResponse, aMasked: data.aMasked, bMasked: data.bMasked,
      };
      setDiagRows((r) => [row, ...r]);
      return row;
    } catch {
      setDiagError("Ulanishda xatolik.");
      return null;
    }
  };

  const diagTestOne = async () => {
    setDiagError("");
    setDiagBusy(true);
    try {
      await runDiagnose(diagVariant, diagOffset);
    } finally {
      setDiagBusy(false);
    }
  };

  // W3.3: "birinchi gumondor" — 3 ta vaqt mintaqasini birdan, joriy (1-)
  // imzo varianti bilan sinaydi.
  const diagTestAllOffsets = async () => {
    setDiagError("");
    setDiagBusy(true);
    try {
      for (const o of DT_OFFSETS) {
        await runDiagnose(1, o.hours);
      }
    } finally {
      setDiagBusy(false);
    }
  };

  const ownerName = (id: string | null) => {
    if (!id) return "—";
    const o = operators.find((x) => x.id === id);
    return o?.full_name || o?.email || "—";
  };

  const loadBalance = useCallback(async (id: string) => {
    setBalances((b) => ({ ...b, [id]: { loading: true } }));
    try {
      const res = await fetch(`/api/admin/cashdesks/${id}/balance`);
      const data = await res.json();
      if (!res.ok) { setBalances((b) => ({ ...b, [id]: { loading: false, ok: false, error: "forbidden" } })); return; }
      if (!data.ok) { setBalances((b) => ({ ...b, [id]: { loading: false, ok: false, error: data.error } })); return; }
      setBalances((b) => ({ ...b, [id]: { loading: false, ok: true, balance: data.balance, available: data.limit, low: data.low } }));
    } catch {
      setBalances((b) => ({ ...b, [id]: { loading: false, ok: false, error: "network" } }));
    }
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/cashdesks");
      const data = await res.json();
      if (!res.ok) { console.error("[cashdesks] ro'yxat yuklanmadi:", data.error); toast.error(t("csh.tLoadErr")); return; }
      setRows(data.cashdesks ?? []);
      setOperators(data.operators ?? []);
      // Balanslarni non-blocking, har kassa alohida.
      for (const c of data.cashdesks ?? []) loadBalance(c.id);
    } catch {
      toast.error(t("csh.tConnErr"));
    } finally {
      setLoading(false);
    }
  }, [loadBalance]);

  useEffect(() => { load(); }, [load]);

  const openCreate = () => setForm({ ...emptyForm });
  const openEdit = (c: Cashdesk) =>
    setForm({
      id: c.id, name: c.name, cashdesk_id: c.cashdesk_id, login: c.login,
      pass: "", hash: "", owner_operator_id: c.owner_operator_id ?? "",
      region: c.region ?? "", low_balance_threshold: c.low_balance_threshold != null ? String(c.low_balance_threshold) : "",
      note: c.note ?? "", is_active: c.is_active,
    });

  const save = async () => {
    if (!form) return;
    if (!form.name.trim() || !form.cashdesk_id.trim() || !form.login.trim()) {
      toast.error(t("csh.tNameReq")); return;
    }
    if (!form.id && (!form.pass.trim() || !form.hash.trim())) {
      toast.error(t("csh.tPassReq")); return;
    }
    setSaving(true);
    try {
      const isEdit = !!form.id;
      const url = isEdit ? `/api/admin/cashdesks/${form.id}` : "/api/admin/cashdesks";
      const payload: any = {
        name: form.name, cashdesk_id: form.cashdesk_id, login: form.login,
        owner_operator_id: form.owner_operator_id || null,
        region: form.region, note: form.note, is_active: form.is_active,
        low_balance_threshold: form.low_balance_threshold === "" ? null : form.low_balance_threshold,
      };
      // Maxfiy kalit faqat kiritilgan bo'lsa yuboriladi.
      if (form.pass.trim()) payload.pass = form.pass;
      if (form.hash.trim()) payload.hash = form.hash;

      const res = await fetch(url, {
        method: isEdit ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.error === "duplicate_cashdesk_id") {
          toast.error(t("csh.tDuplicate"));
        } else {
          console.error("[cashdesks] saqlanmadi:", data.error);
          toast.error(t("csh.tSaveFailed"));
        }
        return;
      }
      toast.success(isEdit ? t("csh.tUpdated") : t("csh.tAdded"));
      setForm(null);
      await load();
    } catch {
      toast.error("Ulanishda xatolik.");
    } finally {
      setSaving(false);
    }
  };

  const remove = (c: Cashdesk) => {
    confirm(t("csh.confirmDelete", { name: c.name }), async () => {
      try {
        const res = await fetch(`/api/admin/cashdesks/${c.id}`, { method: "DELETE" });
        const data = await res.json();
        if (!res.ok) { console.error("[cashdesks] kassa o'chirilmadi:", data.error); toast.error(t("csh.tDelFailed")); return; }
        toast.success(t("csh.tDeleted"));
        await load();
      } catch {
        toast.error("Ulanishda xatolik.");
      }
    });
  };

  const importLegacy = async () => {
    setImporting(true);
    try {
      const res = await fetch("/api/admin/cashdesks/import-legacy", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        const msg = data.error === "no_legacy" ? t("csh.tNoLegacy") : (data.error ?? "xatolik");
        toast.error(msg); return;
      }
      if (data.alreadyExists) toast.info(t("csh.tAlreadyImported"));
      else toast.success(t("csh.tImported"));
      await load();
    } catch {
      toast.error("Ulanishda xatolik.");
    } finally {
      setImporting(false);
    }
  };

  return (
    <div className="p-4 md:p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2.5">
          <span className="p-2 rounded-xl bg-[#1CE0C3]/10 text-[#1CE0C3]"><Landmark size={20} /></span>
          <div>
            <h1 className="text-lg font-semibold text-white">{t("csh.title")}</h1>
            <p className="text-xs text-white/40">{t("csh.subtitle")}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {!loading && rows.length === 0 && (
            <button onClick={importLegacy} disabled={importing}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-sm bg-white/5 hover:bg-white/10 text-white/80 disabled:opacity-50">
              {importing ? <Loader2 size={16} className="animate-spin" /> : <DownloadCloud size={16} />} {t("csh.importLegacy")}
            </button>
          )}
          <button onClick={openCreate}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-[#1CE0C3] text-[#04231F] hover:brightness-110">
            <Plus size={16} /> {t("csh.newCashdesk")}
          </button>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-20 text-white/40"><Loader2 className="animate-spin" /></div>
      ) : rows.length === 0 ? (
        <div className="text-center py-16 text-white/40 text-sm border border-subtle rounded-2xl">
          {t("csh.empty")}
        </div>
      ) : (
        <div className="overflow-x-auto border border-subtle rounded-2xl">
          <table className="w-full text-sm">
            <thead className="text-white/40 text-xs border-b border-subtle">
              <tr>
                <th className="text-left font-medium px-4 py-3">{t("csh.hName")}</th>
                <th className="text-left font-medium px-4 py-3">{t("csh.hKrm")}</th>
                <th className="text-left font-medium px-4 py-3">{t("csh.hOwner")}</th>
                <th className="text-left font-medium px-4 py-3">{t("csh.hRegion")}</th>
                <th className="text-right font-medium px-4 py-3">{t("csh.hBalance")}</th>
                <th className="text-right font-medium px-4 py-3">{t("csh.hThreshold")}</th>
                <th className="text-center font-medium px-4 py-3">{t("csh.hStatus")}</th>
                <th className="text-right font-medium px-4 py-3">{t("csh.hActions")}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const b = balances[c.id];
                return (
                  <tr key={c.id} className="border-b border-subtle last:border-0 hover:bg-white/[0.02]">
                    <td className="px-4 py-3 text-white font-medium">{c.name}</td>
                    <td className="px-4 py-3 text-white/60">{c.cashdesk_id}</td>
                    <td className="px-4 py-3 text-white/60">{ownerName(c.owner_operator_id)}</td>
                    <td className="px-4 py-3 text-white/60">{c.region || "—"}</td>
                    <td className="px-4 py-3 text-right">
                      {!b || b.loading ? (
                        <Loader2 size={14} className="animate-spin inline text-white/30" />
                      ) : !b.ok ? (
                        <span className="text-white/30 text-xs">{t("csh.balanceFailed")}</span>
                      ) : (
                        <div>
                          <span className={`inline-flex items-center gap-1 font-medium ${b.low ? "text-[#FF6B85]" : "text-[#4ADE80]"}`}>
                            {b.low && <AlertTriangle size={13} />}{fmtSum(b.available)}
                          </span>
                          {b.balance != null && (
                            <div className="text-[11px] text-white/35 whitespace-nowrap">{t("csh.apiAccount")}: {fmtSum(b.balance)}</div>
                          )}
                        </div>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-white/50">{fmtSum(c.low_balance_threshold)}</td>
                    <td className="px-4 py-3 text-center">
                      <span className={`px-2 py-0.5 rounded-full text-xs ${c.is_active ? "bg-[#4ADE80]/10 text-[#4ADE80]" : "bg-white/5 text-white/40"}`}>
                        {c.is_active ? t("csh.active") : t("csh.off")}
                      </span>
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        {fillers && (
                          <button onClick={() => setFillerDeskId(c.id)} title={t("csh.fillers")}
                            className="relative p-1.5 rounded-lg hover:bg-white/10 text-white/50">
                            <Users size={15} />
                            {fillers.assignments.some((a) => a.cashdesk_id === c.id) && (
                              <span className="absolute -top-0.5 -right-0.5 min-w-[14px] h-[14px] px-0.5 rounded-full bg-[#1CE0C3] text-[#04231F] text-[9px] font-bold grid place-items-center">
                                {fillers.assignments.filter((a) => a.cashdesk_id === c.id).length}
                              </span>
                            )}
                          </button>
                        )}
                        <button onClick={() => loadBalance(c.id)} title={t("csh.refreshBalance")}
                          className="p-1.5 rounded-lg hover:bg-white/10 text-white/50"><RefreshCw size={15} /></button>
                        <button onClick={() => openEdit(c)} title={t("csh.edit")}
                          className="p-1.5 rounded-lg hover:bg-white/10 text-white/60"><Pencil size={15} /></button>
                        <button onClick={() => remove(c)} title={t("csh.del")}
                          className="p-1.5 rounded-lg hover:bg-[#FF6B85]/10 text-[#FF6B85]"><Trash2 size={15} /></button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {fillersError && (
        <div className="mt-6 border border-subtle rounded-2xl p-4 md:p-5">
          <div className="flex items-center gap-2 mb-1">
            <Users size={17} className="text-[#1CE0C3]" />
            <h2 className="text-white font-semibold text-sm">{t("csh.fillersSummary")}</h2>
          </div>
          <p className="text-[12px] text-white/50">{t("csh.fillersLoadFailed")}</p>
        </div>
      )}

      {fillers && fillers.candidates.length > 0 && (
        <div className="mt-6 border border-subtle rounded-2xl p-4 md:p-5">
          <div className="flex items-center gap-2 mb-3">
            <Users size={17} className="text-[#1CE0C3]" />
            <h2 className="text-white font-semibold text-sm">{t("csh.fillersSummary")}</h2>
          </div>
          <div className="divide-y divide-subtle">
            {fillers.candidates.map((f) => {
              const mine = rows.filter((r) => isAssigned(r.id, f.id));
              return (
                <div key={f.id} className="py-2.5 flex flex-col sm:flex-row sm:items-start gap-1.5 sm:gap-4">
                  <div className="sm:w-56 shrink-0 min-w-0">
                    <div className="text-sm text-white truncate">{f.name}</div>
                    <div className="text-[11px] text-white/40">
                      {f.roleKey ? t(`roles.${f.roleKey}`) : "—"}
                      {!f.hasTelegram && <span className="text-[#FFB020]"> · {t("csh.fillersNoTelegram")}</span>}
                      {f.hasTelegram && !f.notifyOn && <span className="text-[#FFB020]"> · {t("csh.fillersNotifyOff")}</span>}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5 min-w-0">
                    {mine.length === 0 ? (
                      <span className="text-[12px] text-[#FFB020]">{t("csh.fillersScopeAll")}</span>
                    ) : (
                      mine.map((r) => (
                        <span key={r.id} className="px-2 py-0.5 rounded-full text-[11.5px] bg-white/5 text-white/70">{r.name}</span>
                      ))
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {fillers && fillerDeskId && (() => {
        const desk = rows.find((r) => r.id === fillerDeskId);
        if (!desk) return null;
        return (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => setFillerDeskId(null)}>
            <div className="bg-[#0E1518] border border-subtle rounded-2xl w-full max-w-md max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-center justify-between px-5 py-4 border-b border-subtle sticky top-0 bg-[#0E1518]">
                <h2 className="text-white font-semibold truncate">{t("csh.fillersTitle", { name: desk.name })}</h2>
                <button onClick={() => setFillerDeskId(null)} className="p-1 rounded-lg hover:bg-white/10 text-white/50"><X size={18} /></button>
              </div>
              <div className="p-5">
                <p className="text-[12px] text-white/40 mb-3">{t("csh.fillersHint")}</p>
                {fillers.candidates.length === 0 ? (
                  <p className="text-[13px] text-white/50">{t("csh.fillersNoCandidates")}</p>
                ) : (
                  <div className="divide-y divide-subtle">
                    {fillers.candidates.map((f) => (
                      <label key={f.id} className="flex items-center justify-between gap-3 py-2.5 cursor-pointer">
                        <span className="min-w-0">
                          <span className="block text-sm text-white truncate">{f.name}</span>
                          <span className="block text-[11px] text-white/40">
                            {f.roleKey ? t(`roles.${f.roleKey}`) : "—"}
                            {!f.hasTelegram && <span className="text-[#FFB020]"> · {t("csh.fillersNoTelegram")}</span>}
                          </span>
                        </span>
                        <input type="checkbox" className="accent-[#1CE0C3] w-4 h-4 shrink-0" disabled={fillerBusy}
                          checked={isAssigned(desk.id, f.id)} onChange={() => toggleFiller(desk.id, f.id)} />
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex justify-end px-5 py-4 border-t border-subtle">
                <button onClick={() => setFillerDeskId(null)} className="px-4 py-2 rounded-xl text-sm text-white/60 hover:bg-white/5">{t("csh.close")}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {isSuperAdmin && (
        <div className="mt-6 border border-subtle rounded-2xl p-4 md:p-5">
          <div className="flex items-center gap-2 mb-1">
            <ShieldCheck size={17} className="text-[#1CE0C3]" />
            <h2 className="text-white font-semibold text-sm">Imzo diagnostikasi</h2>
          </div>
          <p className="text-[11.5px] text-white/40 mb-3 leading-relaxed">
            FAQAT Balance metodini chaqiradi — pul harakatlanmaydi. Deposit/Payout bu yerdan hech qachon chaqirilmaydi.
            hash/cashierpass hech qachon to'liq ko'rsatilmaydi (faqat oxirgi 4 belgi). Daqiqasiga 5 marta cheklov.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 mb-3">
            <Select
              className={`${inp} flex items-center justify-between gap-2`}
              value={diagCashdeskId}
              onChange={setDiagCashdeskId}
              options={[
                { value: "", label: "— kassani tanlang (faol-emaslari ham) —" },
                ...rows.map((c) => ({ value: c.id, label: `${c.name} (${c.cashdesk_id})${!c.is_active ? " — faol emas" : ""}` })),
              ]}
            />
            <Select
              className={`${inp} flex items-center justify-between gap-2`}
              value={String(diagOffset)}
              onChange={(v) => setDiagOffset(Number(v))}
              options={DT_OFFSETS.map((o) => ({ value: String(o.hours), label: o.label }))}
            />
            <Select
              className={`${inp} flex items-center justify-between gap-2`}
              value={String(diagVariant)}
              onChange={(v) => setDiagVariant(Number(v))}
              options={Object.entries(SIGNATURE_VARIANT_LABELS).map(([v, label]) => ({ value: v, label }))}
            />
          </div>
          <div className="flex gap-2 mb-3">
            <button onClick={diagTestOne} disabled={diagBusy || !diagCashdeskId}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-white/10 text-white hover:bg-white/15 disabled:opacity-50">
              {diagBusy ? <Loader2 size={15} className="animate-spin" /> : null} Shu kombinatsiyani sinash
            </button>
            <button onClick={diagTestAllOffsets} disabled={diagBusy || !diagCashdeskId}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-white/5 text-white/70 hover:bg-white/10 disabled:opacity-50">
              3 ta vaqt mintaqasini birdan sinash (1-variant)
            </button>
          </div>
          {/* 2-sinov: "Поиск игрока" (Users) — faqat o'qish, pul harakatlanmaydi. */}
          <div className="border-t border-subtle pt-3 mb-3">
            <p className="text-[12px] text-white/70 font-medium mb-1">{t("csh.diagUsersTitle")}</p>
            <p className="text-[11px] text-white/40 mb-2 leading-relaxed">{t("csh.diagUsersHint")}</p>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                className={inp}
                inputMode="numeric"
                value={diagUserId}
                onChange={(e) => setDiagUserId(e.target.value.replace(/\D/g, "").slice(0, 20))}
                placeholder={t("csh.diagUserIdPh")}
              />
              <button onClick={diagTestUser} disabled={diagBusy || !diagCashdeskId || !diagUserId}
                className="shrink-0 flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-sm font-medium bg-white/10 text-white hover:bg-white/15 disabled:opacity-50">
                {diagBusy ? <Loader2 size={15} className="animate-spin" /> : null} {t("csh.diagUsersBtn")}
              </button>
            </div>
          </div>
          {diagError && <p className="text-[12px] text-[#FF6B85] mb-3">{diagError}</p>}
          {diagUserRows.length > 0 && (
            <div className="overflow-x-auto border border-subtle rounded-xl mb-3">
              <table className="w-full text-[12.5px]">
                <thead className="text-white/40 text-[11px] border-b border-subtle">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">{t("csh.diagColPlayer")}</th>
                    <th className="text-left font-medium px-3 py-2">{t("csh.diagColVariant")}</th>
                    <th className="text-left font-medium px-3 py-2">HTTP</th>
                    <th className="text-left font-medium px-3 py-2">{t("csh.diagColName")}</th>
                    <th className="text-left font-medium px-3 py-2">{t("csh.diagColCurrency")}</th>
                  </tr>
                </thead>
                <tbody>
                  {diagUserRows.map((r, i) => (
                    <tr key={i} className="border-b border-subtle last:border-0">
                      <td className="px-3 py-2 text-white/70 font-mono">…{r.userIdLast4}</td>
                      <td className="px-3 py-2 text-white/70">{SIGNATURE_VARIANT_LABELS[r.variant] ?? r.variant}</td>
                      <td className="px-3 py-2 font-mono font-bold">
                        <span className={r.httpStatus === 200 ? "text-[#4ADE80]" : r.networkError ? "text-white/40" : "text-[#FF6B85]"}>
                          {r.networkError ? "—" : r.httpStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-white/80">{r.name ?? "—"}</td>
                      <td className="px-3 py-2 text-white/60 font-mono">{r.currencyId ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {diagRows.length > 0 && (
            <div className="overflow-x-auto border border-subtle rounded-xl">
              <table className="w-full text-[12.5px]">
                <thead className="text-white/40 text-[11px] border-b border-subtle">
                  <tr>
                    <th className="text-left font-medium px-3 py-2">Variant</th>
                    <th className="text-left font-medium px-3 py-2">Vaqt siljishi</th>
                    <th className="text-left font-medium px-3 py-2">HTTP</th>
                    <th className="text-left font-medium px-3 py-2">Javob</th>
                  </tr>
                </thead>
                <tbody>
                  {diagRows.map((r, i) => (
                    <tr key={i} className="border-b border-subtle last:border-0">
                      <td className="px-3 py-2 text-white/70">{SIGNATURE_VARIANT_LABELS[r.variant] ?? r.variant}</td>
                      <td className="px-3 py-2 text-white/70">{DT_OFFSETS.find((o) => o.hours === r.dtOffsetHours)?.label ?? `${r.dtOffsetHours}h`}</td>
                      <td className="px-3 py-2 font-mono font-bold">
                        <span className={r.httpStatus === 200 ? "text-[#4ADE80]" : r.networkError ? "text-white/40" : "text-[#FF6B85]"}>
                          {r.networkError ? "—" : r.httpStatus}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-white/50 max-w-[280px] truncate" title={JSON.stringify(r.rawResponse)}>
                        {r.networkError ? "tarmoq xatosi" : JSON.stringify(r.rawResponse)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {form && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4" onClick={() => !saving && setForm(null)}>
          <div className="bg-[#0E1518] border border-subtle rounded-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between px-5 py-4 border-b border-subtle sticky top-0 bg-[#0E1518]">
              <h2 className="text-white font-semibold">{form.id ? t("csh.editTitle") : t("csh.newTitle")}</h2>
              <button onClick={() => !saving && setForm(null)} className="p-1 rounded-lg hover:bg-white/10 text-white/50"><X size={18} /></button>
            </div>
            <div className="p-5 space-y-3">
              <Field label={t("csh.fName")}><input className={inp} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={t("csh.phName")} /></Field>
              <Field label={t("csh.fKrm")}><input className={inp} value={form.cashdesk_id} onChange={(e) => setForm({ ...form, cashdesk_id: e.target.value })} placeholder={t("csh.phKrm")} /></Field>
              <Field label={t("csh.fLogin")}><input className={inp} value={form.login} onChange={(e) => setForm({ ...form, login: e.target.value })} autoComplete="off" /></Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={form.id ? t("csh.fPassEdit") : t("csh.fPassNew")}>
                  <input className={inp} type="password" value={form.pass} onChange={(e) => setForm({ ...form, pass: e.target.value })} placeholder={form.id ? t("csh.phEditBlank") : ""} autoComplete="new-password" />
                </Field>
                <Field label={form.id ? t("csh.fHashEdit") : t("csh.fHashNew")}>
                  <input className={inp} type="password" value={form.hash} onChange={(e) => setForm({ ...form, hash: e.target.value })} placeholder={form.id ? t("csh.phEditBlank") : ""} autoComplete="new-password" />
                </Field>
              </div>
              <p className="text-[11px] text-white/30 -mt-1">{t("csh.encNote")}</p>
              <Field label={t("csh.fOwner")}>
                <Select
                  className={`${inp} flex items-center justify-between gap-2`}
                  value={form.owner_operator_id}
                  onChange={(v) => setForm({ ...form, owner_operator_id: v })}
                  options={[
                    { value: "", label: t("csh.notSelected") },
                    ...operators.map((o) => ({ value: o.id, label: o.full_name || o.email || "" })),
                  ]}
                />
              </Field>
              <div className="grid grid-cols-2 gap-3">
                <Field label={t("csh.fRegion")}><input className={inp} value={form.region} onChange={(e) => setForm({ ...form, region: e.target.value })} placeholder={t("csh.phOptional")} /></Field>
                <Field label={t("csh.fThreshold")}><input className={inp} type="number" value={form.low_balance_threshold} onChange={(e) => setForm({ ...form, low_balance_threshold: e.target.value })} placeholder={t("csh.phOptional")} /></Field>
              </div>
              <Field label={t("csh.fNote")}><input className={inp} value={form.note} onChange={(e) => setForm({ ...form, note: e.target.value })} placeholder={t("csh.phOptional")} /></Field>
              <label className="flex items-center gap-2 text-sm text-white/70 cursor-pointer">
                <input type="checkbox" checked={form.is_active} onChange={(e) => setForm({ ...form, is_active: e.target.checked })} className="accent-[#1CE0C3]" />
                {t("csh.activeCheckbox")}
              </label>
            </div>
            <div className="flex justify-end gap-2 px-5 py-4 border-t border-subtle">
              <button onClick={() => setForm(null)} disabled={saving} className="px-4 py-2 rounded-xl text-sm text-white/60 hover:bg-white/5">{t("csh.cancel")}</button>
              <button onClick={save} disabled={saving} className="flex items-center gap-1.5 px-4 py-2 rounded-xl text-sm font-medium bg-[#1CE0C3] text-[#04231F] hover:brightness-110 disabled:opacity-50">
                {saving && <Loader2 size={15} className="animate-spin" />} {t("csh.save")}
              </button>
            </div>
          </div>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}

const inp = "w-full px-3 py-2 rounded-xl bg-white/5 border border-subtle text-white text-sm outline-none focus:border-[#1CE0C3]/50 placeholder:text-white/25";
function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="block text-xs text-white/40 mb-1">{label}</span>
      {children}
    </label>
  );
}
