import "server-only";
import { prisma } from "./prisma";
import { sessionAvailability } from "./availability";
import { loadInstructorContext, statusesFrom } from "./instructor-availability";
import { RULES } from "./config";
import { WET_SESSIONS, addDaysKey, dayDiff, todayWib, type WetSession } from "./time";

/**
 * Asisten penjadwalan: bila sesi yang diminta penuh, dipakai mode lain, atau unit sedang
 * maintenance, cari sesi kosong TERDEKAT di unit fisik & mode yang SAMA (tetap FFS bila
 * minta FFS — tidak pernah mengganti FFS ke FTD, tidak pindah unit), lengkap dengan instruktur yang bebas. Murni berbasis aturan & data reservasi aktual,
 * jadi hasilnya selalu bisa langsung dibooking (bukan tebakan model bahasa).
 */
export type Suggestion = {
  simulatorId: string;
  simulatorName: string;
  deviceType: string;
  date: string;
  session: WetSession;
  sessionLabel: string;
  startAt: string;
  endAt: string;
  free: number;
  instructor: { id: string; name: string } | null;
  kind: "SAME_TIME_OTHER_UNIT" | "NEAREST_TIME";
  reason: string;
};

export type AssistantResult = {
  requested: { available: boolean; reason: "OK" | "FULL" | "OTHER_MODE" | "MAINTENANCE" | "CLOSED" | "PAST" | "UNKNOWN"; free: number; busyMode?: string | null };
  suggestions: Suggestion[];
};

type Input = {
  simulatorId: string;
  date: string;
  session: WetSession;
  personCount: number;
  needInstructor: boolean;
  excludeBookingId?: string;
  limit?: number;
};

