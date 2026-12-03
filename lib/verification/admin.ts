import { createServerSupabaseClient } from "@/lib/supabaseServer";

// customers.verify ruxsatini SESSIYA orqali tekshiradi (has_permission RPC).
// Ruxsatsiz xodim arizalar ro'yxatini ham, signed URL'ni ham ololmaydi.
export async function requireCustomersVerify(): Promise<{ ok: true; userId: string } | { ok: false; status: number }> {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { ok: false, status: 401 };
  const { data: allowed } = await supabase.rpc("has_permission", { perm_key: "customers.verify" });
  if (!allowed) return { ok: false, status: 403 };
  return { ok: true, userId: user.id };
}
