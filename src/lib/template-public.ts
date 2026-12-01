/** تحويل قالب العقد إلى الصيغة العامة (روابط الأصول عبر /api/sign/asset) — مشترك بين الخادم والمتصفح */
import type { AppSettings, ContractTemplate, PublicTemplate } from "./types";

export function logoUrl(settings: Pick<AppSettings, "logo_path">): string | null {
  return settings.logo_path ? `/api/sign/asset?kind=logo&v=${encodeURIComponent(settings.logo_path)}` : null;
}

export function toPublicTemplate(t: ContractTemplate, settings?: Pick<AppSettings, "logo_path" | "logo_on_contract">): PublicTemplate {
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