export async function suggestSchedule(input: Input): Promise<AssistantResult> {
  const base = await prisma.simulator.findUniqueOrThrow({ where: { id: input.simulatorId } });
  // Tetap di unit fisik & mode yang sama (satu unit hanya punya satu FFS dan satu FTD).
  const sims = [base];
  sims.sort((a, b) => rank(a) - rank(b) || a.code.localeCompare(b.code));
  function rank(s: { id: string }) {
    return s.id === base.id ? 0 : 1;
  }

  const today = todayWib();
  const earliest = addDaysKey(today, RULES.minLeadDays);
  const windowStart = dayDiff(earliest, input.date) > 7 ? addDaysKey(input.date, -7) : earliest;
  const span = Math.max(1, dayDiff(windowStart, input.date) + 22);
  const avail = new Map(await Promise.all(sims.map(async (s) => [s.id, await sessionAvailability(s.id, windowStart, span, { excludeBookingId: input.excludeBookingId })] as const)));

  const sessionsFor = (session: WetSession): ("MORNING" | "AFTERNOON")[] => (session === "FULL_DAY" ? ["MORNING", "AFTERNOON"] : [session]);
  function cell(simId: string, date: string, session: WetSession) {
    const day = avail.get(simId)?.find((d) => d.date === date);
    if (!day) return null;
    const parts = sessionsFor(session).map((s) => day.sessions.find((x) => x.session === s)!);
    return {
      free: Math.min(...parts.map((p) => p.free)),
      maintenance: parts.some((p) => p.maintenance),
      // Jadwal kosong secara default: sesi wet hanya bisa dipakai bila dibuka petugas 142.
      closed: parts.some((p) => p.open !== "WET"),
      otherMode: parts.map((p) => (p.mode && p.mode !== base.deviceType ? p.mode : null)).find(Boolean) ?? null,
      startAt: parts[0].startAt,
      endAt: parts[parts.length - 1].endAt,
    };
  }

  const req = cell(base.id, input.date, input.session);
  const requested: AssistantResult["requested"] = !req
    ? { available: false, reason: dayDiff(today, input.date) < 0 ? "PAST" : "UNKNOWN", free: 0 }
    : req.maintenance
      ? { available: false, reason: "MAINTENANCE", free: 0 }
      : req.otherMode
        ? { available: false, reason: "OTHER_MODE", free: 0, busyMode: req.otherMode }
        : req.closed
        ? { available: false, reason: "CLOSED", free: 0 }
        : req.free < input.personCount
        ? { available: false, reason: "FULL", free: req.free }
        : { available: true, reason: "OK", free: req.free };

  // Kandidat: (1) jam sama di perangkat lain, (2) waktu terdekat (sebelum/sesudah) di semua perangkat.
  type Cand = Omit<Suggestion, "instructor" | "startAt" | "endAt"> & { startAt: Date; endAt: Date; score: number };
  const cands: Cand[] = [];
  const now = new Date();
  const minStart = new Date(`${earliest}T00:00:00+07:00`);
  for (const s of sims) {
    for (const d of avail.get(s.id) ?? []) {
      for (const sess of input.session === "FULL_DAY" ? (["FULL_DAY"] as WetSession[]) : (["MORNING", "AFTERNOON"] as WetSession[])) {
        if (s.id === base.id && d.date === input.date && sess === input.session) continue;
        const c = cell(s.id, d.date, sess);
        if (!c || c.maintenance || c.closed || c.free < input.personCount || c.startAt <= now || c.startAt < minStart) continue;
        const sameTime = d.date === input.date && sess === input.session;
        const dist = Math.abs(dayDiff(input.date, d.date)) * 2 + (sess === input.session ? 0 : 1);
        const devicePenalty = rank(s);
        cands.push({
          simulatorId: s.id,
          simulatorName: s.name,
          deviceType: s.deviceType,
          date: d.date,
          session: sess,
          sessionLabel: WET_SESSIONS[sess].label,
          startAt: c.startAt,
          endAt: c.endAt,
          free: c.free,
          kind: sameTime ? "SAME_TIME_OTHER_UNIT" : "NEAREST_TIME",
          reason: sameTime
            ? `Jam yang sama di unit ${s.deviceType} lain (${s.name})`
            : `${dayDiff(input.date, d.date) === 0 ? "Hari yang sama" : dayDiff(input.date, d.date) > 0 ? `${dayDiff(input.date, d.date)} hari setelahnya` : `${-dayDiff(input.date, d.date)} hari sebelumnya`}${s.id === base.id ? "" : ` di ${s.name}`}`,
          // Jam sama di unit sejenis paling diutamakan; lalu waktu terdekat; unit yang diminta lebih dulu.
          score: (sameTime ? 0 : 10 + dist * 3) + devicePenalty,
        });
      }
    }
  }
  cands.sort((a, b) => a.score - b.score || a.startAt.getTime() - b.startAt.getTime());

  const pool = cands.slice(0, 40);
  const ctx = input.needInstructor && pool.length
    ? await loadInstructorContext(new Date(Math.min(...pool.map((p) => p.startAt.getTime()))), new Date(Math.max(...pool.map((p) => p.endAt.getTime()))), input.excludeBookingId)
    : null;
  const suggestions: Suggestion[] = [];
  const seen = new Set<string>();
  for (const c of pool) {
    let instructor: Suggestion["instructor"] = null;
    if (input.needInstructor) {
      const best = statusesFrom(ctx!, c, base.category).find((i) => i.ok);
      instructor = best ? { id: best.id, name: best.name } : null;
      if (!instructor) continue; // wet lease tanpa instruktur tidak bisa jalan
    }
    // Variasikan: maksimal 2 saran per perangkat agar pilihan tidak menumpuk di satu simulator.
    const perSim = suggestions.filter((x) => x.simulatorId === c.simulatorId).length;
    const key = `${c.simulatorId}|${c.date}|${c.session}`;
    if (seen.has(key) || perSim >= 4 + (c.kind === "SAME_TIME_OTHER_UNIT" ? 1 : 0)) continue;
    seen.add(key);
    const { score: _score, startAt, endAt, ...rest } = c;
    void _score;
    suggestions.push({ ...rest, startAt: startAt.toISOString(), endAt: endAt.toISOString(), instructor });
    if (suggestions.length >= (input.limit ?? 6)) break;
  }
  return { requested, suggestions };
}

/** Saran berdurasi tetap (dry lease / jam khusus): sesi "CUSTOM" dengan jam mulai & selesai sendiri. */
export type WindowSuggestion = Omit<Suggestion, "session" | "kind"> & { session: "CUSTOM"; kind: "SAME_DURATION" };
export type BookingSuggestion = Suggestion | WindowSuggestion;

