import Link from "next/link";
import { PublicHeader } from "@/components/public-header";
import { PublicFooter } from "@/components/public-footer";

export const metadata = { title: "Halaman tidak ditemukan" };

export default function NotFound() {
  return (
    <>
      <PublicHeader />
      <main className="grid min-h-[60vh] place-items-center px-4 py-20">
        <div className="text-center">
          <p className="bg-gradient-to-br from-brand-600 to-navy-800 bg-clip-text text-7xl font-bold tracking-tight text-transparent">404</p>
          <h1 className="mt-4 text-2xl font-semibold text-navy-900">Halaman tidak ditemukan</h1>
          <p className="mx-auto mt-2 max-w-md text-slate-600">Alamat yang Anda buka tidak ada atau sudah dipindahkan.</p>
          <div className="mt-8 flex flex-wrap justify-center gap-3">
            <Link href="/" className="rounded-xl bg-brand-600 px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-700">Ke beranda</Link>
            <Link href="/jadwal" className="rounded-xl border border-slate-200 bg-white px-5 py-2.5 text-sm font-medium text-slate-700 transition hover:border-brand-200">Lihat jadwal</Link>
          </div>
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
