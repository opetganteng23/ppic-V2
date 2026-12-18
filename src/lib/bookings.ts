import "server-only";
import { randomBytes } from "node:crypto";
import type { LeaseType } from "@/generated/prisma/enums";
import { prisma } from "./prisma";
import { holdSeats, releaseBooking, releaseExpiredHolds, SlotConflictError } from "./reservations";
import { basePrice } from "./pricing";
import { checkDocs } from "./documents";
import { requiredDocs } from "./doc-settings";
import { applyTax, getBusinessSettings } from "./settings";
import { RULES } from "./config";
import { addDaysKey, dayDiff, fmtIdr, fmtRange, todayWib, wibDateKey } from "./time";
import { notify, notifyRole } from "./notify";
import { audit } from "./audit";
import type { CurrentUser } from "./auth";
import { consumeDiscount, evaluateDiscount, firstPayment, pricesFor } from "./discounts";

export class BookingError extends Error {}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: "Draft",
  PENDING_REVIEW: "Menunggu verifikasi admin",
  WAIT_PAYMENT: "Menunggu pembayaran",
  PAYMENT_VALIDATION: "Validasi pembayaran",
  CONFIRMED: "Terkonfirmasi",
  COMPLETED: "Selesai",
  CANCELLED: "Dibatalkan",
  REJECTED: "Ditolak",
  EXPIRED: "Kedaluwarsa",
};

/** Status yang masih memegang slot. */
export const ACTIVE_STATUSES = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"] as const;

export interface NewBookingInput {
  userId: string; // pemilik booking (pilot / perusahaan)
  simulatorId: string;
  leaseType: LeaseType;
  programId: string | null;
  personCount: number;
  pilotName?: string;
  notes?: string;
  startAt: Date;
  endAt: Date;
  discountCode?: string;
  /** Booking atas nama perusahaan (diisi otomatis dari user bila anggota perusahaan). */
  companyId?: string | null;
}

function newCode() {
  const d = todayWib().slice(2).replace(/-/g, "");
  return `PPI-${d}-${randomBytes(3).toString("hex").toUpperCase()}`;
}
export function newInvoiceNumber() {
  return `INV-${todayWib().replace(/-/g, "")}-${randomBytes(4).toString("hex").toUpperCase()}`;
}

const hoursFromNow = (h: number) => new Date(Date.now() + h * 3_600_000);

/** Validasi aturan waktu umum (lead time, jam operasional). */
export function validateTiming(input: Pick<NewBookingInput, "startAt" | "endAt" | "leaseType">, opts: { staff: boolean }) {
  if (input.endAt <= input.startAt) throw new BookingError("Jam selesai harus setelah jam mulai");
  const lead = dayDiff(todayWib(), wibDateKey(input.startAt));
  if (!opts.staff && lead < RULES.minLeadDays) throw new BookingError(`Booking paling cepat H+${RULES.minLeadDays} (mulai ${addDaysKey(todayWib(), RULES.minLeadDays)})`);
  if (input.startAt < new Date()) throw new BookingError("Waktu sesi sudah lewat");
  if (lead > RULES.maxLeadDays) throw new BookingError(`Booking paling jauh H+${RULES.maxLeadDays}`);
  if (input.leaseType === "DRY") {
    const h = (input.endAt.getTime() - input.startAt.getTime()) / 3_600_000;
    if (h < RULES.dryMinHours || h > RULES.dryMaxHours) throw new BookingError(`Durasi dry lease ${RULES.dryMinHours}–${RULES.dryMaxHours} jam`);
  }
}

/** Jumlah kursi unit yang dipegang: DRY = seluruh unit (tidak bisa campur dengan wet), lainnya = jumlah orang. */
export function seatsNeeded(input: { leaseType: LeaseType; personCount: number }, seatCount: number) {
  if (input.leaseType === "DRY") return seatCount;
  return input.personCount;
}

