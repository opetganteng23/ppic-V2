/**
 * Pencari jendela waktu dengan DURASI TETAP (murni, tanpa database) untuk asisten jadwal
 * dan relokasi maintenance. Dipakai untuk booking dry lease (per jam) dan booking dengan
 * jam khusus: durasi & jenis layanan tidak boleh berubah karena harga dihitung dari situ.
 */
export type Range = { startAt: Date; endAt: Date };

/** Gabungkan rentang yang bersinggungan/berimpit menjadi rentang kontinu. */
export function mergeRanges(list: Range[]): Range[] {
  const sorted = [...list].sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  const out: Range[] = [];
  for (const r of sorted) {
    const last = out[out.length - 1];
    if (last && r.startAt.getTime() <= last.endAt.getTime()) {
      if (r.endAt > last.endAt) last.endAt = r.endAt;
    } else out.push({ startAt: new Date(r.startAt), endAt: new Date(r.endAt) });
  }
  return out;
}

/** Bagian dari `allowed` yang tidak tertutup `busy`. */
export function freeIntervals(allowed: Range[], busy: Range[]): Range[] {
  const blocks = mergeRanges(busy);
  const out: Range[] = [];
  for (const a of mergeRanges(allowed)) {
    let cur = a.startAt.getTime();
    for (const x of blocks) {
      if (x.endAt.getTime() <= cur || x.startAt.getTime() >= a.endAt.getTime()) continue;
      if (x.startAt.getTime() > cur) out.push({ startAt: new Date(cur), endAt: x.startAt });
      cur = Math.max(cur, x.endAt.getTime());
    }
    if (cur < a.endAt.getTime()) out.push({ startAt: new Date(cur), endAt: a.endAt });
  }
  return out;
}

const DAY = 86_400_000;
const WIB = 7 * 3_600_000;
/** Menit sejak 00:00 WIB. */
const wibMinutes = (d: Date) => Math.floor(((d.getTime() + WIB) % DAY) / 60_000);

/**
 * Kandidat jendela berdurasi `durationMs` di dalam rentang bebas, diurutkan dari yang
 * paling dekat dengan jadwal asal. Per rentang bebas dicoba: jam yang sama dengan jadwal
 * asal (bila muat), awal rentang, dan akhir rentang. Mulai dibulatkan ke `stepMin` menit.
 */
export function windowCandidates(opts: {
  free: Range[];
  durationMs: number;
  original: Range;
  notBefore: Date;
  stepMin?: number;
  limit?: number;
}): Range[] {
  const step = (opts.stepMin ?? 15) * 60_000;
  const dur = opts.durationMs;
  const origMin = wibMinutes(opts.original.startAt);
  const seen = new Set<number>();
  const cands: Range[] = [];
  const push = (start: number) => {
    const s = Math.ceil(start / step) * step;
    if (seen.has(s)) return;
    seen.add(s);
    cands.push({ startAt: new Date(s), endAt: new Date(s + dur) });
  };
  for (const f of opts.free) {
    const lo = Math.max(f.startAt.getTime(), opts.notBefore.getTime());
    const hi = f.endAt.getTime();
    if (hi - lo < dur) continue;
    // Jam yang sama dengan jadwal asal pada setiap hari dalam rentang ini.
    const firstDay = Math.floor((lo + WIB) / DAY) * DAY - WIB;
    for (let day = firstDay; day < hi; day += DAY) {
      const s = day + origMin * 60_000;
      if (s >= lo && s + dur <= hi) push(s);
    }
    push(lo);
    const lastStart = Math.floor((hi - dur) / step) * step;
    if (lastStart >= lo) push(lastStart);
  }
  return cands
    .filter((c) => c.startAt.getTime() >= opts.notBefore.getTime() && freeContains(opts.free, c))
    .filter((c) => !(c.startAt.getTime() === opts.original.startAt.getTime() && c.endAt.getTime() === opts.original.endAt.getTime()))
    .sort((a, b) => Math.abs(a.startAt.getTime() - opts.original.startAt.getTime()) - Math.abs(b.startAt.getTime() - opts.original.startAt.getTime()) || a.startAt.getTime() - b.startAt.getTime())
    .slice(0, opts.limit ?? 40);
}

function freeContains(free: Range[], r: Range) {
  return free.some((f) => f.startAt <= r.startAt && f.endAt >= r.endAt);
}
