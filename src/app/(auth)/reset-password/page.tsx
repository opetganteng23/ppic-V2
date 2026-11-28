import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { resetPasswordAction } from "../actions";

export const metadata = { title: "Reset password" };

export default async function ResetPasswordPage({ searchParams }: PageProps<"/reset-password">) {
  const sp = await searchParams;
  const email = typeof sp.email === "string" ? sp.email : "";
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Reset password</h1>
      <p className="mb-5 text-sm text-slate-500">Bila email terdaftar, kode 6 angka sudah dikirim. Kode berlaku 10 menit.</p>
      <ActionForm action={resetPasswordAction}>
        <Input label="Email" name="email" type="email" defaultValue={email} required />
        <Input label="Kode reset" name="code" inputMode="numeric" maxLength={6} required />
        <Input label="Password baru" name="password" type="password" autoComplete="new-password" required hint="Minimal 10 karakter, berisi huruf dan angka" />
        <Input label="Ulangi password baru" name="confirm" type="password" autoComplete="new-password" required />
        <SubmitButton className="w-full">Simpan password baru</SubmitButton>
      </ActionForm>
    </>
  );
}
