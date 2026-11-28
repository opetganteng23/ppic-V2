import "server-only";
import { prisma } from "./prisma";
import { WET_SESSIONS, addDaysKey, sessionRange, type WetSession } from "./time";
import { releaseExpiredHolds } from "./reservations";

export type SessionCell = { session: WetSession; startAt: Date; endAt: Date; free: number; total: number; maintenance: boolean };
export type DayAvailability = { date: string; sessions: SessionCell[] };

/**
 * Ketersediaan per sesi WET untuk satu simulator dalam rentang tanggal.
 * Dihitung langsung dari reservasi aktif — tidak ada status slot yang tersimpan.
 */
export async function sessionAvailability(simulatorId: string, fromKey: string, days: number, opts: { excludeBookingId?: string } = {}): Promise<DayAvailability[]> {
  await releaseExpiredHolds(prisma, simulatorId);
  const sim = await prisma.simulator.findUniqueOrThrow({ where: { id: simulatorId } });
  const first = sessionRange(fromKey, "MORNING").startAt;
  const last = sessionRange(addDaysKey(fromKey, days - 1), "FULL_DAY").endAt;
  const res = await prisma.reservation.findMany({
    where: { simulatorId, releasedAt: null, startAt: { lt: last }, endAt: { gt: first }, ...(opts.excludeBookingId ? { NOT: { bookingId: opts.excludeBookingId } } : {}) },
    select: { seat: true, startAt: true, endAt: true, kind: true },
  });
  const out: DayAvailability[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysKey(fromKey, i);
    const sessions = (["MORNING", "AFTERNOON"] as WetSession[]).map((session) => {
      const r = sessionRange(date, session);
      const overlapping = res.filter((x) => x.startAt < r.endAt && x.endAt > r.startAt);
      const seats = new Set(overlapping.map((x) => x.seat));
      return { session, ...r, free: Math.max(0, sim.seatCount - seats.size), total: sim.seatCount, maintenance: overlapping.some((x) => x.kind === "MAINTENANCE") };
    });
    out.push({ date, sessions });
  }
  return out;
}

/** Semua blok terisi (untuk tampilan timeline admin & cek DRY lease). */
export async function busyBlocks(simulatorId: string, from: Date, to: Date) {
  return prisma.reservation.findMany({
    where: { simulatorId, releasedAt: null, startAt: { lt: to }, endAt: { gt: from } },
    include: { booking: { select: { id: true, code: true, status: true, user: { select: { profile: { select: { fullName: true, companyName: true } } } } } } },
    orderBy: { startAt: "asc" },
  });
}

/**
 * Rekomendasi slot (Phase 4): cari sesi terdekat yang masih muat untuk jumlah orang,
 * di simulator yang diminta atau simulator sejenis (kategori & tipe sama).
 */
export async function recommendSlots(opts: { simulatorId: string; fromKey: string; personCount: number; session?: WetSession; limit?: number; days?: number }) {
  const base = await prisma.simulator.findUniqueOrThrow({ where: { id: opts.simulatorId } });
  const sims = await prisma.simulator.findMany({ where: { isActive: true, category: base.category, deviceType: base.deviceType } });
  sims.sort((a, b) => (a.id === base.id ? -1 : b.id === base.id ? 1 : 0));
  const results: { simulatorId: string; simulatorName: string; date: string; session: WetSession; label: string; free: number }[] = [];
  for (const sim of sims) {
    const days = await sessionAvailability(sim.id, opts.fromKey, opts.days ?? 21);
    for (const d of days) {
      for (const s of d.sessions) {
        if (s.free >= opts.personCount && (!opts.session || opts.session === s.session) && s.startAt > new Date()) {
          results.push({ simulatorId: sim.id, simulatorName: sim.name, date: d.date, session: s.session, label: WET_SESSIONS[s.session].label, free: s.free });
        }
      }
    }
  }
  // Urutkan: tanggal terdekat, lalu simulator yang diminta lebih dulu.
  results.sort((a, b) => a.date.localeCompare(b.date) || (a.simulatorId === base.id ? -1 : 1));
  return results.slice(0, opts.limit ?? 6);
}
