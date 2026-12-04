import Link from "next/link";
import type { ReactNode } from "react";

export const PAGE_SIZES = [10, 30, 50];

export function pageParams(sp: Record<string, string | string[] | undefined>) {
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string).trim() : "");
  const size = PAGE_SIZES.includes(Number(str("size"))) ? Number(str("size")) : 30;
  const page = Math.max(1, Math.floor(Number(str("page"))) || 1);
  return { str, size, page };
}

/** Tabel berbingkai: digeser ke samping/bawah di dalam kotak, judul kolom tetap terlihat. */
export function ScrollTable({ head, empty, children }: { head: string[]; empty: boolean; children: ReactNode }) {
  return (
    <div className="max-h-[max(24rem,calc(100vh-19rem))] overflow-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[860px] text-left text-sm">
        <thead className="sticky top-0 z-10 bg-slate-100 text-[11px] uppercase tracking-wider text-slate-500">
          <tr>{head.map((h) => <th key={h} className="whitespace-nowrap px-4 py-2.5 font-semibold">{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 [&_td]:px-4 [&_td]:py-2.5 [&_td]:align-top [&>tr:hover]:bg-slate-50">
          {empty ? <tr><td colSpan={head.length} className="py-10 text-center text-slate-400">Tidak ada data</td></tr> : children}
        </tbody>
      </table>
    </div>
  );
}

export function Pager({ base, params, page, size, total }: { base: string; params: Record<string, string>; page: number; size: number; total: number }) {
  const pages = Math.max(1, Math.ceil(total / size));
  const href = (p: number, s = size) => `${base}?${new URLSearchParams({ ...Object.fromEntries(Object.entries(params).filter(([, v]) => v)), size: String(s), page: String(p) })}`;
  const nums = [...new Set([1, page - 1, page, page + 1, pages])].filter((n) => n >= 1 && n <= pages).sort((a, b) => a - b);
  const btn = "min-w-9 rounded-lg border px-2.5 py-1.5 text-center";
  const off = "border-slate-200 text-slate-300";
  const on = "border-slate-200 bg-white text-slate-700 hover:border-brand-300";
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-3 text-sm text-slate-600">
      <div className="flex items-center gap-2">
        <span>Tampilkan</span>
        {PAGE_SIZES.map((s) => <Link key={s} href={href(1, s)} className={`${btn} ${s === size ? "border-brand-700 bg-brand-700 text-white" : on}`}>{s}</Link>)}
        <span>per halaman</span>
      </div>
      <span>{total === 0 ? 0 : (page - 1) * size + 1}–{Math.min(page * size, total)} dari {total}</span>
      <nav className="flex items-center gap-1" aria-label="Halaman">
        {page > 1 ? <Link href={href(page - 1)} className={`${btn} ${on}`}>‹</Link> : <span className={`${btn} ${off}`}>‹</span>}
        {nums.map((n, i) => (
          <span key={n} className="flex items-center gap-1">
            {i > 0 && n - nums[i - 1] > 1 && <span>…</span>}
            <Link href={href(n)} aria-current={n === page ? "page" : undefined} className={`${btn} ${n === page ? "border-brand-700 bg-brand-700 text-white" : on}`}>{n}</Link>
          </span>
        ))}
        {page < pages ? <Link href={href(page + 1)} className={`${btn} ${on}`}>›</Link> : <span className={`${btn} ${off}`}>›</span>}
      </nav>
    </div>
  );
}
