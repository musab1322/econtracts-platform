"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileUp,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from "lucide-react";
import { PageHeader, useAdmin } from "@/components/admin/AdminShell";
import Modal from "@/components/admin/Modal";
import { confirmDialog } from "@/components/admin/confirm";
import { toast } from "@/components/admin/toast";
import { fetchAll } from "@/lib/admin-actions";
import { BUCKET_SIGNED, type JobRole } from "@/lib/types";
import {
  displayPhone,
  normalizeEmail,
  normalizeName,
  normalizeNationalId,
  normalizePhone,
  slugify,
  validateEmail,
  validateFullName,
  validateNationalId,
  validatePhone,
} from "@/lib/utils";

interface Employee {
  id: string;
  full_name: string;
  national_id: string;
  phone: string;
  email: string | null;
  role_id: string | null;
  source: string;
}

interface ParsedRow {
  line: number;
  full_name: string;
  national_id: string;
  phone: string;
  email: string;
  role: string;
  role_id: string | null;
  errors: string[];
  newRole: boolean;
}

const ALIASES = {
  name: ["الاسم الكامل", "اسم الموظف", "الاسم", "full name", "full_name", "name"],
  nid: ["رقم الهوية", "الهوية", "رقم الإقامة", "الإقامة", "السجل المدني", "national_id", "national id", "id number", "id"],
  phone: ["رقم الجوال", "الجوال", "رقم الهاتف", "الهاتف", "الموبايل", "phone", "mobile"],
  email: ["البريد الإلكتروني", "البريد الالكتروني", "البريد", "الإيميل", "الايميل", "ايميل", "email", "e-mail", "mail"],
  role: ["الوظيفة", "المسمى الوظيفي", "المسمى", "role", "job", "position"],
};

const normHeader = (s: unknown) =>
  String(s ?? "")
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/\s+/g, " ");
const normRole = (s: string) => normHeader(s).replace(/ة$/, "ه");

function detectColumns(header: unknown[]): Record<keyof typeof ALIASES, number> | null {
  const h = header.map(normHeader);
  const find = (aliases: string[]) => {
    for (const a of aliases.map(normHeader)) {
      const i = h.findIndex((x) => x === a);
      if (i >= 0) return i;
    }
    for (const a of aliases.map(normHeader)) {
      if (a.length < 3) continue;
      const i = h.findIndex((x) => x.includes(a));
      if (i >= 0) return i;
    }
    return -1;
  };
  const cols = { name: find(ALIASES.name), nid: find(ALIASES.nid), phone: find(ALIASES.phone), email: find(ALIASES.email), role: find(ALIASES.role) };
  return cols.name >= 0 && cols.nid >= 0 ? cols : null;
}

