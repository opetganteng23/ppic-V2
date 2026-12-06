"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { fail, formObject, success, zodFail, type ActionState } from "@/lib/form";
import { storeUpload, UploadError } from "@/lib/upload";
import { rateLimit, tooMany } from "@/lib/rate-limit";
import { expiryDocTypes } from "@/lib/doc-settings";
import { TRAINEE_DOC_TYPES } from "@/lib/documents";
import { audit } from "@/lib/audit";
import { notifyRole } from "@/lib/notify";
import { BookingError, cancelBooking, createBooking, moveBooking } from "@/lib/bookings";
import { SlotConflictError } from "@/lib/reservations";
import { DiscountError } from "@/lib/discounts";
import { PaymentError, refreshPaymentStatus, startOnlinePayment, submitProof } from "@/lib/payments";
import { sessionRange, wibToDate, type WetSession } from "@/lib/time";
import type { DocumentType } from "@/generated/prisma/enums";

function domainError(e: unknown): ActionState {
  if (e instanceof BookingError || e instanceof SlotConflictError || e instanceof DiscountError || e instanceof PaymentError || e instanceof UploadError) return fail(e.message);
  throw e;
}

// ───────────── Profil ─────────────
const profileSchema = z.object({
  fullName: z.string().trim().min(3).max(100),
  phone: z.string().trim().max(30).optional(),
  companyName: z.string().trim().max(150).optional(),
  npwp: z.string().trim().max(30).optional(),
  ktpNumber: z.string().trim().regex(/^\d{16}$/, "NIK 16 digit").or(z.literal("")).optional(),
  licenseNo: z.string().trim().max(50).optional(),
  flightHours: z.coerce.number().int().min(0).max(100000).optional(),
  typeRating: z.string().trim().max(60).optional(),
});

export async function saveProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const parsed = profileSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const before = await prisma.profile.findUnique({ where: { userId: me.id } });
  // Data identitas berubah setelah disetujui → perlu verifikasi ulang.
  const identityChanged = before?.status === "APPROVED" && (before.fullName !== d.fullName || (before.licenseNo ?? "") !== (d.licenseNo ?? "") || (before.ktpNumber ?? "") !== (d.ktpNumber ?? ""));
  await prisma.profile.upsert({
    where: { userId: me.id },
    update: { ...d, ktpNumber: d.ktpNumber || null, ...(identityChanged || before?.status === "REJECTED" ? { status: "PENDING" } : {}) },
    create: { userId: me.id, ...d, ktpNumber: d.ktpNumber || null },
  });
  await audit({ actor: me, action: "PROFILE_UPDATED", targetType: "User", targetId: me.id });
  revalidatePath("/user/profile");
  return success(identityChanged ? "Profil disimpan. Data identitas berubah, menunggu verifikasi ulang admin." : "Profil disimpan.");
}

// ───────────── Dokumen ─────────────
const docSchema = z.object({
  type: z.enum(TRAINEE_DOC_TYPES as [DocumentType, ...DocumentType[]]),
  documentNumber: z.string().trim().max(60).optional(),
  issuedAt: z.string().optional(),
  expiresAt: z.string().optional(),
});

export async function uploadDocumentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const rl = await rateLimit(`upload:${me.id}`, 20, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const parsed = docSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const type = d.type as DocumentType;
  if ((await expiryDocTypes()).includes(type) && !d.expiresAt) return fail("Tanggal kedaluwarsa wajib diisi", { expiresAt: ["Wajib untuk dokumen ini"] });
  // Isi file tidak dibaca otomatis (tanpa OCR): pengguna menyatakan tanggal sesuai dokumen, admin mencocokkan saat verifikasi.
  if (d.expiresAt && fd.get("dateConfirmed") !== "1") return fail("Centang pernyataan bahwa tanggal sesuai dengan yang tertera di dokumen", { dateConfirmed: ["Wajib dicentang"] });
  const expiresAt = d.expiresAt ? new Date(d.expiresAt + "T00:00:00Z") : null;
  if (expiresAt && expiresAt < new Date()) return fail("Dokumen sudah kedaluwarsa", { expiresAt: ["Tanggal sudah lewat"] });
  const profile = await prisma.profile.findUnique({ where: { userId: me.id } });
  if (!profile) return fail("Lengkapi profil terlebih dahulu");
  try {
    const file = fd.get("file");
    if (!(file instanceof File)) return fail("File belum dipilih");
    const stored = await storeUpload(file, `documents/${me.id}`);
    await prisma.$transaction([
      prisma.document.updateMany({ where: { profileId: profile.id, type, supersededAt: null }, data: { supersededAt: new Date() } }),
      prisma.document.create({
        data: { profileId: profile.id, type, documentNumber: d.documentNumber || null, issuedAt: d.issuedAt ? new Date(d.issuedAt + "T00:00:00Z") : null, expiresAt, ...stored },
      }),
    ]);
  } catch (e) {
    return domainError(e);
  }
  await audit({ actor: me, action: "DOCUMENT_UPLOADED", targetType: "Profile", targetId: profile.id, metadata: { type } });
  await notifyRole(["ADMIN"], { kind: "review", link: "/admin/verifications", title: "Dokumen baru perlu diperiksa", body: `${me.fullName} mengunggah ${type}` });
  revalidatePath("/user/documents");
  return success("Dokumen diunggah dan menunggu pemeriksaan admin.");
}

