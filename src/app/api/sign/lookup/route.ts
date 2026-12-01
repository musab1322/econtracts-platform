import { errorJson, isUuid, json, loadSettings } from "@/lib/server-data";
import { getServiceSupabase } from "@/lib/supabase/server";
import { displayPhone, maskPhone, normalizeNationalId, validateFullName } from "@/lib/utils";

/**
 * التحقق التلقائي من رقم الهوية مقابل القائمة المرفوعة من الإدارة.
 * - عبر رابط التوقيع الشخصي (token): تُعاد جميع البيانات.
 * - عبر رقم الهوية: يُعاد الاسم والوظيفة، ويظهر الجوال مخفياً ويُطلب إدخاله للتحقق.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { national_id?: string; token?: string };
    const sb = getServiceSupabase();
    const settings = await loadSettings();

    let query = sb.from("employees").select("id,full_name,national_id,phone,email,role_id");
    let byToken = false;
    if (body.token && isUuid(body.token)) {
      query = query.eq("invite_token", body.token);
      byToken = true;
    } else {
      const nid = normalizeNationalId(body.national_id ?? "");
      if (!nid) return errorJson("رقم الهوية مطلوب");
      query = query.eq("national_id", nid);
    }
    const { data: emp } = await query.maybeSingle();
    if (!emp) return json({ found: false });

    const { data: signed } = await sb
      .from("contracts")
      .select("id,signed_at")
      .eq("employee_id", emp.id)
      .eq("contract_year", settings.contract_year)
      .eq("status", "signed")
      .maybeSingle();

    return json({
      found: true,
      by_token: byToken,
      employee: {
        full_name: emp.full_name,
        national_id: byToken ? emp.national_id : undefined,
        role_id: emp.role_id,
        phone: byToken ? displayPhone(emp.phone, settings.default_country_code) : undefined,
        email: byToken ? (emp.email ?? "") : undefined,
        name_complete: !validateFullName(emp.full_name),
        phone_masked: maskPhone(emp.phone, settings.default_country_code),
      },
      already_signed: Boolean(signed),
      signed_at: signed?.signed_at ?? null,
    });
  } catch (e) {
    return errorJson(e instanceof Error ? e.message : "خطأ في الخادم", 500);
  }
}
