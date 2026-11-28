import "server-only";
import { prisma } from "./prisma";
import { sessionOf } from "./time";

/** Tanggal "palsu" UTC yang komponennya = jam dinding WIB (WIB tidak punya DST). */
export const wib = (d: Date) => new Date(d.getTime() + 7 * 3600_000);

/**
 * Satu sumber kebenaran ketersediaan instruktur, dipakai penugasan otomatis, asisten jadwal,
 * dan dropdown admin. Instruktur dianggap bisa mengajar bila:
 *  - aktif, memenuhi kualifikasi pesawat (InstructorSetting.categories, kosong = semua),
 *  - rentang jatuh di hari & sesi kerjanya (tanpa pengaturan = semua hari/sesi),
 *  - tidak ada penugasan/cuti yang bentrok, dan belum melewati batas sesi per minggu.
 */
export type InstructorStatus = { id: string; name: string; ok: boolean; reason: string | null; weekLoad: number };

const DAY = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];

export function weekBounds(d: Date) {
  // Minggu kerja Senin–Minggu (WIB).
  const w = wib(d);
  const dow = (w.getUTCDay() + 6) % 7;
  const startWib = Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() - dow);
  const start = new Date(startWib - 7 * 3600_000);
  return { start, end: new Date(start.getTime() + 7 * 86_400_000) };
}

type Ctx = Awaited<ReturnType<typeof loadInstructorContext>>;

/** Muat instruktur + blok jadwal untuk satu jendela waktu (sekali query, dipakai berkali-kali). */
export async function loadInstructorContext(from: Date, to: Date, excludeBookingId?: string) {
  const w0 = weekBounds(from).start;
  const w1 = weekBounds(to).end;
  const [all, blocks] = await Promise.all([
    prisma.user.findMany({
      where: { role: "INSTRUCTOR", isActive: true },
      select: { id: true, username: true, profile: { select: { fullName: true } }, instructorSetting: true },
      orderBy: { username: "asc" },
    }),
    prisma.instructorBlock.findMany({
      where: { releasedAt: null, startAt: { lt: w1 }, endAt: { gt: w0 }, ...(excludeBookingId ? { NOT: { bookingId: excludeBookingId } } : {}) },
      select: { instructorId: true, kind: true, startAt: true, endAt: true },
    }),
  ]);
  return { all, blocks };
}

export function statusesFrom(ctx: Ctx, range: { startAt: Date; endAt: Date }, category?: "BOEING" | "AIRBUS"): InstructorStatus[] {
  const week = weekBounds(range.startAt);
  const dow = wib(range.startAt).getUTCDay();
  const session = sessionOf(range.startAt, range.endAt);
  const parts = session === "FULL_DAY" ? ["MORNING", "AFTERNOON"] : session ? [session] : [];
  return ctx.all
    .map((i) => {
      const set = i.instructorSetting;
      const mine = ctx.blocks.filter((b) => b.instructorId === i.id);
      const weekLoad = mine.filter((b) => b.kind === "ASSIGNMENT" && b.startAt >= week.start && b.startAt < week.end).length;
      let reason: string | null = null;
      if (set?.categories.length && category && !set.categories.includes(category)) reason = `Tidak berkualifikasi ${category === "BOEING" ? "Boeing" : "Airbus"}`;
      else if (set && !set.workDays.includes(dow)) reason = `Tidak bekerja hari ${DAY[dow]}`;
      else if (set && parts.some((p) => !set.sessions.includes(p))) reason = "Di luar sesi kerjanya";
      else if (mine.some((b) => b.kind === "UNAVAILABLE" && b.startAt < range.endAt && b.endAt > range.startAt)) reason = "Cuti / tidak tersedia";
      else if (mine.some((b) => b.kind === "ASSIGNMENT" && b.startAt < range.endAt && b.endAt > range.startAt)) reason = "Sudah mengajar di jam ini";
      else if (set?.maxSessionsPerWeek != null && weekLoad >= set.maxSessionsPerWeek) reason = `Batas ${set.maxSessionsPerWeek} sesi/minggu tercapai`;
      return { id: i.id, name: i.profile?.fullName ?? i.username, ok: !reason, reason, weekLoad };
    })
    .sort((a, b) => Number(b.ok) - Number(a.ok) || a.weekLoad - b.weekLoad || a.name.localeCompare(b.name));
}

export async function instructorStatuses(range: { startAt: Date; endAt: Date }, opts: { category?: "BOEING" | "AIRBUS"; excludeBookingId?: string } = {}) {
  return statusesFrom(await loadInstructorContext(range.startAt, range.endAt, opts.excludeBookingId), range, opts.category);
}

/** Instruktur bebas dengan beban minggu itu paling ringan (atau null). */
export async function bestInstructor(range: { startAt: Date; endAt: Date }, opts: { category?: "BOEING" | "AIRBUS"; excludeBookingId?: string; exclude?: string[] } = {}) {
  const list = await instructorStatuses(range, opts);
  return list.find((i) => i.ok && !opts.exclude?.includes(i.id)) ?? null;
}
