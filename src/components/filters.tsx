import Link from "next/link";
import { AutoSubmit } from "./auto-submit";
import { addDaysKey, wibToDate } from "@/lib/time";
export { PAGE_SIZES, pageParams, Pager, ScrollTable } from "./log-gate/table";

export type Field =
  | { type: "search"; name: string; label: string; value: string; placeholder?: string }
  | { type: "select"; name: string; label: string; value: string; all: string; options: [string, string][] }
  | { type: "date"; name: string; label: string; value: string };

/** Nilai dari URL hanya dipakai bila ada di daftar pilihan. */
export const oneOf = <T extends string>(v: string, allowed: readonly T[]) => (allowed.includes(v as T) ? (v as T) : undefined);
export const dayKey = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : "");
/** Rentang tanggal WIB untuk Prisma; undefined bila keduanya kosong. */
export const dateRange = (from: string, to: string) =>
  from || to ? { ...(from ? { gte: wibToDate(from, "00:00") } : {}), ...(to ? { lt: wibToDate(addDaysKey(to, 1), "00:00") } : {}) } : undefined;

const input = "h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900";

function Control({ f }: { f: Field }) {
  return (
    <label className="grid min-w-0 gap-1 text-xs font-medium text-slate-500">
      {f.label}
      {f.type === "select" ? (
        <select name={f.name} defaultValue={f.value} className={input}>
          <option value="">{f.all}</option>
          {f.options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      ) : (
        <input type={f.type} name={f.name} defaultValue={f.value} placeholder={f.type === "search" ? f.placeholder : undefined} className={input} />
      )}
    </label>
  );
}

/** Satu baris ringkas: pencarian + 2 pilihan utama. Filter lain disembunyikan sampai dibuka. */
export function FilterBar({ base, fields, size }: { base: string; fields: Field[]; size: number }) {
  const search = fields.filter((f) => f.type === "search");
  const rest = fields.filter((f) => f.type !== "search");
  const main = rest.slice(0, 2);
  const more = rest.slice(2);
  const active = fields.filter((f) => f.value).length;
  const moreActive = more.filter((f) => f.value).length;
  return (
    // key: bila filter di URL berubah (mis. Reset), isian dibuat ulang
    <form key={fields.map((f) => f.value).join("|")} action={base} className="mb-4">
      <AutoSubmit />
      <input type="hidden" name="size" value={size} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-[2]">{search.map((f) => <Control key={f.name} f={f} />)}</div>
        {main.map((f) => <div key={f.name} className="min-w-40 flex-1"><Control f={f} /></div>)}
        <button className="h-10 rounded-lg bg-slate-800 px-4 text-sm font-semibold text-white">Cari</button>
        {active > 0 && <Link href={base} className="py-2.5 text-sm text-brand-700 hover:underline">Reset</Link>}
      </div>
      {more.length > 0 && (
        <details className="mt-2" open={moreActive > 0}>
          <summary className="inline-block cursor-pointer text-sm font-medium text-brand-700">Filter lainnya{moreActive > 0 ? ` (${moreActive} aktif)` : ""}</summary>
          <div className="mt-3 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
            {more.map((f) => <Control key={f.name} f={f} />)}
          </div>
        </details>
      )}
    </form>
  );
}