const hmWib = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);

/**
 * Saran pindah jadwal untuk booking yang SUDAH ADA. Durasi & jenis layanan selalu dipertahankan:
 * - Wet lease di sesi baku (Pagi/Siang/Satu Hari) → sesi yang sama jenisnya (lihat suggestSchedule).
 * - Dry lease (atau booking jam khusus) → jendela berdurasi sama, unit kosong seluruhnya
 *   (dry memakai semua kursi), di dalam slot yang dibuka untuk jenis layanannya.
 * `avoid` = rentang yang tidak boleh dipakai (mis. maintenance yang akan dikunci).
 */
export async function suggestForBooking(bookingId: string, opts: { limit?: number; avoid?: { unitId: string; startAt: Date; endAt: Date } } = {}): Promise<BookingSuggestion[]> {
  const { sessionOf, wibDateKey } = await import("./time");
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { simulator: true } });
  const session = sessionOf(b.startAt, b.endAt);
  const limit = opts.limit ?? 6;
  const avoidHit = (s: { startAt: string; endAt: string }) =>
    Boolean(opts.avoid && b.simulator.unitId === opts.avoid.unitId && new Date(s.startAt) < opts.avoid.endAt && new Date(s.endAt) > opts.avoid.startAt);
  if (b.leaseType === "WET" && session) {
    const r = await suggestSchedule({ simulatorId: b.simulatorId, date: wibDateKey(b.startAt), session, personCount: b.personCount, needInstructor: true, excludeBookingId: b.id, limit: limit + 4 });
    return r.suggestions.filter((x) => x.session === session && !avoidHit(x)).slice(0, limit);
  }
  return suggestWindows(b, { limit, avoid: opts.avoid });
}

async function suggestWindows(
  b: { id: string; simulatorId: string; leaseType: "DRY" | "WET"; startAt: Date; endAt: Date; simulator: { id: string; unitId: string; name: string; deviceType: string; category: "BOEING" | "AIRBUS" } },
  opts: { limit: number; avoid?: { unitId: string; startAt: Date; endAt: Date } },
): Promise<WindowSuggestion[]> {
  const { freeIntervals, windowCandidates } = await import("./window-finder");
  const { releaseExpiredHolds } = await import("./reservations");
  const today = todayWib();
  const earliest = addDaysKey(today, RULES.minLeadDays);
  const origKey = wibKey(b.startAt);
  const fromKey = dayDiff(earliest, origKey) > 7 ? addDaysKey(origKey, -7) : earliest;
  const from = new Date(`${fromKey}T00:00:00+07:00`);
  const to = new Date(`${addDaysKey(origKey, 22)}T00:00:00+07:00`);
  await releaseExpiredHolds(prisma, b.simulatorId);
  const [openings, busy] = await Promise.all([
    prisma.scheduleOpening.findMany({ where: { unitId: b.simulator.unitId, closedAt: null, leaseType: b.leaseType, startAt: { lt: to }, endAt: { gt: from } }, select: { startAt: true, endAt: true } }),
    prisma.reservation.findMany({
      where: { unitId: b.simulator.unitId, releasedAt: null, startAt: { lt: to }, endAt: { gt: from }, OR: [{ bookingId: null }, { NOT: { bookingId: b.id } }] },
      select: { startAt: true, endAt: true },
    }),
  ]);
  if (opts.avoid && opts.avoid.unitId === b.simulator.unitId) busy.push({ startAt: opts.avoid.startAt, endAt: opts.avoid.endAt });
  const free = freeIntervals(openings, busy);
  const now = new Date();
  const notBefore = new Date(Math.max(now.getTime(), from.getTime()));
  const cands = windowCandidates({ free, durationMs: b.endAt.getTime() - b.startAt.getTime(), original: b, notBefore, limit: 40 });
  const ctx = b.leaseType === "WET" && cands.length
    ? await loadInstructorContext(new Date(Math.min(...cands.map((c) => c.startAt.getTime()))), new Date(Math.max(...cands.map((c) => c.endAt.getTime()))), b.id)
    : null;
  const out: WindowSuggestion[] = [];
  for (const c of cands) {
    let instructor: Suggestion["instructor"] = null;
    if (ctx) {
      const best = statusesFrom(ctx, c, b.simulator.category).find((i) => i.ok);
      if (!best) continue;
      instructor = { id: best.id, name: best.name };
    }
    const date = wibKey(c.startAt);
    const diff = dayDiff(origKey, date);
    out.push({
      simulatorId: b.simulatorId,
      simulatorName: b.simulator.name,
      deviceType: b.simulator.deviceType,
      date,
      session: "CUSTOM",
      sessionLabel: `${hmWib(c.startAt)}–${hmWib(c.endAt)}`,
      startAt: c.startAt.toISOString(),
      endAt: c.endAt.toISOString(),
      free: 0,
      instructor,
      kind: "SAME_DURATION",
      reason: `${diff === 0 ? "Hari yang sama" : diff > 0 ? `${diff} hari setelahnya` : `${-diff} hari sebelumnya`} · durasi sama, unit kosong`,
    });
    if (out.length >= opts.limit) break;
  }
  return out;
}

