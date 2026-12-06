import Link from "next/link";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { loginAction } from "../actions";

export const metadata = { title: "Masuk", alternates: { canonical: "/login" } };

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Selamat datang kembali</h1>
      <p className="mb-5 text-sm text-slate-500">Gunakan username atau email Anda.</p>
      {sp.reset && <p className="mb-4 rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-700">Password berhasil diganti. Silakan masuk.</p>}
      {sp.expired && <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Sesi Anda sudah berakhir atau dicabut (mis. password diganti atau akun dinonaktifkan). Silakan masuk lagi.</p>}
      <ActionForm action={loginAction} noConfirm>
        <input type="hidden" name="next" value={typeof sp.next === "string" ? sp.next : ""} />
        <Input label="Username atau email" name="identifier" autoComplete="username" required />
        <Input label="Password" name="password" type="password" autoComplete="current-password" required />
        <SubmitButton className="w-full">Masuk</SubmitButton>
      </ActionForm>
      <div className="mt-5 flex justify-between text-sm">
        <Link href="/forgot-password" className="text-brand-700 hover:underline">Lupa password?</Link>
        <Link href="/register" className="text-brand-700 hover:underline">Daftar akun baru</Link>
      </div>
    </>
  );
}
