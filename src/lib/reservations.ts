import { Prisma, type PrismaClient, type ReleaseReason } from "@/generated/prisma/client";

/**
 * Inti penjadwalan. Tidak ada "status slot" yang disimpan:
 * kursi UNIT simulator terisi hanya bila ada Reservation aktif (releasedAt IS NULL)
 * yang overlap. FFS dan FTD adalah mode pada unit fisik yang sama, jadi berbagi kursi.
 * Database menolak tabrakan lewat exclusion constraint "Reservation_no_overlap"
 * (kursi unit) dan "Reservation_one_mode" (satu mode per unit pada satu waktu),
 * jadi dua request bersamaan tidak bisa sama-sama lolos.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

export class SlotConflictError extends Error {
  constructor(message = "Jadwal bentrok: kursi simulator sudah terisi pada rentang waktu tersebut") {
    super(message);
    this.name = "SlotConflictError";
  }
}

/** Unit sedang dipakai mode lain (mis. booking FFS saat unit terisi FTD). */
export class ModeConflictError extends SlotConflictError {
  constructor(public busyMode?: string) {
    super(`Jadwal bentrok: simulator sedang dipakai mode ${busyMode ?? "lain"} pada rentang waktu tersebut (FFS dan FTD memakai unit fisik yang sama)`);
    this.name = "ModeConflictError";
  }
}

export class InstructorConflictError extends Error {
  constructor(message = "Instruktur sudah punya jadwal pada rentang waktu tersebut") {
    super(message);
    this.name = "InstructorConflictError";
  }
}

/** Kode Postgres 23P01 = exclusion_violation. */
export function isExclusionViolation(err: unknown, constraint?: string): boolean {
  const seen = new Set<unknown>();
  let cur: unknown = err;
  while (cur && typeof cur === "object" && !seen.has(cur)) {
    seen.add(cur);
    const text = JSON.stringify(cur, Object.getOwnPropertyNames(cur));
    if (text.includes("23P01") || text.includes("exclusion constraint")) {
      return constraint ? text.includes(constraint) : true;
    }
    cur = (cur as { cause?: unknown }).cause;
  }
  return false;
}

export interface TimeRange {
  startAt: Date;
  endAt: Date;
}

/**
 * Kursi unit yang masih bisa dipakai oleh mode simulator ini pada rentang waktu tertentu.
 * Bila unit sedang dipakai mode lain (FFS vs FTD), hasilnya kosong.
 */
export async function freeSeats(db: Tx, simulatorId: string, range: TimeRange): Promise<number[]> {
  return (await seatState(db, simulatorId, range)).free;
}

async function seatState(db: Tx, simulatorId: string, range: TimeRange) {
  const sim = await db.simulator.findUniqueOrThrow({ where: { id: simulatorId }, include: { unit: true } });
  const taken = await db.reservation.findMany({
    where: {
      unitId: sim.unitId,
      releasedAt: null,
      startAt: { lt: range.endAt },
      endAt: { gt: range.startAt },
    },
    select: { seat: true, mode: true },
  });
  const otherMode = taken.find((r) => r.mode && r.mode !== sim.deviceType)?.mode ?? null;
  const used = new Set(taken.map((r) => r.seat));
  const all = Array.from({ length: sim.unit.seatCount }, (_, i) => i + 1);
  return { sim, otherMode, free: otherMode ? [] : all.filter((s) => !used.has(s)) };
}

/**
 * Pegang `seats` kursi unit untuk sebuah booking. Kalau kursi/unit diambil orang lain
 * di antara pengecekan dan insert, constraint DB menolak dan kita lempar
 * SlotConflictError (transaksi pemanggil di-rollback).
 * `seats: "ALL"` = seluruh kursi unit (dry lease & maintenance).
 */
export async function holdSeats(
  db: Tx,
  args: { simulatorId: string; range: TimeRange; seats: number | "ALL"; bookingId?: string; guestUseId?: string; kind?: "BOOKING" | "MAINTENANCE" | "GUEST_USE"; note?: string },
) {
  await releaseExpiredHolds(db, args.simulatorId);
  const kind = args.kind ?? "BOOKING";
  const st = await seatState(db, args.simulatorId, args.range);
  // Maintenance & pemakaian tamu mengunci unit apa pun modenya; booking tidak boleh menimpa mode lain.
  const unitWide = kind === "MAINTENANCE" || kind === "GUEST_USE";
  if (st.otherMode && kind === "BOOKING") throw new ModeConflictError(st.otherMode);
  if (kind === "GUEST_USE" && st.otherMode) throw new SlotConflictError();
  const need = args.seats === "ALL" ? st.sim.unit.seatCount : args.seats;
  if (st.free.length < need) throw new SlotConflictError();
  try {
    await db.reservation.createMany({
      data: st.free.slice(0, need).map((seat) => ({
        simulatorId: args.simulatorId,
        unitId: st.sim.unitId,
        mode: unitWide ? null : st.sim.deviceType,
        seat,
        startAt: args.range.startAt,
        endAt: args.range.endAt,
        bookingId: args.bookingId,
        guestUseId: args.guestUseId,
        kind,
        note: args.note,
      })),
    });
  } catch (err) {
    if (isExclusionViolation(err, "Reservation_one_mode")) throw new ModeConflictError();
    if (isExclusionViolation(err, "Reservation_no_overlap")) throw new SlotConflictError();
    throw err;
  }
}