/**
 * Buat & submit booking dalam satu transaksi:
 * cek dokumen → hitung harga → pegang kursi → status PENDING_REVIEW / WAIT_PAYMENT.
 */
export async function createBooking(actor: CurrentUser, input: NewBookingInput, opts: { onBehalf?: boolean } = {}) {
  const staff = actor.role !== "USER";
  if (!staff && !opts.onBehalf && input.userId !== actor.id) throw new BookingError("Tidak diizinkan");
  validateTiming(input, { staff });

  const [sim, owner] = await Promise.all([
    prisma.simulator.findUnique({ where: { id: input.simulatorId }, include: { unit: true } }),
    prisma.user.findUnique({ where: { id: input.userId }, include: { profile: { include: { documents: true } } } }),
  ]);
  if (!sim || !sim.isActive || !sim.unit.isActive) throw new BookingError("Simulator tidak tersedia");
  let program = null;
  if (input.leaseType === "WET") {
    program = input.programId ? await prisma.trainingProgram.findUnique({ where: { id: input.programId } }) : null;
    if (!program || !program.isActive) throw new BookingError("Pilih program wet lease");
    if (program.category !== sim.category || program.deviceType !== sim.deviceType) throw new BookingError("Program tidak tersedia untuk simulator ini");
  } else if (sim.dryRatePerHour <= 0) {
    throw new BookingError("Simulator ini belum dibuka untuk dry lease");
  }
  if (!owner?.profile) throw new BookingError("Lengkapi profil terlebih dahulu");
  if (owner.profile.status === "REJECTED") throw new BookingError("Profil ditolak admin. Perbarui profil Anda terlebih dahulu.");
  const seatCount = sim.unit.seatCount;
  const seats = seatsNeeded(input, seatCount);
  const maxPersons = input.leaseType === "WET" ? Math.min(seatCount, RULES.wetMaxPersons) : seatCount;
  if (input.personCount < 1 || input.personCount > maxPersons || seats > seatCount) throw new BookingError(`Jumlah orang maksimal ${maxPersons} per sesi`);
  // Jadwal kosong secara default: pengguna hanya bisa booking di slot yang dibuka petugas 142 / admin.
  if (!staff) await assertBookable(sim.unitId, input.leaseType, input);

  const companyId = input.companyId ?? owner.companyId ?? null;
  const docs = checkDocs(owner.profile.documents, await requiredDocs(input.leaseType, Boolean(companyId)), input.startAt);
  if (docs.blocking.length) throw new BookingError(docs.blocking.join(". "));
  const needsReview = docs.pending.length > 0 || owner.profile.status !== "APPROVED";

  if (companyId) await assertQuota(companyId, input.startAt, input.endAt);
  const base = basePrice({ ...input, simulator: sim, program }, await pricesFor(companyId, input.startAt));
  const discount = await evaluateDiscount(input.discountCode, base.total);
  const tax = applyTax(base.total - discount.amount, await getBusinessSettings());
  const total = tax.total;
  const pay = await firstPayment(companyId, total);
  // Perusahaan terverifikasi dengan mode invoice: tanpa bayar di depan, masuk invoice perusahaan.
  const { billingDecision } = await import("./company");
  const billing = await billingDecision(companyId, total);
  const status = needsReview ? "PENDING_REVIEW" : billing.billed ? "CONFIRMED" : "WAIT_PAYMENT";

  const booking = await prisma.$transaction(async (tx) => {
    const b = await tx.booking.create({
      data: {
        code: newCode(),
        userId: input.userId,
        createdById: actor.id,
        simulatorId: sim.id,
        leaseType: input.leaseType,
        programId: program?.id ?? null,
        personCount: input.personCount,
        pilotName: input.pilotName,
        notes: input.notes,
        startAt: input.startAt,
        endAt: input.endAt,
        priceAmount: total,
        discountCode: discount.code,
        discountAmount: discount.amount,
        taxPercent: tax.taxPercent,
        taxIncluded: tax.taxIncluded,
        companyId,
        billedToCompany: billing.billed,
        status,
        holdExpiresAt: status === "CONFIRMED" ? null : hoursFromNow(needsReview ? RULES.reviewHoldHours : RULES.paymentHoldHours),
        confirmedAt: status === "CONFIRMED" ? new Date() : null,
        submittedAt: new Date(),
      },
    });
    await holdSeats(tx, { simulatorId: sim.id, range: input, seats, bookingId: b.id });
    if (discount.code) await consumeDiscount(tx, discount.code);
    if (status === "WAIT_PAYMENT") await createPaymentRow(tx, b.id, pay.amount, b.holdExpiresAt!, pay.kind);
    return b;
  });

  await audit({ actor, action: "BOOKING_CREATED", targetType: "Booking", targetId: booking.id, metadata: { code: booking.code, status: booking.status, billedToCompany: billing.billed, prepaidReason: billing.reason ?? null } });
  const when = fmtRange(booking.startAt, booking.endAt);
  if (needsReview) {
    await notify({ userId: booking.userId, kind: "booking", link: `/user/bookings/${booking.id}`, title: `Booking ${booking.code} diterima`, body: `Jadwal ${when} kami tahan sementara sambil admin memeriksa dokumen Anda (maks. ${RULES.reviewHoldHours} jam).` });
    await notifyRole(["ADMIN"], { kind: "review", link: `/admin/bookings/${booking.id}`, title: "Booking baru perlu verifikasi", body: `${booking.code} — ${when}` });
  } else {
    const { autoAssignInstructor } = await import("./instructors");
    await autoAssignInstructor(booking.id, { actor });
    if (status === "CONFIRMED") await onBilledConfirmed(booking.id);
    else await notify({ userId: booking.userId, kind: "booking", link: `/user/bookings/${booking.id}`, title: `Booking ${booking.code} siap dibayar`, body: `Jadwal ${when} ditahan untuk Anda. Selesaikan pembayaran dalam ${RULES.paymentHoldHours} jam agar tidak batal otomatis.${billing.reason ? ` Booking perusahaan ini harus dibayar di depan karena ${billing.reason}.` : ""}` });
  }
  return booking;
}

