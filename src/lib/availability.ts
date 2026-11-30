import "server-only";
import { prisma } from "./prisma";
import type { DeviceType } from "@/generated/prisma/enums";
import { WET_SESSIONS, addDaysKey, sessionRange, wibToDate, type WetSession } from "./time";
import { releaseExpiredHolds } from "./reservations";
import { covers } from "./openings";

const hm = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(11, 16);

/** Bagian rentang [a,b) yang tidak tertutup daftar `busy`. */
export function subtractRanges(a: Date, b: Date, busy: { startAt: Date; endAt: Date }[]) {
  const out: { startAt: Date; endAt: Date }[] = [];
  let cur = a.getTime();
  for (const x of [...busy].sort((p, q) => p.startAt.getTime() - q.startAt.getTime())) {
    if (x.endAt.getTime() <= cur || x.startAt.getTime() >= b.getTime()) continue;
    if (x.startAt.getTime() > cur) out.push({ startAt: new Date(cur), endAt: x.startAt });
    cur = Math.max(cur, x.endAt.getTime());
  }
  if (cur < b.getTime()) out.push({ startAt: new Date(cur), endAt: b });
  return out;
}

export type SessionCell = {
  session: WetSession;
  startAt: Date;
  endAt: Date;
  /** Kursi yang masih bisa dipakai (untuk mode yang diminta; 0 bila unit dipakai mode lain). */
  free: number;
  total: number;
  /** Kursi unit yang terisi (semua mode). Inilah angka 0/2, 1/2, 2/2 di kalender. */
  taken: number;
  maintenance: boolean;
  /** Mode yang sedang memakai unit pada sesi ini (FFS/FTD), null bila kosong/maintenance. */
  mode: DeviceType | null;
  /** Unit disewa dry lease (memakai seluruh unit). */
  dry: boolean;
  /**
   * Sesi ini dibuka petugas 142 untuk apa: "WET" (training, per sesi), "DRY" (sewa per jam,
   * sebagian/seluruh sesi), atau null = belum dibuka. Jadwal kosong secara default; hanya sesi
   * "WET" yang bisa dibooking training, dan `free` selalu 0 untuk sesi yang tidak dibuka WET.
   */
  open: "WET" | "DRY" | null;
  /** Dipakai tamu/kunjungan (tampil netral "Terpakai" di publik; detail hanya untuk 142/admin). */
  guest: boolean;
};
/** Rentang jam (WIB "HH:mm") yang dibuka untuk dry lease dan masih kosong. */
export type FreeWindow = { from: string; to: string };
export type DayAvailability = { date: string; sessions: SessionCell[]; dryFree: FreeWindow[] };

/**
 * Ketersediaan per sesi WET untuk satu UNIT fisik (semua mode digabung).
 * Dihitung langsung dari reservasi aktif — tidak ada status slot yang tersimpan,
 * jadi begitu booking dipindah/dibatalkan, slot lamanya langsung tersedia lagi.
 */
