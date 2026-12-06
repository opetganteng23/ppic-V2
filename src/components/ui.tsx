import Link from "next/link";
import type { ReactNode } from "react";

export function cn(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={cn("min-w-0 rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgb(15_23_42/0.04),0_4px_16px_-6px_rgb(15_23_42/0.08)] sm:p-6 dark:border-slate-800 dark:bg-slate-900/70 dark:shadow-none", className)}>
      {(title || actions) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="text-[15px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3 sm:mb-8">
      <div className="min-w-0">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-[28px] dark:text-white">{title}</h1>
        {subtitle && <p className="mt-1.5 max-w-3xl text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const TONES = {
  gray: "bg-slate-100 text-slate-700 ring-slate-500/15 dark:bg-slate-800 dark:text-slate-300",
  blue: "bg-brand-50 text-brand-800 ring-brand-600/20 dark:bg-brand-950 dark:text-brand-300",
  green: "bg-emerald-50 text-emerald-800 ring-emerald-600/20 dark:bg-emerald-950 dark:text-emerald-300",
  amber: "bg-amber-50 text-amber-800 ring-amber-600/25 dark:bg-amber-950 dark:text-amber-300",
  red: "bg-red-50 text-red-800 ring-red-600/20 dark:bg-red-950 dark:text-red-300",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-medium ring-1 ring-inset", TONES[tone])}>{children}</span>;
}

const STATUS_TONE: Record<string, Tone> = {
  DRAFT: "gray",
  PENDING_REVIEW: "amber",
  WAIT_PAYMENT: "amber",
  PAYMENT_VALIDATION: "blue",
  CONFIRMED: "green",
  COMPLETED: "green",
  CANCELLED: "gray",
  REJECTED: "red",
  EXPIRED: "gray",
  PENDING: "amber",
  APPROVED: "green",
  UNPAID: "amber",
  PENDING_VALIDATION: "blue",
  PAID: "green",
  REFUNDED: "gray",
  REQUESTED: "amber",
  WAITING: "amber",
  OFFERED: "blue",
  BOOKED: "green",
  MATCHED: "green",
  AMOUNT_MISMATCH: "red",
  MISSED_CALLBACK: "amber",
  BANK_ONLY: "red",
  SYSTEM_ONLY: "red",
  DUPLICATE: "red",
};
export function StatusBadge({ status, label }: { status: string; label?: string }) {
  return <Badge tone={STATUS_TONE[status] ?? "gray"}>{label ?? status.replace(/_/g, " ").toLowerCase()}</Badge>;
}

export function ButtonLink({ href, children, variant = "primary" }: { href: string; children: ReactNode; variant?: "primary" | "secondary" }) {
  return (
    <Link
      href={href}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold transition",
        variant === "primary" ? "bg-brand-700 text-white shadow-sm shadow-brand-900/20 hover:bg-brand-800" : "border border-slate-300 bg-white text-slate-800 hover:border-slate-400 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100 dark:hover:bg-slate-800",
      )}
    >
      {children}
    </Link>
  );
}

export function Table({ head, children, empty }: { head: ReactNode[]; children: ReactNode; empty?: string }) {
  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <div className="-mx-5 overflow-x-auto sm:-mx-6">
      <table className={cn("w-full text-left text-sm", hasRows && "min-w-[640px]")}>
        <thead className="border-y border-slate-200 bg-slate-50/80 text-[11px] uppercase tracking-wider text-slate-500 dark:border-slate-800 dark:bg-slate-800/40 dark:text-slate-400">
          <tr>
            {head.map((h, i) => (
              <th key={i} className="px-5 py-2.5 font-semibold first:pl-5 sm:first:pl-6 sm:last:pr-6">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800 [&>tr:hover]:bg-slate-50/70 dark:[&>tr:hover]:bg-slate-800/30">
          {hasRows ? (
            children
          ) : (
            <tr>
              <td colSpan={head.length} className="px-5 py-10 text-center text-sm text-slate-400">
                {empty ?? "Belum ada data"}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
export function Td({ children, className }: { children?: ReactNode; className?: string }) {
  return <td className={cn("px-5 py-3 align-top first:pl-5 sm:first:pl-6 sm:last:pr-6", className)}>{children}</td>;
}

export function Stat({ label, value, hint }: { label: string; value: ReactNode; hint?: ReactNode }) {
  return (
    <div className="relative min-w-0 overflow-hidden rounded-2xl border border-slate-200/80 bg-white p-5 shadow-[0_1px_2px_rgb(15_23_42/0.04)] dark:border-slate-800 dark:bg-slate-900/70">
      <div className="absolute inset-x-0 top-0 h-0.5 bg-gradient-to-r from-brand-600 via-brand-400 to-transparent" />
      <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">{label}</div>
      <div className="tabular mt-2 break-words text-xl font-semibold tracking-tight text-slate-900 sm:text-2xl dark:text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{hint}</div>}
    </div>
  );
}

export function Alert({ tone = "blue", children }: { tone?: Tone; children: ReactNode }) {
  return <div className={cn("rounded-xl px-4 py-3 text-sm ring-1 ring-inset", TONES[tone])}>{children}</div>;
}

export function DL({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
      {items.map(([k, v]) => (
        <div key={k}>
          <dt className="text-xs text-slate-500 dark:text-slate-400">{k}</dt>
          <dd className="mt-0.5 font-medium text-slate-900 dark:text-slate-100">{v ?? "-"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Banner sapaan di beranda tiap peran. */
export function WelcomeBanner({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const today = new Date().toLocaleDateString("id-ID", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });
  return (
    <div className="relative isolate mb-8 overflow-hidden rounded-3xl bg-gradient-to-br from-navy-950 via-navy-900 to-brand-700 px-6 py-7 text-white shadow-lg shadow-brand-900/15 sm:px-8">
      <div className="bg-nav-grid absolute inset-0 -z-10 opacity-70 [mask-image:linear-gradient(to_left,black,transparent)]" />
      <div className="absolute -right-16 -top-20 -z-10 h-64 w-64 rounded-full bg-brand-500/30 blur-3xl" />
      <svg viewBox="0 0 24 24" className="animate-float absolute bottom-4 right-8 -z-10 hidden h-24 w-24 -rotate-12 text-white/10 sm:block" fill="currentColor" aria-hidden="true">
        <path d="M21.4 8.2c.5-.6.1-1.6-.7-1.5L14 7.6 9.6 3.2a.8.8 0 0 0-1.3.6l.9 4.5-4.4.6-1.6-1.6a.7.7 0 0 0-1.1.8l1.2 2.7-.9 2.9a.7.7 0 0 0 1.2.6L5.3 13l4.4.3-1.8 4.3a.8.8 0 0 0 1.2 1l5-4.2 6.4-1.2c.8-.2 1-1.2.4-1.7l-2-1.4z" />
      </svg>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="text-xs font-medium uppercase tracking-wider text-gold-300">{today}</div>
          <h1 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
          {subtitle && <p className="mt-1.5 max-w-2xl text-sm text-brand-100/90">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  );
}

/** Tombol terang untuk dipakai di atas latar gelap (banner). */
export function BannerLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="inline-flex items-center gap-2 rounded-xl bg-gold-400 px-4 py-2.5 text-sm font-semibold text-navy-950 shadow-md transition hover:-translate-y-0.5 hover:bg-gold-300">
      {children}
    </Link>
  );
}
