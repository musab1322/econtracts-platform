"use client";
/**
 * إعادة توليد ملف العقد الموقّع بعد تصحيح بيانات الموظف:
 * يُستخدم نفس القالب (بشرط عدم تغيّره منذ التوقيع) ونفس صورة التوقيع وتاريخ التوقيع الأصلي.
 */
import { pagesToImage, pagesToPdf, releasePages, renderContractPages } from "./contract-engine";
import type { PublicTemplate } from "./types";
import { buildContractVars, displayPhone, formatGregorian } from "./utils";

export interface RegenInput {
  template: PublicTemplate;
  signatureDataUrl: string;
  signedAt: string;
  year: number;
  roleName: string;
  orgName: string;
  countryCode: string;
  data: { full_name: string; national_id: string; phone: string; email: string | null };
}

export async function regenerateContractFiles(i: RegenInput): Promise<{ pdf: Blob; image: Blob }> {
  const date = new Date(i.signedAt);
  const vars = buildContractVars({
    name: i.data.full_name,
    nationalId: i.data.national_id,
    phone: i.data.phone,
    email: i.data.email ?? "",
    role: i.roleName,
    year: i.year,
    orgName: i.orgName,
    countryCode: i.countryCode,
    date,
  });
  const pages = await renderContractPages({
    template: i.template,
    vars,
    employee: {
      name: i.data.full_name,
      nationalId: i.data.national_id,
      phone: displayPhone(i.data.phone, i.countryCode),
      email: i.data.email ?? "",
      role: i.roleName,
      date: formatGregorian(date),
    },
    signatureDataUrl: i.signatureDataUrl,
    scale: 2.4,
  });
  const pdf = await pagesToPdf(pages, `عقد ${i.data.full_name}`);
  const image = await pagesToImage(pages);
  releasePages(pages);
  return { pdf, image };
}

export function blobToDataUrl(b: Blob): Promise<string> {
  return new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.onerror = () => rej(r.error);
    r.readAsDataURL(b);
  });
}

export interface RegenPayloadClient {
  template: PublicTemplate;
  signature_data_url: string;
  signed_at: string;
  year: number;
  role_name: string;
  national_id: string;
  uploads: Record<"pdf" | "image", { path: string; token: string }>;
  bucket: string;
}

/** يولّد ملف العقد المحدّث ويرفعه فوق الملف السابق (روابط رفع موقعة من الخادم) */
export async function regenerateAndUpload(
  regen: RegenPayloadClient,
  data: { full_name: string; phone: string; email: string | null },
  orgName: string,
  countryCode: string,
): Promise<void> {
  const { pdf, image } = await regenerateContractFiles({
    template: regen.template,
    signatureDataUrl: regen.signature_data_url,
    signedAt: regen.signed_at,
    year: regen.year,
    roleName: regen.role_name,
    orgName,
    countryCode,
    data: { ...data, national_id: regen.national_id },
  });
  const { getBrowserSupabase } = await import("./supabase/client");
  const store = getBrowserSupabase().storage.from(regen.bucket);
  for (const [k, blob, type] of [
    ["pdf", pdf, "application/pdf"],
    ["image", image, "image/jpeg"],
  ] as const) {
    const u = regen.uploads[k];
    const { error } = await store.uploadToSignedUrl(u.path, u.token, blob, { contentType: type, upsert: true });
    if (error) throw new Error("تعذر رفع ملف العقد المحدّث");
  }
}