/** Booking perusahaan yang ditagihkan sudah terkonfirmasi: kabari peserta, terbitkan invoice bila siklus per booking. */
async function onBilledConfirmed(bookingId: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { company: true } });
  await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Booking ${b.code} terkonfirmasi`, body: `Jadwal ${fmtRange(b.startAt, b.endAt)}. Biaya ditagihkan ke ${b.company?.name ?? "perusahaan"} lewat invoice perusahaan.` });
  if (b.company?.billingCycle === "PER_BOOKING") {
    const { createCompanyInvoice } = await import("./company-invoices");
    await createCompanyInvoice(null, b.company.id, { bookingIds: [b.id] });
  }
}

type TxLike = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function createPaymentRow(tx: TxLike, bookingId: string, amount: number, expiresAt: Date, kind: "FULL" | "DEPOSIT" | "BALANCE" = "FULL") {
  return tx.payment.create({
    data: { bookingId, amount, kind, method: "TRANSFER", status: "UNPAID", expiresAt, invoiceNumber: newInvoiceNumber() },
  });
}

/** Tolak booking perusahaan bila melebihi kuota jam periode berjalan (jika kuota diatur). */
export async function assertQuota(companyId: string, startAt: Date, endAt: Date) {
  const quota = await prisma.companyQuota.findFirst({ where: { companyId, periodStart: { lte: startAt }, periodEnd: { gte: startAt } } });
  if (!quota) return;
  const used = await prisma.booking.findMany({
    where: { companyId, status: { in: [...ACTIVE_STATUSES, "COMPLETED"] }, startAt: { gte: quota.periodStart, lte: new Date(quota.periodEnd.getTime() + 86_400_000) } },
    select: { startAt: true, endAt: true },
  });
  const usedHours = used.reduce((h, b) => h + (b.endAt.getTime() - b.startAt.getTime()) / 3_600_000, 0);
  const want = (endAt.getTime() - startAt.getTime()) / 3_600_000;
  if (usedHours + want > quota.hours) throw new BookingError(`Kuota perusahaan tidak cukup (terpakai ${usedHours.toFixed(1)} dari ${quota.hours} jam)`);
}

/** Admin menyetujui booking yang menunggu review → siap dibayar. */
export async function approveBooking(actor: CurrentUser, bookingId: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { user: { include: { profile: { include: { documents: true } } } } } });
  if (b.status !== "PENDING_REVIEW") throw new BookingError("Booking tidak dalam status menunggu verifikasi");
  const docs = checkDocs(b.user.profile?.documents ?? [], await requiredDocs(b.leaseType, Boolean(b.companyId)), b.startAt);
  if (docs.blocking.length || docs.pending.length) throw new BookingError(`Dokumen belum lengkap: ${[...docs.blocking, ...docs.pending].join(". ")}`);
  if (b.user.profile?.status !== "APPROVED") throw new BookingError("Setujui profil pengguna terlebih dahulu");

  const expiresAt = hoursFromNow(RULES.paymentHoldHours);
  const pay = await firstPayment(b.companyId, b.priceAmount ?? 0);
  // Cek ulang syarat tagih-belakangan saat disetujui (tunggakan/batas kredit bisa berubah).
  const { billingDecision } = await import("./company");
  const billing = b.billedToCompany ? await billingDecision(b.companyId, 0) : { billed: false as const, reason: undefined };
  await prisma.$transaction(async (tx) => {
    const data = billing.billed
      ? { status: "CONFIRMED" as const, holdExpiresAt: null, confirmedAt: new Date() }
      : { status: "WAIT_PAYMENT" as const, holdExpiresAt: expiresAt, billedToCompany: false };
    const n = await tx.booking.updateMany({ where: { id: b.id, status: "PENDING_REVIEW" }, data });
    if (!n.count) throw new BookingError("Status booking sudah berubah");
    if (!billing.billed) await createPaymentRow(tx, b.id, pay.amount, expiresAt, pay.kind);
  });
  await audit({ actor, action: "BOOKING_APPROVED", targetType: "Booking", targetId: b.id, metadata: { billedToCompany: billing.billed, prepaidReason: billing.reason ?? null } });
  const { autoAssignInstructor } = await import("./instructors");
  await autoAssignInstructor(b.id, { actor });
  if (billing.billed) await onBilledConfirmed(b.id);
  else await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Booking ${b.code} disetujui`, body: `Silakan selesaikan pembayaran dalam ${RULES.paymentHoldHours} jam.${billing.reason ? ` Booking perusahaan ini harus dibayar di depan karena ${billing.reason}.` : ""}` });
}

