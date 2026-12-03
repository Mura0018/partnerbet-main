import { NextRequest, NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabaseAdmin";
import { requireCustomerAction } from "@/lib/customers/accessServer";
import { validateNote } from "@/lib/customers/control";
import { recordCustomerEvent } from "@/lib/customers/events";

// Operator izohi (0109) — customer_events'ga kind='note'. Izoh TAHRIRLANMAYDI
// va O'CHIRILMAYDI (audit; update/delete policy yo'q). Maks. 1000 belgi.
// Ruxsat: customers.verify YOKI customers.manage.
export async function POST(req: NextRequest) {
  const access = await requireCustomerAction("note");
  if (!access.ok) return access.response;

  const body = await req.json().catch(() => null);
  const customerId = typeof body?.customerId === "string" ? body.customerId : "";
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) return NextResponse.json({ error: "invalid_request" }, { status: 400 });
  const v = validateNote(body?.text);
  if (!v.ok) return NextResponse.json({ error: v.e.error }, { status: v.e.status });

  const admin = createAdminClient();
  const saved = await recordCustomerEvent(admin, {
    customerId,
    kind: "note",
    actorKind: "staff",
    actorId: access.userId,
    summary: v.text.slice(0, 500),
    details: { text: v.text },
  });
  if (!saved) return NextResponse.json({ error: "save_failed" }, { status: 500 });
  return NextResponse.json({ ok: true });
}
