// =========================================================
// Users ("Поиск игрока") javobidan maydonlarni chidamli o'qish.
//
// Kassa API javoblari PascalCase kalitlar bilan keladi (Balance javobi
// jonli tasdiqlangan: `Balance`, `Limit`). Users javobida ham ism `Name`,
// valyuta `CurrencyId` bo'lib keladi — avval chaqiruvchilar faqat
// `data.name` ni o'qigani uchun so'rov MUVAFFAQIYATLI bo'lsa ham ism
// undefined -> null bo'lib, telegram_orders.player_name bo'sh yozilardi.
//
// Bu fayl imzo/so'rov mantig'iga (client.ts) TEGMAYDI — faqat tayyor
// javob obyektidan qiymatlarni o'qiydi (camelCase ham, PascalCase ham).
// =========================================================

export type PlayerFields = { name: string | null; currencyId: string | null };

export function extractPlayerFields(data: unknown): PlayerFields {
  const d = (data && typeof data === "object" ? data : {}) as Record<string, unknown>;
  const rawName = d.name ?? d.Name ?? null;
  const name = typeof rawName === "string" && rawName.trim() ? rawName.trim() : null;
  const rawCur = d.currencyId ?? d.CurrencyId ?? null;
  const currencyId = rawCur != null && String(rawCur).trim() !== "" ? String(rawCur) : null;
  return { name, currencyId };
}

// Doimiy operatsion nazorat: ism topilmasa, javobda QAYSI maydonlar borligini
// log'ga yozamiz (kassa API maydon nomini o'zgartirsa darhol ko'rinadi).
// FAQAT maydon NOMLARI — qiymatlar hech qachon. Nom sifatida faqat oddiy
// identifikator (harf bilan boshlanadi, <=40 belgi) o'tadi; boshqa har qanday
// kalit (raqam, ID, ism bo'lishi mumkin bo'lgan matn) yashiriladi va faqat
// soni ko'rsatiladi — shaxsiy ma'lumot log'ga tushmasin.
export function responseKeys(data: unknown): string {
  if (!data || typeof data !== "object") return typeof data;
  const keys = Object.keys(data as Record<string, unknown>);
  const safe = keys.filter((k) => /^[A-Za-z_][A-Za-z0-9_]{0,39}$/.test(k));
  const hidden = keys.length - safe.length;
  const list = safe.slice(0, 20).join(",");
  return hidden > 0 ? `${list}${list ? "," : ""}(+${hidden} yashirilgan)` : list;
}
