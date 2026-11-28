import Link from "next/link";
import { getCurrentUser } from "@/lib/auth";
import { ROLE_HOME } from "@/lib/session";
import { BrandMark } from "./brand";
import { AircraftLogo } from "./aircraft-logo";
import { getAircraftLogos } from "@/lib/aircraft-logos";

export async function PublicHeader() {
  const [user, logos] = await Promise.all([getCurrentUser(), getAircraftLogos()]);
  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/70 bg-white/80 backdrop-blur-md print:hidden">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex items-center gap-4">
          <BrandMark />
          <div className="hidden items-center gap-3 border-l border-slate-200 pl-4 lg:flex">
            <AircraftLogo category="BOEING" logos={logos} className="h-6" />
            <AircraftLogo category="AIRBUS" logos={logos} className="h-6" />
          </div>
        </div>
        <nav className="flex items-center gap-1 text-sm font-medium sm:gap-2">
          <Link href="/#katalog" className="hidden rounded-xl px-3 py-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-block">Katalog</Link>
          <Link href="/#jadwal" className="hidden rounded-xl px-3 py-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 sm:inline-block">Jadwal</Link>
          <Link href="/#alur" className="hidden rounded-xl px-3 py-2 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 md:inline-block">Cara booking</Link>
          {user ? (
            <Link href={ROLE_HOME[user.role]} className="rounded-xl bg-brand-700 px-4 py-2 text-white shadow-sm transition hover:bg-brand-800">Dashboard</Link>
          ) : (
            <>
              <Link href="/login" className="rounded-xl px-3 py-2 text-slate-700 transition hover:bg-slate-100">Masuk</Link>
              <Link href="/register" className="rounded-xl bg-brand-700 px-4 py-2 text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-brand-800">Daftar</Link>
            </>
          )}
        </nav>
      </div>
    </header>
  );
}