export async function rejectBooking(actor: CurrentUser, bookingId: string, reason: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  await prisma.$transaction(async (tx) => {
    const n = await tx.booking.updateMany({ where: { id: b.id, status: "PENDING_REVIEW" }, data: { status: "REJECTED", cancelReason: reason, holdExpiresAt: null } });
    if (!n.count) throw new BookingError("Booking tidak dalam status menunggu verifikasi");
    await releaseBooking(tx, b.id, "REJECTED");
  });
  await audit({ actor, action: "BOOKING_REJECTED", targetType: "Booking", targetId: b.id, message: reason });
  await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Booking ${b.code} ditolak`, body: `Alasan: ${reason}` });
}

/** Batalkan booking aktif. User hanya sampai H-cutoff; staf kapan saja. */
export async function cancelBooking(actor: CurrentUser, bookingId: string, reason: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { payments: true } });
  const isOwner = b.userId === actor.id;
  const staff = actor.role === "ADMIN";
  if (!isOwner && !staff) throw new BookingError("Tidak diizinkan");
  if (!(ACTIVE_STATUSES as readonly string[]).includes(b.status)) throw new BookingError("Booking ini tidak bisa dibatalkan");
  if (!staff) {
    const daysLeft = dayDiff(todayWib(), wibDateKey(b.startAt));
    if (daysLeft < RULES.selfServiceCutoffDays) throw new BookingError(`Pembatalan mandiri hanya sampai H-${RULES.selfServiceCutoffDays}. Hubungi admin.`);
  }
  await prisma.$transaction(async (tx) => {
    const n = await tx.booking.updateMany({
      where: { id: b.id, status: { in: [...ACTIVE_STATUSES] } },
      data: { status: "CANCELLED", cancelReason: reason, cancelledAt: new Date(), holdExpiresAt: null },
    });
    if (!n.count) throw new BookingError("Status booking sudah berubah");
    await releaseBooking(tx, b.id, "CANCELLED");
    await tx.payment.updateMany({ where: { bookingId: b.id, status: "UNPAID" }, data: { status: "EXPIRED" } });
  });
  await audit({ actor, action: "BOOKING_CANCELLED", targetType: "Booking", targetId: b.id, message: reason });
  if (b.billedToCompany) {
    // Ditagih belakangan: tidak ada refund; yang ditagihkan hanya biaya pembatalan sesuai kebijakan.
    const { refundPercent } = await import("./refunds");
    const pct = await refundPercent(b.startAt, staff && !isOwner);
    const fee = Math.round(((b.priceAmount ?? 0) * (100 - pct)) / 100);
    if (!b.companyInvoiceId) {
      await prisma.booking.update({ where: { id: b.id }, data: { priceAmount: fee } });
    } else {
      // Sudah diinvoice: nilai baris invoice ikut kebijakan pembatalan (bukan harga penuh).
      const { adjustInvoiceForCancellation } = await import("./company-invoices");
      const adj = await adjustInvoiceForCancellation(actor, b.id, fee);
      const feeText = `Biaya pembatalan ${fmtIdr(fee)} (${100 - pct}%).`;
      const body =
        adj.kind === "ADJUSTED"
          ? `${feeText} Total invoice ${adj.number} disesuaikan otomatis dari ${fmtIdr(adj.oldTotal)} menjadi ${fmtIdr(adj.newTotal)}.${adj.status === "PENDING_VALIDATION" ? " Bukti bayar yang sudah diunggah dibuat untuk total lama, mohon dicek." : ""}`
          : adj.kind === "VOIDED"
            ? `${feeText} Invoice ${adj.number} tidak berisi sesi lagi sehingga otomatis dibatalkan.`
            : adj.kind === "UNCHANGED" && adj.credit > 0
              ? `${feeText} Invoice sudah lunas: kelebihan bayar ${fmtIdr(adj.credit)} perlu dikembalikan/dikreditkan ke perusahaan.`
              : feeText;
      await notifyRole(["FINANCE"], { kind: "invoice", link: `/finance/invoices/${b.companyInvoiceId}`, title: `Sesi ${b.code} dibatalkan setelah diinvoice`, body });
    }
    await audit({ actor, action: "BOOKING_CANCEL_FEE", targetType: "Booking", targetId: b.id, metadata: { hargaAwal: b.priceAmount, biayaBatal: fee, persenRefund: pct } });
    await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Booking ${b.code} dibatalkan`, body: `Alasan: ${reason}${fee ? `\nBiaya pembatalan ${fee.toLocaleString("id-ID")} ditagihkan ke perusahaan.` : ""}` });
    const { offerToWaitlist } = await import("./waitlist");
    await offerToWaitlist(b.simulatorId, b.startAt, b.endAt);
    return;
  }
  const paid = b.payments.some((p) => p.status === "PAID");
  const { requestRefunds } = await import("./refunds");
  const pct = paid ? await requestRefunds(b.id, staff && !isOwner) : 0;
  await notify({
    userId: b.userId,
    kind: "booking",
    link: `/user/bookings/${b.id}`,
    title: `Booking ${b.code} dibatalkan`,
    body: `Alasan: ${reason}${paid ? `\nRefund ${pct}% sesuai kebijakan pembatalan.${pct ? " Tim finance akan memprosesnya." : ""}` : ""}`,
  });
  if (paid && pct > 0) await notifyRole(["FINANCE"], { kind: "refund", link: `/finance/refunds`, title: "Booking berbayar dibatalkan", body: `${b.code} perlu diproses refund` });
  // Phase 2: tawarkan slot ke waitlist
  const { offerToWaitlist } = await import("./waitlist");
  await offerToWaitlist(b.simulatorId, b.startAt, b.endAt);
}

