"use server";

import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { fail, success, type ActionState } from "@/lib/form";
import { acceptAssignment, addUnavailability, declineAssignment, InstructorConflictError, InstructorInputError, saveWorkPattern } from "@/lib/instructors";
import { COMPETENCIES } from "@/lib/competency";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";
import { BookingError, completeBooking } from "@/lib/bookings";
import { wibToDate, fmtShortDate } from "@/lib/time";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function canTeach(userId: string, role: string, bookingId: string) {
  if (role === "ADMIN") return true;
  return Boolean(await prisma.instructorBlock.findFirst({ where: { bookingId, instructorId: userId, releasedAt: null } }));
}

export async function addUnavailabilityAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("INSTRUCTOR");
  const startAt = wibToDate(str(fd, "startDate"), str(fd, "startTime") || "00:00");
  const endAt = wibToDate(str(fd, "endDate"), str(fd, "endTime") || "23:59");
  try {
    await addUnavailability(me, startAt, endAt, str(fd, "note") || undefined);
  } catch (e) {
    if (e instanceof InstructorConflictError || e instanceof InstructorInputError) return fail(e.message);
    throw e;
  }
  revalidatePath("/instructor/availability");
  return success("Ketersediaan diperbarui. Admin tidak bisa menugaskan Anda di rentang ini.");
}

export async function removeUnavailabilityAction(id: string) {
  const me = await assertRole("INSTRUCTOR");
  const n = await prisma.instructorBlock.updateMany({ where: { id, instructorId: me.id, kind: "UNAVAILABLE", releasedAt: null }, data: { releasedAt: new Date() } });
  if (n.count) await audit({ actor: me, action: "INSTRUCTOR_UNAVAILABILITY_REMOVED", targetType: "InstructorBlock", targetId: id });
  revalidatePath("/instructor/availability");
}

/** Logbook + penilaian kompetensi terstruktur. */
export async function saveLogbookAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("INSTRUCTOR", "ADMIN");
  const bookingId = str(fd, "bookingId");
  if (!(await canTeach(me.id, me.role, bookingId))) return fail("Anda tidak ditugaskan pada sesi ini");
  const notes = str(fd, "notes");
  if (notes.length < 5) return fail("Isi catatan sesi", { notes: ["Wajib diisi"] });
  const grades = COMPETENCIES.map((c) => ({ competency: c.code, score: Number(str(fd, `score_${c.code}`)), comment: str(fd, `comment_${c.code}`) || null })).filter((g) => g.score >= 1 && g.score <= 5);
  const entry = await prisma.logbookEntry.create({ data: { bookingId, instructorId: me.id, notes, result: str(fd, "result") || null, grades: { create: grades } } });
  await audit({ actor: me, action: "LOGBOOK_SAVED", targetType: "Booking", targetId: bookingId, metadata: { entryId: entry.id, grades: grades.length } });
  if (str(fd, "complete") === "1") {
    try {
      await completeBooking(me, bookingId);
    } catch (e) {
      if (e instanceof BookingError) return success(`Logbook disimpan. ${e.message}`);
      throw e;
    }
  }
  revalidatePath(`/instructor/sessions/${bookingId}`);
  return success("Logbook disimpan.");
}

/** Terbitkan sertifikat ber-QR untuk sesi yang sudah selesai. */
export async function issueCertificateAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("INSTRUCTOR", "ADMIN");
  const bookingId = str(fd, "bookingId");
  if (!(await canTeach(me.id, me.role, bookingId))) return fail("Anda tidak ditugaskan pada sesi ini");
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { program: true, simulator: true, user: { include: { profile: true } } } });
  if (b.status !== "COMPLETED") return fail("Tandai sesi selesai terlebih dahulu");
  const data = {
    participant: str(fd, "participant") || b.pilotName || b.user.profile?.fullName,
    program: b.program?.name ?? "Dry lease",
    aircraft: b.simulator.category,
    device: `${b.simulator.name}`,
    date: fmtShortDate(b.startAt),
    result: str(fd, "result") || "Satisfactory",
    instructor: me.fullName,
  };
  const qrValue = randomBytes(12).toString("base64url");
  await prisma.certificate.upsert({ where: { bookingId }, update: { data }, create: { bookingId, qrValue, data } });
  await audit({ actor: me, action: "CERTIFICATE_ISSUED", targetType: "Booking", targetId: bookingId });
  await notify({ userId: b.userId, kind: "certificate", link: `/user/bookings/${bookingId}`, title: `Sertifikat ${b.code} terbit`, body: `${data.program} — ${data.result}` });
  revalidatePath(`/instructor/sessions/${bookingId}`);
  return success("Sertifikat diterbitkan.");
}

export async function acceptAssignmentAction(blockId: string) {
  const me = await assertRole("INSTRUCTOR");
  await acceptAssignment(me, blockId);
  revalidatePath("/instructor");
}

export async function declineAssignmentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("INSTRUCTOR");
  try {
    await declineAssignment(me, str(fd, "blockId"), str(fd, "reason"));
  } catch (e) {
    if (e instanceof InstructorInputError) return fail(e.message);
    throw e;
  }
  revalidatePath("/instructor");
  return success("Penugasan ditolak. Admin diberi tahu dan sistem mencari instruktur pengganti.");
}

/** Pola kerja rutin: dipakai penugasan otomatis & asisten jadwal. Admin boleh mengubah milik instruktur lain. */
export async function saveWorkPatternAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("INSTRUCTOR", "ADMIN");
  const target = me.role === "ADMIN" ? str(fd, "instructorId") || me.id : me.id;
  const max = str(fd, "maxSessionsPerWeek");
  try {
    await saveWorkPattern(me, target, {
      workDays: fd.getAll("workDays").map(Number),
      sessions: fd.getAll("sessions").map(String).filter((x): x is "MORNING" | "AFTERNOON" => x === "MORNING" || x === "AFTERNOON"),
      categories: fd.getAll("categories").map(String).filter((x): x is "BOEING" | "AIRBUS" => x === "BOEING" || x === "AIRBUS"),
      maxSessionsPerWeek: max ? Number(max) : null,
    });
  } catch (e) {
    if (e instanceof InstructorInputError) return fail(e.message);
    throw e;
  }
  revalidatePath("/instructor/availability");
  revalidatePath(`/admin/users/${target}`);
  return success("Pola kerja disimpan. Penugasan baru hanya diberikan di hari & sesi ini.");
}
