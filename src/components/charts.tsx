import type { ReactNode } from "react";

/**
 * Chart ringan tanpa library (SVG/HTML, server component). Warna kategorikal mengikuti urutan tetap
 * (biru, oranye, aqua, kuning) yang sudah divalidasi aman buta warna; teks memakai warna teks biasa.
 * Hover: tooltip native per batang/titik; setiap chart punya tabel di sebelahnya sebagai tampilan data.
 */
export const SERIES = [
  "fill-[#257de0] bg-[#257de0] dark:fill-[#338ced] dark:bg-[#338ced] stroke-[#257de0] dark:stroke-[#338ced]",
  "fill-[#f47230] bg-[#f47230] dark:fill-[#e76624] dark:bg-[#e76624] stroke-[#f47230] dark:stroke-[#e76624]",
  "fill-[#00b894] bg-[#00b894] dark:fill-[#00a888] dark:bg-[#00a888] stroke-[#00b894] dark:stroke-[#00a888]",
  "fill-[#f2a600] bg-[#f2a600] dark:fill-[#d28e05] dark:bg-[#d28e05] stroke-[#f2a600] dark:stroke-[#d28e05]",
] as const;

export function compactIdr(n: number) {
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toLocaleString("id-ID", { maximumFractionDigits: 1 })} M`;
  if (a >= 1e6) return `${(n / 1e6).toLocaleString("id-ID", { maximumFractionDigits: 1 })} jt`;
  if (a >= 1e3) return `${(n / 1e3).toLocaleString("id-ID", { maximumFractionDigits: 0 })} rb`;
  return n.toLocaleString("id-ID");
}

export function Legend({ items }: { items: { label: string; slot: number }[] }) {
  return (
    <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className={`inline-block h-2.5 w-2.5 rounded-sm ${SERIES[i.slot % SERIES.length]}`} />
          {i.label}
        </span>
      ))}
    </div>
  );
}

/** Batang horizontal satu seri: label kiri, batang, nilai kanan (label selalu terlihat). */
export function HBar({ rows, slot = 0, empty = "Belum ada data" }: { rows: { label: ReactNode; value: number; display: string; hint?: string }[]; slot?: number; empty?: string }) {
  if (!rows.length || rows.every((r) => !r.value)) return <p className="text-sm text-slate-500">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r, i) => (
        <li key={i} className="group grid grid-cols-[minmax(90px,38%)_1fr_auto] items-center gap-3 text-sm" title={r.hint ?? `${typeof r.label === "string" ? r.label : ""}: ${r.display}`}>
          <span className="truncate text-slate-700 dark:text-slate-300">{r.label}</span>
          <span className="h-3 rounded-r bg-slate-100 dark:bg-slate-800">
            <span className={`block h-3 rounded-r transition-opacity group-hover:opacity-80 ${SERIES[slot]}`} style={{ width: `${max ? Math.max(1.5, (r.value / max) * 100) : 0}%` }} />
          </span>
          <span className="tabular-nums text-slate-900 dark:text-slate-100">{r.display}</span>
        </li>
      ))}
    </ul>
  );
}

/** Satu batang 100% bertumpuk untuk komposisi (mis. per jenis pelanggan), dengan legenda + persentase. */
export function ShareBar({ parts }: { parts: { label: string; value: number }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0);
  if (!total) return <p className="text-sm text-slate-500">Belum ada data</p>;
  const shown = parts.filter((p) => p.value > 0);
  return (
    <div>
      <div className="flex h-5 gap-[2px] overflow-hidden rounded">
        {shown.map((p, i) => (
          <div key={p.label} className={`${SERIES[i % SERIES.length]} first:rounded-l last:rounded-r hover:opacity-80`} style={{ width: `${(p.value / total) * 100}%` }} title={`${p.label}: ${((p.value / total) * 100).toFixed(1)}%`} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-400">
        {shown.map((p, i) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className={`inline-block h-2.5 w-2.5 rounded-sm ${SERIES[i % SERIES.length]}`} />
            {p.label} <b className="font-semibold text-slate-900 dark:text-slate-100">{((p.value / total) * 100).toFixed(1)}%</b>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * Tren kolom (satu sumbu y, satuan sama). Satu seri = kolom; dua seri = kolom berdampingan.
 * Tooltip per kelompok menampilkan semua seri sekaligus.
 */
export function TrendColumns({ points, series, format = compactIdr }: { points: { label: string; values: number[] }[]; series: string[]; format?: (n: number) => string }) {
  if (!points.length) return <p className="text-sm text-slate-500">Belum ada data</p>;
  const W = 720;
  const H = 220;
  const pad = { l: 52, r: 8, t: 8, b: 28 };
  const max = Math.max(1, ...points.flatMap((p) => p.values));
  const nice = niceMax(max);
  const iw = W - pad.l - pad.r;
  const ih = H - pad.t - pad.b;
  const gw = iw / points.length;
  const bw = Math.max(2, Math.min(28, (gw - 4) / series.length - 2));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => t * nice);
  const every = Math.ceil(points.length / 12);
  return (
    <div>
      {series.length > 1 && <Legend items={series.map((s, i) => ({ label: s, slot: i }))} />}
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Tren ${series.join(" dan ")}`}>
        {ticks.map((t) => {
          const y = pad.t + ih - (t / nice) * ih;
          return (
            <g key={t}>
              <line x1={pad.l} x2={W - pad.r} y1={y} y2={y} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth={1} />
              <text x={pad.l - 6} y={y + 3} textAnchor="end" className="fill-slate-500 text-[11px]">{format(t)}</text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const gx = pad.l + i * gw;
          const total = series.length * (bw + 2) - 2;
          return (
            <g key={p.label} className="group">
              <rect x={gx} y={pad.t} width={gw} height={ih} className="fill-transparent group-hover:fill-slate-100 dark:group-hover:fill-slate-800/60" />
              {p.values.map((v, s) => {
                const h = (v / nice) * ih;
                const x = gx + (gw - total) / 2 + s * (bw + 2);
                return <path key={s} d={roundTop(x, pad.t + ih - h, bw, h)} className={SERIES[s]} />;
              })}
              {i % every === 0 && <text x={gx + gw / 2} y={H - 10} textAnchor="middle" className="fill-slate-500 text-[11px]">{p.label}</text>}
              <title>{`${p.label}\n${series.map((s, k) => `${s}: ${format(p.values[k])}`).join("\n")}`}</title>
            </g>
          );
        })}
        <line x1={pad.l} x2={W - pad.r} y1={pad.t + ih} y2={pad.t + ih} className="stroke-slate-400 dark:stroke-slate-600" strokeWidth={1} />
      </svg>
    </div>
  );
}

function niceMax(v: number) {
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}

/** Kolom dengan ujung atas membulat 4px (pangkal di garis dasar tetap rata). */
function roundTop(x: number, y: number, w: number, h: number) {
  if (h <= 0) return "";
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h} V${y + r} Q${x},${y} ${x + r},${y} H${x + w - r} Q${x + w},${y} ${x + w},${y + r} V${y + h} Z`;
}

/** Bar progres sederhana (utilisasi, kuota). Warna status hanya untuk "lebih dari kapasitas". */
export function Meter({ pct, label }: { pct: number; label?: string }) {
  return (
    <div className="flex items-center gap-2" title={label ?? `${pct.toFixed(1)}%`}>
      <div className="h-2 w-full rounded bg-slate-100 dark:bg-slate-800">
        <div className={`h-2 rounded ${pct > 100 ? "bg-red-600" : SERIES[0]}`} style={{ width: `${Math.min(100, Math.max(0, pct))}%` }} />
      </div>
      <span className="w-14 text-right text-xs tabular-nums">{pct.toFixed(0)}%</span>
    </div>
  );
}
