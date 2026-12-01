"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Archive,
  ChevronLeft,
  Download,
  FileArchive,
  FileText,
  Folder,
  FolderOpen,
  Image as ImageIcon,
  Link2,
  Loader2,
  Pencil,
  Search,
  Trash2,
} from "lucide-react";
import { PageHeader, useAdmin } from "@/components/admin/AdminShell";
import { toast } from "@/components/admin/toast";
import Modal from "@/components/admin/Modal";
import { confirmDialog } from "@/components/admin/confirm";
import { downloadSigned, fetchAll, openSigned, sendEditLink } from "@/lib/admin-actions";
import { downloadBlob } from "@/lib/contract-engine";
import { BUCKET_SIGNED, type ContractRow } from "@/lib/types";
import {
  cn,
  contractFileName,
  displayPhone,
  formatDateTime,
  normalizeEmail,
  normalizeName,
  normalizeNationalId,
  normalizePhone,
  safeFileName,
  validateEmail,
  validateFullName,
  validateNationalId,
  validatePhone,
} from "@/lib/utils";

export default function ArchivePage() {
  const { supabase, settings } = useAdmin();
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState<string>(String(settings.contract_year));
  const [folder, setFolder] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [withImages, setWithImages] = useState(false);
  const [zipping, setZipping] = useState<{ done: number; total: number } | null>(null);
  const [editing, setEditing] = useState<ContractRow | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const cc = settings.default_country_code;

  const load = useCallback(async () => {
    try {
      const data = await fetchAll<ContractRow>((f, t) =>
        supabase
          .from("contracts")
          .select("id,employee_id,role_id,contract_year,status,full_name,national_id,phone,email,role_name,folder_name,file_name,pdf_path,image_path,signature_path,signed_at,whatsapp_status")
          .eq("status", "signed")
          .order("folder_name")
          .order("file_name")
          .range(f, t),
      );
      setRows(data);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void load();
  }, [load]);

  const years = useMemo(() => [...new Set(rows.map((r) => r.contract_year))].sort((a, b) => b - a), [rows]);
  const inYear = useMemo(() => (year === "all" ? rows : rows.filter((r) => String(r.contract_year) === year)), [rows, year]);
  const folders = useMemo(() => {
    const m = new Map<string, number>();
    inYear.forEach((r) => m.set(r.folder_name, (m.get(r.folder_name) ?? 0) + 1));
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0], "ar"));
  }, [inYear]);
  const files = useMemo(() => {
    const t = q.trim();
    return inYear.filter((r) => (!folder || r.folder_name === folder) && (!t || r.full_name.includes(t) || r.national_id.includes(t)));
  }, [inYear, folder, q]);

  /** تصدير ZIP مقسم إلى مجلدات حسب الوظيفة، والملفات بصيغة: [الاسم] - [السنة].pdf */
  const exportZip = async (subset: ContractRow[], name: string) => {
    if (!subset.length) return;
    const { default: JSZip } = await import("jszip");
    const zip = new JSZip();
    const used = new Set<string>();
    const items: Array<{ path: string; zipPath: string }> = [];
    subset.forEach((r) => {
      const multiYear = year === "all";
      const dir = safeFileName(r.folder_name) + (multiYear ? `/${r.contract_year}` : "");
      let base = `${dir}/${safeFileName(r.file_name)}`;
      if (used.has(base)) base = `${base} (${r.national_id.slice(-4)})`;
      used.add(base);
      if (r.pdf_path) items.push({ path: r.pdf_path, zipPath: `${base}.pdf` });
      if (withImages && r.image_path) items.push({ path: r.image_path, zipPath: `${base}.jpg` });
    });
    setZipping({ done: 0, total: items.length });
    try {
      let done = 0;
      const failed: string[] = [];
      const queue = [...items];
      const worker = async () => {
        while (queue.length) {
          const it = queue.shift()!;
          const { data, error } = await supabase.storage.from(BUCKET_SIGNED).download(it.path);
          if (error || !data) failed.push(it.zipPath);
          else zip.file(it.zipPath, data);
          setZipping({ done: ++done, total: items.length });
        }
      };
      await Promise.all(Array.from({ length: 6 }, worker));
      const blob = await zip.generateAsync({ type: "blob", compression: "STORE" });
      downloadBlob(blob, `${name}.zip`);
      if (failed.length) toast(`تعذر تحميل ${failed.length} ملف`, "error");
      else toast(`تم تصدير ${subset.length} عقد`);
    } catch (e) {
      toast("فشل التصدير: " + (e as Error).message, "error");
    } finally {
      setZipping(null);
    }
  };

  /** تعديل بيانات سجل العقد (الاسم/الهوية/الجوال/البريد) مع تحديث اسم الملف تلقائياً */
  const saveEdit = async () => {
    if (!editing) return;
    const full_name = normalizeName(editing.full_name);
    const national_id = normalizeNationalId(editing.national_id);
    const phone = normalizePhone(editing.phone, cc);
    const email = normalizeEmail(editing.email ?? "");
    const err =
      validateFullName(full_name) ||
      validateNationalId(national_id, settings.strict_id_validation) ||
      validatePhone(phone) ||
      (email ? validateEmail(email) : null);
    if (err) return toast(err, "error");
    const file_name = contractFileName(full_name, editing.contract_year);
    const ok = await confirmDialog({
      title: "تأكيد تعديل بيانات العقد",
      message: (
        <>
          سيتم تحديث بيانات العقد في الأرشيف، ويصبح اسم الملف: <b>{file_name}.pdf</b>.
          <br />
          ملاحظة: ملف PDF الموقّع نفسه لا يتغيّر محتواه.
        </>
      ),
    });
    if (!ok) return;
    setSavingEdit(true);
    const { error } = await supabase
      .from("contracts")
      .update({ full_name, national_id, phone, email: email || null, file_name })
      .eq("id", editing.id);
    setSavingEdit(false);
    if (error) return toast(error.message, "error");
    toast("تم تعديل بيانات العقد");
    setEditing(null);
    void load();
  };

  /** حذف العقد الموقّع وملفاته، ويصبح بإمكان الموظف التوقيع من جديد */
  const removeContract = async (r: ContractRow) => {
    const ok = await confirmDialog({
      title: "تأكيد حذف العقد",
      message: (
        <>
          سيتم حذف عقد <b>{r.file_name}</b> وملفاته نهائياً من الأرشيف، ويعود الموظف إلى قائمة &quot;لم يوقّع&quot; ويمكنه
          التوقيع من جديد. لا يمكن التراجع عن هذا الإجراء.
        </>
      ),
      danger: true,
    });
    if (!ok) return;
    const { error } = await supabase.from("contracts").delete().eq("id", r.id);
    if (error) return toast(error.message, "error");
    const files = [r.pdf_path, r.image_path, r.signature_path].filter(Boolean) as string[];
    if (files.length) await supabase.storage.from(BUCKET_SIGNED).remove(files);
    toast("تم حذف العقد");
    setRows((x) => x.filter((c) => c.id !== r.id));
  };

  const zipLabel = year === "all" ? "جميع السنوات" : year;

  return (
    <div>
      <PageHeader
        title="أرشيف العقود الموقعة"
        subtitle="تصنيف تلقائي في مجلدات حسب الوظيفة، والتسمية: [اسم الموظف] - [سنة العقد]"
        actions={
          <button
            className="btn-gold"
            disabled={!inYear.length || Boolean(zipping)}
            onClick={() => exportZip(inYear, `عقود ${settings.org_name} - ${zipLabel}`)}
          >
            {zipping ? <Loader2 className="size-4 animate-spin" /> : <FileArchive className="size-4" />}
            {zipping ? `جارٍ التصدير ${zipping.done}/${zipping.total}` : "تصدير جميع العقود (ZIP)"}
          </button>
        }
      />

      <div className="card mb-4 flex flex-wrap items-center gap-3 p-3">
        <select className="input w-auto" value={year} onChange={(e) => setYear(e.target.value)}>
          {!years.includes(settings.contract_year) && <option value={settings.contract_year}>{settings.contract_year}</option>}
          {years.map((y) => (
            <option key={y} value={y}>
              {y}
            </option>
          ))}
          <option value="all">كل السنوات</option>
        </select>
        <label className="flex items-center gap-2 text-sm text-gray-700">
          <input type="checkbox" className="size-4 accent-brand-600" checked={withImages} onChange={(e) => setWithImages(e.target.checked)} />
          تضمين الصور عالية الدقة في ملف ZIP
        </label>
      </div>

      {loading ? (
        <div className="flex justify-center p-10">
          <Loader2 className="size-6 animate-spin text-gray-400" />
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          {/* المجلدات */}
          <div className="card h-fit p-2">
            <button
              className={cn("flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-sm", !folder ? "bg-brand-50 font-semibold text-brand-800" : "hover:bg-gray-50")}
              onClick={() => setFolder(null)}
            >
              <Archive className="size-5 text-brand-600" />
              <span className="flex-1 text-right">كل المجلدات</span>
              <span className="text-xs text-gray-500">{inYear.length}</span>
            </button>
            {folders.map(([name, count]) => (
              <div key={name} className="group flex items-center">
                <button
                  className={cn(
                    "flex flex-1 items-center gap-2 rounded-xl px-3 py-2.5 text-sm",
                    folder === name ? "bg-brand-50 font-semibold text-brand-800" : "hover:bg-gray-50",
                  )}
                  onClick={() => setFolder(name)}
                >
                  {folder === name ? <FolderOpen className="size-5 text-gold-500" /> : <Folder className="size-5 text-gold-500" />}
                  <span className="flex-1 truncate text-right">مجلد {name}</span>
                  <span className="text-xs text-gray-500">{count}</span>
                </button>
                <button
                  className="rounded-lg p-2 text-gray-400 hover:bg-gray-100 hover:text-gray-700"
                  title="تصدير هذا المجلد"
                  disabled={Boolean(zipping)}
                  onClick={() => exportZip(inYear.filter((r) => r.folder_name === name), `${name} - ${zipLabel}`)}
                >
                  <Download className="size-4" />
                </button>
              </div>
            ))}
            {!folders.length && <p className="p-4 text-center text-xs text-gray-500">لا توجد عقود موقعة</p>}
          </div>

          {/* الملفات */}
          <div className="card overflow-hidden">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 p-3">
              <p className="flex items-center gap-1 px-1 text-sm font-semibold text-gray-700">
                الأرشيف <ChevronLeft className="size-4 text-gray-400" /> {folder ? `مجلد ${folder}` : "الكل"}
                <span className="mr-1 text-xs font-normal text-gray-400">({files.length})</span>
              </p>
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
                <input className="input pr-9" placeholder="بحث" value={q} onChange={(e) => setQ(e.target.value)} />
              </div>
            </div>
            <ul className="max-h-[65vh] divide-y divide-gray-100 overflow-auto">
              {files.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-red-50">
                    <FileText className="size-5 text-red-600" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-gray-900">{r.file_name}.pdf</p>
                    <p className="text-xs text-gray-500">
                      {r.folder_name} · {formatDateTime(r.signed_at)}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      className="btn-outline px-2.5 py-1.5 text-xs"
                      onClick={() => downloadSigned(supabase, r.pdf_path!, `${r.file_name}.pdf`).catch((e) => toast(e.message, "error"))}
                    >
                      <Download className="size-3.5" /> PDF
                    </button>
                    {r.image_path && (
                      <button
                        className="btn-outline px-2.5 py-1.5 text-xs"
                        onClick={() => openSigned(supabase, r.image_path!).catch((e) => toast(e.message, "error"))}
                      >
                        <ImageIcon className="size-3.5" /> صورة
                      </button>
                    )}
                    <button
                      className="btn-ghost p-2"
                      aria-label="إرسال رابط تعديل"
                      title="إرسال رابط للموظف ليصحّح بياناته (يُحدَّث العقد تلقائياً)"
                      onClick={async () => {
                        const ok = await confirmDialog({
                          title: "إرسال رابط تعديل البيانات",
                          message: (
                            <>
                              سيصل <b>{r.full_name}</b> رابط عبر واتساب يصحّح به بياناته مباشرة (صالح 7 أيام ولمرة واحدة)، ويُعاد إصدار ملف عقده بالبيانات الجديدة.
                            </>
                          ),
                          confirmText: "نعم، أرسل الرابط",
                        });
                        if (!ok) return;
                        sendEditLink(settings, r.employee_id)
                          .then((x) => toast(x?.channel === "api" ? "تم إرسال رابط التعديل" : "تم فتح واتساب لإرسال الرابط"))
                          .catch((e) => toast(e.message, "error"));
                      }}
                    >
                      <Link2 className="size-4" />
                    </button>
                    <button
                      className="btn-ghost p-2"
                      aria-label="تعديل"
                      title="تعديل بيانات العقد"
                      onClick={() => setEditing({ ...r, phone: displayPhone(r.phone, cc), email: r.email ?? "" })}
                    >
                      <Pencil className="size-4" />
                    </button>
                    <button
                      className="btn-ghost p-2 text-red-600 hover:bg-red-50"
                      aria-label="حذف"
                      title="حذف العقد"
                      onClick={() => removeContract(r)}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  </div>
                </li>
              ))}
              {!files.length && <li className="p-10 text-center text-sm text-gray-500">لا توجد ملفات</li>}
            </ul>
          </div>
        </div>
      )}
      {editing && (
        <Modal title="تعديل بيانات العقد" onClose={() => setEditing(null)}>
          <div className="space-y-3">
            <div>
              <label className="label">الاسم الثلاثي</label>
              <input className="input" value={editing.full_name} onChange={(e) => setEditing({ ...editing, full_name: e.target.value })} />
            </div>
            <div>
              <label className="label">رقم الهوية</label>
              <input className="input" dir="ltr" inputMode="numeric" value={editing.national_id} onChange={(e) => setEditing({ ...editing, national_id: e.target.value })} />
            </div>
            <div>
              <label className="label">رقم الجوال</label>
              <input className="input" dir="ltr" inputMode="tel" value={editing.phone} onChange={(e) => setEditing({ ...editing, phone: e.target.value })} />
            </div>
            <div>
              <label className="label">البريد الإلكتروني</label>
              <input className="input" dir="ltr" type="email" value={editing.email ?? ""} onChange={(e) => setEditing({ ...editing, email: e.target.value })} />
            </div>
            <p className="rounded-lg bg-gray-50 p-2 text-xs text-gray-500">
              الوظيفة: {editing.role_name} · السنة: {editing.contract_year}
            </p>
          </div>
          <div className="mt-5 flex gap-2">
            <button className="btn-primary flex-1" onClick={saveEdit} disabled={savingEdit}>
              {savingEdit && <Loader2 className="size-4 animate-spin" />} حفظ التعديل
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
