"use client";

import { useState } from "react";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { registerAction } from "../actions";

const TYPES = [
  { value: "PERSONAL", label: "Perorangan", hint: "Pilot / peserta" },
  { value: "COMPANY", label: "Perusahaan", hint: "Maskapai / sekolah" },
];

function Group({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <fieldset className="min-w-0">
      <legend className="mb-2.5 flex w-full items-center gap-3 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
        {title}
        <span className="h-px flex-1 bg-slate-100" />
      </legend>
      <div className="grid gap-3 sm:grid-cols-2">{children}</div>
    </fieldset>
  );
}

export function RegisterForm() {
  const [type, setType] = useState("PERSONAL");
  const company = type === "COMPANY";
  return (
    <ActionForm action={registerAction}>
      <div role="radiogroup" aria-label="Jenis pendaftaran" className="grid grid-cols-2 gap-2 rounded-2xl bg-slate-100 p-1">
        {TYPES.map((t) => (
          <label key={t.value} className={`cursor-pointer rounded-xl px-3 py-2 text-center transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-400 ${type === t.value ? "bg-white shadow-sm" : "hover:bg-white/60"}`}>
            <input type="radio" name="registrationType" value={t.value} checked={type === t.value} onChange={() => setType(t.value)} className="sr-only" />
            <span className={`block text-sm font-semibold ${type === t.value ? "text-brand-800" : "text-slate-600"}`}>{t.label}</span>
            <span className="block text-[11px] text-slate-500">{t.hint}</span>
          </label>
        ))}
      </div>

      <Group title={company ? "Data PIC" : "Data diri"}>
        <div className="sm:col-span-2">
          <Input label={company ? "Nama lengkap PIC" : "Nama lengkap (sesuai lisensi)"} name="fullName" autoComplete="name" required />
        </div>
        <Input label="Email" name="email" type="email" autoComplete="email" inputMode="email" required />
        <Input label="No. HP / WhatsApp" name="phone" type="tel" autoComplete="tel" />
      </Group>

      {company && (
        <Group title="Perusahaan">
          <div className="sm:col-span-2">
            <Input label="Nama perusahaan" name="companyName" autoComplete="organization" required />
          </div>
          <Select label="Jenis perusahaan" name="companyKind" defaultValue="AIRLINE" options={[{ value: "AIRLINE", label: "Maskapai" }, { value: "ATO", label: "Sekolah penerbangan / ATO" }, { value: "OTHER", label: "Perusahaan lain" }]} />
          <Input label="Jabatan Anda (PIC)" name="picTitle" required />
          <p className="rounded-xl bg-brand-50 px-3 py-2 text-xs leading-relaxed text-brand-900 sm:col-span-2">Anda menjadi PIC perusahaan. Setelah daftar, unggah dokumen perusahaan di menu Perusahaan untuk diverifikasi admin.</p>
        </Group>
      )}

      <Group title="Akun">
        <div className="sm:col-span-2">
          <Input label="Username" name="username" autoComplete="username" autoCapitalize="none" required hint="Huruf kecil, angka, titik, garis bawah" />
        </div>
        <Input label="Password" name="password" type="password" autoComplete="new-password" required hint="Min. 10, huruf & angka" />
        <Input label="Ulangi password" name="confirm" type="password" autoComplete="new-password" required />
      </Group>

      <SubmitButton className="w-full py-3">Daftar</SubmitButton>
    </ActionForm>
  );
}