const wibKey = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);

/** Terapkan satu saran ke booking yang sudah ada: pindah jadwal + tugaskan instruktur bila kosong. */
export async function applySuggestion(
  actor: import("./auth").CurrentUser,
  bookingId: string,
  s: { simulatorId: string; date: string; session: WetSession | "CUSTOM"; startAt?: Date; endAt?: Date; instructorId?: string | null },
) {
  const { moveBooking } = await import("./bookings");
  const { assignToBooking } = await import("./instructors");
  const { sessionRange } = await import("./time");
  let range: { startAt: Date; endAt: Date };
  if (s.session === "CUSTOM") {
    if (!s.startAt || !s.endAt || !(s.endAt > s.startAt)) throw new Error("Jam saran tidak valid");
    range = { startAt: s.startAt, endAt: s.endAt };
  } else range = sessionRange(s.date, s.session);
  await moveBooking(actor, bookingId, range, s.simulatorId);
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { instructorBlocks: { where: { releasedAt: null } } } });
  let instructorAssigned = false;
  if (b.leaseType === "WET" && b.instructorBlocks.length === 0 && s.instructorId) {
    try {
      await assignToBooking(actor, bookingId, s.instructorId);
      instructorAssigned = true;
    } catch {
      // Instruktur keburu terpakai: admin akan mendapat notifikasi "perlu ditugaskan ulang" dari moveBooking.
    }
  }
  return { instructorAssigned };
}

/**
 * Untuk maintenance mendadak: pindahkan booking yang bentrok ke slot kosong terdekat
 * di unit & mode yang sama, di luar rentang maintenance, dengan DURASI & JENIS LAYANAN SAMA
 * (dry 2 jam tetap 2 jam; sesi pagi tetap sesi pagi), sehingga harga & tagihan tetap benar.
 */
export async function relocateBookings(actor: import("./auth").CurrentUser, bookingIds: string[], avoid?: { unitId: string; startAt: Date; endAt: Date }) {
  const results: { code: string; ok: boolean; detail: string }[] = [];
  for (const id of bookingIds) {
    const b = await prisma.booking.findUniqueOrThrow({ where: { id }, select: { id: true, code: true } });
    const pick = (await suggestForBooking(b.id, { limit: 1, avoid }))[0];
    if (!pick) {
      results.push({ code: b.code, ok: false, detail: "tidak ada jadwal kosong berdurasi sama dalam 3 minggu" });
      continue;
    }
    try {
      await applySuggestion(actor, b.id, { simulatorId: pick.simulatorId, date: pick.date, session: pick.session, startAt: new Date(pick.startAt), endAt: new Date(pick.endAt), instructorId: pick.instructor?.id });
      results.push({ code: b.code, ok: true, detail: `${pick.simulatorName}, ${pick.date} ${pick.sessionLabel}` });
    } catch (e) {
      results.push({ code: b.code, ok: false, detail: e instanceof Error ? e.message : "gagal" });
    }
  }
  return results;
}
