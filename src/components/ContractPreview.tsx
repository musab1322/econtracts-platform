"use client";
import { useEffect, useMemo, useState } from "react";
import { AlignRight, FileImage, Loader2, ZoomIn, ZoomOut } from "lucide-react";
import {
  buildContractHtml,
  pagesToPreviewUrls,
  releasePages,
  renderContractPages,
  type EmployeeInfo,
} from "@/lib/contract-engine";
import type { PublicTemplate } from "@/lib/types";
import type { ContractVars } from "@/lib/utils";
import { cn } from "@/lib/utils";

interface Props {
  template: PublicTemplate;
  vars: ContractVars;
  employee: EmployeeInfo;
  signatureDataUrl?: string | null;
  overrideBackground?: string | null;
  overridePages?: string[];
  /** إظهار زر التبديل للعرض النصي (للقوالب النصية) */
  allowTextMode?: boolean;
  /** يُستدعى بروابط صور الصفحات بعد كل عرض (لاستخدامها في محرر موضع التوقيع) */
  onRendered?: (urls: string[]) => void;
}

/** معاينة العقد بالتنسيق الرسمي (صفحات A4 مع الكليشة) أو كنص مريح للقراءة على الجوال */
export default function ContractPreview({
  template,
  vars,
  employee,
  signatureDataUrl = null,
  overrideBackground,
  overridePages,
  allowTextMode = true,
  onRendered,
}: Props) {
  const [urls, setUrls] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [zoom, setZoom] = useState(false);
  const [textMode, setTextMode] = useState(false);
  const canText = allowTextMode && template.mode === "editor";

  const key = useMemo(
    () => JSON.stringify([template, vars, employee, signatureDataUrl, overrideBackground, overridePages]),
    [template, vars, employee, signatureDataUrl, overrideBackground, overridePages],
  );

  useEffect(() => {
    let cancelled = false;
    let made: string[] = [];
    setLoading(true);
    setError(null);
    const t = setTimeout(async () => {
      try {
        const pages = await renderContractPages({
          template,
          vars,
          employee,
          signatureDataUrl,
          overrideBackground,
          overridePages,
          scale: 1.6,
        });
        made = await pagesToPreviewUrls(pages);
        releasePages(pages);
        if (!cancelled) {
          setUrls(made);
          onRendered?.(made);
        }
      } catch (e) {
        if (!cancelled) setError((e as Error).message || "تعذر عرض العقد");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(t);
      made.forEach((u) => URL.revokeObjectURL(u));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const html = useMemo(
    () => (textMode ? buildContractHtml({ template, vars, employee, signatureDataUrl }) : ""),
    [textMode, template, vars, employee, signatureDataUrl],
  );

  return (
    <div>
      <div className="flex items-center justify-between gap-2 border-b border-gray-100 bg-gray-50/70 px-3 py-2">
        <span className="text-xs text-gray-500">
          {textMode ? "عرض نصي" : `${urls.length || "…"} ${urls.length > 2 ? "صفحات" : "صفحة"}`}
        </span>
        <div className="flex items-center gap-1">
          {canText && (
            <button
              type="button"
              className="btn-ghost px-2 py-1.5 text-xs"
              onClick={() => setTextMode((v) => !v)}
            >
              {textMode ? <FileImage className="size-4" /> : <AlignRight className="size-4" />}
              {textMode ? "التنسيق الرسمي" : "عرض نصي مريح"}
            </button>
          )}
          {!textMode && (
            <button type="button" className="btn-ghost px-2 py-1.5 text-xs" onClick={() => setZoom((z) => !z)}>
              {zoom ? <ZoomOut className="size-4" /> : <ZoomIn className="size-4" />}
              {zoom ? "تصغير" : "تكبير"}
            </button>
          )}
        </div>
      </div>

      {textMode ? (
        <div
          className="rich-content max-h-[70vh] overflow-y-auto px-5 py-4 text-[15px] text-gray-800"
          dir="rtl"
          dangerouslySetInnerHTML={{ __html: html }}
        />
      ) : (
        <div className="max-h-[75vh] overflow-auto bg-gray-200/70 p-2 sm:p-3">
          {loading && !urls.length && (
            <div className="flex aspect-[210/297] w-full items-center justify-center rounded bg-white text-gray-400">
              <Loader2 className="size-6 animate-spin" />
            </div>
          )}
          {error && <p className="p-6 text-center text-sm text-red-600">{error}</p>}
          <div className={cn("space-y-2 transition-opacity", loading && urls.length ? "opacity-60" : "")} style={{ width: zoom ? "200%" : "100%" }}>
            {urls.map((u, i) => (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={u}
                src={u}
                alt={`صفحة ${i + 1}`}
                className="block w-full rounded bg-white shadow-md"
                onDoubleClick={() => setZoom((z) => !z)}
              />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
