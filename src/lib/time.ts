import { TZDate } from "@date-fns/tz";
import { addDays, format } from "date-fns";
import { id as localeId } from "date-fns/locale";

/** Zona waktu acuan sistem. */
export const TZ = "Asia/Jakarta";

export type WetSession = "MORNING" | "AFTERNOON" | "FULL_DAY";

export const WET_SESSIONS: Record<WetSession, { label: string; start: string; end: string }> = {
  MORNING: { label: "Sesi Pagi (07:30–11:30)", start: "07:30", end: "11:30" },
  AFTERNOON: { label: "Sesi Siang (11:45–15:45)", start: "11:45", end: "15:45" },
  FULL_DAY: { label: "Satu Hari (07:30–15:45)", start: "07:30", end: "15:45" },
};

/** "2027-01-10" + "07:30" (WIB) → Date (UTC instant). */
export function wibToDate(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  const [hh, mm] = timeStr.split(":").map(Number);
  return new Date(new TZDate(y, m - 1, d, hh, mm, 0, TZ).getTime());
}

export function sessionRange(dateStr: string, session: WetSession) {
  const s = WET_SESSIONS[session];
  return { startAt: wibToDate(dateStr, s.start), endAt: wibToDate(dateStr, s.end) };
}

/** Date → objek waktu WIB untuk diformat. */
export function inWib(d: Date) {
  return new TZDate(d.getTime(), TZ);
}

export function fmtDate(d: Date | null | undefined) {
  return d ? format(inWib(d), "EEEE, d MMM yyyy", { locale: localeId }) : "-";
}
export function fmtShortDate(d: Date | null | undefined) {
  return d ? format(inWib(d), "d MMM yyyy", { locale: localeId }) : "-";
}
export function fmtTime(d: Date) {
  return format(inWib(d), "HH:mm");
}
export function fmtDateTime(d: Date | null | undefined) {
  return d ? format(inWib(d), "d MMM yyyy HH:mm", { locale: localeId }) + " WIB" : "-";
}
export function fmtRange(start: Date, end: Date) {
  return `${fmtDate(start)}, ${fmtTime(start)}–${fmtTime(end)} WIB`;
}
/** Tanggal kalender WIB "yyyy-MM-dd". */
export function wibDateKey(d: Date) {
  return format(inWib(d), "yyyy-MM-dd");
}
export function todayWib() {
  return wibDateKey(new Date());
}
export function addDaysKey(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  return format(addDays(new Date(Date.UTC(y, m - 1, d)), n), "yyyy-MM-dd");
}
/** Selisih hari kalender WIB (b - a). */
export function dayDiff(aKey: string, bKey: string) {
  const toUtc = (k: string) => {
    const [y, m, d] = k.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(bKey) - toUtc(aKey)) / 86_400_000);
}
export function hoursBetween(start: Date, end: Date) {
  return (end.getTime() - start.getTime()) / 3_600_000;
}

export function fmtIdr(n: number | null | undefined) {
  if (n == null) return "-";
  return new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
}

/** Tebak sesi WET dari rentang waktu (untuk waitlist / reschedule). */
export function sessionOf(start: Date, end: Date): WetSession | null {
  const s = format(inWib(start), "HH:mm");
  const e = format(inWib(end), "HH:mm");
  for (const [k, v] of Object.entries(WET_SESSIONS)) if (v.start === s && v.end === e) return k as WetSession;
  return null;
}

/** Waktu relatif terhadap sekarang (ms). Dipakai di server component agar render tetap "murni" menurut lint. */
export function fromNow(ms: number) {
  return new Date(Date.now() + ms);
}
export function msSince(d: Date | string | number) {
  return Date.now() - new Date(d).getTime();
}

/** Rentang aktual di perangkat (jam aktual bila sudah diisi, selain itu jam jadwal). */
export function actualRange(b: { startAt: Date; endAt: Date; actualStartAt?: Date | null; actualEndAt?: Date | null }) {
  return { startAt: b.actualStartAt ?? b.startAt, endAt: b.actualEndAt ?? b.endAt };
}
/** Jam terpakai berdasarkan jam aktual (dipakai laporan jam simulator & flight hours). */
export function actualHours(b: { startAt: Date; endAt: Date; actualStartAt?: Date | null; actualEndAt?: Date | null }) {
  const r = actualRange(b);
  return Math.max(0, hoursBetween(r.startAt, r.endAt));
}
