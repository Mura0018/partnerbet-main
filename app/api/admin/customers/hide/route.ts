import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// Mijozlarni admin ro'yxatidan yashirish/qaytarish (soft-hide). FAQAT admin
// ko'rinishi — mijoz app oqimiga ta'sir qilmaydi, ma'lumot o'chmaydi.
export async function POST(req: NextRequest) {
  // Yashirish — FAQAT customers.manage (customers.verify bilan 403).
  const access = await requireCustomerAction("hide");
  if (!access.ok) return access.response;

  const { ids, hidden } = (await req.json().catch(() => ({}))) ?? {};
  if (!Array.isArray(ids) || ids.length === 0) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const cleanIds = ids.filter((x) => typeof x === "string").slice(0, 500);
  if (cleanIds.length === 0) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const admin = createAdminClient();
  // "Jim muvaffaqiyat" bo'lmasin — .select() bilan haqiqatan o'zgarganini tekshiramiz.
  const { data, error } = await admin
    .from("customers")
    .update({ is_hidden: !!hidden })
    .in("id", cleanIds)
    .select("id");

  if (error) return NextResponse.json({ error: "update_failed", detail: error.message }, { status: 500 });

  return NextResponse.json({ updated: (data ?? []).length });
}
