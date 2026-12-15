"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { fail, formObject, success, zodFail, type ActionState } from "@/lib/form";
import { audit, changes } from "@/lib/audit";
import { businessSchema, opsSettingsSchema, saveBusinessSettings, saveOpsSettings } from "@/lib/settings";
import { notify } from "@/lib/notify";
import { approveBooking, BookingError, cancelBooking, completeBooking, createBooking, moveBooking, rejectBooking } from "@/lib/bookings";
import { holdSeats, InstructorConflictError, SlotConflictError } from "@/lib/reservations";
import { assignToBooking, unassignFromBooking } from "@/lib/instructors";
import { DiscountError } from "@/lib/discounts";
import { hashPassword, passwordSchema } from "@/lib/password";
import { userHistory } from "@/lib/user-history";
import { isReservedEmail, isShielded, SHIELDED_MESSAGE } from "@/lib/super-admin";
import { isSuperAdmin } from "@/lib/log-gate";
import { sessionRange, wibToDate, type WetSession } from "@/lib/time";
import { applySuggestion, relocateBookings } from "@/lib/scheduling-assistant";
import { findDuplicateCompany, tidyCompanyName } from "@/lib/company-name";

function handle(e: unknown): ActionState {
  if (e instanceof BookingError || e instanceof SlotConflictError || e instanceof InstructorConflictError || e instanceof DiscountError) return fail(e.message);
  if (e instanceof Error && /tidak valid|tidak aktif/.test(e.message)) return fail(e.message);
  throw e;
}
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

// ───────────── Booking ─────────────
export async function approveBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  try {
    await approveBooking(me, str(fd, "bookingId"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/admin/bookings");
  return success("Booking disetujui, tagihan dikirim ke pengguna.");
}

export async function rejectBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const reason = str(fd, "reason");
  if (reason.length < 5) return fail("Tulis alasan penolakan", { reason: ["Minimal 5 karakter"] });
  try {
    await rejectBooking(me, str(fd, "bookingId"), reason);
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/admin/bookings");
  return success("Booking ditolak dan slot dilepas.");
}

export async function cancelBookingAdminAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const reason = str(fd, "reason");
  if (reason.length < 5) return fail("Tulis alasan pembatalan", { reason: ["Minimal 5 karakter"] });
  try {
    await cancelBooking(me, str(fd, "bookingId"), reason);
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/admin/bookings");
  return success("Booking dibatalkan, slot dilepas.");
}

export async function moveBookingAdminAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "bookingId");
  const date = str(fd, "date");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pilih tanggal");
  const mode = str(fd, "session");
  const range = mode === "CUSTOM" ? { startAt: wibToDate(date, str(fd, "startTime")), endAt: wibToDate(date, str(fd, "endTime")) } : sessionRange(date, mode as WetSession);
  try {
    await moveBooking(me, id, range, str(fd, "simulatorId") || undefined);
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/bookings/${id}`);
  return success("Jadwal dipindah. Slot lama langsung tersedia lagi.");
}

export async function applySuggestionAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "bookingId");
  const session = str(fd, "session") as WetSession | "CUSTOM";
  if (!["MORNING", "AFTERNOON", "FULL_DAY", "CUSTOM"].includes(session)) return fail("Sesi tidak valid");
  const startAt = new Date(str(fd, "startAt"));
  const endAt = new Date(str(fd, "endAt"));
  if (session === "CUSTOM" && (Number.isNaN(startAt.getTime()) || Number.isNaN(endAt.getTime()))) return fail("Jam saran tidak valid");
  try {
    const r = await applySuggestion(me, id, { simulatorId: str(fd, "simulatorId"), date: str(fd, "date"), session, startAt, endAt, instructorId: str(fd, "instructorId") || null });
    revalidatePath(`/admin/bookings/${id}`);
    return success(`Jadwal dipindah sesuai saran${r.instructorAssigned ? " dan instruktur sudah ditugaskan" : ""}. Peserta sudah diberi tahu.`);
  } catch (e) {
    return handle(e);
  }
}

export async function completeBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN", "INSTRUCTOR");
  try {
    await completeBooking(me, str(fd, "bookingId"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/admin/bookings");
  return success("Sesi ditandai selesai.");
}

export async function assignInstructorAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const bookingId = str(fd, "bookingId");
  try {
    await assignToBooking(me, bookingId, str(fd, "instructorId"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/bookings/${bookingId}`);
  return success("Instruktur ditugaskan.");
}

export async function unassignInstructorAction(bookingId: string, instructorId: string) {
  const me = await assertRole("ADMIN");
  await unassignFromBooking(me, bookingId, instructorId);
  revalidatePath(`/admin/bookings/${bookingId}`);
}

