import { redirect } from "next/navigation";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { getCurrentUser } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/session";
import { logoutAction, resendOtpAction, verifyEmailAction } from "../actions";

export const metadata = { title: "Verifikasi email" };

export default async function VerifyEmailPage() {
  const me = await getCurrentUser();
  if (!me) redirect("/login");
  if (me.emailVerified) redirect(ROLE_HOME[me.role]);
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Verifikasi email</h1>
      <p className="mb-5 text-sm text-slate-500">
        Kami mengirim kode 6 angka ke <b>{me.email}</b>. Kode berlaku 10 menit.
      </p>
      <ActionForm action={verifyEmailAction} noConfirm>
        <Input label="Kode verifikasi" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
        <SubmitButton className="w-full">Verifikasi</SubmitButton>
      </ActionForm>
      <div className="mt-4 flex items-center justify-between text-sm">
        <ActionForm action={resendOtpAction} className="space-y-2" noConfirm>
          <SubmitButton variant="secondary">Kirim ulang kode</SubmitButton>
        </ActionForm>
        <form action={logoutAction}>
          <button className="text-slate-500 hover:underline">Keluar</button>
        </form>
      </div>
    </>
  );
}
