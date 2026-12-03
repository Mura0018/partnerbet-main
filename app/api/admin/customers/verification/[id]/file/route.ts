import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomersVerify } from "@/lib/verification/admin";
import { VERIFICATION_BUCKET, VERIFICATION_SIGNED_URL_TTL } from "@/lib/verification/server";

// =========================================================
// Tasdiqlash skrinshoti — 60 soniyalik signed URL.
//  1) customers.verify (sessiya orqali) — ruxsatsiz xodim URL olmaydi
//  2) har ko'rish customer_verification_views'ga yoziladi (kim, qachon, qaysi)
// Signed URL va fayl yo'li HECH QACHON log qilinmaydi. Public URL yaratilmaydi.
// =========================================================

export async function GET(req: NextRequest, { params }: { params: { id: string } }) {
  const check = await requireCustomersVerify();
  if (!check.ok) return NextResponse.json({ error: "forbidden" }, { status: check.status });

  const which = req.nextUrl.searchParams.get("which");
  if (which !== "account" && which !== "history") return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const id = params.id;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });

  const admin = createAdminClient();
  const { data: row, error } = await admin
    .from("customer_verification_requests")
    .select("account_path, history_path")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    console.error("[verification-file] ariza o'qilmadi:", error.code);
    return NextResponse.json({ error: "load_failed" }, { status: 500 });
  }
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });

  // Audit AVVAL: yozilmasa URL berilmaydi (ko'rish izsiz qolmasin).
  const { error: viewErr } = await admin
    .from("customer_verification_views")
    .insert({ request_id: id, viewer_id: check.userId, which });
  if (viewErr) {
    console.error("[verification-file] ko'rish qaydi yozilmadi:", viewErr.code);
    return NextResponse.json({ error: "audit_failed" }, { status: 500 });
  }

  const path = which === "account" ? (row as { account_path: string }).account_path : (row as { history_path: string }).history_path;
  const { data: signed, error: signErr } = await admin.storage.from(VERIFICATION_BUCKET).createSignedUrl(path, VERIFICATION_SIGNED_URL_TTL);
  if (signErr || !signed?.signedUrl) {
    console.error("[verification-file] signed URL yaratilmadi");
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  }

  return NextResponse.json({ url: signed.signedUrl }, { headers: { "Cache-Control": "no-store" } });
}