/** Tandai sesi selesai (instruktur/admin). */
export async function completeBooking(actor: CurrentUser, bookingId: string) {
  const n = await prisma.booking.updateMany({ where: { id: bookingId, status: "CONFIRMED", endAt: { lte: new Date() } }, data: { status: "COMPLETED" } });
  if (!n.count) throw new BookingError("Booking hanya bisa diselesaikan setelah sesi berakhir dan berstatus terkonfirmasi");
  await audit({ actor, action: "BOOKING_COMPLETED", targetType: "Booking", targetId: bookingId });
}

export { releaseExpiredHolds, SlotConflictError };

/** Pindah jadwal harus mempertahankan durasi booking (dasar harga & tagihan). */
export function assertSameDuration(current: { startAt: Date; endAt: Date }, next: { startAt: Date; endAt: Date }) {
  const before = current.endAt.getTime() - current.startAt.getTime();
  const after = next.endAt.getTime() - next.startAt.getTime();
  if (before !== after) {
    const h = (ms: number) => `${Math.floor(ms / 3_600_000)} jam${ms % 3_600_000 ? ` ${Math.round((ms % 3_600_000) / 60_000)} menit` : ""}`;
    throw new BookingError(`Durasi jadwal baru (${h(after)}) harus sama dengan durasi booking (${h(before)}) karena harga dihitung dari durasi. Untuk mengubah durasi, batalkan lalu buat booking baru.`);
  }
}

