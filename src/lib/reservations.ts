import { Prisma, type PrismaClient, type ReleaseReason } from "@/generated/prisma/client";

/**
 * Inti penjadwalan. Tidak ada "status slot" yang disimpan:
 * kursi simulator terisi hanya bila ada Reservation aktif (releasedAt IS NULL)
 * yang overlap. Database menolak overlap lewat exclusion constraint
 * "Reservation_no_overlap", jadi dua request bersamaan tidak bisa sama-sama lolos.
 */

type Tx = Prisma.TransactionClient | PrismaClient;

export class SlotConflictError extends Error {
  constructor(message = "Jadwal bentrok: kursi simulator sudah terisi pada rentang waktu tersebut") {
    super(message);
    this.name = "SlotConflictError";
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

/** Kursi yang masih kosong pada rentang waktu tertentu. */
export async function freeSeats(db: Tx, simulatorId: string, range: TimeRange): Promise<number[]> {
  const sim = await db.simulator.findUniqueOrThrow({ where: { id: simulatorId } });
  const taken = await db.reservation.findMany({
    where: {
      simulatorId,
      releasedAt: null,
      startAt: { lt: range.endAt },
      endAt: { gt: range.startAt },
    },
    select: { seat: true },
  });
  const used = new Set(taken.map((r) => r.seat));
  return Array.from({ length: sim.seatCount }, (_, i) => i + 1).filter((s) => !used.has(s));
}

/**
 * Pegang `seats` kursi untuk sebuah booking. Kalau kursi diambil orang lain
 * di antara pengecekan dan insert, constraint DB menolak dan kita lempar
 * SlotConflictError (transaksi pemanggil di-rollback).
 */
export async function holdSeats(
  db: Tx,
  args: { simulatorId: string; range: TimeRange; seats: number; bookingId?: string; kind?: "BOOKING" | "MAINTENANCE"; note?: string },
) {
  await releaseExpiredHolds(db, args.simulatorId);
  const free = await freeSeats(db, args.simulatorId, args.range);
  if (free.length < args.seats) throw new SlotConflictError();
  try {
    await db.reservation.createMany({
      data: free.slice(0, args.seats).map((seat) => ({
        simulatorId: args.simulatorId,
        seat,
        startAt: args.range.startAt,
        endAt: args.range.endAt,
        bookingId: args.bookingId,
        kind: args.kind ?? "BOOKING",
        note: args.note,
      })),
    });
  } catch (err) {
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
  const expired = await db.booking.findMany({
    where: {
      status: { in: ["PENDING_REVIEW", "WAIT_PAYMENT"] },
      holdExpiresAt: { lt: now },
      ...(simulatorId ? { simulatorId } : {}),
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
    await holdSeats(tx, { simulatorId: targetSim, range, seats: Math.max(seats, 1), bookingId });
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