const staffBookSchema = z.object({
  userId: z.string().min(1, "Pilih pengguna"),
  simulatorId: z.string().min(1, "Pilih simulator"),
  leaseType: z.enum(["WET", "DRY"]),
  programId: z.string().optional(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pilih tanggal"),
  session: z.string(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  personCount: z.coerce.number().int().min(1).max(4),
  pilotName: z.string().optional(),
  notes: z.string().optional(),
});

/** Booking oleh staf atas nama pengguna (telepon/walk-in). */
export async function staffBookAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const parsed = staffBookSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const range = d.session === "CUSTOM" ? { startAt: wibToDate(d.date, d.startTime ?? ""), endAt: wibToDate(d.date, d.endTime ?? "") } : sessionRange(d.date, d.session as WetSession);
  let id: string;
  try {
    const b = await createBooking(me, { userId: d.userId, simulatorId: d.simulatorId, leaseType: d.leaseType, programId: d.leaseType === "WET" ? (d.programId ?? null) : null, personCount: d.personCount, pilotName: d.pilotName, notes: d.notes, ...range });
    id = b.id;
  } catch (e) {
    return handle(e);
  }
  redirect(`/admin/bookings/${id}`);
}

// ───────────── Verifikasi ─────────────
export async function reviewProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "profileId");
  const approve = str(fd, "decision") === "APPROVED";
  const note = str(fd, "note");
  if (!approve && note.length < 5) return fail("Tulis alasan penolakan");
  const target = await prisma.profile.findUnique({ where: { id }, select: { userId: true } });
  if (target && (await isShielded(me, target.userId))) return fail(SHIELDED_MESSAGE);
  const p = await prisma.profile.update({ where: { id }, data: { status: approve ? "APPROVED" : "REJECTED", reviewedById: me.id, reviewedAt: new Date(), reviewNote: note || null } });
  await audit({ actor: me, action: approve ? "PROFILE_APPROVED" : "PROFILE_REJECTED", targetType: "Profile", targetId: id, message: note });
  await notify({ userId: p.userId, kind: "verification", link: "/user/profile", title: approve ? "Profil Anda terverifikasi" : "Profil Anda perlu diperbaiki", body: approve ? "Booking berikutnya bisa langsung dibayar." : `Catatan admin: ${note}` });
  revalidatePath("/admin/verifications");
  return success(approve ? "Profil disetujui." : "Profil ditolak.");
}

export async function reviewDocumentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "documentId");
  const approve = str(fd, "decision") === "APPROVED";
  const note = str(fd, "note");
  if (!approve && note.length < 5) return fail("Tulis alasan penolakan");
  const expiresAt = str(fd, "expiresAt");
  const target = await prisma.document.findUnique({ where: { id }, select: { profile: { select: { userId: true } } } });
  if (target && (await isShielded(me, target.profile.userId))) return fail(SHIELDED_MESSAGE);
  const doc = await prisma.document.update({
    where: { id },
    // Admin bisa mengoreksi tanggal kedaluwarsa sesuai dokumen asli.
    data: { status: approve ? "APPROVED" : "REJECTED", reviewedById: me.id, reviewedAt: new Date(), reviewNote: note || null, ...(expiresAt ? { expiresAt: new Date(expiresAt + "T00:00:00Z") } : {}) },
    include: { profile: true },
  });
  await audit({ actor: me, action: approve ? "DOCUMENT_APPROVED" : "DOCUMENT_REJECTED", targetType: "Document", targetId: id, message: note });
  await notify({ userId: doc.profile.userId, kind: "verification", link: "/user/documents", title: approve ? "Dokumen disetujui" : "Dokumen ditolak", body: approve ? `${doc.type} sudah diverifikasi.` : `${doc.type}: ${note}` });
  revalidatePath("/admin/verifications");
  return success(approve ? "Dokumen disetujui." : "Dokumen ditolak.");
}

// ───────────── Pengguna ─────────────
const staffSchema = z.object({
  fullName: z.string().trim().min(3),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._]{4,30}$/, "4–30 karakter"),
  email: z.email().trim().toLowerCase(),
  role: z.enum(["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142"]),
  password: passwordSchema,
});

