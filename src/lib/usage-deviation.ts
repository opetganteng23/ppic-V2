/**
 * Log aktual penggunaan alat: perhitungan selisih jam aktual vs jam booking.
 * Modul murni (tanpa database) supaya dipakai bersama oleh server, form di browser, dan test.
 *
 * Konvensi tanda (menit):
 *  - startDiffMin  = mulai aktual − mulai jadwal   (+ = mulai terlambat, − = mulai lebih awal)
 *  - endDiffMin    = selesai aktual − selesai jadwal (+ = molor / selesai lebih lama, − = selesai lebih cepat)
 *  - durationDiffMin = durasi aktual − durasi jadwal (+ = pemakaian LEBIH, − = pemakaian KURANG)
 * durationDiffMin adalah angka yang nanti bisa dipakai untuk dampak biaya; saat ini tagihan TIDAK diubah.
 */

export const USAGE_REASONS = ["TECHNICAL", "LATE_TRAINEE", "EXTENDED", "FINISHED_EARLY", "OTHER"] as const;
export type UsageReason = (typeof USAGE_REASONS)[number];

export const USAGE_REASON_LABEL: Record<UsageReason, string> = {
  TECHNICAL: "Kendala teknis",
  LATE_TRAINEE: "Peserta terlambat",
  EXTENDED: "Sesi diperpanjang",
  FINISHED_EARLY: "Selesai lebih cepat",
  OTHER: "Lainnya",
};

/** Ambang default (menit) sebelum alasan wajib diisi. Admin bisa mengubahnya di Pengaturan. */
export const DEFAULT_REASON_THRESHOLD_MIN = 15;

export type Deviation = { startDiffMin: number; endDiffMin: number; durationDiffMin: number };
type Range = { startAt: Date; endAt: Date };

const min = (ms: number) => Math.round(ms / 60_000);

export function computeDeviation(scheduled: Range, actual: Range): Deviation {
  return {
    startDiffMin: min(actual.startAt.getTime() - scheduled.startAt.getTime()),
    endDiffMin: min(actual.endAt.getTime() - scheduled.endAt.getTime()),
    durationDiffMin: min(actual.endAt.getTime() - actual.startAt.getTime() - (scheduled.endAt.getTime() - scheduled.startAt.getTime())),
  };
}

/** Selisih terbesar (absolut) dari mulai, selesai, atau durasi. */
export function maxDeviationMin(d: Deviation) {
  return Math.max(Math.abs(d.startDiffMin), Math.abs(d.endDiffMin), Math.abs(d.durationDiffMin));
}

/** Alasan wajib bila selisih mulai/selesai/durasi LEBIH DARI ambang (mis. > 15 menit). */
export function reasonRequired(d: Deviation, thresholdMin: number) {
  return maxDeviationMin(d) > thresholdMin;
}

export type DeviationKind = "OVER" | "UNDER" | "ON_SCHEDULE";
export const DEVIATION_KIND_LABEL: Record<DeviationKind, string> = { OVER: "Lebih", UNDER: "Kurang", ON_SCHEDULE: "Sesuai" };

/** Lebih/kurang menurut durasi pemakaian (yang relevan untuk biaya). */
export function deviationKind(d: Deviation): DeviationKind {
  return d.durationDiffMin > 0 ? "OVER" : d.durationDiffMin < 0 ? "UNDER" : "ON_SCHEDULE";
}

/**
 * Bagian waktu aktual yang berada DI LUAR jadwal (mulai lebih awal / selesai molor).
 * Hanya bagian ini yang bisa menabrak slot lain di unit yang sama.
 */
export function extensionWindows(scheduled: Range, actual: Range): Range[] {
  const out: Range[] = [];
  if (actual.startAt < scheduled.startAt) out.push({ startAt: actual.startAt, endAt: actual.endAt < scheduled.startAt ? actual.endAt : scheduled.startAt });
  if (actual.endAt > scheduled.endAt) out.push({ startAt: actual.startAt > scheduled.endAt ? actual.startAt : scheduled.endAt, endAt: actual.endAt });
  return out;
}

export function overlaps(a: Range, b: Range) {
  return a.startAt < b.endAt && b.startAt < a.endAt;
}

/** "+25 mnt", "−10 mnt", "0", "+1 j 5 mnt". */
export function fmtDiff(minutes: number) {
  if (!minutes) return "0";
  const sign = minutes > 0 ? "+" : "−";
  const a = Math.abs(minutes);
  const h = Math.floor(a / 60);
  const m = a % 60;
  return `${sign}${h ? `${h} j${m ? ` ${m} mnt` : ""}` : `${m} mnt`}`;
}

/** Validasi alasan & catatan. Mengembalikan pesan galat atau null. */
export function checkReason(d: Deviation, thresholdMin: number, reason: UsageReason | null | undefined, note: string | null | undefined): string | null {
  if (!reasonRequired(d, thresholdMin)) return null;
  if (!reason) return `Selisih ${maxDeviationMin(d)} menit melebihi ambang ${thresholdMin} menit: pilih alasan.`;
  if (reason === "OTHER" && (note ?? "").trim().length < 3) return "Alasan \"Lainnya\": tuliskan catatan singkat.";
  return null;
}
