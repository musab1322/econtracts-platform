"use client";
import type { SupabaseClient } from "@supabase/supabase-js";
import { BUCKET_SIGNED, type AppSettings } from "./types";
import { COMPLETE_PROFILE_MESSAGE, fillVariables, waMeLink } from "./utils";

export function siteBase(settings: AppSettings): string {
  return (settings.public_base_url || window.location.origin).replace(/\/+$/, "");
}

export function signLink(settings: AppSettings, inviteToken: string): string {
  return `${siteBase(settings)}/sign?t=${inviteToken}`;
}

async function callWhatsApp(body: Record<string, unknown>) {
  const res = await fetch("/api/admin/whatsapp", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? "تعذر الإرسال");
  return data as { ok: boolean; channel: "api" | "manual"; manual_url?: string; error?: string };
}

/**
 * تذكير موظف بالتوقيع:
 * - عند تفعيل البوابة: إرسال تلقائي عبر API.
 * - وإلا: فتح واتساب ويب (wa.me) فوراً برسالة جاهزة (يُفتح قبل أي انتظار لتجنب حظر النوافذ المنبثقة).
 */
export async function sendReminder(
  settings: AppSettings,
  emp: { id: string; full_name: string; phone: string | null; invite_token: string; role_name?: string | null },
): Promise<"api" | "manual"> {
  if (!emp.phone) throw new Error("لا يوجد رقم جوال لهذا الموظف، أضفه من قسم الموظفين");
  if (!settings.whatsapp_enabled || !settings.whatsapp_endpoint) {
    const msg = fillVariables(
      settings.whatsapp_reminder_message,
      {
        الاسم: emp.full_name,
        الجهة: settings.org_name,
        الوظيفة: emp.role_name ?? "",
        السنة: String(settings.contract_year),
        رابط_التوقيع: signLink(settings, emp.invite_token),
      },
      false,
    );
    window.open(waMeLink(emp.phone, msg), "_blank", "noopener");
    void callWhatsApp({ action: "reminder", employee_id: emp.id, force_manual: true }).catch(() => undefined);
    return "manual";
  }
  const r = await callWhatsApp({ action: "reminder", employee_id: emp.id });
  if (!r.ok) {
    if (r.manual_url) window.open(r.manual_url, "_blank", "noopener");
    throw new Error("فشل الإرسال عبر البوابة: " + (r.error ?? "").slice(0, 120));
  }
  return "api";
}

/** طلب إكمال بيانات الملف من الموظف عبر واتساب (مع رابط التوقيع الشخصي) */
export async function requestCompletion(
  settings: AppSettings,
  emp: { id: string; full_name: string; phone: string; invite_token: string; role_name?: string | null },
  missing: string[],
): Promise<"api" | "manual"> {
  if (!settings.whatsapp_enabled || !settings.whatsapp_endpoint) {
    const msg = fillVariables(
      COMPLETE_PROFILE_MESSAGE,
      {
        الاسم: emp.full_name || "",
        الجهة: settings.org_name,
        الناقص: missing.join("، "),
        رابط_التوقيع: signLink(settings, emp.invite_token),
      },
      false,
    );
    window.open(waMeLink(emp.phone, msg), "_blank", "noopener");
    void callWhatsApp({ action: "complete", employee_id: emp.id, force_manual: true }).catch(() => undefined);
    return "manual";
  }
  const r = await callWhatsApp({ action: "complete", employee_id: emp.id });
  if (!r.ok) {
    if (r.manual_url) window.open(r.manual_url, "_blank", "noopener");
    throw new Error("فشل الإرسال عبر البوابة: " + (r.error ?? "").slice(0, 120));
  }
  return "api";
}

export async function resendContract(settings: AppSettings, employeeId: string, forceManual = false) {
  const manual = forceManual || !settings.whatsapp_enabled || !settings.whatsapp_endpoint;
  // نفتح النافذة مسبقاً في الوضع اليدوي لتجنب حظرها
  const win = manual ? window.open("about:blank", "_blank") : null;
  try {
    const r = await callWhatsApp({ action: "contract", employee_id: employeeId, force_manual: manual });
    if (manual && r.manual_url) {
      if (win) win.location.href = r.manual_url;
      else window.open(r.manual_url, "_blank");
      return "manual" as const;
    }
    if (!r.ok) throw new Error("فشل الإرسال عبر البوابة: " + (r.error ?? "").slice(0, 120));
    return "api" as const;
  } catch (e) {
    win?.close();
    throw e;
  }
}

export async function downloadSigned(supabase: SupabaseClient, path: string, fileName: string) {
  const { data, error } = await supabase.storage.from(BUCKET_SIGNED).createSignedUrl(path, 300, { download: fileName });
  if (error || !data) throw new Error("تعذر تحميل الملف");
  const a = document.createElement("a");
  a.href = data.signedUrl;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function openSigned(supabase: SupabaseClient, path: string) {
  const win = window.open("about:blank", "_blank");
  const { data, error } = await supabase.storage.from(BUCKET_SIGNED).createSignedUrl(path, 600);
  if (error || !data) {
    win?.close();
    throw new Error("تعذر فتح الملف");
  }
  if (win) win.location.href = data.signedUrl;
}

/** جلب جميع الصفوف على دفعات (لتجاوز حد 1000 صف) */
export async function fetchAll<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>,
  pageSize = 1000,
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }
  return out;
}
