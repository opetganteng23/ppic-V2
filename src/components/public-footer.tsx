import Link from "next/link";
import { BrandMark } from "./brand";

export function PublicFooter() {
  return (
    <footer className="border-t border-slate-200 bg-white">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[2fr_1fr_1fr]">
        <div>
          <BrandMark />
          <p className="mt-3 max-w-sm text-sm text-slate-500">Politeknik Penerbangan Indonesia Curug. Sewa Full Flight Simulator dan Flight Training Device Boeing & Airbus untuk maskapai, sekolah penerbangan, dan pilot perorangan.</p>
        </div>
        <div className="text-sm">
          <div className="mb-3 font-semibold text-slate-900">Layanan</div>
          <ul className="space-y-2 text-slate-500">
            <li><Link href="/#katalog" className="hover:text-brand-700">Dry lease</Link></li>
            <li><Link href="/#katalog" className="hover:text-brand-700">Wet lease & training</Link></li>
            <li><Link href="/#jadwal" className="hover:text-brand-700">Jadwal kosong</Link></li>
          </ul>
        </div>
        <div className="text-sm">
          <div className="mb-3 font-semibold text-slate-900">Akun</div>
          <ul className="space-y-2 text-slate-500">
            <li><Link href="/register" className="hover:text-brand-700">Daftar perorangan / perusahaan</Link></li>
            <li><Link href="/login" className="hover:text-brand-700">Masuk</Link></li>
          </ul>
        </div>
      </div>
      <div className="border-t border-slate-100 py-4 text-center text-xs text-slate-400">© {new Date().getFullYear()} PPI Curug · Tangerang, Banten</div>
    </footer>
  );
}
