import Link from "next/link";
import { RegisterForm } from "./register-form";

export const metadata = { title: "Daftar" };

export default function RegisterPage() {
  return (
    <>
      <h1 className="mb-1 text-xl font-semibold">Daftar akun</h1>
      <p className="mb-5 text-sm text-zinc-500">Untuk pilot perorangan maupun perwakilan perusahaan/maskapai.</p>
      <RegisterForm />
      <p className="mt-5 text-center text-sm">
        Sudah punya akun? <Link href="/login" className="text-blue-700 hover:underline">Masuk</Link>
      </p>
    </>
  );
}
