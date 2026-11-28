import "server-only";
import { prisma } from "./prisma";
import { assignInstructor, InstructorConflictError, isExclusionViolation } from "./reservations";

export class InstructorInputError extends Error {}
import type { CurrentUser } from "./auth";
import { audit, changes } from "./audit";
import { notify } from "./notify";
import { fmtRange } from "./time";
import { instructorStatuses } from "./instructor-availability";

/** Semua instruktur aktif + status bisa/tidak mengajar di rentang ini (beserta alasannya). */
export async function availableInstructors(startAt: Date, endAt: Date, opts: { category?: "BOEING" | "AIRBUS"; excludeBookingId?: string } = {}) {
  const list = await instructorStatuses({ startAt, endAt }, opts);
  return list.map((i) => ({ id: i.id, name: i.name, available: i.ok, reason: i.reason, weekLoad: i.weekLoad }));
}

export async function assignToBooking(actor: CurrentUser, bookingId: string, instructorId: string) {
  const [b, ins] = await Promise.all([
    prisma.booking.findUniqueOrThrow({ where: { id: bookingId } }),
    prisma.user.findUnique({ where: { id: instructorId } }),
  ]);
  if (!ins || ins.role !== "INSTRUCTOR" || !ins.isActive) throw new Error("Instruktur tidak valid");
  if (!["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"].includes(b.status)) throw new Error("Booking tidak aktif");
  const existing = await prisma.instructorBlock.findFirst({ where: { bookingId, instructorId, releasedAt: null } });
  if (existing) return;
  const sim = await prisma.simulator.findUniqueOrThrow({ where: { id: b.simulatorId } });
  const status = (await instructorStatuses(b, { category: sim.category, excludeBookingId: b.id })).find((x) => x.id === instructorId);
  await assignInstructor(prisma, bookingId, instructorId);
  // Di luar pola kerja tetap boleh oleh admin (override), tapi dicatat alasannya. Cuti/bentrok ditolak constraint DB.
  await audit({ actor, action: "INSTRUCTOR_ASSIGNED", targetType: "Booking", targetId: bookingId, metadata: { instructorId, override: status && !status.ok ? status.reason : null } });
  await notify({ userId: instructorId, kind: "instructor", link: `/instructor`, title: `Penugasan baru: ${b.code} (mohon konfirmasi)`, body: `Jadwal ${fmtRange(b.startAt, b.endAt)}. Terima atau tolak di dashboard instruktur.` });
}

export async function unassignFromBooking(actor: CurrentUser, bookingId: string, instructorId: string) {
  const n = await prisma.instructorBlock.updateMany({ where: { bookingId, instructorId, releasedAt: null }, data: { releasedAt: new Date() } });
  await audit({ actor, action: "INSTRUCTOR_UNASSIGNED", targetType: "Booking", targetId: bookingId, metadata: { instructorId } });
  if (n.count) {
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    await notify({ userId: instructorId, kind: "instructor", link: "/instructor", title: `Penugasan ${b.code} dibatalkan admin`, body: fmtRange(b.startAt, b.endAt), email: false });
  }
}

/** Instruktur menandai dirinya tidak tersedia (cuti, dinas, dll). */
export async function addUnavailability(actor: CurrentUser, startAt: Date, endAt: Date, note?: string) {
  if (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime())) throw new InstructorInputError("Tanggal/jam tidak valid");
  if (endAt <= startAt) throw new InstructorInputError("Jam selesai harus setelah jam mulai");
  try {
    const blk = await prisma.instructorBlock.create({ data: { instructorId: actor.id, kind: "UNAVAILABLE", startAt, endAt, note } });
    await audit({ actor, action: "INSTRUCTOR_UNAVAILABILITY_ADDED", targetType: "InstructorBlock", targetId: blk.id, metadata: { startAt: startAt.toISOString(), endAt: endAt.toISOString(), note: note ?? null } });
  } catch (e) {
    if (!isExclusionViolation(e)) throw e;
    throw new InstructorConflictError("Rentang ini bentrok dengan jadwal/penugasan Anda yang sudah ada. Hubungi admin untuk penugasan yang perlu dipindah.");
  }
}

export { InstructorConflictError };

/**
 * Penugasan otomatis: pilih instruktur yang bisa mengajar (jam kerja, kualifikasi, tidak bentrok)
 * dengan beban minggu itu paling ringan. Tidak melakukan apa-apa bila booking sudah punya instruktur.
 */
