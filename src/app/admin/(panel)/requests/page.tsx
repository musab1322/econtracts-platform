"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ClipboardEdit, Link2, Loader2, X } from "lucide-react";
import { PageHeader, useAdmin } from "@/components/admin/AdminShell";
import { confirmDialog } from "@/components/admin/confirm";
import { toast } from "@/components/admin/toast";
import { approveEditRequest, rejectEditRequest } from "@/lib/admin-actions";
import { cn, displayPhone, formatDateTime } from "@/lib/utils";

interface Req {
  id: string;
  employee_id: string;
  contract_id: string | null;
  source: "request" | "link";
  status: "pending" | "approved" | "rejected";
  old_data: { full_name?: string; phone?: string | null; email?: string | null };
  new_data: { full_name?: string; phone?: string | null; email?: string | null };
  employee_note: string | null;
  admin_note: string | null;
  created_at: string;
  decided_at: string | null;
  employees: { national_id: string } | null;
}

const FIELDS: Array<[keyof Req["new_data"], string]> = [
  ["full_name", "الاسم"],
  ["phone", "الجوال"],
  ["email", "البريد"],
];

export default function RequestsPage() {
  const { supabase, settings } = useAdmin();
  const cc = settings.default_country_code;
  const [rows, setRows] = useState<Req[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<"pending" | "done">("pending");
  const [busy, setBusy] = useState<{ id: string; step: string } | null>(null);
  const [rejecting, setRejecting] = useState<{ id: string; reason: string } | null>(null);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from("edit_requests")
      .select("*, employees(national_id)")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) toast(/edit_requests/.test(error.message) ? "شغّل ملف التحديث 005_edit_requests.sql في Supabase لتفعيل طلبات التعديل" : error.message, "error");
    setRows((data as Req[]) ?? []);
    setLoading(false);
  }, [supabase]);

  useEffect(() => {
    void load();
    const ch = supabase
      .channel("edit-requests")
      .on("postgres_changes", { event: "*", schema: "public", table: "edit_requests" }, () => void load())
      .subscribe();
    return () => {
      void supabase.removeChannel(ch);
    };
  }, [load, supabase]);

  const pending = useMemo(() => rows.filter((r) => r.status === "pending"), [rows]);
  const done = useMemo(() => rows.filter((r) => r.status !== "pending"), [rows]);
  const list = tab === "pending" ? pending : done;

  const fmt = (k: string, v: string | null | undefined) => (k === "phone" ? displayPhone(v ?? "", cc) : v ?? "") || "—";

  const approve = async (r: Req) => {
    const ok = await confirmDialog({
      title: "تأكيد اعتماد التعديل",
      message: (
        <>
          سيتم تحديث بيانات <b>{r.new_data.full_name}</b> في سجل الموظف والعقد الموقّع، وإعادة إصدار ملف العقد بالبيانات المصححة (بنفس التوقيع
          والتاريخ)، ثم إرسال رسالة تأكيد للموظف عبر واتساب.
        </>
      ),
      confirmText: "نعم، اعتمد",
    });
    if (!ok) return;
    try {
      setBusy({ id: r.id, step: "…" });
      const res = await approveEditRequest(settings, r.id, (step) => setBusy({ id: r.id, step }));
      toast(
        res.regenerated
          ? "تم اعتماد التعديل وتحديث ملف العقد وإرسال الرسالة"
          : "تم اعتماد التعديل. ملف العقد لم يُعد إصداره لأن قالب العقد تغيّر بعد التوقيع",
        res.regenerated ? "success" : "info",
      );
      await load();
    } catch (e) {
      toast((e as Error).message, "error");
      await load();
    } finally {
      setBusy(null);
    }
  };

  const reject = async () => {
    if (!rejecting) return;
    const ok = await confirmDialog({
      title: "تأكيد رفض الطلب",
      message: "سيُرفض الطلب وتُرسل للموظف رسالة بذلك عبر واتساب.",
      confirmText: "نعم، ارفض",
      danger: true,
    });
    if (!ok) return;
    const { id, reason } = rejecting;
    setRejecting(null);
    try {
      setBusy({ id, step: "جارٍ الرفض…" });
      await rejectEditRequest(settings, id, reason);
      toast("تم رفض الطلب");
      await load();
    } catch (e) {
      toast((e as Error).message, "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="max-w-4xl">
      <PageHeader
        title="طلبات تعديل البيانات"
        subtitle="طلبات الموظفين الموقّعين لتصحيح بياناتهم. عند الاعتماد يُحدَّث السجل وملف العقد وتصل للموظف رسالة."
      />
      <div className="mb-3 flex gap-2">
        {(
          [
            ["pending", `بانتظار الاعتماد (${pending.length})`],
            ["done", `السجل (${done.length})`],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={cn("rounded-xl px-4 py-2 text-sm font-semibold", tab === k ? "bg-brand-600 text-white" : "bg-white text-gray-600 ring-1 ring-gray-200")}
          >
            {label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex justify-center p-10">
          <Loader2 className="size-6 animate-spin text-gray-400" />
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((r) => (
            <div key={r.id} className="card p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <p className="font-bold text-gray-900">{r.new_data.full_name || r.old_data.full_name}</p>
                  <p className="text-xs text-gray-500">
                    الهوية <span className="tabular-nums">{r.employees?.national_id}</span> · {formatDateTime(r.created_at)} ·{" "}
                    {r.source === "link" ? (
                      <span className="inline-flex items-center gap-0.5">
                        <Link2 className="size-3" /> عبر رابط تعديل مباشر
                      </span>
                    ) : (
                      "طلب من الموظف"
                    )}
                  </p>
                </div>
                {r.status !== "pending" && (
                  <span className={cn("badge", r.status === "approved" ? "bg-brand-50 text-brand-700" : "bg-red-50 text-red-700")}>
                    {r.status === "approved" ? "معتمد" : "مرفوض"}
                  </span>
                )}
              </div>

              <div className="mt-3 overflow-hidden rounded-xl border border-gray-100">
                {FIELDS.map(([k, label]) => {
                  const changed = (r.old_data[k] ?? "") !== (r.new_data[k] ?? "");
                  return (
                    <div key={k} className={cn("flex flex-wrap items-center gap-2 px-3 py-2 text-sm", changed ? "bg-amber-50/60" : "bg-white")}>
                      <span className="w-14 shrink-0 text-xs font-semibold text-gray-500">{label}</span>
                      {changed ? (
                        <>
                          <span className="text-gray-400 line-through" dir="auto">
                            {fmt(k, r.old_data[k])}
                          </span>
                          <ArrowLeft className="size-3.5 text-gray-400" />
                          <span className="font-semibold text-gray-900" dir="auto">
                            {fmt(k, r.new_data[k])}
                          </span>
                        </>
                      ) : (
                        <span className="text-gray-600" dir="auto">
                          {fmt(k, r.new_data[k])}
                        </span>
                      )}
                    </div>
                  );
                })}
              </div>
              {r.employee_note && <p className="mt-2 text-sm text-gray-600">ملاحظة الموظف: {r.employee_note}</p>}
              {r.admin_note && <p className="mt-2 text-sm text-red-700">سبب الرفض: {r.admin_note}</p>}

              {r.status === "pending" &&
                (busy?.id === r.id ? (
                  <p className="mt-3 flex items-center gap-2 text-sm text-gray-600">
                    <Loader2 className="size-4 animate-spin" /> {busy.step}
                  </p>
                ) : rejecting?.id === r.id ? (
                  <div className="mt-3 flex flex-wrap gap-2">
                    <input
                      className="input flex-1"
                      placeholder="سبب الرفض (اختياري، يصل للموظف)"
                      value={rejecting.reason}
                      onChange={(e) => setRejecting({ id: r.id, reason: e.target.value })}
                    />
                    <button className="btn bg-red-600 text-white hover:bg-red-700" onClick={reject}>
                      رفض
                    </button>
                    <button className="btn-ghost" onClick={() => setRejecting(null)}>
                      إلغاء
                    </button>
                  </div>
                ) : (
                  <div className="mt-3 flex gap-2">
                    <button className="btn-primary" onClick={() => approve(r)} disabled={Boolean(busy)}>
                      <Check className="size-4" /> اعتماد التعديل
                    </button>
                    <button className="btn-outline text-red-600" onClick={() => setRejecting({ id: r.id, reason: "" })} disabled={Boolean(busy)}>
                      <X className="size-4" /> رفض
                    </button>
                  </div>
                ))}
            </div>
          ))}
          {!list.length && (
            <div className="card flex flex-col items-center gap-2 p-10 text-center text-sm text-gray-500">
              <ClipboardEdit className="size-8 text-gray-300" />
              {tab === "pending" ? "لا توجد طلبات بانتظار الاعتماد" : "لا يوجد سجل بعد"}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
