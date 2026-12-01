"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Lock, FileSignature } from "lucide-react";
import { getBrowserSupabase } from "@/lib/supabase/client";

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const { error } = await getBrowserSupabase().auth.signInWithPassword({ email: email.trim(), password });
      if (error) throw new Error("البريد الإلكتروني أو كلمة المرور غير صحيحة");
      router.replace("/admin");
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-gradient-to-bl from-brand-700 via-brand-800 to-brand-900 p-4">
      <form onSubmit={submit} className="card w-full max-w-sm p-6">
        <div className="mb-6 text-center">
          <div className="mx-auto flex size-14 items-center justify-center rounded-2xl bg-brand-50">
            <FileSignature className="size-7 text-brand-600" />
          </div>
          <h1 className="mt-3 text-lg font-bold">لوحة تحكم الموارد البشرية</h1>
          <p className="text-sm text-gray-500">سجّل الدخول للمتابعة</p>
        </div>
        <label className="label">البريد الإلكتروني</label>
        <input className="input" type="email" dir="ltr" required value={email} onChange={(e) => setEmail(e.target.value)} />
        <label className="label mt-4">كلمة المرور</label>
        <input className="input" type="password" dir="ltr" required value={password} onChange={(e) => setPassword(e.target.value)} />
        {error && <p className="mt-3 rounded-lg bg-red-50 p-2.5 text-sm text-red-700">{error}</p>}
        <button className="btn-primary mt-6 w-full py-3" disabled={loading}>
          {loading ? <Loader2 className="size-5 animate-spin" /> : <Lock className="size-4" />}
          تسجيل الدخول
        </button>
      </form>
    </div>
  );
}
