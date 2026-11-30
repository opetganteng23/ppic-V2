/** Grafik batang horizontal sederhana (CSS) untuk laporan operasional. */
export function BarList({ rows, unit }: { rows: { label: string; value: number; tone?: string }[]; unit: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (!rows.some((r) => r.value)) return <p className="text-sm text-slate-500">Belum ada data pada periode ini.</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[minmax(0,9rem)_1fr_auto] items-center gap-3 text-sm">
          <span className="truncate text-slate-600" title={r.label}>{r.label}</span>
          <span className="h-3 overflow-hidden rounded-full bg-slate-100"><span className={`block h-full rounded-full ${r.tone ?? "bg-brand-600"}`} style={{ width: `${(r.value / max) * 100}%` }} /></span>
          <span className="w-20 text-right tabular-nums text-slate-700">{r.value.toLocaleString("id-ID", { maximumFractionDigits: 1 })} {unit}</span>
        </li>
      ))}
    </ul>
  );
}
