import { redirect } from "next/navigation";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { getCurrentUser, getPendingUser } from "@/lib/auth";
import { ROLE_HOME, safeNextPath } from "@/lib/session";
import { logoutAction, resendOtpAction, verifyEmailAction } from "../actions";

export const metadata = { title: "Kode OTP" };

/** Langkah kedua setiap register dan login: masukkan kode OTP yang dikirim ke email. */
export default async function VerifyEmailPage({ searchParams }: PageProps<"/verify-email">) {
  const done = await getCurrentUser();
  if (done) redirect(ROLE_HOME[done.role]);
  const me = await getPendingUser();
  if (!me) redirect("/login");
  const raw = (await searchParams).next;
  const next = safeNextPath(typeof raw === "string" ? raw : null);
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Masukkan kode OTP</h1>
      <p className="mb-5 text-sm text-slate-500">
        Demi keamanan, setiap login wajib memakai kode OTP. Kami mengirim kode 6 angka ke <b>{me.email}</b>. Kode berlaku 10 menit.
        Bila belum menerima kode, tekan Kirim ulang kode.
      </p>
      <ActionForm action={verifyEmailAction} noConfirm>
        {next && <input type="hidden" name="next" value={next} />}
        <Input label="Kode OTP" name="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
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