export async function autoAssignInstructor(bookingId: string, opts: { actor?: CurrentUser | null; exclude?: string[] } = {}) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { simulator: true, instructorBlocks: { where: { releasedAt: null } } } });
  if (b.leaseType !== "WET" || b.instructorBlocks.length > 0) return null;
  if (!["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"].includes(b.status)) return null;
  const { loadInstructorContext, statusesFrom } = await import("./instructor-availability");
  const ctx = await loadInstructorContext(b.startAt, b.endAt, b.id);
  const candidates = statusesFrom(ctx, b, b.simulator.category).filter((i) => i.ok && !opts.exclude?.includes(i.id));
  for (const c of candidates) {
    try {
      await assignInstructor(prisma, b.id, c.id);
    } catch (e) {
      if (e instanceof InstructorConflictError) continue; // keburu dipakai, coba kandidat berikutnya
      throw e;
    }
    await audit({ actor: opts.actor ?? null, action: "INSTRUCTOR_AUTO_ASSIGNED", targetType: "Booking", targetId: b.id, metadata: { instructorId: c.id, name: c.name, bebanMingguIni: c.weekLoad } });
    await notify({ userId: c.id, kind: "instructor", link: "/instructor", title: `Penugasan baru: ${b.code} (mohon konfirmasi)`, body: `Jadwal ${fmtRange(b.startAt, b.endAt)} di ${b.simulator.name}. Terima atau tolak di dashboard instruktur.` });
    return c;
  }
  const { notifyRole } = await import("./notify");
  await notifyRole(["ADMIN"], { kind: "instructor", link: `/admin/bookings/${b.id}`, title: `Tidak ada instruktur tersedia: ${b.code}`, body: `Jadwal ${fmtRange(b.startAt, b.endAt)}. Tugaskan manual atau pindahkan jadwal.` });
  await audit({ actor: opts.actor ?? null, action: "INSTRUCTOR_AUTO_ASSIGN_FAILED", targetType: "Booking", targetId: b.id });
  return null;
}

async function myAssignment(actor: CurrentUser, blockId: string) {
  const blk = await prisma.instructorBlock.findUnique({ where: { id: blockId }, include: { booking: { include: { simulator: true } } } });
  if (!blk || blk.instructorId !== actor.id || blk.kind !== "ASSIGNMENT" || blk.releasedAt || !blk.booking) throw new InstructorInputError("Penugasan tidak ditemukan");
  return blk as typeof blk & { booking: NonNullable<typeof blk.booking> };
}

export async function acceptAssignment(actor: CurrentUser, blockId: string) {
  const blk = await myAssignment(actor, blockId);
  if (blk.acceptedAt) return;
  await prisma.instructorBlock.update({ where: { id: blk.id }, data: { acceptedAt: new Date() } });
  await audit({ actor, action: "INSTRUCTOR_ASSIGNMENT_ACCEPTED", targetType: "Booking", targetId: blk.bookingId! });
}

/** Tolak penugasan: lepas, catat alasan, beri tahu admin, lalu cari pengganti otomatis. */
export async function declineAssignment(actor: CurrentUser, blockId: string, reason: string) {
  const blk = await myAssignment(actor, blockId);
  if (reason.trim().length < 3) throw new InstructorInputError("Tuliskan alasan penolakan");
  await prisma.instructorBlock.update({ where: { id: blk.id }, data: { releasedAt: new Date(), note: `Ditolak: ${reason.trim()}` } });
  await audit({ actor, action: "INSTRUCTOR_ASSIGNMENT_DECLINED", targetType: "Booking", targetId: blk.bookingId!, message: reason.trim() });
  const replacement = await autoAssignInstructor(blk.bookingId!, { actor, exclude: [actor.id] });
  const { notifyRole } = await import("./notify");
  await notifyRole(["ADMIN"], {
    kind: "instructor",
    link: `/admin/bookings/${blk.bookingId}`,
    title: `${actor.fullName} menolak penugasan ${blk.booking.code}`,
    body: `Alasan: ${reason.trim()}. ${replacement ? `Diganti otomatis oleh ${replacement.name}.` : "Belum ada pengganti, mohon tugaskan manual."}`,
  });
  return replacement;
}

export type WorkPattern = { workDays: number[]; sessions: ("MORNING" | "AFTERNOON")[]; categories: ("BOEING" | "AIRBUS")[]; maxSessionsPerWeek: number | null };

/** Pola kerja rutin instruktur. Bisa diubah instruktur sendiri atau admin; perubahan dicatat dari→ke. */
export async function saveWorkPattern(actor: CurrentUser, instructorId: string, p: WorkPattern) {
  if (actor.role !== "ADMIN" && actor.id !== instructorId) throw new InstructorInputError("Tidak diizinkan");
  const target = await prisma.user.findUnique({ where: { id: instructorId } });
  if (!target || target.role !== "INSTRUCTOR") throw new InstructorInputError("Instruktur tidak ditemukan");
  const workDays = [...new Set(p.workDays.filter((d) => d >= 0 && d <= 6))].sort();
  if (!workDays.length) throw new InstructorInputError("Pilih minimal satu hari kerja");
  if (!p.sessions.length) throw new InstructorInputError("Pilih minimal satu sesi");
  if (p.maxSessionsPerWeek !== null && (p.maxSessionsPerWeek < 1 || p.maxSessionsPerWeek > 30)) throw new InstructorInputError("Batas sesi per minggu 1–30");
  const data = { workDays, sessions: [...new Set(p.sessions)], categories: [...new Set(p.categories)], maxSessionsPerWeek: p.maxSessionsPerWeek };
  const before = await prisma.instructorSetting.findUnique({ where: { userId: instructorId } });
  await prisma.instructorSetting.upsert({ where: { userId: instructorId }, update: data, create: { userId: instructorId, ...data } });
  await audit({ actor, action: "INSTRUCTOR_PATTERN_UPDATED", targetType: "User", targetId: instructorId, metadata: changes(before, data) });
}
