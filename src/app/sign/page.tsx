import { Suspense } from "react";
import type { Metadata } from "next";
import SignFlow from "@/components/sign/SignFlow";

export const metadata: Metadata = { title: "توقيع العقد" };

export default function SignPage() {
  return (
    <Suspense fallback={null}>
      <SignFlow />
    </Suspense>
  );
}
