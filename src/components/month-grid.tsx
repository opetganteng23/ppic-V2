import Link from "next/link";
import { addDays, dayLabel, mondayOf } from "./ops/time";

/** Kisi per tanggal untuk tampilan bulanan & rentang. Dipakai Jadwal (server) dan Kalender 142 (client). */
export type DayEntry = { date: string; label: string; tone: string };

export const MAX_RANGE_DAYS = 62;
export const dayKeyOrNull = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
export const monthStart = (key: string) => `${key.slice(0, 7)}-01`;
export const addMonths = (key: string, n: number) => {
  const [y, m] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 10);
};
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000) + 1;
/** Tanggal pertama & jumlah hari yang ditampilkan untuk sebuah bulan (selalu minggu penuh). */
export function monthSpan(key: string) {
  const first = monthStart(key);
  const from = mondayOf(first);
  const days = Math.ceil(daysBetween(from, addDays(addMonths(first, 1), -1)) / 7) * 7;
  return { from, days };
}
export const monthLabel = (key: string) => dayLabel(monthStart(key), { month: "long", year: "numeric" });

export function MonthGrid({ from, days, entries, today, inside, dayHref, onDay }: {
  from: string;
  days: number;
  entries: DayEntry[];
  today: string;
  /** tanggal di luar bulan/rentang diredupkan */
  inside: (date: string) => boolean;
  dayHref?: (date: string) => string;
  onDay?: (date: string) => void;
}) {
  const start = mondayOf(from);
  const total = Math.ceil((daysBetween(start, addDays(from, days - 1))) / 7) * 7;
  const dates = Array.from({ length: total }, (_, i) => addDays(start, i));
  return (
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white">
      <div className="grid min-w-[720px] grid-cols-7">
        {["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"].map((d) => (
          <div key={d} className="border-b border-slate-200 bg-slate-50 px-2 py-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{d}</div>
        ))}
        {dates.map((d) => {
          const list = entries.filter((e) => e.date === d);
          const dim = !inside(d);
          const body = (
            <>
              <span className={`inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-xs font-semibold ${d === today ? "bg-brand-600 text-white" : dim ? "text-slate-300" : "text-slate-700"}`}>{Number(d.slice(8))}</span>
              {!dim && (
                <span className="mt-1 block space-y-1">
                  {list.slice(0, 3).map((e, i) => <span key={i} className={`block truncate rounded border px-1.5 py-0.5 text-[11px] ${e.tone}`}>{e.label}</span>)}
                  {list.length > 3 && <span className="block text-[11px] font-medium text-brand-700">+{list.length - 3} lainnya</span>}
                </span>
              )}
            </>
          );
          const cls = `block min-h-28 border-b border-r border-slate-100 p-1.5 text-left align-top ${dim ? "bg-slate-50/60" : "hover:bg-brand-50/40"}`;
          return dayHref ? (
            <Link key={d} href={dayHref(d)} className={cls} title={`${dayLabel(d)}: ${list.length} agenda`}>{body}</Link>
          ) : (
            <button key={d} type="button" onClick={() => onDay?.(d)} className={`${cls} flex flex-col items-stretch justify-start`} title={`${dayLabel(d)}: ${list.length} agenda`}>{body}</button>
          );
        })}
      </div>
    </div>
  );
}
