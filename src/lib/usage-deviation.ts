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

// ───────────── Dampak ke sesi lain (OPET 2026-12-19) ─────────────
// Jadwal booking tetap komitmen; aktual hanya catatan. Sesi lain tidak pernah diubah otomatis:
// 142 memilih tindak lanjut (geser / potong / catat lembur, atau buka sisa dry).

/** Sisa minimal (menit) yang boleh dibuka lagi sebagai slot dry: 1 jam penuh. */
export const MIN_REMAINDER_MIN = 60;
const SLOT_MS = 30 * 60_000;

/** Bulatkan ke atas ke kelipatan 30 menit (batas WIB sama dengan UTC karena selisihnya jam penuh). */
export function ceilToSlot(d: Date) {
  return new Date(Math.ceil(d.getTime() / SLOT_MS) * SLOT_MS);
}

export type RemainderPlan =
  | { eligible: true; releaseFrom: Date; releaseTo: Date; minutes: number }
  | { eligible: false; reason: string; minutes: number };

/**
 * Sisa jam bila sesi selesai lebih cepat. Hanya DRY (per jam) yang bisa dibuka lagi, mulai kelipatan
 * 30 menit berikutnya setelah selesai aktual (dan setelah "sekarang", karena jam lewat tidak bisa dijual),
 * dengan sisa minimal 1 jam penuh. WET (per sesi) hanya dicatat. Tagihan tidak berubah.
 */
export function remainderPlan(leaseType: "WET" | "DRY" | null, scheduled: Range, actual: Range, now = new Date()): RemainderPlan {
  const left = min(scheduled.endAt.getTime() - actual.endAt.getTime());
  if (left <= 0) return { eligible: false, reason: "Sesi tidak selesai lebih cepat.", minutes: 0 };
  if (leaseType !== "DRY") return { eligible: false, reason: "Sisa sesi wet lease / tamu hanya dicatat, tidak dijual ulang.", minutes: left };
  const from = ceilToSlot(new Date(Math.max(actual.endAt.getTime(), now.getTime())));
  const minutes = min(scheduled.endAt.getTime() - from.getTime());
  if (minutes < MIN_REMAINDER_MIN) {
    return { eligible: false, reason: `Sisa yang masih bisa dipakai ${Math.max(0, minutes)} menit (minimal ${MIN_REMAINDER_MIN} menit penuh untuk dibuka lagi).`, minutes: left };
  }
  return { eligible: true, releaseFrom: from, releaseTo: scheduled.endAt, minutes };
}

/** Menit tumpang tindih dua rentang (0 bila tidak). */
export function overlapMin(a: Range, b: Range) {
  return Math.max(0, min(Math.min(a.endAt.getTime(), b.endAt.getTime()) - Math.max(a.startAt.getTime(), b.startAt.getTime())));
}

export type NextSessionPlan = {
  /** Geser: durasi tetap, mulai tepat saat sesi sebelumnya selesai aktual. */
  shift: { startAt: Date; endAt: Date; minutes: number } | null;
  /** Potong: selesai tetap, mulai tepat saat sesi sebelumnya selesai aktual. */
  trim: { startAt: Date; endAt: Date; minutes: number } | null;
};

/** Rencana geser/potong sesi berikutnya yang tertabrak sesi molor (yang selesai aktual di `actualEnd`). */
export function nextSessionPlan(actualEnd: Date, next: Range): NextSessionPlan {
  const delta = actualEnd.getTime() - next.startAt.getTime();
  if (delta <= 0) return { shift: null, trim: null };
  return {
    shift: { startAt: actualEnd, endAt: new Date(next.endAt.getTime() + delta), minutes: min(delta) },
    trim: actualEnd < next.endAt ? { startAt: actualEnd, endAt: next.endAt, minutes: min(delta) } : null,
  };
}

export const IMPACT_ACTION_LABEL = {
  SHIFT_NEXT: "Sesi berikutnya digeser",
  TRIM_NEXT: "Awal sesi berikutnya dipotong",
  OVERTIME: "Dicatat lembur (jadwal tidak diubah)",
  RELEASE_REMAINDER: "Sisa jam dibuka lagi",
} as const;
export type ImpactAction = keyof typeof IMPACT_ACTION_LABEL;
