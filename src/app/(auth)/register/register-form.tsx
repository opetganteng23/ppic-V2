"use client";

import { useState } from "react";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { registerAction } from "../actions";

export function RegisterForm() {
  const [type, setType] = useState("PERSONAL");
  return (
    <ActionForm action={registerAction}>
      <Select
        label="Jenis pendaftaran"
        name="registrationType"
        value={type}
        onChange={(e) => setType(e.target.value)}
        options={[
          { value: "PERSONAL", label: "Perorangan" },
          { value: "COMPANY", label: "Perusahaan / maskapai" },
        ]}
      />
      <Input label={type === "COMPANY" ? "Nama lengkap PIC" : "Nama lengkap (sesuai lisensi)"} name="fullName" required />
      {type === "COMPANY" && (
        <>
          <Input label="Nama perusahaan" name="companyName" required />
          <Select label="Jenis perusahaan" name="companyKind" defaultValue="AIRLINE" options={[{ value: "AIRLINE", label: "Maskapai" }, { value: "ATO", label: "Sekolah penerbangan / ATO" }, { value: "OTHER", label: "Perusahaan lain" }]} />
          <Input label="Jabatan Anda (PIC)" name="picTitle" required />
          <p className="rounded-lg bg-brand-50 px-3 py-2 text-xs text-brand-900 dark:bg-brand-950 dark:text-brand-200">Anda akan menjadi PIC perusahaan. Setelah daftar, unggah dokumen perusahaan (NIB, NPWP, akta, surat penunjukan PIC, dll) di menu Perusahaan untuk diverifikasi admin. Setelah terverifikasi, booking perusahaan dapat ditagihkan lewat invoice.</p>
        </>
      )}
      <Input label="Username" name="username" autoComplete="username" required hint="Huruf kecil, angka, titik atau garis bawah" />
      <Input label="Email" name="email" type="email" autoComplete="email" required />
      <Input label="No. HP / WhatsApp" name="phone" type="tel" />
      <Input label="Password" name="password" type="password" autoComplete="new-password" required hint="Minimal 10 karakter, berisi huruf dan angka" />
      <Input label="Ulangi password" name="confirm" type="password" autoComplete="new-password" required />
      <SubmitButton className="w-full">Daftar</SubmitButton>
    </ActionForm>
  );
}