export async function unitAvailability(unitId: string, fromKey: string, days: number, opts: { excludeBookingId?: string; forMode?: DeviceType } = {}): Promise<DayAvailability[]> {
  await releaseExpiredHolds(prisma, (await prisma.simulator.findFirst({ where: { unitId }, select: { id: true } }))?.id);
  const unit = await prisma.simulatorUnit.findUniqueOrThrow({ where: { id: unitId } });
  const dayStart = wibToDate(fromKey, "00:00");
  const dayEnd = wibToDate(addDaysKey(fromKey, days), "00:00");
  const [res, openings] = await Promise.all([
    prisma.reservation.findMany({
      where: { unitId, releasedAt: null, startAt: { lt: dayEnd }, endAt: { gt: dayStart }, ...(opts.excludeBookingId ? { OR: [{ bookingId: null }, { NOT: { bookingId: opts.excludeBookingId } }] } : {}) },
      select: { seat: true, startAt: true, endAt: true, kind: true, mode: true, booking: { select: { leaseType: true } } },
    }),
    prisma.scheduleOpening.findMany({
      where: { unitId, closedAt: null, startAt: { lt: dayEnd }, endAt: { gt: dayStart } },
      select: { leaseType: true, startAt: true, endAt: true },
      orderBy: { startAt: "asc" },
    }),
  ]);
  const out: DayAvailability[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDaysKey(fromKey, i);
    const sessions = (["MORNING", "AFTERNOON"] as WetSession[]).map((session) => {
      const r = sessionRange(date, session);
      const overlapping = res.filter((x) => x.startAt < r.endAt && x.endAt > r.startAt);
      const taken = new Set(overlapping.map((x) => x.seat)).size;
      const mode = overlapping.find((x) => x.mode)?.mode ?? null;
      const blocked = Boolean(opts.forMode && mode && mode !== opts.forMode);
      const open = covers(openings, r, "WET") ? "WET" : openings.some((o) => o.leaseType === "DRY" && o.startAt < r.endAt && o.endAt > r.startAt) ? "DRY" : null;
      return {
        session,
        ...r,
        taken,
        free: blocked || open !== "WET" ? 0 : Math.max(0, unit.seatCount - taken),
        total: unit.seatCount,
        maintenance: overlapping.some((x) => x.kind === "MAINTENANCE"),
        mode,
        dry: overlapping.some((x) => x.booking?.leaseType === "DRY"),
        open,
        guest: overlapping.some((x) => x.kind === "GUEST_USE"),
      } satisfies SessionCell;
    });
    // Jendela dry lease: rentang yang dibuka DRY dikurangi semua pemakaian aktif.
    const d0 = wibToDate(date, "00:00");
    const d1 = wibToDate(addDaysKey(date, 1), "00:00");
    const dryFree = openings
      .filter((o) => o.leaseType === "DRY" && o.startAt < d1 && o.endAt > d0)
      .flatMap((o) => subtractRanges(o.startAt < d0 ? d0 : o.startAt, o.endAt > d1 ? d1 : o.endAt, res))
      .filter((w) => w.endAt.getTime() - w.startAt.getTime() >= 30 * 60_000)
      .map((w) => ({ from: hm(w.startAt), to: w.endAt.getTime() === d1.getTime() ? "24:00" : hm(w.endAt) }));
    out.push({ date, sessions, dryFree });
  }
  return out;
}

/**
 * Ketersediaan per sesi untuk satu mode simulator (FFS/FTD). Memakai data unit fisiknya:
 * sesi yang sedang dipakai mode lain dianggap penuh untuk mode ini.
 */
export async function sessionAvailability(simulatorId: string, fromKey: string, days: number, opts: { excludeBookingId?: string } = {}): Promise<DayAvailability[]> {
  const sim = await prisma.simulator.findUniqueOrThrow({ where: { id: simulatorId } });
  return unitAvailability(sim.unitId, fromKey, days, { ...opts, forMode: sim.deviceType });
}

/** Semua blok terisi (untuk tampilan timeline admin & cek DRY lease). */
export async function busyBlocks(simulatorId: string, from: Date, to: Date) {
  const sim = await prisma.simulator.findUniqueOrThrow({ where: { id: simulatorId }, select: { unitId: true } });
  return prisma.reservation.findMany({
    where: { unitId: sim.unitId, releasedAt: null, startAt: { lt: to }, endAt: { gt: from } },
    include: { booking: { select: { id: true, code: true, status: true, user: { select: { profile: { select: { fullName: true, companyName: true } } } } } } },
    orderBy: { startAt: "asc" },
  });
}

/**
 * Rekomendasi slot (Phase 4): cari sesi terdekat yang masih muat untuk jumlah orang,
 * di unit & mode yang sama (tidak pernah berpindah FFS <-> FTD atau ke unit lain).
 */
export async function recommendSlots(opts: { simulatorId: string; fromKey: string; personCount: number; session?: WetSession; limit?: number; days?: number }) {
  const base = await prisma.simulator.findUniqueOrThrow({ where: { id: opts.simulatorId } });
  const sims = [base];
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

/** Unit fisik aktif untuk kalender publik, beserta mode yang bisa dibooking (FFS/FTD). */
export async function publicUnits() {
  const units = await prisma.simulatorUnit.findMany({
    where: { isActive: true },
    orderBy: [{ category: "desc" }, { code: "asc" }],
    include: { modes: { where: { isActive: true }, orderBy: { deviceType: "asc" }, select: { deviceType: true } } },
  });
  return units.filter((u) => u.modes.length).map((u) => ({ id: u.id, name: u.name, category: u.category, modes: u.modes.map((m) => m.deviceType) }));
}
