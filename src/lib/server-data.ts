import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { getServiceSupabase } from "./supabase/server";
import type { AppSettings, ContractTemplate, PublicTemplate } from "./types";

export async function loadSettings(): Promise<AppSettings> {
  const sb = getServiceSupabase();
  const { data, error } = await sb.from("app_settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("تعذر تحميل الإعدادات: " + (error?.message ?? ""));
  return data as AppSettings;
}

export function logoUrl(settings: Pick<AppSettings, "logo_path">): string | null {
  return settings.logo_path ? `/api/sign/asset?kind=logo&v=${encodeURIComponent(settings.logo_path)}` : null;
}

export function toPublicTemplate(t: ContractTemplate, settings?: AppSettings): PublicTemplate {
  const v = encodeURIComponent(t.updated_at);
  return {
    id: t.id,
    mode: t.mode,
    title: t.title,
    body_html: t.body_html,
    margins: t.margins,
    font_size: t.font_size,
    signature_box: t.signature_box,
    show_employee_block: t.show_employee_block,
    signature_placement: t.signature_placement ?? "table",
    signature_size: t.signature_size ?? 90,
    background_url: t.background_path ? `/api/sign/asset?template=${t.id}&kind=bg&v=${v}` : null,
    page_urls: (t.pdf_page_paths ?? []).map(
      (_, i) => `/api/sign/asset?template=${t.id}&kind=page&i=${i}&v=${v}`,
    ),
    version: t.updated_at,
    logo_url:
      settings?.logo_on_contract !== false && t.mode === "editor" && !t.background_path && settings
        ? logoUrl(settings)
        : null,
  };
}

export function json(data: unknown, status = 200) {
  return NextResponse.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export function errorJson(message: string, status = 400, extra?: Record<string, unknown>) {
  return json({ error: message, ...extra }, status);
}

export function newSecret(): string {
  return randomBytes(24).toString("hex");
}

export function sha256(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export function clientIp(req: Request): string {
  const h = req.headers;
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim();
}

export function baseUrl(req: Request, settings: AppSettings): string {
  if (settings.public_base_url) return settings.public_base_url.replace(/\/+$/, "");
  if (process.env.NEXT_PUBLIC_SITE_URL) return process.env.NEXT_PUBLIC_SITE_URL.replace(/\/+$/, "");
  const u = new URL(req.url);
  return `${u.protocol}//${u.host}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(s: unknown): s is string {
  return typeof s === "string" && UUID_RE.test(s);
}