/** Staf penjadwalan: admin & petugas 142 (boleh memindah jadwal kapan saja). */
export const isScheduler = (role: string) => role === "ADMIN" || role === "OPS142";

async function assertBookable(unitId: string, leaseType: LeaseType, range: { startAt: Date; endAt: Date }) {
  const { assertOpen, SlotClosedError } = await import("./openings");
  try {
    await assertOpen(prisma, unitId, leaseType, range);
  } catch (e) {
    if (e instanceof SlotClosedError) throw new BookingError(e.message);
    throw e;
  }
}

/**
 * Pindah jadwal (admin kapan saja, user sampai H-cutoff). Reservasi lama dilepas dan
 * yang baru dipegang dalam satu transaksi; instruktur yang sama dicoba ditugaskan ulang.
 */
export async function moveBooking(actor: CurrentUser, bookingId: string, range: { startAt: Date; endAt: Date }, simulatorId?: string) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { instructorBlocks: { where: { releasedAt: null } }, simulator: true } });
  const staff = isScheduler(actor.role);
  if (!staff && b.userId !== actor.id) throw new BookingError("Tidak diizinkan");
  if (!(ACTIVE_STATUSES as readonly string[]).includes(b.status)) throw new BookingError("Booking ini tidak bisa dipindah");
  if (actor.role === "OPS142" && simulatorId && simulatorId !== b.simulatorId) {
    // Petugas 142 hanya menggeser waktu di unit & mode yang sama.
    throw new BookingError("Petugas 142 hanya bisa menggeser jadwal di unit & mode yang sama");
  }
  if (!staff) {
    if (dayDiff(todayWib(), wibDateKey(b.startAt)) < RULES.selfServiceCutoffDays) throw new BookingError(`Reschedule mandiri hanya sampai H-${RULES.selfServiceCutoffDays}. Hubungi admin.`);
    validateTiming({ ...range, leaseType: b.leaseType }, { staff: false });
    const target = simulatorId ? await prisma.simulator.findUniqueOrThrow({ where: { id: simulatorId } }) : b.simulator;
    await assertBookable(target.unitId, b.leaseType, range);
  } else if (range.endAt <= range.startAt) throw new BookingError("Jam selesai harus setelah jam mulai");
  if (range.startAt.getTime() === b.startAt.getTime() && range.endAt.getTime() === b.endAt.getTime() && (!simulatorId || simulatorId === b.simulatorId)) {
    throw new BookingError("Jadwal baru sama dengan jadwal sekarang");
  }
  // Harga & tagihan dihitung dari durasi/sesi, jadi pindah jadwal tidak boleh mengubah durasi
  // (dry 2 jam tetap 2 jam, sesi pagi tidak berubah jadi satu hari). Ubah durasi = batal & booking baru.
  assertSameDuration(b, range);

  const { rescheduleBooking } = await import("./reservations");
  const old = { startAt: b.startAt, endAt: b.endAt, simulatorId: b.simulatorId };
  await rescheduleBooking(prisma, b.id, range, simulatorId);
  if (b.actualStartAt || b.actualEndAt || b.remainderReleasedAt) {
    // Jam aktual (dan sisa yang dibuka) milik jadwal lama; kosongkan (kembali ke jadwal) dan catat di metadata audit di bawah.
    const { CLEARED_ACTUAL_LOG } = await import("./actual-hours");
    await prisma.booking.update({ where: { id: b.id }, data: { ...CLEARED_ACTUAL_LOG, remainderReleasedAt: null } });
  }

  // Instruktur lama ikut pindah hanya bila jam baru masih sesuai jam kerja/kualifikasinya & tidak bentrok.
  const lostInstructors: string[] = [];
  const { instructorStatuses } = await import("./instructor-availability");
  const moved = await prisma.booking.findUniqueOrThrow({ where: { id: b.id }, include: { simulator: true } });
  const statuses = b.instructorBlocks.length ? await instructorStatuses(range, { category: moved.simulator.category, excludeBookingId: b.id }) : [];
  for (const blk of b.instructorBlocks) {
    const st = statuses.find((x) => x.id === blk.instructorId);
    try {
      if (!st?.ok) throw new Error(st?.reason ?? "tidak tersedia");
      await prisma.instructorBlock.create({ data: { instructorId: blk.instructorId, bookingId: b.id, kind: "ASSIGNMENT", startAt: range.startAt, endAt: range.endAt, acceptedAt: blk.acceptedAt } });
      await notify({ userId: blk.instructorId, kind: "instructor", link: "/instructor", title: `Jadwal ${b.code} dipindah`, body: `Jadwal baru: ${fmtRange(range.startAt, range.endAt)}` });
    } catch {
      lostInstructors.push(blk.instructorId);
      await notify({ userId: blk.instructorId, kind: "instructor", link: "/instructor", title: `Penugasan ${b.code} dilepas`, body: `Jadwal dipindah ke ${fmtRange(range.startAt, range.endAt)} yang di luar ketersediaan Anda.`, email: false });
    }
  }
  if (lostInstructors.length) {
    const { autoAssignInstructor } = await import("./instructors");
    await autoAssignInstructor(b.id, { actor, exclude: lostInstructors });
  }
  await audit({ actor, action: "BOOKING_RESCHEDULED", targetType: "Booking", targetId: b.id, metadata: { from: old, to: { ...range, simulatorId: simulatorId ?? b.simulatorId }, ...(b.actualStartAt || b.actualEndAt ? { jamAktualDireset: { actualStartAt: b.actualStartAt, actualEndAt: b.actualEndAt } } : {}) } });
  await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Jadwal ${b.code} dipindah`, body: `Jadwal baru: ${fmtRange(range.startAt, range.endAt)}` });
  const { offerToWaitlist } = await import("./waitlist");
  await offerToWaitlist(old.simulatorId, old.startAt, old.endAt);
}
