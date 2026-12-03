import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";

// Ruxsat — /admin/customers sahifasining o'zi bilan bir xil:
// customers.manage YOKI customers.verify (lib/customers/access.ts:
// "name_override"). Avval telegram_orders.manage ham qabul qilinardi —
// sahifaga kira olmaydigan rol API'ni chaqira olardi (audit, 3-band).
async function requireAccess() {
  const access = await requireCustomerAction("name_override");
  if (!access.ok) return { ok: false as const, status: access.response.status };
  return { ok: true as const, userId: access.userId };
}

// W1.4: ism mos kelmagani sababli bloklangan buyurtma urinishlari
// ro'yxati (kutilayotgan — hali qaror qabul qilinmagan).
export async function GET() {
  const check = await requireAccess();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const admin = createAdminClient();
  const { data } = await admin
    .from("name_mismatch_flags")
    .select("id, customer_id, registered_name, player_name, platform, account_id, status, created_at, customers(phone, full_name)")
    .eq("status", "pending")
    .order("created_at", { ascending: false })
    .limit(100);

  return NextResponse.json({ flags: data ?? [] });
}

// Operator (yoki super_admin) "bu haqiqatan shu mijoz" deb qo'lda
// tasdiqlaydi. MAJBURIY: sabab yozilishi shart — kim/qachon (server
// tomonidan, auth'dan) va sababi customers'ga qayd etiladi. Tasdiqdan
// keyin shu mijoz uchun ism-tekshiruvi kelgusida o'tkazib yuboriladi.
export async function POST(req: NextRequest) {
  const check = await requireAccess();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const body = await req.json().catch(() => null);
  const { customerId, reason } = body ?? {};
  if (!customerId || !reason || !String(reason).trim()) {
    return NextResponse.json({ error: "reason_required" }, { status: 400 });
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("customers")
    .update({
      name_override_by: check.userId,
      name_override_at: new Date().toISOString(),
      name_override_reason: String(reason).trim().slice(0, 500),
    })
    .eq("id", customerId);
  if (error) return NextResponse.json({ error: "update_failed" }, { status: 500 });

  await admin.from("name_mismatch_flags").update({ status: "resolved" }).eq("customer_id", customerId).eq("status", "pending");

  return NextResponse.json({ success: true });
}
