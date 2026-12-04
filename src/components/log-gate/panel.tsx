import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { Card } from "@/components/ui";
import { fmtDateTime } from "@/lib/time";
import { blockedUntil, BLOCK_MINUTES, captchaImage, currentSlot, OPEN_MINUTES, readGate } from "@/lib/log-gate";
import { lockLogsAction, submitCaptchaAction, submitOtpAction, submitSecretAction } from "./actions";

/** Tombol + 3 tahap pembuka data sensitif log. */
export async function LogGatePanel({ userId, email }: { userId: string; email: string }) {
  const until = await blockedUntil(userId);
  if (until)
    return (
      <div role="alert" className="mb-4 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-800">
        🔒 Akses data sensitif diblokir sampai {fmtDateTime(until)} karena salah memasukkan secret key, captcha, atau OTP.
      </div>
    );
  const state = await readGate(userId);
  if (state?.step === "open")
    return (
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <span>Data sensitif terbuka sementara ({OPEN_MINUTES} menit).</span>
        <form action={lockLogsAction} data-no-confirm="">
          <button className="rounded-lg bg-emerald-700 px-3 py-1.5 font-semibold text-white">Sembunyikan lagi</button>
        </form>
      </div>
    );
  const slot = state ? null : await currentSlot(userId);
  return (
    <div className="mb-4">
      <details className="group" open>
        <summary className="inline-flex cursor-pointer list-none items-center gap-2 rounded-xl bg-navy-900 px-4 py-2.5 text-sm font-semibold text-white">🔒 Tampilkan data sensitif</summary>
        <div className="mt-3 max-w-md">
          <p className="mb-2 text-xs font-medium text-red-700">Hanya satu kali percobaan. Sekali salah, akses diblokir {BLOCK_MINUTES} menit.</p>
          <Card title={!state ? "1 dari 3 · Secret key" : state.step === "captcha" ? "2 dari 3 · Captcha" : "3 dari 3 · Kode OTP"}>
            {!state ? (
              <ActionForm key="secret" action={submitSecretAction} noConfirm>
                <Input label={slot ? `Secret key nomor ${slot} (dari 16)` : "Secret key awal"} name="secret" type="password" autoComplete="off" required />
                <SubmitButton>Lanjut</SubmitButton>
              </ActionForm>
            ) : state.step === "captcha" ? (
              <ActionForm key="captcha" action={submitCaptchaAction} noConfirm>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={captchaImage(state.data)} alt="Captcha: ketik 5 angka pada gambar" width={190} height={66} className="rounded-lg border border-slate-200" />
                <Input label="Ketik 5 angka pada gambar" name="captcha" inputMode="numeric" autoComplete="off" maxLength={5} required />
                <SubmitButton>Kirim kode ke email</SubmitButton>
              </ActionForm>
            ) : (
              <ActionForm key="otp" action={submitOtpAction} noConfirm>
                <p className="text-sm text-slate-600">Kode dikirim ke {email.replace(/^(.{2}).*(@.*)$/, "$1***$2")}. Berlaku 5 menit.</p>
                <Input label="Kode OTP" name="otp" inputMode="numeric" autoComplete="one-time-code" maxLength={6} required />
                <SubmitButton>Buka data</SubmitButton>
              </ActionForm>
            )}
          </Card>
        </div>
      </details>
    </div>
  );
}
