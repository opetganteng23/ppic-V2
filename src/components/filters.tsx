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

export function FilterBar({ base, fields, size }: { base: string; fields: Field[]; size: number }) {
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-900";
  const active = fields.filter((f) => f.value).length;
  return (
    // key: bila filter di URL berubah (mis. Reset), isian dibuat ulang
    <form key={fields.map((f) => f.value).join("|")} action={base} className="mb-4 flex flex-wrap items-end gap-3">
      <AutoSubmit />
      <input type="hidden" name="size" value={size} />
      {fields.map((f) => (
        <label key={f.name} className="grid gap-1 text-xs font-medium text-slate-500">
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
      ))}
      <button className="rounded-lg bg-slate-800 px-4 py-1.5 text-sm font-semibold text-white">Cari</button>
      {active > 0 && <Link href={base} className="py-1.5 text-sm text-brand-700 hover:underline">Reset ({active})</Link>}
    </form>
  );
}