// ───────────── Booking ─────────────
const bookingSchema = z
  .object({
    leaseType: z.enum(["WET", "DRY"]),
    simulatorId: z.string().min(1, "Pilih simulator"),
    programId: z.string().optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pilih tanggal"),
    session: z.enum(["MORNING", "AFTERNOON", "FULL_DAY"]).optional(),
    startTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    endTime: z.string().regex(/^\d{2}:\d{2}$/).optional(),
    personCount: z.coerce.number().int().min(1).max(4),
    pilotName: z.string().trim().max(200).optional(),
    notes: z.string().trim().max(1000).optional(),
    discountCode: z.string().trim().max(40).optional(),
    forUserId: z.string().optional(),
    waitlistId: z.string().optional(),
  })
  .refine((d) => d.leaseType === "DRY" || d.session, { path: ["session"], message: "Pilih sesi" })
  .refine((d) => d.leaseType === "DRY" || d.programId, { path: ["programId"], message: "Pilih program" })
  .refine((d) => d.leaseType !== "DRY" || (d.startTime && d.endTime), { path: ["startTime"], message: "Isi jam mulai & selesai" });

export async function createBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const parsed = bookingSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const range = d.leaseType === "DRY" ? { startAt: wibToDate(d.date, d.startTime!), endAt: wibToDate(d.date, d.endTime!) } : sessionRange(d.date, d.session as WetSession);

  // Booking atas nama anggota perusahaan (manager perusahaan)
  let ownerId = me.id;
  if (d.forUserId && d.forUserId !== me.id) {
    const [mgr, member] = await Promise.all([prisma.user.findUnique({ where: { id: me.id } }), prisma.user.findUnique({ where: { id: d.forUserId } })]);
    if (!mgr?.companyId || mgr.companyRole !== "MANAGER" || member?.companyId !== mgr.companyId) return fail("Tidak diizinkan booking atas nama pengguna ini");
    ownerId = member.id;
  }

  let id: string;
  try {
    const b = await createBooking(
      me,
      {
        userId: ownerId,
        simulatorId: d.simulatorId,
        leaseType: d.leaseType,
        programId: d.leaseType === "WET" ? d.programId! : null,
        personCount: d.personCount,
        pilotName: d.pilotName,
        notes: d.notes,
        discountCode: d.discountCode || undefined,
        ...range,
      },
      { onBehalf: ownerId !== me.id },
    );
    id = b.id;
    if (d.waitlistId) await prisma.waitlistEntry.updateMany({ where: { id: d.waitlistId, userId: ownerId }, data: { status: "BOOKED" } });
  } catch (e) {
    if (e instanceof SlotConflictError) return fail(d.leaseType === "DRY" ? "Jam ini tidak tersedia. Pilih jam atau tanggal lain." : "Sesi ini sudah penuh. Pilih jadwal lain atau masuk waitlist.", { session: ["Penuh"] });
    return domainError(e);
  }
  redirect(`/user/bookings/${id}`);
}

export async function joinWaitlistAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const parsed = bookingSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  if (d.leaseType === "DRY") return fail("Waitlist hanya untuk sesi wet lease");
  const range = sessionRange(d.date, d.session as WetSession);
  const dup = await prisma.waitlistEntry.findFirst({ where: { userId: me.id, simulatorId: d.simulatorId, startAt: range.startAt, status: { in: ["WAITING", "OFFERED"] } } });
  if (dup) return fail("Anda sudah ada di waitlist untuk sesi ini");
  const wl = await prisma.waitlistEntry.create({
    data: {
      userId: me.id,
      simulatorId: d.simulatorId,
      ...range,
      personCount: d.personCount,
      leaseType: "WET",
      programId: d.programId ?? null,
    },
  });
  await audit({ actor: me, action: "WAITLIST_JOINED", targetType: "WaitlistEntry", targetId: wl.id });
  return success("Anda masuk waitlist. Kami kabari lewat email bila slot kosong.");
}

