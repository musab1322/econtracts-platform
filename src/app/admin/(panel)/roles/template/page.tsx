import { Suspense } from "react";
import TemplateEditor from "@/components/admin/TemplateEditor";

export default function TemplatePage() {
  return (
    <Suspense fallback={null}>
      <TemplateEditor />
    </Suspense>
  );
}
