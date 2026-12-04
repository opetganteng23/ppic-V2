import Link from "next/link";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Daftar", description: "Buat akun perorangan atau perusahaan/maskapai untuk booking simulator PPI Curug.", alternates: { canonical: "/register" } };

export default function RegisterPage() {
  return (
    // auth-wide: kartu di layout melebar agar form bisa dua kolom
    <div className="auth-wide">
      <h1 className="text-xl font-semibold tracking-tight text-navy-900 sm:text-2xl">Daftar akun</h1>
      <p className="mb-4 mt-0.5 text-sm text-slate-500">Sudah punya akun? <Link href="/login" className="font-medium text-brand-700 hover:underline">Masuk</Link></p>
      <RegisterForm />
    </div>
  );
}
