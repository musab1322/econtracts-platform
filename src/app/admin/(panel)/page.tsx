"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileSpreadsheet,
  Image as ImageIcon,
  Loader2,
  Radio,
  Search,
  Send,
  Users,
} from "lucide-react";
import { PageHeader, useAdmin } from "@/components/admin/AdminShell";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm";
import { WhatsAppIcon } from "@/components/sign/SignFlow";
import {
  downloadSigned,
  fetchAll,
  openSigned,
  resendContract,
  sendReminder,
  signLink,
} from "@/lib/admin-actions";
import type { EmployeeStatusRow, JobRole } from "@/lib/types";
import { cn, displayPhone, formatDateTime } from "@/lib/utils";

type StatusFilter = "all" | "signed" | "pending";

export default function DashboardPage() {
  const { supabase, settings } = useAdmin();
  const [rows, setRows] = useState<EmployeeStatusRow[]>([]);
  const [roles, setRoles] = useState<JobRole[]>([]);
  const [loading, setLoading] = useState(true);
  const [live, setLive] = useState(false);
  const [q, setQ] = useState("");
  const [roleFilter, setRoleFilter] = useState("all");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [busy, setBusy] = useState<string | null>(null);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const reloadTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cc = settings.default_country_code;

  const load = useCallback(async () => {
    try {
      const [data, r] = await Promise.all([
        fetchAll<EmployeeStatusRow>((from, to) =>
          supabase.from("employee_status").select("*").order("full_name").range(from, to),
        ),
        supabase.from("job_roles").select("*").order("sort_order"),
      ]);
      setRows(data);
      setRoles((r.data as JobRole[]) ?? []);
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    void load();
    // تحديث لحظي عند أي توقيع أو تعديل
    const schedule = () => {
      if (reloadTimer.current) clearTimeout(reloadTimer.current);
      reloadTimer.current = setTimeout(() => void load(), 600);
    };
    const ch = supabase
      .channel("tracking")
      .on("postgres_changes", { event: "*", schema: "public", table: "contracts" }, schedule)
      .on("postgres_changes", { event: "*", schema: "public", table: "employees" }, schedule)
      .subscribe((s) => setLive(s === "SUBSCRIBED"));
    const poll = setInterval(() => void load(), 60_000);
    return () => {
      supabase.removeChannel(ch);
      clearInterval(poll);
    };
  }, [supabase, load]);

  const stats = useMemo(() => {
    const total = rows.length;
    const signed = rows.filter((r) => r.is_signed).length;
    const byRole = new Map<string, { name: string; total: number; signed: number }>();
    rows.forEach((r) => {
      const k = r.role_id ?? "none";
      const v = byRole.get(k) ?? { name: r.role_name ?? "بدون وظيفة", total: 0, signed: 0 };
      v.total++;
      if (r.is_signed) v.signed++;
      byRole.set(k, v);
    });
    return { total, signed, pending: total - signed, pct: total ? Math.round((signed / total) * 100) : 0, byRole: [...byRole.values()] };
  }, [rows]);

  const filtered = useMemo(() => {
    const term = q.trim();
    return rows.filter((r) => {
      if (roleFilter !== "all" && (r.role_id ?? "none") !== roleFilter) return false;
      if (status === "signed" && !r.is_signed) return false;
      if (status === "pending" && r.is_signed) return false;
      if (term && !r.full_name.includes(term) && !r.national_id.includes(term) && !(r.phone ?? "").includes(term) && !(r.email ?? "").includes(term.toLowerCase())) return false;
      return true;
    });
  }, [rows, q, roleFilter, status]);

  const pendingFiltered = filtered.filter((r) => !r.is_signed);

  const remind = async (r: EmployeeStatusRow) => {
    setBusy(r.id);
    try {
      const ch = await sendReminder(settings, r);
      toast(ch === "api" ? `تم إرسال التذكير إلى ${r.full_name}` : "تم فتح واتساب برسالة التذكير");
      void load();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  const remindAll = async () => {
    if (!pendingFiltered.length) return;
    const ok0 = await confirmDialog({
      title: "تأكيد إرسال التذكير",
      message: `سيتم إرسال تذكير عبر بوابة واتساب إلى ${pendingFiltered.length} موظف.`,
      confirmText: "نعم، أرسل",
    });
    if (!ok0) return;
    setBulk({ done: 0, total: pendingFiltered.length });
    let ok = 0;
    for (let i = 0; i < pendingFiltered.length; i++) {
      try {
        await sendReminder(settings, pendingFiltered[i]);
        ok++;
      } catch {
        /* يستمر */
      }
      setBulk({ done: i + 1, total: pendingFiltered.length });
      await new Promise((r) => setTimeout(r, 700)); // تجنب تجاوز حدود البوابة
    }
    setBulk(null);
    toast(`تم إرسال ${ok} من ${pendingFiltered.length} تذكير`);
    void load();
  };

  const copyLink = async (r: EmployeeStatusRow) => {
    await navigator.clipboard.writeText(signLink(settings, r.invite_token));
    toast("تم نسخ رابط التوقيع الشخصي");
  };

  const exportExcel = async () => {
    const XLSX = await import("xlsx");
    const data = filtered.map((r) => ({
      الاسم: r.full_name,
      "رقم الهوية": r.national_id,
      "رقم الجوال": displayPhone(r.phone ?? "", cc),
      "البريد الإلكتروني": r.email ?? "",
      الوظيفة: r.role_name ?? "",
      الحالة: r.is_signed ? "تم التوقيع" : "بانتظار التوقيع",
      "تاريخ التوقيع": r.signed_at ? formatDateTime(r.signed_at) : "",
      "عدد التذكيرات": r.reminders_sent,
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    ws["!cols"] = [{ wch: 30 }, { wch: 14 }, { wch: 14 }, { wch: 14 }, { wch: 16 }, { wch: 22 }, { wch: 12 }];
    const wb = XLSX.utils.book_new();
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, "حالة التوقيع");
    XLSX.writeFile(wb, `حالة توقيع العقود - ${settings.contract_year}.xlsx`);
  };

  return (
    <div>
      <PageHeader
        title="لوحة المتابعة"
        subtitle={`متابعة توقيع عقود عام ${settings.contract_year}`}
        actions={
          <>
            <span
              className={cn(
                "badge",
                live ? "bg-brand-50 text-brand-700" : "bg-gray-100 text-gray-500",
              )}
              title="التحديث اللحظي"
            >
              <Radio className={cn("size-3.5", live && "animate-pulse")} /> {live ? "مباشر" : "غير متصل"}
            </span>
            <button className="btn-outline" onClick={exportExcel} disabled={!rows.length}>
              <FileSpreadsheet className="size-4" /> تصدير Excel
            </button>
          </>
        }
      />

      {/* الإحصائيات */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={Users} label="إجمالي المستهدفين" value={stats.total} tone="gray" />
        <StatCard icon={CheckCircle2} label="تم التوقيع" value={stats.signed} tone="green" />
        <StatCard icon={Clock} label="بانتظار التوقيع" value={stats.pending} tone="amber" />
        <div className="card p-4">
          <p className="text-xs font-medium text-gray-500">نسبة الإنجاز</p>
          <p className="mt-1 text-2xl font-bold text-brand-700">{stats.pct}%</p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-gray-100">
            <div className="h-full rounded-full bg-gradient-to-l from-brand-500 to-brand-700 transition-all" style={{ width: `${stats.pct}%` }} />
          </div>
        </div>
      </div>

      {stats.byRole.length > 0 && (
        <div className="card mt-3 grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {stats.byRole.map((r) => {
            const pct = r.total ? Math.round((r.signed / r.total) * 100) : 0;
            return (
              <div key={r.name}>
                <div className="flex items-center justify-between text-sm">
                  <span className="font-semibold text-gray-700">{r.name}</span>
                  <span className="text-xs text-gray-500">
                    {r.signed} / {r.total}
                  </span>
                </div>
                <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-gray-100">
                  <div className="h-full rounded-full bg-gold-500" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* الفلاتر */}
      <div className="card mt-4 p-3">
        <div className="grid gap-2 sm:grid-cols-[1fr_auto_auto]">
          <div className="relative">
            <Search className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-gray-400" />
            <input className="input pr-9" placeholder="بحث بالاسم أو الهوية أو الجوال أو البريد" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <select className="input sm:w-44" value={roleFilter} onChange={(e) => setRoleFilter(e.target.value)}>
            <option value="all">كل الوظائف</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
            <option value="none">بدون وظيفة</option>
          </select>
          <div className="grid grid-cols-3 rounded-xl bg-gray-100 p-1 text-sm">
            {(
              [
                ["all", "الكل"],
                ["signed", "وقّع"],
                ["pending", "لم يوقّع"],
              ] as Array<[StatusFilter, string]>
            ).map(([k, l]) => (
              <button
                key={k}
                onClick={() => setStatus(k)}
                className={cn("rounded-lg px-3 py-1.5 font-medium", status === k ? "bg-white shadow-sm text-gray-900" : "text-gray-500")}
              >
                {l}
              </button>
            ))}
          </div>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-gray-500">
          <span>
            عرض {filtered.length} من {rows.length}
          </span>
          {settings.whatsapp_enabled && pendingFiltered.length > 0 && (
            <button className="btn-whatsapp px-3 py-1.5 text-xs" onClick={remindAll} disabled={Boolean(bulk)}>
              {bulk ? <Loader2 className="size-3.5 animate-spin" /> : <WhatsAppIcon className="size-3.5" />}
              {bulk ? `جارٍ الإرسال ${bulk.done}/${bulk.total}` : `تذكير جميع من لم يوقّع (${pendingFiltered.length})`}
            </button>
          )}
        </div>
      </div>

      {/* الجدول */}
      <div className="card mt-3 overflow-hidden">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-10 text-gray-500">
            <Loader2 className="size-5 animate-spin" /> جارٍ التحميل…
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-gray-500">
            {rows.length === 0 ? "لا يوجد موظفون بعد — ابدأ برفع ملف Excel من صفحة الموظفين." : "لا توجد نتائج مطابقة."}
          </div>
        ) : (
          <>
            {/* سطح المكتب */}
            <table className="hidden w-full text-sm md:table">
              <thead className="bg-gray-50 text-xs text-gray-500">
                <tr>
                  <th className="px-4 py-3 text-right font-semibold">الموظف</th>
                  <th className="px-4 py-3 text-right font-semibold">الهوية</th>
                  <th className="px-4 py-3 text-right font-semibold">الجوال</th>
                  <th className="px-4 py-3 text-right font-semibold">الوظيفة</th>
                  <th className="px-4 py-3 text-right font-semibold">الحالة</th>
                  <th className="px-4 py-3 text-left font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {filtered.map((r) => (
                  <tr key={r.id} className="hover:bg-gray-50/60">
                    <td className="px-4 py-3 font-medium text-gray-900">{r.full_name}</td>
                    <td className="px-4 py-3 tabular-nums text-gray-600">{r.national_id}</td>
                    <td className="px-4 py-3 tabular-nums text-gray-600" dir="ltr" style={{ textAlign: "right" }}>
                      {displayPhone(r.phone ?? "", cc)}
                    </td>
                    <td className="px-4 py-3 text-gray-600">{r.role_name ?? "—"}</td>
                    <td className="px-4 py-3">
                      <StatusBadge row={r} />
                    </td>
                    <td className="px-4 py-3">
                      {renderActions(r)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {/* الجوال */}
            <ul className="divide-y divide-gray-100 md:hidden">
              {filtered.map((r) => (
                <li key={r.id} className="p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-gray-900">{r.full_name}</p>
                      <p className="mt-0.5 text-xs text-gray-500">
                        {r.role_name ?? "بدون وظيفة"} · <span className="tabular-nums">{r.national_id}</span>
                      </p>
                    </div>
                    <StatusBadge row={r} />
                  </div>
                  <div className="mt-3">
                    {renderActions(r)}
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </div>
  );

  function renderActions(row: EmployeeStatusRow) {
    const isBusy = busy === row.id;
    if (row.is_signed && row.pdf_path) {
      return (
        <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
          <button
            className="btn-outline px-2.5 py-1.5 text-xs"
            onClick={() => downloadSigned(supabase, row.pdf_path!, `${row.file_name}.pdf`).catch((e) => toast(e.message, "error"))}
          >
            <Download className="size-3.5" /> PDF
          </button>
          {row.image_path && (
            <button
              className="btn-outline px-2.5 py-1.5 text-xs"
              onClick={() => openSigned(supabase, row.image_path!).catch((e) => toast(e.message, "error"))}
            >
              <ImageIcon className="size-3.5" /> صورة
            </button>
          )}
          <button
            className="btn-ghost px-2.5 py-1.5 text-xs text-[#128C7E]"
            onClick={() =>
              resendContract(settings, row.id)
                .then((c) => toast(c === "api" ? "تم إرسال العقد عبر واتساب" : "تم فتح واتساب"))
                .catch((e) => toast(e.message, "error"))
            }
          >
            <Send className="size-3.5" /> إرسال للموظف
          </button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
        <button className="btn-whatsapp px-2.5 py-1.5 text-xs" disabled={isBusy} onClick={() => remind(row)}>
          {isBusy ? <Loader2 className="size-3.5 animate-spin" /> : <WhatsAppIcon className="size-3.5" />}
          تذكير
        </button>
        <button className="btn-outline px-2.5 py-1.5 text-xs" onClick={() => copyLink(row)}>
          <Copy className="size-3.5" /> نسخ الرابط
        </button>
        {row.reminders_sent > 0 && (
          <span className="text-[11px] text-gray-400" title={formatDateTime(row.last_reminded_at)}>
            ذُكّر {row.reminders_sent}×
          </span>
        )}
      </div>
    );
  }
}

function StatusBadge({ row }: { row: EmployeeStatusRow }) {
  return row.is_signed ? (
    <span className="badge bg-brand-50 text-brand-700" title={formatDateTime(row.signed_at)}>
      تم التوقيع ✅
    </span>
  ) : (
    <span className="badge bg-amber-50 text-amber-700">بانتظار التوقيع ⏳</span>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Users;
  label: string;
  value: number;
  tone: "gray" | "green" | "amber";
}) {
  const tones = {
    gray: "bg-gray-100 text-gray-600",
    green: "bg-brand-50 text-brand-600",
    amber: "bg-amber-50 text-amber-600",
  };
  return (
    <div className="card flex items-center gap-3 p-4">
      <div className={cn("flex size-11 shrink-0 items-center justify-center rounded-xl", tones[tone])}>
        <Icon className="size-5" />
      </div>
      <div>
        <p className="text-xs font-medium text-gray-500">{label}</p>
        <p className="text-2xl font-bold tabular-nums text-gray-900">{value.toLocaleString("en")}</p>
      </div>
    </div>
  );
}