export async function leaveWaitlistAction(id: string) {
  const me = await assertRole("USER");
  const n = await prisma.waitlistEntry.updateMany({ where: { id, userId: me.id, status: { in: ["WAITING", "OFFERED"] } }, data: { status: "CANCELLED" } });
  if (n.count) await audit({ actor: me, action: "WAITLIST_LEFT", targetType: "WaitlistEntry", targetId: id });
  revalidatePath("/user/waitlist");
}

export async function cancelMyBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const id = String(fd.get("bookingId"));
  const reason = String(fd.get("reason") ?? "").trim() || "Dibatalkan oleh pengguna";
  try {
    await cancelBooking(me, id, reason);
  } catch (e) {
    return domainError(e);
  }
  revalidatePath(`/user/bookings/${id}`);
  return success("Booking dibatalkan.");
}

export async function rescheduleMyBookingAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const id = String(fd.get("bookingId"));
  const date = String(fd.get("date") ?? "");
  const b = await prisma.booking.findUnique({ where: { id } });
  if (!b || b.userId !== me.id) return fail("Booking tidak ditemukan");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return fail("Pilih tanggal baru");
  let range;
  if (b.leaseType === "DRY") {
    const st = String(fd.get("startTime") ?? "");
    const et = String(fd.get("endTime") ?? "");
    if (!/^\d{2}:\d{2}$/.test(st) || !/^\d{2}:\d{2}$/.test(et)) return fail("Isi jam mulai & selesai");
    range = { startAt: wibToDate(date, st), endAt: wibToDate(date, et) };
  } else {
    const s = String(fd.get("session") ?? "") as WetSession;
    if (!["MORNING", "AFTERNOON", "FULL_DAY"].includes(s)) return fail("Pilih sesi");
    range = sessionRange(date, s);
  }
  try {
    await moveBooking(me, id, range);
  } catch (e) {
    if (e instanceof SlotConflictError) return fail("Jadwal baru sudah penuh. Pilih jadwal lain.");
    return domainError(e);
  }
  revalidatePath(`/user/bookings/${id}`);
  return success("Jadwal berhasil dipindah.");
}

// ───────────── Pembayaran ─────────────
/** Bayar online lewat provider aktif: DOKU → redirect ke checkout, Mandiri → tampilkan nomor VA. */
export async function startOnlinePaymentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const rl = await rateLimit(`pay-start:${me.id}`, 20, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const paymentId = String(fd.get("paymentId"));
  let charge;
  try {
    charge = await startOnlinePayment(me, paymentId);
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    console.error(e);
    return fail("Gagal membuat pembayaran online. Coba lagi atau gunakan transfer manual.");
  }
  if (charge.type === "redirect") redirect(charge.url);
  revalidatePath("/user/bookings");
  return success(`Nomor Virtual Account ${charge.bankName}: ${charge.vaNumber}`);
}

/** Tanya status pembayaran ke bank (bila callback belum sampai). */
export async function checkPaymentStatusAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const rl = await rateLimit(`pay-check:${me.id}`, 30, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const paymentId = String(fd.get("paymentId"));
  const p = await prisma.payment.findUnique({ where: { id: paymentId }, include: { booking: { select: { userId: true } } } });
  if (!p || p.booking.userId !== me.id) return fail("Tidak diizinkan");
  try {
    const r = await refreshPaymentStatus(paymentId, me);
    revalidatePath("/user/bookings");
    if (r.state === "PAID") return success("Pembayaran sudah diterima. Terima kasih!");
    if (r.state === "EXPIRED") return fail("Nomor VA sudah kedaluwarsa.");
    return success("Belum ada dana masuk. Bila Anda baru saja membayar, tunggu beberapa menit lalu cek lagi.");
  } catch (e) {
    console.error(e);
    return fail("Status pembayaran belum bisa dicek saat ini. Coba lagi nanti.");
  }
}

export async function uploadProofAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const rl = await rateLimit(`upload:${me.id}`, 20, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const file = fd.get("file");
  const method = fd.get("method") === "QRIS" ? "QRIS" : "TRANSFER";
  if (!(file instanceof File)) return fail("Pilih file bukti pembayaran");
  try {
    await submitProof(me, String(fd.get("paymentId")), file, method);
  } catch (e) {
    return domainError(e);
  }
  revalidatePath("/user/bookings");
  return success("Bukti pembayaran terkirim. Tim finance akan memvalidasi.");
}
