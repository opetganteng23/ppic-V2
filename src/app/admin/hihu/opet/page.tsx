import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { Card, PageHeader } from "@/components/ui";
import { saveLogKeysAction } from "@/components/log-gate/actions";
import { LogGatePanel } from "@/components/log-gate/panel";
import { hasStoredKeys, isSuperAdmin, isUnlocked, KEY_COUNT } from "@/lib/log-gate";

export const metadata = { title: "Kunci", robots: { index: false } };

export default async function KeysPage() {
  const me = await requireRole("ADMIN");
  if (!isSuperAdmin(me)) notFound();
  const open = await isUnlocked(me.id);
  const saved = open && (await hasStoredKeys());
  return (
    <>
      <PageHeader title={open ? "16 secret key" : "Verifikasi berlapis"} actions={open ? <Link href="/admin/hihu" className="text-sm text-brand-700 hover:underline">Log lengkap</Link> : undefined} />
      <LogGatePanel userId={me.id} email={me.email} />
      {open && (
        <Card title={saved ? "Ganti semua kunci" : "Buat kunci"}>
          <p className="mb-4 text-sm text-slate-600">{saved ? "16 kunci sudah tersimpan dan tidak bisa ditampilkan. Mengisi formulir ini mengganti semuanya." : "Isi 16 kunci berbeda, minimal 8 karakter. Catat di tempat aman sebelum menyimpan."}</p>
          <ActionForm action={saveLogKeysAction} confirm="Ganti 16 secret key? Kunci lama tidak berlaku lagi." resetOnSuccess>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              {Array.from({ length: KEY_COUNT }, (_, i) => (
                <Input key={i} label={`Kunci ${i + 1}`} name={`key${i + 1}`} type="password" autoComplete="new-password" minLength={8} required />
              ))}
            </div>
            <SubmitButton>Simpan 16 kunci</SubmitButton>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
