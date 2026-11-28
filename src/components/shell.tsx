import Link from "next/link";
import type { ReactNode } from "react";
import type { CurrentUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { logoutAction } from "@/app/(auth)/actions";
import { NavLinks } from "./nav-links";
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
    { href: "/admin/chat", label: "Chat" },
    { href: "/admin/schedule", label: "Jadwal" },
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
};

export async function Shell({ user, nav, children }: { user: CurrentUser; nav: NavItem[]; children: ReactNode }) {
  const isSupport = user.role === "ADMIN" || user.role === "FINANCE";
  const [unread, chatUnread] = await Promise.all([
    prisma.notification.count({ where: { userId: user.id, readAt: null } }),
    isSupport ? staffUnreadCount() : Promise.resolve(0),
  ]);
  return (
    <div className="flex min-h-full flex-1 flex-col bg-zinc-50 dark:bg-zinc-950 md:flex-row">
      <aside className="border-b border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900 md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0 md:border-b-0 md:border-r">
        <div className="flex items-center justify-between px-4 py-4">
          <Link href="/dashboard" className="font-semibold text-blue-800 dark:text-blue-300">
            PPI Curug Simulator
          </Link>
        </div>
        <NavLinks items={nav} />
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex items-center justify-end gap-4 border-b border-zinc-200 bg-white/90 px-4 py-3 text-sm backdrop-blur dark:border-zinc-800 dark:bg-zinc-900/90">
          {isSupport && (
            <Link href={user.role === "ADMIN" ? "/admin/chat" : "/finance/chat"} className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-300">
              Chat
              {chatUnread > 0 && <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs text-white">{chatUnread}</span>}
            </Link>
          )}
          <Link href="/account/notifications" className="relative text-zinc-600 hover:text-zinc-900 dark:text-zinc-300">
            Notifikasi
            {unread > 0 && <span className="ml-1 rounded-full bg-red-600 px-1.5 py-0.5 text-xs text-white">{unread}</span>}
          </Link>
          <Link href="/account" className="text-zinc-600 hover:text-zinc-900 dark:text-zinc-300">
            {user.fullName} <span className="text-xs text-zinc-400">({user.role.toLowerCase()})</span>
          </Link>
          <form action={logoutAction}>
            <button className="text-zinc-500 hover:text-red-600">Keluar</button>
          </form>
        </header>
        <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6">{children}</main>
      </div>
    </div>
  );
}