export async function createUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const parsed = staffSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  if (isReservedEmail(d.email) && !isSuperAdmin(me)) return fail(SHIELDED_MESSAGE, { email: ["Email khusus super admin"] });
  if (await prisma.user.findFirst({ where: { OR: [{ username: d.username }, { email: d.email }] } })) return fail("Username atau email sudah terdaftar");
  const u = await prisma.user.create({
    data: { username: d.username, email: d.email, role: d.role, emailVerifiedAt: new Date(), passwordHash: await hashPassword(d.password), profile: { create: { fullName: d.fullName, status: d.role === "USER" ? "PENDING" : "APPROVED" } } },
  });
  await audit({ actor: me, action: "USER_CREATED", targetType: "User", targetId: u.id, metadata: { role: d.role } });
  revalidatePath("/admin/users");
  return success(`Akun ${d.username} dibuat. Minta pengguna mengganti password setelah login pertama.`);
}

export async function updateUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "userId");
  const role = str(fd, "role") as "USER" | "ADMIN" | "FINANCE" | "INSTRUCTOR" | "REPORT" | "OPS142";
  if (!["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142"].includes(role)) return fail("Peran tidak valid");
  const isActive = str(fd, "isActive") === "1";
  const companyId = str(fd, "companyId") || null;
  const companyRole = companyId ? ((str(fd, "companyRole") || "MEMBER") as "MANAGER" | "MEMBER") : null;
  if (id === me.id && (role !== "ADMIN" || !isActive)) return fail("Anda tidak bisa menurunkan peran atau menonaktifkan akun sendiri");
  if (await isShielded(me, id)) return fail(SHIELDED_MESSAGE);
  const before = await prisma.user.findUniqueOrThrow({ where: { id } });
  if (isSuperAdmin(before) && role !== "ADMIN") return fail("Peran akun super admin harus tetap ADMIN");
  // Instruktur yang masih punya tugas mendatang tidak boleh kehilangan peran/akses sebelum tugasnya dilepas.
  if (before.role === "INSTRUCTOR" && (role !== "INSTRUCTOR" || !isActive)) {
    const upcoming = await prisma.instructorBlock.count({ where: { instructorId: id, bookingId: { not: null }, releasedAt: null, endAt: { gt: new Date() } } });
    if (upcoming > 0) return fail(`Instruktur ini masih punya ${upcoming} penugasan mendatang. Lepas atau ganti instrukturnya di halaman booking terlebih dahulu.`);
  }
  await prisma.user.update({
    where: { id },
    data: { role, isActive, companyId, companyRole, ...(before.role !== role || before.isActive !== isActive ? { sessionVersion: { increment: 1 } } : {}) },
  });
  await audit({ actor: me, action: "USER_UPDATED", targetType: "User", targetId: id, metadata: { role, isActive, companyId, companyRole } });
  revalidatePath(`/admin/users/${id}`);
  revalidatePath("/admin/users");
  return success("Pengguna diperbarui.");
}

const identitySchema = z.object({
  userId: z.string().min(1),
  fullName: z.string().trim().min(3, "Nama minimal 3 karakter").max(100),
  username: z.string().trim().toLowerCase().regex(/^[a-z0-9._]{4,30}$/, "4 sampai 30 karakter: huruf kecil, angka, titik, garis bawah"),
  email: z.email("Email tidak valid").trim().toLowerCase(),
  phone: z.string().trim().max(30).optional(),
});

export async function updateUserIdentityAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const parsed = identitySchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const before = await prisma.user.findUnique({ where: { id: d.userId }, include: { profile: true } });
  if (!before) return fail("Pengguna tidak ditemukan");
  if (await isShielded(me, d.userId)) return fail(SHIELDED_MESSAGE);
  if (isReservedEmail(d.email) && !isSuperAdmin(me)) return fail(SHIELDED_MESSAGE, { email: ["Email khusus super admin"] });
  const taken = await prisma.user.findFirst({ where: { id: { not: d.userId }, OR: [{ username: d.username }, { email: d.email }] }, select: { username: true } });
  if (taken) return fail("Akun lain sudah memakai data ini", taken.username === d.username ? { username: ["Username sudah dipakai"] } : { email: ["Email sudah terdaftar"] });
  const emailChanged = before.email !== d.email;
  const profile = { fullName: d.fullName, phone: d.phone || null };
  await prisma.$transaction([
    prisma.user.update({
      where: { id: d.userId },
      // Ganti email = ganti jalur pemulihan akun, jadi sesi lama dicabut (kecuali akun sendiri).
      data: { username: d.username, email: d.email, ...(emailChanged && d.userId !== me.id ? { sessionVersion: { increment: 1 } } : {}) },
    }),
    prisma.profile.upsert({ where: { userId: d.userId }, update: profile, create: { userId: d.userId, ...profile, status: before.role === "USER" ? "PENDING" : "APPROVED" } }),
    // Kode OTP yang terkirim ke email lama tidak boleh dipakai lagi.
    ...(emailChanged ? [prisma.otpCode.deleteMany({ where: { userId: d.userId } })] : []),
  ]);
  await audit({
    actor: me,
    action: "USER_IDENTITY_UPDATED",
    targetType: "User",
    targetId: d.userId,
    metadata: changes({ username: before.username, email: before.email, fullName: before.profile?.fullName, phone: before.profile?.phone }, { username: d.username, email: d.email, ...profile }),
  });
  revalidatePath(`/admin/users/${d.userId}`);
  revalidatePath("/admin/users");
  return success("Data pengguna disimpan.");
}

