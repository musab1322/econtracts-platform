import "server-only";
import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./env";

/** عميل بصلاحيات المستخدم الحالي (جلسة الكوكيز) — لواجهات المشرف */
export async function getServerSupabase(): Promise<SupabaseClient> {
  const cookieStore = await cookies();
  return createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
        } catch {
          // يتم تجاهلها عند الاستدعاء من مكوّن خادم
        }
      },
    },
  });
}

let admin: SupabaseClient | null = null;

/** عميل بصلاحيات الخدمة (service role) — يستخدم في الخادم فقط لعمليات الموظفين */
export function getServiceSupabase(): SupabaseClient {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY ?? "";
  if (!SUPABASE_URL || !key) {
    throw new Error("Supabase service key is not configured (SUPABASE_SERVICE_ROLE_KEY)");
  }
  if (!admin) {
    admin = createClient(SUPABASE_URL, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return admin;
}

/** يتحقق أن المستخدم الحالي مشرف، ويعيد معرّفه أو null */
export async function requireAdmin(): Promise<string | null> {
  const supabase = await getServerSupabase();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return null;
  const { data: ok } = await supabase.rpc("is_admin");
  return ok ? data.user.id : null;
}
