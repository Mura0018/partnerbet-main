import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabaseServer";
import { canCustomerAction, type CustomerAction } from "@/lib/customers/access";

// Sessiya orqali (has_permission RPC) customers.manage / customers.verify ni
// o'qib, amal xaritasiga (access.ts) qarab ruxsat beradi yoki 401/403 qaytaradi.
// UI'da yashirish yetarli emas — har o'zgartiruvchi marshrut SHUNI chaqiradi.
export async function requireCustomerAction(
  action: CustomerAction
): Promise<{ ok: true; userId: string; manage: boolean; verify: boolean } | { ok: false; response: NextResponse }> {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, response: NextResponse.json({ error: "unauthorized" }, { status: 401 }) };
  const [{ data: manage }, { data: verify }] = await Promise.all([
    supabase.rpc("has_permission", { perm_key: "customers.manage" }),
    supabase.rpc("has_permission", { perm_key: "customers.verify" }),
  ]);
  const perms = { manage: !!manage, verify: !!verify };
  if (!canCustomerAction(action, perms)) return { ok: false, response: NextResponse.json({ error: "forbidden" }, { status: 403 }) };
  return { ok: true, userId: user.id, ...perms };
}