export async function adminResetPasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "userId");
  if (id === me.id) return fail("Untuk akun sendiri, ganti password lewat menu Akun");
  if (await isShielded(me, id)) return fail(SHIELDED_MESSAGE);
  const parsed = passwordSchema.safeParse(String(fd.get("password") ?? ""));
  if (!parsed.success) return fail("Periksa password baru", { password: [parsed.error.issues[0].message] });
  if (!(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) return fail("Pengguna tidak ditemukan");
  await prisma.$transaction([
    prisma.user.update({ where: { id }, data: { passwordHash: await hashPassword(parsed.data), sessionVersion: { increment: 1 } } }),
    prisma.otpCode.deleteMany({ where: { userId: id } }),
  ]);
  await audit({ actor: me, action: "USER_PASSWORD_RESET_BY_ADMIN", targetType: "User", targetId: id });
  return success("Password diganti dan sesi pengguna dikeluarkan. Sampaikan password baru lewat jalur yang aman.");
}

/** Hapus permanen hanya untuk akun tanpa riwayat. Akun dengan riwayat cukup dinonaktifkan. */
export async function deleteUserAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "userId");
  if (id === me.id) return fail("Anda tidak bisa menghapus akun sendiri");
  if (await isShielded(me, id)) return fail(SHIELDED_MESSAGE);
  const u = await prisma.user.findUnique({ where: { id }, include: { profile: { include: { documents: { select: { storageKey: true } } } } } });
  if (!u) return fail("Pengguna tidak ditemukan");
  if (str(fd, "confirmUsername").toLowerCase() !== u.username.toLowerCase()) return fail("Username konfirmasi tidak cocok", { confirmUsername: [`Ketik ${u.username}`] });
  const history = await userHistory(id);
  if (history.length) return fail(`Akun tidak bisa dihapus karena punya riwayat: ${history.join(", ")}. Ubah statusnya menjadi Nonaktif.`);
  await prisma.$transaction([
    prisma.user.delete({ where: { id } }),
    prisma.storedFile.deleteMany({ where: { key: { in: u.profile?.documents.map((x) => x.storageKey) ?? [] } } }),
  ]);
  await audit({ actor: me, action: "USER_DELETED", targetType: "User", targetId: id, metadata: { username: u.username, email: u.email, role: u.role } });
  revalidatePath("/admin/users");
  redirect("/admin/users?deleted=1");
}

// ───────────── Perusahaan ─────────────
export async function saveCompanyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "companyId");
  const data = {
    name: tidyCompanyName(str(fd, "name")),
    kind: (["AIRLINE", "ATO", "OTHER"].includes(str(fd, "kind")) ? str(fd, "kind") : "OTHER") as "AIRLINE" | "ATO" | "OTHER",
    npwp: str(fd, "npwp") || null,
    address: str(fd, "address") || null,
    billingEmail: str(fd, "billingEmail") || null,
    ...(fd.has("depositPercent") ? { depositPercent: str(fd, "depositPercent") ? Math.min(100, Math.max(1, Number(str(fd, "depositPercent")))) : null } : {}),
    ...(fd.has("picName") ? { picName: str(fd, "picName") || null, picTitle: str(fd, "picTitle") || null, picPhone: str(fd, "picPhone") || null } : {}),
  };
  if (data.name.length < 2) return fail("Nama perusahaan wajib diisi");
  if (fd.has("depositPercent") && str(fd, "depositPercent")) {
    const dp = Number(str(fd, "depositPercent"));
    if (!Number.isFinite(dp) || dp < 1 || dp > 100) return fail("Uang muka (DP) harus 1–100%, atau kosongkan bila bayar penuh", { depositPercent: ["1–100%"] });
  }
  if (findDuplicateCompany(data.name, await prisma.company.findMany({ select: { id: true, name: true } }), id || undefined)) return fail("Nama perusahaan sudah ada (huruf besar/kecil, spasi, dan tanda baca diabaikan)");
  try {
    const before = id ? await prisma.company.findUnique({ where: { id } }) : null;
    const c = id ? await prisma.company.update({ where: { id }, data }) : await prisma.company.create({ data });
    await audit({ actor: me, action: id ? "COMPANY_UPDATED" : "COMPANY_CREATED", targetType: "Company", targetId: c.id, metadata: { changed: changes(before, data) } });
    if (!id) redirect(`/admin/companies/${c.id}`);
  } catch (e) {
    if (e instanceof Error && "code" in e && (e as { code?: string }).code === "P2002") return fail("Nama perusahaan sudah ada");
    throw e;
  }
  revalidatePath("/admin/companies");
  return success("Perusahaan disimpan.");
}

