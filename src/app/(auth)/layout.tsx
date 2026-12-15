import Image from "next/image";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { BrandMark } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-full flex-1 lg:grid-cols-[1fr_1.05fr] has-[.auth-wide]:lg:grid-cols-[1.25fr_1fr]">
      <div className="flex min-w-0 flex-col px-3 pb-20 pt-4 sm:px-10 sm:py-6">
        <div className="flex items-center justify-between gap-3">
          <BrandMark />
          <Link href="/" className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 shadow-sm transition hover:border-brand-300 hover:bg-brand-50 hover:text-brand-800">
            <Icon name="home" className="h-4 w-4" /> <span className="hidden sm:inline">Kembali ke beranda</span><span className="sm:hidden">Beranda</span>
          </Link>
        </div>
        <div className="flex flex-1 items-center justify-center py-4 sm:py-6">
          <div className="animate-fade-up w-full max-w-md rounded-3xl border border-slate-200/80 bg-white p-4 has-[.auth-wide]:max-w-2xl shadow-[0_10px_40px_-12px_rgb(15_35_80/0.18)] sm:p-8">{children}</div>
        </div>
        <p className="text-center text-xs text-slate-400">© {new Date().getFullYear()} SAFE AI Flight Training & Assessment System · Politeknik Penerbangan Indonesia Curug</p>
      </div>
      <div className="relative isolate hidden overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-brand-800 p-12 text-white lg:flex lg:flex-col lg:justify-end">
        <div className="bg-nav-grid absolute inset-0 -z-10 [mask-image:radial-gradient(ellipse_at_center,black,transparent_80%)]" />
        <div className="absolute -right-24 -top-24 -z-10 h-96 w-96 rounded-full bg-brand-500/30 blur-3xl" />
        <div className="absolute inset-x-0 top-0 -z-10 flex h-[70%] items-center justify-center p-10">
          <div className="absolute h-[60%] w-[60%] rounded-full bg-gold-400/20 blur-3xl" aria-hidden="true" />
          <Image
            src="/brand/ppi-garuda.webp"
            alt="Lambang Politeknik Penerbangan Indonesia Curug"
            width={720}
            height={819}
            priority
            sizes="420px"
            className="animate-float relative h-[78%] w-auto object-contain drop-shadow-[0_20px_35px_rgb(0_0_0/0.35)]"
          />
        </div>
        <h2 className="max-w-md text-3xl font-semibold leading-tight tracking-tight">Latihan terbang di simulator Boeing & Airbus</h2>
        <p className="mt-3 max-w-md text-brand-100/90">Booking sesi, unggah dokumen, bayar, dan pantau jam terbang dalam satu tempat.</p>
      </div>
    </div>
  );
}
