import Link from "next/link";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { forgotPasswordAction } from "../actions";

export const metadata = { title: "Lupa password" };

export default function ForgotPasswordPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Lupa password</h1>
      <p className="mb-5 text-sm text-slate-500">Masukkan email akun Anda. Bila terdaftar, kami kirim kode reset.</p>
      <ActionForm action={forgotPasswordAction}>
        <Input label="Email" name="email" type="email" required />
        <SubmitButton className="w-full">Kirim kode</SubmitButton>
      </ActionForm>
      <p className="mt-5 text-center text-sm">
        <Link href="/login" className="text-brand-700 hover:underline">Kembali ke halaman masuk</Link>
      </p>
    </>
  );
}
