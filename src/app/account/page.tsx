import { requireUser } from "@/lib/auth";
import { Card, DL, PageHeader } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { changePasswordAction, logoutEverywhereAction } from "./actions";

export const metadata = { title: "Akun" };

export default async function AccountPage() {
  const me = await requireUser();
  return (
    <>
      <PageHeader title="Akun" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Informasi akun">
          <DL items={[["Nama", me.fullName], ["Username", me.username], ["Email", me.email], ["Peran", me.role]]} />
          <form action={logoutEverywhereAction} className="mt-6">
            <button className="text-sm text-red-600 hover:underline">Keluar dari semua perangkat</button>
          </form>
        </Card>
        <Card title="Ganti password">
          <ActionForm action={changePasswordAction} resetOnSuccess>
            <Input type="password" name="current" label="Password lama" autoComplete="current-password" required />
            <Input type="password" name="password" label="Password baru" autoComplete="new-password" required hint="Minimal 10 karakter, berisi huruf dan angka" />
            <Input type="password" name="confirm" label="Ulangi password baru" autoComplete="new-password" required />
            <SubmitButton>Simpan</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