/**
 * Booking yang lewat batas tahan (belum direview / belum dibayar) → EXPIRED
 * dan reservasinya dilepas. Dipanggil sebelum mengambil kursi (lazy) dan oleh cron,
 * jadi slot tidak pernah "tersandera" walau cron terlambat.
 */
export async function releaseExpiredHolds(db: Tx, simulatorId?: string) {
  const now = new Date();
  // Hold yang kedaluwarsa di mode mana pun pada unit yang sama ikut dilepas (FFS & FTD berbagi unit).
  const unitId = simulatorId ? (await db.simulator.findUnique({ where: { id: simulatorId }, select: { unitId: true } }))?.unitId : undefined;
  const expired = await db.booking.findMany({
    where: {
      status: { in: ["PENDING_REVIEW", "WAIT_PAYMENT"] },
      holdExpiresAt: { lt: now },
      ...(unitId ? { simulator: { unitId } } : {}),
    },
    select: { id: true, userId: true, code: true },
  });
  for (const b of expired) {
    const n = await db.booking.updateMany({
      where: { id: b.id, status: { in: ["PENDING_REVIEW", "WAIT_PAYMENT"] }, holdExpiresAt: { lt: now } },
      data: { status: "EXPIRED", holdExpiresAt: null },
    });
    if (!n.count) continue;
    await releaseBooking(db, b.id, "EXPIRED");
    await db.payment.updateMany({ where: { bookingId: b.id, status: "UNPAID" }, data: { status: "EXPIRED" } });
  }
  return expired;
}

/** Lepas semua reservasi aktif milik booking. Slotnya langsung tersedia lagi. */
export async function releaseBooking(db: Tx, bookingId: string, reason: ReleaseReason) {
  await db.reservation.updateMany({
    where: { bookingId, releasedAt: null },
    data: { releasedAt: new Date(), releaseReason: reason },
  });
  await db.instructorBlock.updateMany({
    where: { bookingId, releasedAt: null },
    data: { releasedAt: new Date() },
  });
}

/**
 * Pindah jadwal booking: lepas reservasi lama, pegang yang baru, update booking —
 * semuanya satu transaksi. Kalau jadwal baru bentrok, tidak ada yang berubah.
 * (Ini perbaikan bug lama: slot lama tertinggal LOCKED/abu-abu.)
 */
export async function rescheduleBooking(prisma: PrismaClient, bookingId: string, range: TimeRange, simulatorId?: string) {
  return prisma.$transaction(async (tx) => {
    const booking = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
    const targetSim = simulatorId ?? booking.simulatorId;
    const seats = await tx.reservation.count({ where: { bookingId, releasedAt: null } });
    await releaseBooking(tx, bookingId, "RESCHEDULED");
    // Dry lease selalu memegang seluruh kursi unit; wet sejumlah kursi yang dipegang sebelumnya.
    await holdSeats(tx, { simulatorId: targetSim, range, seats: booking.leaseType === "DRY" ? "ALL" : Math.max(seats, 1), bookingId });
    return tx.booking.update({
      where: { id: bookingId },
      data: { simulatorId: targetSim, startAt: range.startAt, endAt: range.endAt },
    });
  });
}

/** Tugaskan instruktur ke booking; DB menolak bila instruktur sudah terjadwal. */
export async function assignInstructor(db: Tx, bookingId: string, instructorId: string) {
  const booking = await db.booking.findUniqueOrThrow({ where: { id: bookingId } });
  try {
    return await db.instructorBlock.create({
      data: { instructorId, bookingId, kind: "ASSIGNMENT", startAt: booking.startAt, endAt: booking.endAt },
    });
  } catch (err) {
    if (isExclusionViolation(err, "InstructorBlock_no_overlap")) throw new InstructorConflictError();
    throw err;
  }
}
