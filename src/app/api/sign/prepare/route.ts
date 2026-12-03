import { errorJson, isUuid, json, loadSettings, newSecret, sha256 } from "@/lib/server-data";
import { getServiceSupabase } from "@/lib/supabase/server";
import { BUCKET_SIGNED } from "@/lib/types";
import {
  contractFileName,
  isIqama,
  isNonSaudiRole,
  normalizeEmail,
  normalizeNationalAddress,
  normalizeName,
  normalizeNationalId,
  normalizePhone,
  validateEmail,
  validateFullName,
  validateNationalAddress,
  validateNationalId,
  validatePhone,
} from "@/lib/utils";

interface PrepareBody {
  full_name?: string;
  national_id?: string;
  phone?: string;
  email?: string;
  national_address?: string;
  role_id?: string;
  token?: string;
  template_version?: string;
}

/**
 * الخطوة 1 من الإرسال: التحقق من هوية الموظف وإنشاء سجل العقد
 * وإصدار روابط رفع موقعة (Signed Upload URLs) لملفات العقد.
 */
export async function POST(req: Request) {
  try {
    const b = (await req.json().catch(() => ({}))) as PrepareBody;
    const sb = getServiceSupabase();
    const settings = await loadSettings();
    const cc = settings.default_country_code;

    const nationalId = normalizeNationalId(b.national_id ?? "");
    const phone = normalizePhone(b.phone ?? "", cc);
    const fullName = normalizeName(b.full_name ?? "");
    const email = normalizeEmail(b.email ?? "");
    const nationalAddress = normalizeNationalAddress(b.national_address ?? "");

    const idErr = validateNationalId(nationalId, settings.strict_id_validation);
    if (idErr) return errorJson(idErr);
    const phoneErr = validatePhone(phone);
    if (phoneErr) return errorJson(phoneErr);
    const nameErr = validateFullName(fullName);
    if (nameErr) return errorJson(nameErr);
    const emailErr = validateEmail(email);
    if (emailErr) return errorJson(emailErr);
    const addrErr = validateNationalAddress(nationalAddress);
    if (addrErr) return errorJson(addrErr);

    // --- الموظف ---
    let { data: emp } = await sb
      .from("employees")
      .select("id,full_name,national_id,phone,role_id,invite_token,source")
      .eq("national_id", nationalId)
      .maybeSingle();

    // هوية غير مسجلة لدى الإدارة (أو سجّلت ذاتياً ولم يُعتمد لها عقد بعد): العقد يحتاج اعتماد الإدارة
    let needsApproval = !emp;
    if (emp && emp.source === "self") {
      const { count } = await sb
        .from("contracts")
        .select("id", { count: "exact", head: true })
        .eq("employee_id", emp.id)
        .eq("status", "signed")
        .eq("approval_status", "approved");
      needsApproval = !count;
    }

    let roleId: string | undefined = undefined;
    if (emp) {
      const { data: already } = await sb
        .from("contracts")
        .select("id")
        .eq("employee_id", emp.id)
        .eq("contract_year", settings.contract_year)
        .eq("status", "signed")
        .maybeSingle();
      if (already) return errorJson("تم توقيع عقدك لهذا العام مسبقاً", 409, { already_signed: true });
      // الموظف المسجل يؤكد بياناته المعروضة أو يعدّلها، والتعديلات تُحفظ في سجله
      roleId = emp.role_id ?? (isUuid(b.role_id) ? b.role_id : undefined);
    } else {
      if (!settings.allow_unregistered) {
        return errorJson("رقم الهوية غير مسجل في قائمة الموظفين، يرجى التواصل مع الموارد البشرية", 403);
      }
      if (!isUuid(b.role_id)) return errorJson("يرجى اختيار الوظيفة");
      roleId = b.role_id;
    }
    if (!roleId) return errorJson("يرجى اختيار الوظيفة");

    const { data: role } = await sb
      .from("job_roles")
      .select("id,name,folder_name,slug,is_active")
      .eq("id", roleId)
      .maybeSingle();
    if (!role || !role.is_active) return errorJson("الوظيفة غير متاحة");
    // رقم الإقامة (لا يبدأ بـ 1) لا يختار إلا وظيفة "متطوع غير سعودي"، ما لم تحددها الإدارة مسبقاً
    const roleChosenByEmployee = !emp?.role_id;
    if (roleChosenByEmployee && isIqama(nationalId) && !isNonSaudiRole(role.name)) {
      return errorJson("حاملو رقم الإقامة يمكنهم اختيار وظيفة \"متطوع غير سعودي\" فقط");
    }
    if (roleChosenByEmployee && !isIqama(nationalId) && isNonSaudiRole(role.name)) {
      return errorJson("هذه الوظيفة مخصصة لحاملي رقم الإقامة");
    }

    const { data: template } = await sb
      .from("contract_templates")
      .select("*")
      .eq("role_id", role.id)
      .maybeSingle();
    if (!template) return errorJson("لا يوجد عقد لهذه الوظيفة", 404);
    if (b.template_version && b.template_version !== template.updated_at) {
      return errorJson("تم تحديث نص العقد من قبل الإدارة، يرجى تحديث الصفحة ومراجعة العقد من جديد", 409);
    }

    if (!emp) {
      const { data: created, error } = await sb
        .from("employees")
        .insert({ full_name: fullName, national_id: nationalId, phone, email, national_address: nationalAddress, role_id: role.id, source: "self" })
        .select("id,full_name,national_id,phone,role_id,invite_token,source")
        .single();
      if (error || !created) return errorJson("تعذر تسجيل بيانات الموظف: " + (error?.message ?? ""), 500);
      emp = created;
    } else {
      // حفظ ما عدّله الموظف من بياناته (الاسم، الجوال، البريد) والوظيفة إن لم تكن محددة
      const patch: Record<string, string> = { email, phone, full_name: fullName, national_address: nationalAddress };
      if (!emp.role_id) patch.role_id = role.id;
      const { error: upErr } = await sb.from("employees").update(patch).eq("id", emp.id);
      if (upErr) return errorJson("تعذر تحديث بيانات الموظف: " + upErr.message, 500);
      emp.full_name = fullName;
      emp.phone = phone;
    }
    const employee = emp!;

    const year = settings.contract_year;

    // حذف أي محاولات سابقة غير مكتملة
    await sb
      .from("contracts")
      .delete()
      .eq("employee_id", employee.id)
      .eq("contract_year", year)
      .eq("status", "pending_upload");

    const nameForFile = fullName;
    const fileName = contractFileName(nameForFile, year);
    const secret = newSecret();

    const { data: contract, error: cErr } = await sb
      .from("contracts")
      .insert({
        employee_id: employee.id,
        role_id: role.id,
        template_id: template.id,
        contract_year: year,
        status: "pending_upload",
        full_name: nameForFile,
        national_id: nationalId,
        phone,
        email,
        national_address: nationalAddress,
        approval_status: needsApproval ? "pending" : "approved",
        role_name: role.name,
        folder_name: role.folder_name,
        file_name: fileName,
        consent_text: settings.consent_text,
        template_snapshot: {
          title: template.title,
          mode: template.mode,
          body_html: template.body_html,
          updated_at: template.updated_at,
        },
        upload_secret_hash: sha256(secret),
        ip_address: (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null,
        user_agent: req.headers.get("user-agent")?.slice(0, 400) ?? null,
      })
      .select("id")
      .single();
    if (cErr || !contract) return errorJson("تعذر إنشاء سجل العقد: " + (cErr?.message ?? ""), 500);

    // مسارات التخزين لاتينية (قيود Supabase)، والتسمية العربية تُطبق عند التنزيل والتصدير
    const base = `${role.slug}/${year}/${contract.id}`;
    const paths = {
      pdf: `${base}.pdf`,
      image: `${base}.jpg`,
      signature: `${base}-signature.png`,
    };
    const uploads: Record<string, { path: string; token: string }> = {};
    for (const [k, path] of Object.entries(paths)) {
      const { data, error } = await sb.storage.from(BUCKET_SIGNED).createSignedUploadUrl(path, { upsert: true });
      if (error || !data) return errorJson("تعذر تجهيز رفع الملفات: " + (error?.message ?? ""), 500);
      uploads[k] = { path, token: data.token };
    }
    await sb
      .from("contracts")
      .update({ pdf_path: paths.pdf, image_path: paths.image, signature_path: paths.signature })
      .eq("id", contract.id);

    return json({
      contract_id: contract.id,
      secret,
      file_name: fileName,
      bucket: BUCKET_SIGNED,
      uploads,
    });
  } catch (e) {
    return errorJson(e instanceof Error ? e.message : "خطأ في الخادم", 500);
  }
}
