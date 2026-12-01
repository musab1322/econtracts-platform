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
  Loader2,
  Search,
} from "lucide-react";
import { PageHeader, useAdmin } from "@/components/admin/AdminShell";
import { toast } from "@/components/admin/toast";
import { downloadSigned, fetchAll, openSigned } from "@/lib/admin-actions";
import { downloadBlob } from "@/lib/contract-engine";
import { BUCKET_SIGNED, type ContractRow } from "@/lib/types";
import { cn, formatDateTime, safeFileName } from "@/lib/utils";

export default function ArchivePage() {
  const { supabase, settings } = useAdmin();
  const [rows, setRows] = useState<ContractRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState<string>(String(settings.contract_year));
  const [folder, setFolder] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [withImages, setWithImages] = useState(false);
  const [zipping, setZipping] = useState<{ done: number; total: number } | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await fetchAll<ContractRow>((f, t) =>
        supabase
          .from("contracts")
          .select("id,employee_id,role_id,contract_year,status,full_name,national_id,phone,role_name,folder_name,file_name,pdf_path,image_path,signed_at,whatsapp_status")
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
                  </div>
                </li>
              ))}
              {!files.length && <li className="p-10 text-center text-sm text-gray-500">لا توجد ملفات</li>}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