export default function EmployeesPage() {
  const { supabase, settings } = useAdmin();
  const cc = settings.default_country_code;
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [loading, setLoading] = useState(true);
  const [parsed, setParsed] = useState<ParsedRow[] | null>(null);
  const [fileName, setFileName] = useState("");
  const [createRoles, setCreateRoles] = useState(true);
  const [hasEmailCol, setHasEmailCol] = useState(false);
  const [importing, setImporting] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<Partial<Employee> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    const [r, e] = await Promise.all([
      supabase.from("job_roles").select("*").order("sort_order"),
      fetchAll<Employee>((f, t) =>
        supabase.from("employees").select("id,full_name,national_id,phone,email,role_id,source").order("full_name").range(f, t),
      ).catch(() => []),
    ]);
    setRoles((r.data as JobRole[]) ?? []);
    setEmployees(e);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const roleById = useMemo(() => new Map(roles.map((r) => [r.id, r])), [roles]);

  // ----------------------------------------------------------------- استيراد
  const downloadTemplate = async () => {
    const XLSX = await import("xlsx");
    const ws = XLSX.utils.aoa_to_sheet([
      ["الاسم", "رقم الهوية", "رقم الجوال", "البريد الإلكتروني", "الوظيفة"],
      ["أحمد محمد عبدالله العلي", "1012345672", "0501234567", "ahmad@example.com", roles[0]?.name ?? "معلم"],
    ]);
    ws["!cols"] = [{ wch: 30 }, { wch: 15 }, { wch: 15 }, { wch: 26 }, { wch: 15 }];
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "الموظفون");
    XLSX.writeFile(wb, "نموذج استيراد الموظفين.xlsx");
  };

  const onFile = async (file: File) => {
    try {
      setFileName(file.name);
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await file.arrayBuffer(), { type: "array", codepage: 65001 });
      const ws = wb.Sheets[wb.SheetNames[0]];
      const raw = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: false, defval: "" });
      let headerIdx = raw.findIndex((r) => detectColumns(r as unknown[]));
      let cols = headerIdx >= 0 ? detectColumns(raw[headerIdx] as unknown[])! : null;
      if (!cols) {
        // بدون صف عناوين: الترتيب الافتراضي (الاسم، الهوية، الجوال، الوظيفة)
        cols = { name: 0, nid: 1, phone: 2, email: -1, role: 3 };
        headerIdx = -1;
      }
      const roleMap = new Map(roles.map((r) => [normRole(r.name), r]));
      const seen = new Set<string>();
      const rows: ParsedRow[] = [];
      raw.slice(headerIdx + 1).forEach((r, i) => {
        const cells = r as unknown[];
        const get = (k: number) => (k >= 0 ? String(cells[k] ?? "").trim() : "");
        const full_name = normalizeName(get(cols!.name));
        const national_id = normalizeNationalId(get(cols!.nid));
        const phone = normalizePhone(get(cols!.phone), cc);
        const role = normalizeName(get(cols!.role));
        const email = normalizeEmail(get(cols!.email));
        if (!full_name && !national_id && !phone) return;
        const errors: string[] = [];
        const nameErr = validateFullName(full_name);
        if (nameErr) errors.push(full_name ? "الاسم غير ثلاثي" : "الاسم مفقود");
        if (cols!.email >= 0) {
          const mErr = validateEmail(email);
          if (mErr) errors.push(mErr);
        }
        const idErr = validateNationalId(national_id, settings.strict_id_validation);
        if (idErr) errors.push(idErr);
        const pErr = validatePhone(phone);
        if (pErr) errors.push(pErr);
        if (national_id && seen.has(national_id)) errors.push("رقم هوية مكرر في الملف");
        seen.add(national_id);
        const match = role ? roleMap.get(normRole(role)) : undefined;
        const newRole = Boolean(role && !match);
        if (!role) errors.push("الوظيفة مفقودة");
        rows.push({
          line: headerIdx + 2 + i,
          full_name,
          national_id,
          phone,
          email,
          role,
          role_id: match?.id ?? null,
          errors,
          newRole,
        });
      });
      setHasEmailCol(cols.email >= 0);
      setParsed(rows);
      if (!rows.length) toast("لم يتم العثور على بيانات في الملف", "error");
    } catch (e) {
      toast("تعذر قراءة الملف: " + (e as Error).message, "error");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const summary = useMemo(() => {
    if (!parsed) return null;
    const errs = parsed.filter((r) => r.errors.length).length;
    const newRoles = [...new Set(parsed.filter((r) => r.newRole && !r.errors.length).map((r) => r.role))];
    const blockedByRole = createRoles ? 0 : parsed.filter((r) => r.newRole && !r.errors.length).length;
    const existing = new Set(employees.map((e) => e.national_id));
    const valid = parsed.filter((r) => !r.errors.length && (createRoles || !r.newRole));
    return {
      total: parsed.length,
      errs,
      newRoles,
      blockedByRole,
      valid: valid.length,
      updates: valid.filter((r) => existing.has(r.national_id)).length,
    };
  }, [parsed, createRoles, employees]);

  const runImport = async () => {
    if (!parsed || !summary) return;
    setImporting("جارٍ تجهيز الوظائف…");
    try {
      const roleIdByName = new Map(roles.map((r) => [normRole(r.name), r.id]));
      if (createRoles && summary.newRoles.length) {
        const maxOrder = Math.max(0, ...roles.map((r) => r.sort_order));
        const { data, error } = await supabase
          .from("job_roles")
          .insert(
            summary.newRoles.map((name, i) => ({ name, folder_name: name, slug: slugify(), sort_order: maxOrder + i + 1 })),
          )
          .select("*");
        if (error) throw error;
        (data as JobRole[]).forEach((r) => roleIdByName.set(normRole(r.name), r.id));
        // قالب افتراضي لكل وظيفة جديدة (يمكن تعديله لاحقاً)
        const { data: base } = await supabase.from("contract_templates").select("body_html").limit(1).maybeSingle();
        await supabase.from("contract_templates").insert(
          (data as JobRole[]).map((r) => ({
            role_id: r.id,
            title: `عقد عمل — ${r.name}`,
            body_html: base?.body_html ?? "<p>نص العقد…</p>",
          })),
        );
      }
      const valid = parsed
        .filter((r) => !r.errors.length && (createRoles || !r.newRole))
        .map((r) => ({
          full_name: r.full_name,
          national_id: r.national_id,
          phone: r.phone,
          ...(hasEmailCol ? { email: r.email } : {}),
          role_id: roleIdByName.get(normRole(r.role)) ?? null,
          source: "import",
        }));
      for (let i = 0; i < valid.length; i += 500) {
        setImporting(`جارٍ الاستيراد ${Math.min(i + 500, valid.length)} / ${valid.length}…`);
        const { error } = await supabase
          .from("employees")
          .upsert(valid.slice(i, i + 500), { onConflict: "national_id" });
        if (error) throw error;
      }
      toast(`تم استيراد ${valid.length} موظف بنجاح`);
      setParsed(null);
      await load();
    } catch (e) {
      toast("فشل الاستيراد: " + (e as Error).message, "error");
    } finally {
      setImporting(null);
    }
  };

  // ----------------------------------------------------------------- إدارة
  const saveEmployee = async () => {
    if (!editing) return;
    const full_name = normalizeName(editing.full_name ?? "");
    const national_id = normalizeNationalId(editing.national_id ?? "");
    const phone = normalizePhone(editing.phone ?? "", cc);
    const email = normalizeEmail(editing.email ?? "");
    const err =
      validateFullName(full_name) ||
      validateEmail(email) ||
      validateNationalId(national_id, settings.strict_id_validation) ||
      validatePhone(phone) ||
      (!editing.role_id && "اختر الوظيفة");
    if (err) {
      toast(err, "error");
      return;
    }
    const payload = { full_name, national_id, phone, email, role_id: editing.role_id };
    if (
      editing.id &&
      !(await confirmDialog({
        title: "تأكيد تعديل بيانات الموظف",
        message: (
          <>
            سيتم حفظ التعديلات على بيانات <b>{full_name}</b>. العقود الموقّعة سابقاً تبقى كما هي في الأرشيف.
          </>
        ),
      }))
    )
      return;
    const { error } = editing.id
      ? await supabase.from("employees").update(payload).eq("id", editing.id)
      : await supabase.from("employees").insert({ ...payload, source: "manual" });
    if (error) {
      toast(error.code === "23505" ? "رقم الهوية مسجل مسبقاً" : error.message, "error");
      return;
    }
    toast("تم الحفظ");
    setEditing(null);
    void load();
  };

  const remove = async (e: Employee) => {
    const ok = await confirmDialog({
      title: "تأكيد حذف الموظف",
      message: (
        <>
          سيتم حذف <b>{e.full_name}</b> نهائياً مع جميع عقوده الموقّعة وملفاتها من الأرشيف. لا يمكن التراجع عن هذا الإجراء.
        </>
      ),
      danger: true,
    });
    if (!ok) return;
    const { data: cs } = await supabase.from("contracts").select("pdf_path,image_path,signature_path").eq("employee_id", e.id);
    const files = (cs ?? []).flatMap((c) => [c.pdf_path, c.image_path, c.signature_path]).filter(Boolean) as string[];
    const { error } = await supabase.from("employees").delete().eq("id", e.id);
    if (!error && files.length) await supabase.storage.from(BUCKET_SIGNED).remove(files);
    if (error) toast(error.message, "error");
    else {
      toast("تم الحذف");
      void load();
    }
  };

  const list = useMemo(() => {
    const t = q.trim();
    return t ? employees.filter((e) => e.full_name.includes(t) || e.national_id.includes(t)) : employees;
  }, [employees, q]);

  return (
    <div>
      <PageHeader
        title="الموظفون"
        subtitle="استيراد قائمة المستهدفين من Excel/CSV وإدارتها"
        actions={
          <button className="btn-primary" onClick={() => setEditing({ role_id: roles[0]?.id })}>
            <Plus className="size-4" /> إضافة موظف
          </button>
        }
      />

      {/* الاستيراد */}
      <section className="card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-bold text-gray-900">رفع ملف إكسل (Excel/CSV)</h2>
            <p className="mt-1 text-sm text-gray-500">
              الأعمدة: <b>الاسم الثلاثي</b>، <b>رقم الهوية</b>، <b>رقم الجوال</b>، <b>البريد الإلكتروني</b>، <b>الوظيفة</b>. الموظفون الموجودون مسبقاً يتم تحديث بياناتهم. إن لم يتضمن الملف عمود البريد يُطلب من الموظف إدخاله عند التوقيع.
            </p>
          </div>
          <button className="btn-outline" onClick={downloadTemplate}>
            <Download className="size-4" /> تحميل النموذج
          </button>
        </div>

        <label
          className="mt-4 flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 bg-gray-50 px-4 py-8 text-center transition hover:border-brand-400 hover:bg-brand-50/40"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const f = e.dataTransfer.files?.[0];
            if (f) void onFile(f);
          }}
        >
          <FileUp className="size-8 text-brand-500" />
          <span className="font-semibold text-gray-700">اسحب الملف هنا أو اضغط للاختيار</span>
          <span className="text-xs text-gray-500">xlsx, xls, csv</span>
          <input
            ref={fileRef}
            type="file"
            accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
            className="hidden"
            onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])}
          />
        </label>

        {parsed && summary && (
          <div className="mt-5">
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-semibold text-gray-700">{fileName}</span>
              <span className="badge bg-gray-100 text-gray-700">{summary.total} صف</span>
              <span className="badge bg-brand-50 text-brand-700">{summary.valid} صالح</span>
              {summary.updates > 0 && <span className="badge bg-blue-50 text-blue-700">{summary.updates} تحديث</span>}
              {summary.errs > 0 && <span className="badge bg-red-50 text-red-700">{summary.errs} خطأ</span>}
            </div>
            {summary.newRoles.length > 0 && (
              <label className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                <input type="checkbox" className="mt-1 accent-brand-600" checked={createRoles} onChange={(e) => setCreateRoles(e.target.checked)} />
                <span>
                  وظائف غير موجودة: <b>{summary.newRoles.join("، ")}</b> — إنشاؤها تلقائياً (بقالب عقد افتراضي يمكنك تعديله لاحقاً)
                </span>
              </label>
            )}
            <div className="mt-3 max-h-80 overflow-auto rounded-xl border border-gray-200">
              <table className="w-full text-xs">
                <thead className="sticky top-0 bg-gray-50 text-gray-500">
                  <tr>
                    <th className="px-3 py-2 text-right">#</th>
                    <th className="px-3 py-2 text-right">الاسم</th>
                    <th className="px-3 py-2 text-right">الهوية</th>
                    <th className="px-3 py-2 text-right">الجوال</th>
                    {hasEmailCol && <th className="px-3 py-2 text-right">البريد</th>}
                    <th className="px-3 py-2 text-right">الوظيفة</th>
                    <th className="px-3 py-2 text-right">الحالة</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {parsed.slice(0, 500).map((r) => (
                    <tr key={r.line} className={r.errors.length ? "bg-red-50/50" : ""}>
                      <td className="px-3 py-1.5 text-gray-400">{r.line}</td>
                      <td className="px-3 py-1.5">{r.full_name}</td>
                      <td className="px-3 py-1.5 tabular-nums">{r.national_id}</td>
                      <td className="px-3 py-1.5 tabular-nums" dir="ltr" style={{ textAlign: "right" }}>
                        {displayPhone(r.phone, cc)}
                      </td>
                      {hasEmailCol && (
                        <td className="px-3 py-1.5" dir="ltr" style={{ textAlign: "right" }}>
                          {r.email}
                        </td>
                      )}
                      <td className="px-3 py-1.5">
                        {r.role}
                        {r.newRole && <span className="mr-1 text-amber-600">(جديدة)</span>}
                      </td>
                      <td className="px-3 py-1.5">
                        {r.errors.length ? (
                          <span className="flex items-center gap-1 text-red-600">
                            <AlertTriangle className="size-3.5" /> {r.errors.join("، ")}
                          </span>
                        ) : (
                          <CheckCircle2 className="size-4 text-brand-600" />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button className="btn-primary" disabled={!summary.valid || Boolean(importing)} onClick={runImport}>
                {importing ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />}
                {importing ?? `استيراد ${summary.valid} موظف`}
              </button>
              <button className="btn-ghost" onClick={() => setParsed(null)} disabled={Boolean(importing)}>
                إلغاء
              </button>
            </div>
            {summary.errs > 0 && <p className="mt-2 text-xs text-gray-500">الصفوف التي تحتوي أخطاء لن يتم استيرادها.</p>}
          </div>
        )}
      </section>

      {/* القائمة */}
      <section className="card mt-4 overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-3">
          <h2 className="px-1 font-bold text-gray-900">القائمة ({employees.length})</h2>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
            <input className="input pr-9" placeholder="بحث بالاسم أو الهوية" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </div>
        {loading ? (
          <div className="flex justify-center p-8">
            <Loader2 className="size-5 animate-spin text-gray-400" />
          </div>
        ) : (
          <ul className="max-h-[60vh] divide-y divide-gray-100 overflow-auto">
            {list.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate font-medium text-gray-900">{e.full_name}</p>
                  <p className="text-xs text-gray-500">
                    <span className="tabular-nums">{e.national_id}</span> · <span dir="ltr">{displayPhone(e.phone, cc)}</span> ·{" "}
                    {e.email && (
                      <>
                        <span dir="ltr">{e.email}</span> ·{" "}
                      </>
                    )}
                    {roleById.get(e.role_id ?? "")?.name ?? "بدون وظيفة"}
                    {e.source === "self" && <span className="mr-1 text-amber-600">(سجّل ذاتياً)</span>}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1">
                  <button className="btn-ghost p-2" onClick={() => setEditing({ ...e, phone: displayPhone(e.phone, cc), email: e.email ?? "" })} aria-label="تعديل">
                    <Pencil className="size-4" />
                  </button>
                  <button className="btn-ghost p-2 text-red-600" onClick={() => remove(e)} aria-label="حذف">
                    <Trash2 className="size-4" />
                  </button>
                </div>
              </li>
            ))}
            {!list.length && <li className="p-8 text-center text-sm text-gray-500">لا يوجد موظفون</li>}
          </ul>
        )}
      </section>

      {editing && (
        <Modal title={editing.id ? "تعديل بيانات موظف" : "إضافة موظف"} onClose={() => setEditing(null)}>
          <div className="space-y-3">
            <div>
              <label className="label">الاسم الثلاثي</label>
              <input className="input" value={editing.full_name ?? ""} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} />
            </div>
            <div>
              <label className="label">رقم الهوية / الإقامة</label>
              <input className="input" dir="ltr" inputMode="numeric" value={editing.national_id ?? ""} onChange={(e) => setEditing({ ...editing, national_id: e.target.value })} />
            </div>
            <div>
              <label className="label">رقم الجوال</label>
              <input className="input" dir="ltr" inputMode="tel" placeholder="05XXXXXXXX" value={editing.phone ?? ""} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} />
            </div>
            <div>
              <label className="label">البريد الإلكتروني</label>
              <input className="input" dir="ltr" type="email" inputMode="email" placeholder="name@example.com" value={editing.email ?? ""} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
            </div>
            <div>
              <label className="label">الوظيفة</label>
              <select className="input" value={editing.role_id ?? ""} onChange={(e) => setEditing({ ...editing, role_id: e.target.value })}>
                <option value="">اختر…</option>
                {roles.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-5 flex gap-2">
            <button className="btn-primary flex-1" onClick={saveEmployee}>
              حفظ
            </button>
            <button className="btn-outline" onClick={() => setEditing(null)}>
              إلغاء
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