export async function addContractPriceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const companyId = str(fd, "companyId");
  const amount = Number(str(fd, "amount"));
  if (!str(fd, "priceKey") || !(amount > 0) || !str(fd, "validFrom")) return fail("Lengkapi item, harga, dan tanggal mulai");
  const cp = await prisma.contractPrice.create({
    data: { companyId, priceKey: str(fd, "priceKey"), amount, validFrom: new Date(str(fd, "validFrom") + "T00:00:00Z"), validTo: str(fd, "validTo") ? new Date(str(fd, "validTo") + "T00:00:00Z") : null },
  });
  await audit({ actor: me, action: "CONTRACT_PRICE_ADDED", targetType: "Company", targetId: companyId, metadata: { priceKey: cp.priceKey, amount: cp.amount, validFrom: cp.validFrom.toISOString(), validTo: cp.validTo?.toISOString() ?? null } });
  revalidatePath(`/admin/companies/${companyId}`);
  return success("Harga kontrak ditambahkan.");
}

export async function deleteContractPriceAction(id: string, companyId: string) {
  const me = await assertRole("ADMIN");
  const cp = await prisma.contractPrice.delete({ where: { id } });
  await audit({ actor: me, action: "CONTRACT_PRICE_DELETED", targetType: "Company", targetId: companyId, metadata: { priceKey: cp.priceKey, amount: cp.amount } });
  revalidatePath(`/admin/companies/${companyId}`);
}

export async function addQuotaAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const companyId = str(fd, "companyId");
  const hours = Number(str(fd, "hours"));
  if (!(hours > 0) || !str(fd, "periodStart") || !str(fd, "periodEnd")) return fail("Lengkapi periode dan jumlah jam");
  await prisma.companyQuota.create({ data: { companyId, hours, periodStart: new Date(str(fd, "periodStart") + "T00:00:00Z"), periodEnd: new Date(str(fd, "periodEnd") + "T00:00:00Z"), note: str(fd, "note") || null } });
  await audit({ actor: me, action: "COMPANY_QUOTA_ADDED", targetType: "Company", targetId: companyId, metadata: { hours, periodStart: str(fd, "periodStart"), periodEnd: str(fd, "periodEnd") } });
  revalidatePath(`/admin/companies/${companyId}`);
  return success("Kuota ditambahkan.");
}

// ───────────── Simulator, program, maintenance ─────────────
/** Unit simulator fisik (mis. 1 Boeing, 1 Airbus). Kursi & jadwal milik unit. */
export async function saveUnitAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "unitId");
  const data = {
    code: str(fd, "code").toUpperCase(),
    name: str(fd, "name"),
    category: str(fd, "category") as "AIRBUS" | "BOEING",
    seatCount: Math.max(1, Number(str(fd, "seatCount") || 2)),
    isActive: str(fd, "isActive") !== "0",
  };
  if (!data.code || !data.name) return fail("Kode dan nama wajib diisi");
  try {
    const before = id ? await prisma.simulatorUnit.findUnique({ where: { id } }) : null;
    const u = await prisma.$transaction(async (tx) => {
      const unit = id ? await tx.simulatorUnit.update({ where: { id }, data }) : await tx.simulatorUnit.create({ data });
      // Mode-mode di unit ini mengikuti pesawat unitnya.
      await tx.simulator.updateMany({ where: { unitId: unit.id }, data: { category: unit.category } });
      return unit;
    });
    await audit({ actor: me, action: id ? "SIMULATOR_UNIT_UPDATED" : "SIMULATOR_UNIT_CREATED", targetType: "SimulatorUnit", targetId: u.id, metadata: { changed: changes(before, data) } });
  } catch (e) {
    if (e instanceof Error && /seat .* exceeds/.test(e.message)) return fail("Jumlah kursi tidak bisa dikurangi karena ada reservasi aktif di kursi tersebut");
    if (e instanceof Error && "code" in e && (e as { code?: string }).code === "P2002") return fail("Kode unit sudah dipakai");
    throw e;
  }
  revalidatePath("/admin/simulators");
  return success("Unit disimpan.");
}

