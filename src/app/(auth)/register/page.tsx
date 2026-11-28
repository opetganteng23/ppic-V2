import Link from "next/link";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Daftar", description: "Buat akun perorangan atau perusahaan/maskapai untuk booking simulator PPI Curug.", alternates: { canonical: "/register" } };

export default function RegisterPage() {
  return (
    <>
      <h1 className="mb-1 text-2xl font-semibold tracking-tight text-navy-900">Daftar akun</h1>
      <p className="mb-5 text-sm text-slate-500">Untuk pilot perorangan maupun perwakilan perusahaan/maskapai.</p>
      <RegisterForm />
      <p className="mt-5 text-center text-sm">
        Sudah punya akun? <Link href="/login" className="text-brand-700 hover:underline">Masuk</Link>
      </p>
    </>
  );
}
