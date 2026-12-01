import "server-only";
import type { AppSettings } from "./types";
import { fillVariables, waMeLink } from "./utils";

export interface WhatsAppPayload {
  phone: string; // دولي بدون +
  message: string;
  /** اسم المستلم (لمتغيرات القوالب المعتمدة) */
  name?: string;
  /** نوع الرسالة: invite = دعوة/تذكير بالتوقيع مع الرابط الشخصي (يستخدم "__invite" في قالب الرسائل النصية إن وُجد) */
  kind?: "invite";
  /** الرابط الشخصي للتوقيع */
  link?: string;
  mediaUrl?: string; // رابط الصورة (أو الملف) المرسل
  pdfUrl?: string;
  imageUrl?: string;
  fileName?: string;
}

export interface WhatsAppResult {
  ok: boolean;
  status: number;
  response: string;
}

function deepFill(value: unknown, vars: Record<string, string>): unknown {
  if (typeof value === "string") return fillVariables(value, vars, false);
  if (Array.isArray(value)) return value.map((v) => deepFill(v, vars));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).map(([k, v]) => [k, deepFill(v, vars)]),
    );
  }
  return value;
}

/**
 * إرسال رسالة عبر بوابة واتساب عامة (UltraMsg / WATI / Whapi / بوابة مخصصة ...)
 * يتم بناء جسم الطلب من القالب المحفوظ في الإعدادات مع استبدال المتغيرات:
 * {{phone}} {{phone_plus}} {{message}} {{caption}} {{media_url}} {{pdf_url}} {{image_url}} {{file_name}} {{token}}
 */
/**
 * إرسال رسالة؛ إذا فشل إرسال الملف (PDF/صورة) يُعاد الإرسال تلقائياً كرسالة نصية تحتوي رابط العقد.
 */
export async function sendWhatsApp(settings: AppSettings, p: WhatsAppPayload): Promise<WhatsAppResult> {
  const first = await sendWhatsAppOnce(settings, p);
  const hasMedia = Boolean(p.mediaUrl || p.imageUrl || p.pdfUrl);
  if (first.ok || !hasMedia || !settings.whatsapp_endpoint) return first;
  const fallback = await sendWhatsAppOnce(settings, { phone: p.phone, message: p.message, name: p.name, link: p.link });
  return {
    ok: fallback.ok,
    status: fallback.status,
    response: `تعذر إرسال الملف (${first.status}: ${first.response.slice(0, 300)})، ${fallback.ok ? "وأُرسل الرابط بدلاً منه" : "وفشل إرسال الرابط أيضاً: " + fallback.response.slice(0, 300)}`,
  };
}

async function sendWhatsAppOnce(settings: AppSettings, p: WhatsAppPayload): Promise<WhatsAppResult> {
  if (!settings.whatsapp_endpoint) {
    return { ok: false, status: 0, response: "لم يتم ضبط رابط بوابة واتساب" };
  }
  const vars: Record<string, string> = {
    phone: p.phone,
    phone_plus: "+" + p.phone,
    message: p.message,
    // لمتغيرات قوالب واتساب الرسمية (Meta/سند): لا تقبل أسطراً جديدة أو مسافات متتالية
    message_oneline: p.message.replace(/\s*\n+\s*/g, " — ").replace(/\s{4,}/g, "   ").slice(0, 1000),
    org: settings.org_name,
    name: (p.name ?? "").trim() || "الموظف",
    sign_url: p.link ?? "",
    // رمز الرابط الشخصي فقط (لأزرار الروابط الديناميكية في قوالب واتساب: https://.../sign?t={{1}})
    sign_token: (() => {
      try {
        return p.link ? new URL(p.link).searchParams.get("t") ?? "" : "";
      } catch {
        return "";
      }
    })(),
    caption: p.message,
    media_url: p.mediaUrl ?? p.imageUrl ?? p.pdfUrl ?? "",
    pdf_url: p.pdfUrl ?? "",
    image_url: p.imageUrl ?? "",
    file_name: p.fileName ?? "",
    token: settings.whatsapp_token ?? "",
  };

  const hasMedia = Boolean(p.mediaUrl || p.imageUrl || p.pdfUrl);
  const rawTemplate = hasMedia ? settings.whatsapp_body_template : settings.whatsapp_text_body_template || settings.whatsapp_body_template;
  const rawEndpoint = (!hasMedia && settings.whatsapp_text_endpoint) || settings.whatsapp_endpoint;
  let template: unknown;
  try {
    template = JSON.parse(rawTemplate || "{}");
  } catch {
    return { ok: false, status: 0, response: "قالب جسم الطلب ليس JSON صالحاً" };
  }
  // قالب الرسائل النصية قد يحتوي نسخة خاصة بالدعوات: { ..., "__invite": { ... } }
  if (template && typeof template === "object" && !Array.isArray(template)) {
    const t = template as Record<string, unknown>;
    const invite = t.__invite;
    template = !hasMedia && p.kind === "invite" && invite && typeof invite === "object"
      ? invite
      : Object.fromEntries(Object.entries(t).filter(([k]) => !k.startsWith("__")));
  }
  const body = deepFill(template, vars) as Record<string, unknown>;
  const endpoint = fillVariables(rawEndpoint, vars, false);

  const headers: Record<string, string> = {};
  if (settings.whatsapp_token && settings.whatsapp_auth_header) {
    headers[settings.whatsapp_auth_header] = `${settings.whatsapp_token_prefix ?? ""}${settings.whatsapp_token}`;
  }

  // سند (SanadWA) يدعم مفتاح منع التكرار
  if (/sanadwa\.com/i.test(endpoint)) headers["Idempotency-Key"] = crypto.randomUUID();

  let init: RequestInit;
  if (settings.whatsapp_body_format === "form") {
    const form = new URLSearchParams();
    Object.entries(body).forEach(([k, v]) => form.append(k, typeof v === "string" ? v : JSON.stringify(v)));
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    init = { method: "POST", headers, body: form.toString() };
  } else {
    headers["Content-Type"] = "application/json";
    init = { method: "POST", headers, body: JSON.stringify(body) };
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(endpoint, { ...init, signal: ctrl.signal, cache: "no-store" });
    const text = (await res.text()).slice(0, 1000);
    return { ok: res.ok, status: res.status, response: text };
  } catch (e) {
    return { ok: false, status: 0, response: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
  }
}

export function messageVars(p: {
  name: string;
  orgName: string;
  role?: string;
  year?: number | string;
  contractUrl?: string;
  signUrl?: string;
}): Record<string, string> {
  return {
    الاسم: p.name,
    الجهة: p.orgName,
    الوظيفة: p.role ?? "",
    السنة: String(p.year ?? ""),
    رابط_العقد: p.contractUrl ?? "",
    رابط_التوقيع: p.signUrl ?? "",
  };
}

export { waMeLink };