/** Mode booking (FFS/FTD) pada sebuah unit fisik, dengan tarif dry lease-nya sendiri. */
export async function saveSimulatorAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "simulatorId");
  const unit = await prisma.simulatorUnit.findUnique({ where: { id: str(fd, "unitId") } });
  if (!unit) return fail("Pilih unit simulator");
  const data = {
    code: str(fd, "code").toUpperCase(),
    name: str(fd, "name"),
    unitId: unit.id,
    category: unit.category,
    deviceType: str(fd, "deviceType") as "FFS" | "FTD",
    dryRatePerHour: Math.max(0, Number(str(fd, "dryRatePerHour") || 0)),
    isActive: str(fd, "isActive") !== "0",
  };
  if (!data.code || !data.name) return fail("Kode dan nama wajib diisi");
  try {
    const before = id ? await prisma.simulator.findUnique({ where: { id } }) : null;
    if (before && before.unitId !== data.unitId && (await prisma.reservation.count({ where: { simulatorId: id, releasedAt: null, endAt: { gt: new Date() } } })))
      return fail("Mode ini masih punya jadwal aktif; tidak bisa dipindah ke unit lain");
    const s = id ? await prisma.simulator.update({ where: { id }, data }) : await prisma.simulator.create({ data });
    await audit({ actor: me, action: id ? "SIMULATOR_UPDATED" : "SIMULATOR_CREATED", targetType: "Simulator", targetId: s.id, metadata: { changed: changes(before, data) } });
  } catch (e) {
    if (e instanceof Error && "code" in e && (e as { code?: string }).code === "P2002") return fail("Kode/nama sudah dipakai, atau unit ini sudah punya mode tersebut");
    throw e;
  }
  revalidatePath("/admin/simulators");
  return success("Mode simulator disimpan.");
}

export async function saveProgramAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "programId");
  const data = {
    code: str(fd, "code").toUpperCase(),
    name: str(fd, "name"),
    category: str(fd, "category") as "AIRBUS" | "BOEING",
    deviceType: (str(fd, "deviceType") || "FFS") as "FFS" | "FTD",
    pricePerPersonSession: Math.max(0, Number(str(fd, "price") || 0)),
    description: str(fd, "description") || null,
    sortOrder: Number(str(fd, "sortOrder") || 0),
    isActive: str(fd, "isActive") !== "0",
  };
  if (!data.code || !data.name || !data.pricePerPersonSession) return fail("Kode, nama, dan harga wajib diisi");
  try {
    const before = id ? await prisma.trainingProgram.findUnique({ where: { id } }) : null;
    const p = id ? await prisma.trainingProgram.update({ where: { id }, data }) : await prisma.trainingProgram.create({ data });
    await audit({ actor: me, action: id ? "PROGRAM_UPDATED" : "PROGRAM_CREATED", targetType: "TrainingProgram", targetId: p.id, metadata: { changed: changes(before, data) } });
  } catch (e) {
    if (e instanceof Error && "code" in e && (e as { code?: string }).code === "P2002") return fail("Kode program sudah dipakai");
    throw e;
  }
  revalidatePath("/admin/pricing");
  return success("Program disimpan.");
}

/**
 * Jadwalkan maintenance: kunci semua kursi. Booking yang bentrok tidak dihapus diam-diam —
 * admin harus memindah/membatalkannya dulu (daftar bentrok ditampilkan).
 */
