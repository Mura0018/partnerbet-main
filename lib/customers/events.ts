import type { SupabaseClient } from "@supabase/supabase-js";

// =========================================================
// customer_events (0109) — mijoz tarixi va audit. Faqat QO'SHILADI
// (update/delete policy yo'q). Yozish service role orqali (server).
//
// best-effort: 0109 qo'yilmagan (jadval yo'q) yoki xato bo'lsa asosiy amal
// buzilmaydi — faqat xato kodi log'ga tushadi (maxfiy ma'lumotsiz).
// =========================================================

export type CustomerEventKind =
  | "verification_submitted"
  | "verification_approved"
  | "verification_rejected"
  | "name_changed"
  | "note"
  | "money_blocked"
  | "money_unblocked";

export async function recordCustomerEvent(
  admin: SupabaseClient,
  e: {
    customerId: string;
    kind: CustomerEventKind;
    actorKind: "staff" | "customer" | "system";
    actorId?: string | null;
    summary: string;
    details?: Record<string, unknown> | null;
  }
): Promise<boolean> {
  try {
    const { error } = await admin.from("customer_events").insert({
      customer_id: e.customerId,
      kind: e.kind,
      actor_kind: e.actorKind,
      actor_id: e.actorId ?? null,
      summary: e.summary.slice(0, 500),
      details: e.details ?? null,
    });
    if (error) {
      console.error("[customer-events] yozilmadi:", e.kind, error.code);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}
