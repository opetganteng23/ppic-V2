/** Utilitas waktu WIB untuk kalender operasional (berjalan di browser, tanpa dependensi). */
export const DAY_MS = 86_400_000;
const WIB_MS = 7 * 3_600_000;

/** Jam tampilan kalender (sama dengan jam operasional dry lease). */
export const START_MIN = 6 * 60;
export const END_MIN = 22 * 60;

export const SESSIONS = [
  { key: "MORNING", label: "Sesi pagi", short: "Pagi", start: 7 * 60 + 30, end: 11 * 60 + 30 },
  { key: "AFTERNOON", label: "Sesi siang", short: "Siang", start: 11 * 60 + 45, end: 15 * 60 + 45 },
] as const;
export type SessionKey = (typeof SESSIONS)[number]["key"];

export function todayKey() {
  return new Date(Date.now() + WIB_MS).toISOString().slice(0, 10);
}
export function keyOf(iso: string | number | Date) {
  return new Date(new Date(iso).getTime() + WIB_MS).toISOString().slice(0, 10);
}
/** Menit sejak tengah malam WIB. */
export function minOf(iso: string | number | Date) {
  const t = new Date(iso).getTime() + WIB_MS;
  return Math.round(((t % DAY_MS) + DAY_MS) % DAY_MS / 60_000);
}
export function addDays(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
/** Senin pada minggu tanggal ini. */
export function mondayOf(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDays(key, -dow);
}
export function dowOf(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}
export function hmOf(min: number) {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}
export function parseHm(hm: string) {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}
/** "2026-12-07" + 450 menit → ISO UTC. */
export function isoAt(key: string, min: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + min * 60_000 - WIB_MS).toISOString();
}
export function dayLabel(key: string, opts: Intl.DateTimeFormatOptions = { weekday: "long", day: "numeric", month: "long", year: "numeric" }) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("id-ID", { ...opts, timeZone: "UTC" });
}
export function rangeLabel(startIso: string, endIso: string) {
  const k = keyOf(startIso);
  const ek = keyOf(endIso);
  return `${dayLabel(k, { weekday: "short", day: "numeric", month: "short" })} ${hmOf(minOf(startIso))}–${ek !== k ? dayLabel(ek, { day: "numeric", month: "short" }) + " " : ""}${hmOf(minOf(endIso))}`;
}
export function snap(min: number, step: number) {
  return Math.round(min / step) * step;
}
export function clamp(v: number, a: number, b: number) {
  return Math.min(b, Math.max(a, v));
}
export function sessionAt(min: number) {
  return SESSIONS.find((s) => min >= s.start && min < s.end) ?? null;
}
export function durationLabel(ms: number) {
  const m = Math.round(ms / 60_000);
  const h = Math.floor(m / 60);
  return `${h ? `${h} jam` : ""}${m % 60 ? ` ${m % 60} mnt` : ""}`.trim() || "0 mnt";
}
