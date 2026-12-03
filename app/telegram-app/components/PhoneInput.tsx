"use client";

import React, { useRef } from "react";

// =========================================================
// Telefon maydoni — doimiy "+998" prefiksi (faqat UI; server validatsiyasi
// o'zgarmagan).
//  - Maydon "+998 " bilan ochiladi, kursor prefiksdan keyin turadi
//  - Backspace/Delete prefiksga tegmaydi
//  - Paste normalizatsiyasi: +998901234567, 998901234567, 901234567,
//    8901234567 -> bir xil natija (901234567)
//  - Tashqariga qiymat kanonik ko'rinishda: "+998" + 9 raqam (bo'sh -> "")
// =========================================================

const PREFIX = "+998 ";

// Har qanday kiritilgan matndan 9 xonali milliy raqam (yoki uning boshi).
export function normalizeUzPhone(input: string): string {
  let d = String(input).replace(/\D/g, "");
  if (d.startsWith("998") && d.length >= 12) d = d.slice(3);
  else if (d.length === 10 && d.startsWith("8")) d = d.slice(1);
  else if (d.length > 9) d = d.slice(-9);
  return d.slice(0, 9);
}

export function nationalFromValue(value: string): string {
  return value.startsWith("+998") ? value.slice(4).replace(/\D/g, "").slice(0, 9) : normalizeUzPhone(value);
}

// Kirishda eski formatda saqlangan raqamlar ham topilishi uchun (server aniq
// satr bo'yicha qidiradi) — kanonik shakl birinchi.
export function phoneLoginVariants(value: string): string[] {
  const n = nationalFromValue(value);
  if (n.length !== 9) return [value.trim()];
  const spaced = `+998 ${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5, 7)} ${n.slice(7, 9)}`;
  return Array.from(new Set([`+998${n}`, `998${n}`, n, spaced]));
}

export function PhoneInput({ value, onChange, className, placeholder }: {
  value: string;
  onChange: (v: string) => void;
  className: string;
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const national = nationalFromValue(value);
  const display = PREFIX + national;

  const emit = (n: string) => onChange(n ? `+998${n}` : "");

  const keepCaretAfterPrefix = () => {
    const el = ref.current;
    if (!el) return;
    if ((el.selectionStart ?? 0) < PREFIX.length) {
      const end = el.value.length;
      requestAnimationFrame(() => el.setSelectionRange(end, end));
    }
  };

  return (
    <input
      ref={ref}
      className={className}
      inputMode="tel"
      autoComplete="tel"
      placeholder={placeholder}
      value={display}
      onFocus={keepCaretAfterPrefix}
      onClick={keepCaretAfterPrefix}
      onKeyDown={(e) => {
        const el = e.currentTarget;
        const start = el.selectionStart ?? 0;
        const end = el.selectionEnd ?? 0;
        if (e.key === "Backspace" && start <= PREFIX.length && end <= PREFIX.length) e.preventDefault();
        if (e.key === "Delete" && start < PREFIX.length) e.preventDefault();
        if ((e.key === "ArrowLeft" || e.key === "Home") && start <= PREFIX.length) {
          e.preventDefault();
          el.setSelectionRange(PREFIX.length, PREFIX.length);
        }
      }}
      onPaste={(e) => {
        e.preventDefault();
        emit(normalizeUzPhone(e.clipboardData.getData("text")));
      }}
      onChange={(e) => {
        const raw = e.target.value;
        // Prefiks saqlangan bo'lsa — undan keyingi raqamlar; aks holda (masalan
        // avtoto'ldirish butun raqamni yozsa) umumiy normalizatsiya.
        const n = raw.startsWith(PREFIX) || raw.startsWith("+998")
          ? raw.slice(raw.startsWith(PREFIX) ? PREFIX.length : 4).replace(/\D/g, "").slice(0, 9)
          : normalizeUzPhone(raw);
        emit(n);
      }}
    />
  );
}
