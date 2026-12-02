import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabaseServer";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { getCashdeskCredsByIdAny } from "@/lib/cashdesk/store";
import { diagnoseCashdeskUser } from "@/lib/cashdesk/client";
import type { SignatureVariant } from "@/lib/cashdesk/signatureVariants";
import { checkAndRecordRateLimit } from "@/lib/security/rateLimit";

// "Imzo diagnostikasi" — 2-sinov: "Поиск игрока" (Users). FAQAT super_admin.
// FAQAT diagnoseCashdeskUser chaqiriladi — Deposit/Payout bu faylda IMPORT
// QILINMAGAN (chaqirish strukturaviy jihatdan imkonsiz), xuddi Balance
// diagnostikasi (../diagnose/route.ts) kabi.
//  - kassa ID bo'yicha aniq tanlanadi, aktiv/aktiv emasligidan qat'i nazar
//    (getCashdeskCredsByIdAny) — kassani aktiv qilish (pul amallarini ochish) shart emas;
//  - tezlik cheklovi Balance sinovi bilan UMUMIY: daqiqasiga 5 (bir bucket);
//  - javobda faqat HTTP kodi va (muvaffaqiyatli bo'lsa) ism + valyuta kodi;
//  - har chaqiruv cashdesk_diagnostic_log'ga yoziladi (o'yinchi ismi YOZILMAYDI).
async function requireSuperAdmin() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false as const, status: 401 };
  const { data: profile } = await supabase.from("profiles").select("roles(key)").eq("id", user.id).maybeSingle();
  if ((profile as any)?.roles?.key !== "super_admin") return { ok: false as const, status: 403 };
  return { ok: true as const, userId: user.id };
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const check = await requireSuperAdmin();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const { allowed } = await checkAndRecordRateLimit(`cashdesk-diagnose:${check.userId}`, 60, 5);
  if (!allowed) return NextResponse.json({ error: "rate_limited" }, { status: 429 });

  const { id } = await params;
  const body = await req.json().catch(() => null);
  const userId = String(body?.userId ?? "").trim();
  if (!/^\d{1,20}$/.test(userId)) return NextResponse.json({ error: "invalid_user_id" }, { status: 400 });
  const variantRaw = Number(body?.variant);
  const variant: SignatureVariant = [1, 2, 3, 4].includes(variantRaw) ? (variantRaw as SignatureVariant) : 1;

  const creds = await getCashdeskCredsByIdAny(id);
  if (!creds) return NextResponse.json({ error: "not_found_or_inactive" }, { status: 404 });

  const d = await diagnoseCashdeskUser(creds, userId, variant);

  // Jurnal: kind CHECK (0094) hozircha faqat balance_test/dry_run'ni biladi.
  // Avval 'users_test' bilan urinadi; constraint rad etsa — 'balance_test' +
  // response.method='users' (migratsiyasiz; constraint kengaytirilsa avtomatik
  // 'users_test' yoziladi).
  const admin = createAdminClient();
  const response = {
    method: "users",
    userIdLast4: userId.slice(-4),
    found: !!d.name,
    currencyId: d.currencyId,
    aMasked: d.aMasked.replace(userId, `…${userId.slice(-4)}`),
    bMasked: d.bMasked.replace(userId, `…${userId.slice(-4)}`),
    networkError: d.networkError,
  };
  const row = {
    cashdesk_id: id,
    signature_variant: variant,
    dt_offset_hours: null,
    http_status: d.httpStatus,
    response,
    masked_hash: d.maskedHash,
    masked_pass: d.maskedPass,
    requested_by: check.userId,
  };
  try {
    const { error } = await admin.from("cashdesk_diagnostic_log").insert({ ...row, kind: "users_test" });
    if (error) await admin.from("cashdesk_diagnostic_log").insert({ ...row, kind: "balance_test" });
  } catch {
    /* qayd best-effort — natijani ko'rsatishni bloklamaydi */
  }

  return NextResponse.json({
    variant,
    httpStatus: d.httpStatus,
    networkError: d.networkError,
    name: d.name,
    currencyId: d.currencyId,
  });
}
