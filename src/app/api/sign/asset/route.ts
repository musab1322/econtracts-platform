import { errorJson, isUuid, loadSettings } from "@/lib/server-data";
import { getServiceSupabase } from "@/lib/supabase/server";
import { BUCKET_TEMPLATES } from "@/lib/types";

/**
 * يقدّم صور القالب (الكليشة وصفحات PDF) من نفس النطاق
 * لتجنّب مشاكل CORS عند توليد العقد في المتصفح.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const templateId = url.searchParams.get("template");
  const kind = url.searchParams.get("kind");
  const i = Number(url.searchParams.get("i") ?? 0);
  if (kind === "logo") {
    const settings = await loadSettings().catch(() => null);
    if (!settings?.logo_path) return errorJson("غير موجود", 404);
    const { data, error } = await getServiceSupabase().storage.from(BUCKET_TEMPLATES).download(settings.logo_path);
    if (error || !data) return errorJson("تعذر تحميل الشعار", 404);
    return new Response(data, {
      headers: { "Content-Type": data.type || "image/png", "Cache-Control": "public, max-age=86400, immutable" },
    });
  }
  if (!isUuid(templateId) || (kind !== "bg" && kind !== "page")) return errorJson("طلب غير صحيح");

  const sb = getServiceSupabase();
  const { data: t } = await sb
    .from("contract_templates")
    .select("background_path,pdf_page_paths")
    .eq("id", templateId)
    .maybeSingle();
  if (!t) return errorJson("غير موجود", 404);
  const path = kind === "bg" ? t.background_path : (t.pdf_page_paths as string[] | null)?.[i];
  if (!path) return errorJson("غير موجود", 404);

  const { data, error } = await sb.storage.from(BUCKET_TEMPLATES).download(path);
  if (error || !data) return errorJson("تعذر تحميل الملف", 404);
  return new Response(data, {
    headers: {
      "Content-Type": data.type || "image/jpeg",
      "Cache-Control": "public, max-age=86400, immutable",
    },
  });
}
