import "server-only";
import { prisma } from "./prisma";
import { audit, changes } from "./audit";
import { fmtRange } from "./time";
import type { CurrentUser } from "./auth";

/**
 * Jam aktual pemakaian simulator (mulai/selesai di perangkat). Berbeda dari jam jadwal:
 * sesi bisa mulai terlambat atau selesai lebih cepat. Instruktur (untuk sesi yang ia ajar),
 * petugas 142, dan admin bisa mengubahnya KAPAN SAJA (tanpa penguncian); setiap perubahan
 * tercatat di audit log (siapa, kapan, nilai lama → baru). Laporan jam simulator & flight hours
 * memakai jam aktual (lihat actualHours di time.ts).
 */
export class ActualHoursError extends Error {}

export type ActualTarget = { type: "booking" | "guest"; id: string };

const EDITABLE_STATUSES = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED", "COMPLETED"];
const MAX_HOURS = 16;
const WINDOW_MS = 24 * 3_600_000;

export function validateActual(scheduled: { startAt: Date; endAt: Date }, actual: { startAt: Date; endAt: Date }) {
  if (Number.isNaN(actual.startAt.getTime()) || Number.isNaN(actual.endAt.getTime())) throw new ActualHoursError("Tanggal/jam tidak valid");
  if (actual.endAt <= actual.startAt) throw new ActualHoursError("Jam selesai aktual harus setelah jam mulai");
  if (actual.endAt.getTime() - actual.startAt.getTime() > MAX_HOURS * 3_600_000) throw new ActualHoursError(`Durasi aktual maksimal ${MAX_HOURS} jam`);
  // Penjaga salah ketik tanggal: jam aktual harus di sekitar jadwal (±24 jam).
  if (Math.abs(actual.startAt.getTime() - scheduled.startAt.getTime()) > WINDOW_MS) throw new ActualHoursError("Jam mulai aktual terlalu jauh dari jadwal (maks. ±24 jam). Bila jadwalnya pindah, geser booking-nya.");
}

async function canEditBooking(actor: CurrentUser, bookingId: string) {
  if (actor.role === "ADMIN" || actor.role === "OPS142") return true;
  if (actor.role !== "INSTRUCTOR") return false;
  // Instruktur: hanya sesi yang saat ini ditugaskan kepadanya (penugasan yang ditolak/dilepas/diganti tidak berlaku).
  const blk = await prisma.instructorBlock.findFirst({ where: { bookingId, instructorId: actor.id, kind: "ASSIGNMENT", releasedAt: null } });
  return Boolean(blk);
}

/**
 * Simpan jam aktual. `actual = null` mengembalikan ke jam jadwal (kolom dikosongkan).
 */
export async function setActualHours(actor: CurrentUser, target: ActualTarget, actual: { startAt: Date; endAt: Date } | null, note?: string) {
  if (target.type === "booking") {
    const b = await prisma.booking.findUnique({ where: { id: target.id } });
    if (!b) throw new ActualHoursError("Booking tidak ditemukan");
    if (!(await canEditBooking(actor, b.id))) throw new ActualHoursError("Anda tidak punya akses mengubah jam aktual sesi ini");
    if (!EDITABLE_STATUSES.includes(b.status)) throw new ActualHoursError("Jam aktual hanya untuk booking aktif atau selesai");
    if (actual) validateActual(b, actual);
    const data = { actualStartAt: actual?.startAt ?? null, actualEndAt: actual?.endAt ?? null };
    const diff = changes({ actualStartAt: b.actualStartAt, actualEndAt: b.actualEndAt }, data);
    if (!Object.keys(diff).length) return { changed: false };
    await prisma.booking.update({ where: { id: b.id }, data });
    await audit({
      actor,
      action: "ACTUAL_HOURS_UPDATED",
      targetType: "Booking",
      targetId: b.id,
      message: actual ? `Jam aktual ${b.code}: ${fmtRange(actual.startAt, actual.endAt)}` : `Jam aktual ${b.code} dikembalikan ke jadwal`,
      metadata: { ...diff, jadwal: { startAt: b.startAt.toISOString(), endAt: b.endAt.toISOString() }, catatan: note?.trim() || null },
    });
    return { changed: true };
  }
  if (actor.role !== "ADMIN" && actor.role !== "OPS142") throw new ActualHoursError("Hanya petugas 142 / admin yang bisa mengubah jam pemakaian tamu");
  const g = await prisma.guestUse.findUnique({ where: { id: target.id } });
  if (!g || g.cancelledAt) throw new ActualHoursError("Pemakaian tamu tidak ditemukan");
  if (actual) validateActual(g, actual);
  const data = { actualStartAt: actual?.startAt ?? null, actualEndAt: actual?.endAt ?? null };
  const diff = changes({ actualStartAt: g.actualStartAt, actualEndAt: g.actualEndAt }, data);
  if (!Object.keys(diff).length) return { changed: false };
  await prisma.guestUse.update({ where: { id: g.id }, data });
  await audit({
    actor,
    action: "ACTUAL_HOURS_UPDATED",
    targetType: "GuestUse",
    targetId: g.id,
    message: actual ? `Jam aktual tamu ${g.guestName}: ${fmtRange(actual.startAt, actual.endAt)}` : `Jam aktual tamu ${g.guestName} dikembalikan ke jadwal`,
    metadata: { ...diff, jadwal: { startAt: g.startAt.toISOString(), endAt: g.endAt.toISOString() }, catatan: note?.trim() || null },
  });
  return { changed: true };
}

/** Riwayat perubahan jam aktual (dari audit log) untuk ditampilkan di detail. */
export async function actualHoursHistory(actor: CurrentUser, target: ActualTarget) {
  const allowed = target.type === "booking" ? await canEditBooking(actor, target.id) : actor.role === "ADMIN" || actor.role === "OPS142";
  if (!allowed) throw new ActualHoursError("Anda tidak punya akses melihat riwayat jam aktual ini");
  return prisma.auditLog.findMany({
    where: { action: "ACTUAL_HOURS_UPDATED", targetType: target.type === "booking" ? "Booking" : "GuestUse", targetId: target.id },
    include: { actor: { select: { username: true, profile: { select: { fullName: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}