export async function addMaintenanceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const unitId = str(fd, "unitId");
  const startAt = wibToDate(str(fd, "startDate"), str(fd, "startTime") || "00:00");
  const endAt = wibToDate(str(fd, "endDate"), str(fd, "endTime") || "23:59");
  if (!(endAt > startAt)) return fail("Waktu selesai harus setelah waktu mulai");
  // Maintenance mengunci unit fisik, jadi FFS dan FTD sama-sama tertutup.
  const sim = await prisma.simulator.findFirst({ where: { unitId }, orderBy: { deviceType: "asc" } });
  if (!sim) return fail("Unit belum punya mode FFS/FTD");
  const clashes = await prisma.reservation.findMany({
    where: { unitId, releasedAt: null, kind: "BOOKING", startAt: { lt: endAt }, endAt: { gt: startAt } },
    include: { booking: { select: { code: true } } },
  });
  let relocated = "";
  if (clashes.length) {
    const codes = [...new Set(clashes.map((c) => c.booking?.code))].join(", ");
    if (fd.get("autoRelocate") !== "on") return fail(`Ada booking aktif di rentang ini: ${codes}. Centang "pindahkan otomatis" agar sistem memindahkan ke jadwal kosong terdekat, atau pindahkan manual dulu.`);
    const ids = [...new Set(clashes.map((c) => c.bookingId).filter((x): x is string => Boolean(x)))];
    const results = await relocateBookings(me, ids, { unitId, startAt, endAt });
    const failed = results.filter((r) => !r.ok);
    if (failed.length) return fail(`Sebagian booking tidak bisa dipindah (${failed.map((f) => `${f.code}: ${f.detail}`).join("; ")}). Yang berhasil: ${results.filter((r) => r.ok).map((r) => r.code).join(", ") || "-"}. Maintenance belum dikunci.`);
    relocated = ` Booking dipindah: ${results.map((r) => `${r.code} → ${r.detail}`).join("; ")}.`;
  }
  try {
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: sim.id, range: { startAt, endAt }, seats: "ALL", kind: "MAINTENANCE", note: str(fd, "note") || "Maintenance" }));
  } catch (e) {
    return handle(e);
  }
  await audit({ actor: me, action: "MAINTENANCE_SCHEDULED", targetType: "SimulatorUnit", targetId: unitId, metadata: { startAt, endAt } });
  revalidatePath("/admin/simulators");
  return success(`Maintenance dijadwalkan; slot di rentang ini terkunci.${relocated}`);
}

export async function endMaintenanceAction(unitId: string, startAt: string) {
  const me = await assertRole("ADMIN");
  await prisma.reservation.updateMany({ where: { unitId, kind: "MAINTENANCE", startAt: new Date(startAt), releasedAt: null }, data: { releasedAt: new Date(), releaseReason: "MAINTENANCE_ENDED" } });
  await audit({ actor: me, action: "MAINTENANCE_RELEASED", targetType: "SimulatorUnit", targetId: unitId });
  revalidatePath("/admin/simulators");
}

// ───────────── Diskon ─────────────
export async function saveDiscountAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const code = str(fd, "code").toUpperCase();
  const percentOff = str(fd, "percentOff") ? Number(str(fd, "percentOff")) : null;
  const amountOff = str(fd, "amountOff") ? Number(str(fd, "amountOff")) : null;
  if (!/^[A-Z0-9_-]{3,30}$/.test(code)) return fail("Kode 3–30 karakter (huruf/angka)");
  if (!percentOff === !amountOff) return fail("Isi salah satu: persen atau nominal");
  if (percentOff != null && (percentOff < 1 || percentOff > 100)) return fail("Persen 1–100");
  const before = await prisma.discountCode.findUnique({ where: { code } });
  const after = await prisma.discountCode.upsert({
    where: { code },
    update: { percentOff, amountOff, description: str(fd, "description") || null, maxUses: str(fd, "maxUses") ? Number(str(fd, "maxUses")) : null, validTo: str(fd, "validTo") ? new Date(str(fd, "validTo") + "T23:59:59+07:00") : null, isActive: true },
    create: { code, percentOff, amountOff, description: str(fd, "description") || null, maxUses: str(fd, "maxUses") ? Number(str(fd, "maxUses")) : null, validTo: str(fd, "validTo") ? new Date(str(fd, "validTo") + "T23:59:59+07:00") : null },
  });
  await audit({ actor: me, action: "DISCOUNT_SAVED", targetType: "DiscountCode", targetId: code, metadata: { changed: changes(before, { percentOff: after.percentOff, amountOff: after.amountOff, maxUses: after.maxUses, validTo: after.validTo, description: after.description, isActive: after.isActive }) } });
  revalidatePath("/admin/pricing");
  return success(`Kode ${code} disimpan.`);
}

export async function toggleDiscountAction(code: string, isActive: boolean) {
  const me = await assertRole("ADMIN");
  await prisma.discountCode.update({ where: { code }, data: { isActive } });
  await audit({ actor: me, action: isActive ? "DISCOUNT_ENABLED" : "DISCOUNT_DISABLED", targetType: "DiscountCode", targetId: code });
  revalidatePath("/admin/pricing");
}

