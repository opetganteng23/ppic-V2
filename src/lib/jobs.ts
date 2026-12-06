import "server-only";
import { prisma } from "./prisma";
import { releaseExpiredHolds } from "./reservations";
import { notify, notifyRole } from "./notify";
import { offerToWaitlist, expireOffers } from "./waitlist";
import { DOC_LABEL, EXPIRY_REMINDER_DAYS } from "./documents";
import { addDaysKey, dayDiff, fmtRange, fmtShortDate, fmtIdr, todayWib, wibDateKey, wibToDate } from "./time";
import { audit } from "./audit";

/** Jalankan sekali per key (deduplikasi lintas eksekusi cron). */
async function once(key: string, fn: () => Promise<void>) {
  try {
    await prisma.jobRun.create({ data: { key } });
  } catch {
    return false; // sudah pernah
  }
  await fn();
  return true;
}

/** Lepas slot yang tidak dibayar/diverifikasi tepat waktu, lalu tawarkan ke waitlist. */
export async function jobExpireHolds() {
  const expired = await releaseExpiredHolds(prisma);
  for (const e of expired) {
    const b = await prisma.booking.findUnique({ where: { id: e.id } });
    if (!b) continue;
    await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Booking ${b.code} kedaluwarsa`, body: "Batas waktu pembayaran/verifikasi terlewati sehingga jadwal dilepas. Silakan booking ulang bila masih membutuhkan." });
    await offerToWaitlist(b.simulatorId, b.startAt, b.endAt);
  }
  await expireOffers();
  return { expired: expired.length };
}

/** Pengingat jadwal H-3, H-2, H-1, H-0 (hari kalender WIB). */
export async function jobBookingReminders() {
  const today = todayWib();
  const from = wibToDate(today, "00:00");
  const to = wibToDate(addDaysKey(today, 4), "00:00");
  const bookings = await prisma.booking.findMany({ where: { status: "CONFIRMED", startAt: { gte: from, lt: to } }, include: { simulator: true, program: true } });
  let sent = 0;
  for (const b of bookings) {
    const d = dayDiff(today, wibDateKey(b.startAt));
    if (d < 0 || d > 3) continue;
    const ok = await once(`reminder:H-${d}:${b.id}`, async () => {
      await notify({
        userId: b.userId,
        kind: "reminder",
        link: `/user/bookings/${b.id}`,
        title: d === 0 ? `Hari ini: sesi simulator ${b.code}` : `Pengingat H-${d}: sesi simulator ${b.code}`,
        body: `${b.leaseType === "WET" ? b.program?.name : "Dry lease"} di ${b.simulator.name}\n${fmtRange(b.startAt, b.endAt)}\nMohon hadir 30 menit sebelum sesi dan bawa lisensi serta medical asli.`,
      });
    });
    if (ok) sent++;
  }
  // Instruktur juga diingatkan H-1
  const tomorrow = addDaysKey(today, 1);
  const blocks = await prisma.instructorBlock.findMany({
    where: { kind: "ASSIGNMENT", releasedAt: null, startAt: { gte: wibToDate(tomorrow, "00:00"), lt: wibToDate(addDaysKey(tomorrow, 1), "00:00") } },
    include: { booking: { include: { simulator: true } } },
  });
  for (const blk of blocks) {
    await once(`reminder:instructor:${blk.id}`, () =>
      notify({ userId: blk.instructorId, kind: "reminder", link: "/instructor", title: "Pengingat jadwal mengajar besok", body: `${blk.booking?.code} · ${blk.booking?.simulator.name}\n${fmtRange(blk.startAt, blk.endAt)}` }),
    );
  }
  return { sent };
}

/** Pengingat dokumen kedaluwarsa (30/14/7/1 hari sebelum dan saat kedaluwarsa). */
export async function jobDocumentExpiry() {
  const today = todayWib();
  const horizon = new Date(addDaysKey(today, Math.max(...EXPIRY_REMINDER_DAYS)) + "T00:00:00Z");
  const docs = await prisma.document.findMany({
    where: { supersededAt: null, status: "APPROVED", expiresAt: { lte: horizon } },
    include: { profile: true },
  });
  let sent = 0;
  for (const d of docs) {
    const left = dayDiff(today, wibDateKey(d.expiresAt!));
    const bucket = left <= 0 ? 0 : EXPIRY_REMINDER_DAYS.find((n) => left === n);
    if (bucket === undefined) continue;
    const ok = await once(`doc-expiry:${bucket}:${d.id}`, async () => {
      await notify({
        userId: d.profile.userId,
        kind: "document",
        link: "/user/documents",
        title: left <= 0 ? `${DOC_LABEL[d.type]} Anda sudah kedaluwarsa` : `${DOC_LABEL[d.type]} kedaluwarsa dalam ${left} hari`,
        body: `Berlaku sampai ${fmtShortDate(d.expiresAt)}. Unggah dokumen terbaru agar booking Anda tidak terhambat.`,
      });
      // Booking mendatang yang terdampak → beri tahu admin
      const affected = await prisma.booking.count({ where: { userId: d.profile.userId, status: { in: ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"] }, startAt: { gt: d.expiresAt! } } });
      if (affected) await notifyRole(["ADMIN"], { kind: "document", link: `/admin/users/${d.profile.userId}`, title: "Dokumen peserta akan kedaluwarsa sebelum jadwalnya", body: `${d.profile.fullName}: ${DOC_LABEL[d.type]} (${fmtShortDate(d.expiresAt)}), ${affected} booking terdampak` });
    });
    if (ok) sent++;
  }
  return { sent };
}

/** Pengingat pelunasan DP yang mendekati jatuh tempo. */
export async function jobBalanceReminders() {
  const soon = new Date(Date.now() + 3 * 86_400_000);
  const pays = await prisma.payment.findMany({ where: { kind: "BALANCE", status: "UNPAID", expiresAt: { lte: soon } }, include: { booking: true } });
  for (const p of pays) {
    await once(`balance:${p.id}:${todayWib()}`, () =>
      notify({ userId: p.booking.userId, kind: "payment", link: `/user/bookings/${p.bookingId}`, title: `Pelunasan ${p.booking.code} segera jatuh tempo`, body: `Sisa tagihan ${fmtIdr(p.amount)}, jatuh tempo ${fmtShortDate(p.expiresAt)}.` }),
    );
  }
  return { checked: pays.length };
}

async function jobCompanyInvoicesRun() {
  const { jobCompanyInvoices } = await import("./company-invoices");
  return jobCompanyInvoices();
}
async function jobInvoiceRemindersRun() {
  const { jobInvoiceReminders } = await import("./company-invoices");
  return jobInvoiceReminders(once);
}

/**
 * Sinkronisasi status VA: tanya bank untuk tagihan VA yang belum lunas (termasuk yang baru
 * kedaluwarsa ≤ 2 hari) — jaring pengaman bila callback bank tidak sampai.
 */
export async function jobPaymentStatusSync() {
  const { refreshPaymentStatus } = await import("./payments");
  const staleBefore = new Date(Date.now() - 10 * 60_000);
  const rows = await prisma.payment.findMany({
    where: {
      vaNumber: { not: null },
      status: { in: ["UNPAID", "EXPIRED", "PENDING_VALIDATION"] },
      expiresAt: { gt: new Date(Date.now() - 2 * 86_400_000) },
      OR: [{ lastStatusCheckAt: null }, { lastStatusCheckAt: { lt: staleBefore } }],
    },
    select: { id: true },
    orderBy: { expiresAt: "asc" },
    take: 50,
  });
  let paid = 0;
  const errors: string[] = [];
  for (const r of rows) {
    try {
      const s = await refreshPaymentStatus(r.id);
      if ("result" in s && s.result && s.result !== "already-paid") paid++;
    } catch (e) {
      errors.push(String((e as Error).message ?? e));
    }
  }
  return { checked: rows.length, paid, errors: errors.slice(0, 5) };
}

/** Rekonsiliasi otomatis mutasi kemarin (bila provider bisa menarik mutasi: mock atau API bank). */
export async function jobBankReconciliation() {
  const { providerForMethod } = await import("./payments");
  const { runDailyReconciliation } = await import("./payments/reconcile");
  const p = providerForMethod("MANDIRI_VA");
  if (!p || !p.enabled()) return { skipped: "Mandiri VA tidak aktif" };
  if (!(await prisma.payment.count({ where: { method: "MANDIRI_VA" } }))) return { skipped: "belum ada pembayaran VA" };
  return runDailyReconciliation(p.fetchStatement?.bind(p), p.mode() === "mock" ? "sandbox" : "api");
}

export const JOBS = {
  // Cek status VA dulu agar booking yang sebenarnya sudah dibayar tidak ikut kedaluwarsa.
  "payment-status-sync": jobPaymentStatusSync,
  "expire-holds": jobExpireHolds,
  "booking-reminders": jobBookingReminders,
  "document-expiry": jobDocumentExpiry,
  "balance-reminders": jobBalanceReminders,
  "company-invoices": jobCompanyInvoicesRun,
  "invoice-reminders": jobInvoiceRemindersRun,
  "bank-reconciliation": jobBankReconciliation,
} as const;

export async function runAll() {
  const out: Record<string, unknown> = {};
  for (const [name, fn] of Object.entries(JOBS)) {
    try {
      out[name] = await fn();
    } catch (e) {
      out[name] = { error: String(e) };
      console.error(`[cron] ${name} gagal`, e);
    }
  }
  await audit({ action: "CRON_RUN", metadata: JSON.parse(JSON.stringify(out)) });
  await prisma.appSetting.upsert({ where: { key: "cron:lastRun" }, update: { value: { at: new Date().toISOString(), result: JSON.parse(JSON.stringify(out)) } }, create: { key: "cron:lastRun", value: { at: new Date().toISOString(), result: JSON.parse(JSON.stringify(out)) } } });
  return out;
}
