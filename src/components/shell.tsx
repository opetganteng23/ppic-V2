import Link from "next/link";
import type { ReactNode } from "react";
import type { CurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logoutAction } from "@/app/(auth)/actions";
import { MobileNav, NavLinks } from "./nav-links";
import { Icon } from "./icons";
import { BrandMark } from "./brand";

const ROLE_LABEL: Record<string, string> = { USER: "Pelanggan", ADMIN: "Admin", FINANCE: "Finance", INSTRUCTOR: "Instruktur", REPORT: "Laporan", OPS142: "Petugas 142" };
import { staffUnreadCount } from "@/lib/support";

export type NavItem = { href: string; label: string };

export const NAV: Record<string, NavItem[]> = {
  USER: [
    { href: "/user", label: "Beranda" },
    { href: "/user/booking/new", label: "Booking baru" },
    { href: "/user/bookings", label: "Booking saya" },
    { href: "/user/waitlist", label: "Waitlist" },
    { href: "/user/documents", label: "Dokumen" },
    { href: "/user/progress", label: "Progres & jam terbang" },
    { href: "/user/profile", label: "Profil" },
    { href: "/user/company", label: "Perusahaan" },
    { href: "/user/chat", label: "Chat operator" },
  ],
  ADMIN: [
    { href: "/admin", label: "Dashboard" },
    { href: "/admin/bookings", label: "Booking" },
    { href: "/admin/waitlist", label: "Waitlist" },
    { href: "/admin/chat", label: "Chat" },
    { href: "/admin/schedule", label: "Jadwal" },
    { href: "/ops", label: "Kalender 142" },
    { href: "/admin/verifications", label: "Verifikasi" },
    { href: "/admin/users", label: "Pengguna" },
    { href: "/admin/companies", label: "Perusahaan" },
    { href: "/admin/simulators", label: "Simulator & maintenance" },
    { href: "/admin/pricing", label: "Harga & diskon" },
    { href: "/admin/faq", label: "FAQ chatbot" },
    { href: "/admin/settings", label: "Pengaturan" },
    { href: "/admin/logs", label: "Audit log" },
    { href: "/finance", label: "Area finance" },
    { href: "/instructor", label: "Area instruktur" },
    { href: "/report", label: "Laporan" },
  ],
  FINANCE: [
    { href: "/finance", label: "Dashboard" },
    { href: "/finance/payments", label: "Pembayaran" },
    { href: "/finance/reconciliation", label: "Rekonsiliasi bank" },
    { href: "/finance/invoices", label: "Invoice perusahaan" },
    { href: "/finance/refunds", label: "Refund" },
    { href: "/finance/legal", label: "Dokumen legal" },
    { href: "/finance/chat", label: "Chat" },
    { href: "/report", label: "Laporan" },
  ],
  INSTRUCTOR: [
    { href: "/instructor", label: "Beranda" },
    { href: "/instructor/calendar", label: "Kalender" },
    { href: "/instructor/availability", label: "Pola kerja & cuti" },
    { href: "/instructor/sessions", label: "Sesi & logbook" },
    { href: "/instructor/trainees", label: "Peserta saya" },
    { href: "/instructor/hours", label: "Rekap jam" },
    { href: "/instructor/chat", label: "Chat admin" },
  ],
  REPORT: [{ href: "/report", label: "Laporan" }],
  // Petugas 142: penjadwalan & operasional saja, tanpa menu keuangan.
  OPS142: [
    { href: "/ops", label: "Kalender" },
    { href: "/ops/instructors", label: "Ketersediaan instruktur" },
    { href: "/ops/logs", label: "Log aktual alat" },
    { href: "/ops/guests", label: "Tamu & kunjungan" },
    { href: "/ops/report", label: "Laporan operasional" },
  ],
};

export async function Shell({ user, nav, children }: { user: CurrentUser; nav: NavItem[]; children: ReactNode }) {
  const isSupport = user.role === "ADMIN" || user.role === "FINANCE";
  const [unread, chatUnread] = await Promise.all([
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    isSupport ? staffUnreadCount() : Promise.resolve(0),
  ]);
  const initials = (user.fullName || user.username || "?").split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("");
  const roleLabel = ROLE_LABEL[user.role] ?? user.role;
  const brand = <BrandMark href="/dashboard" />;
  return (
    <div className="flex min-h-full flex-1 bg-[var(--background)]">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-slate-200/80 bg-white md:flex">
        <div className="px-5 pb-4 pt-5"><BrandMark href="/dashboard" label={false} /></div>
        <div className="mx-5 mb-3 rounded-xl bg-gradient-to-br from-navy-900 to-brand-800 px-3.5 py-3 text-white">
          <div className="text-[11px] font-medium uppercase tracking-wider text-brand-200">Area {roleLabel}</div>
          <div className="truncate text-sm font-semibold">{user.fullName}</div>
        </div>
        <div className="flex-1 overflow-y-auto px-3 pb-4">
          <NavLinks items={nav} />
        </div>
        <form action={logoutAction} className="border-t border-slate-100 p-3">
          <button className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium text-slate-500 transition hover:bg-red-50 hover:text-red-600">
            <Icon name="logout" className="h-[18px] w-[18px]" /> Keluar
          </button>
        </form>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200/70 bg-white/80 px-4 py-3 backdrop-blur-md sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <MobileNav items={nav} header={brand} />
            <div className="hidden shrink-0 min-[480px]:block md:hidden"><BrandMark href="/dashboard" compact /></div>
          </div>
          <div className="flex shrink-0 items-center gap-0.5 sm:gap-2">
            {isSupport && (
              <Link href={user.role === "ADMIN" ? "/admin/chat" : "/finance/chat"} className="relative rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label="Chat">
                <Icon name="chat" />
                {chatUnread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">{chatUnread}</span>}
              </Link>
            )}
            <Link href="/account/notifications" className="relative rounded-xl p-2.5 text-slate-500 transition hover:bg-slate-100 hover:text-slate-900" aria-label="Notifikasi">
              <Icon name="bell" className={unread > 0 ? "h-5 w-5 origin-top animate-[pulse-soft_2.4s_ease-in-out_infinite]" : "h-5 w-5"} />
              {unread > 0 && <span className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-red-600 px-1 text-[10px] font-bold text-white ring-2 ring-white">{unread}</span>}
            </Link>
            <Link href="/account" className="ml-1 flex items-center gap-2.5 rounded-xl py-1 pl-1 pr-2 transition hover:bg-slate-100">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-navy-800 text-xs font-semibold text-white">{initials}</span>
              <span className="hidden text-left leading-tight sm:block">
                <span className="block max-w-[12rem] truncate text-sm font-medium text-slate-800">{user.fullName}</span>
                <span className="block text-xs text-slate-500">{roleLabel}</span>
              </span>
            </Link>
            <form action={logoutAction} className="md:hidden">
              <button className="rounded-xl p-2.5 text-slate-500 hover:bg-red-50 hover:text-red-600" aria-label="Keluar"><Icon name="logout" /></button>
            </form>
          </div>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-8">{children}</main>
      </div>
    </div>
  );
}