// ───────────── FAQ chatbot ─────────────
export async function saveFaqAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const content = str(fd, "content");
  if (content.length < 20) return fail("Isi FAQ terlalu pendek");
  if (content.length > 30000) return fail("Isi FAQ maksimal 30.000 karakter");
  const prevFaq = await prisma.appSetting.findUnique({ where: { key: "faq" } });
  await prisma.appSetting.upsert({ where: { key: "faq" }, update: { value: { content } }, create: { key: "faq", value: { content } } });
  await audit({ actor: me, action: "FAQ_UPDATED", targetType: "AppSetting", targetId: "faq", metadata: { panjangSebelum: ((prevFaq?.value as { content?: string } | null)?.content ?? "").length, panjangSesudah: content.length } });
  revalidatePath("/admin/faq");
  return success("FAQ disimpan. Chatbot langsung memakai versi ini.");
}


// ───────────── Pengaturan bisnis (refund, PPN) ─────────────
export async function saveBusinessSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const parsed = businessSchema.safeParse({ ...formObject(fd), pricesIncludeTax: fd.get("pricesIncludeTax") === "1" });
  if (!parsed.success) return zodFail(parsed.error);
  const changed = await saveBusinessSettings(me, parsed.data);
  revalidatePath("/admin/settings");
  return success(Object.keys(changed).length ? "Pengaturan disimpan dan tercatat di audit log. Berlaku untuk booking/pembatalan berikutnya." : "Tidak ada perubahan.");
}

// ───────────── Pengaturan operasional 142 (log aktual) ─────────────
export async function saveOpsSettingsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const parsed = opsSettingsSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const changed = await saveOpsSettings(me, parsed.data);
  revalidatePath("/admin/settings");
  revalidatePath("/ops/logs");
  return success(Object.keys(changed).length ? "Ambang log aktual disimpan dan tercatat di audit log." : "Tidak ada perubahan.");
}

// ───────────── Pengaturan dokumen ─────────────
export async function saveTraineeDocRulesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const { TRAINEE_DOC_TYPES } = await import("@/lib/documents");
  const { saveTraineeRules, RuleLevel } = await import("@/lib/doc-settings");
  const lvl = (k: string) => RuleLevel.catch("NONE").parse(str(fd, k));
  const next = Object.fromEntries(TRAINEE_DOC_TYPES.map((t) => [t, { personal: lvl(`${t}.personal`), company: lvl(`${t}.company`), expiry: fd.get(`${t}.expiry`) === "on" }]));
  if (next.ID.personal === "NONE" && next.PASSPORT.personal === "NONE") return fail("Identitas (KTP/paspor) harus tetap wajib untuk perorangan");
  await saveTraineeRules(me, next as Parameters<typeof saveTraineeRules>[1]);
  revalidatePath("/admin/settings");
  return success("Aturan dokumen peserta disimpan.");
}

export async function saveCompanyDocTypesAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const { saveCompanyDocTypes } = await import("@/lib/doc-settings");
  const rows = Number(str(fd, "rows")) || 0;
  const list: { key: string; label: string; appliesTo: "ALL" | "AIRLINE" | "ATO" | "OTHER"; required: boolean; expiry: boolean }[] = [];
  for (let i = 0; i < Math.min(rows, 60); i++) {
    const label = str(fd, `r${i}.label`);
    if (!label || fd.get(`r${i}.remove`) === "on") continue;
    const key =
      str(fd, `r${i}.key`) ||
      label.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40) ||
      `doc_${i}`;
    const at = str(fd, `r${i}.appliesTo`);
    list.push({ key, label, appliesTo: at === "AIRLINE" || at === "ATO" || at === "OTHER" ? at : "ALL", required: fd.get(`r${i}.required`) === "on", expiry: fd.get(`r${i}.expiry`) === "on" });
  }
  try {
    await saveCompanyDocTypes(me, list);
  } catch (e) {
    if (e instanceof z.ZodError) return fail("Periksa kembali: nama dokumen 2–120 huruf, minimal satu dokumen");
    if (e instanceof Error) return fail(e.message);
    throw e;
  }
  revalidatePath("/admin/settings");
  return success("Daftar dokumen perusahaan disimpan.");
}

export async function saveAircraftLogoAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const { saveAircraftLogo } = await import("@/lib/aircraft-logos");
  const { UploadError } = await import("@/lib/upload");
  const cat = str(fd, "category") === "AIRBUS" ? "AIRBUS" : "BOEING";
  const remove = str(fd, "remove") === "1";
  const file = fd.get("file");
  if (!remove && !(file instanceof File && file.size)) return fail("Pilih file logo");
  try {
    await saveAircraftLogo(me, cat, remove ? null : (file as File));
  } catch (e) {
    if (e instanceof UploadError) return fail(e.message);
    throw e;
  }
  revalidatePath("/", "layout");
  return success(remove ? "Logo dihapus." : "Logo disimpan.");
}
