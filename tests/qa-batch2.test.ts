/**
 * Perbaikan QA batch 2 (Sulthan): relokasi maintenance mempertahankan durasi (BUG-03/11),
 * asisten jadwal dry tidak menyarankan slot terisi sebagian (BUG-07), batal setelah diinvoice
 * mengikuti kebijakan (BUG-10), laporan: kapasitas per unit fisik, tren kas termasuk invoice
 * perusahaan, peserta per hari (BUG-06/12), kas masuk dashboard (BUG-01).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { holdSeats } from "@/lib/reservations";
import { assertSameDuration, cancelBooking, createBooking, moveBooking } from "@/lib/bookings";
import { relocateBookings, suggestForBooking } from "@/lib/scheduling-assistant";
import { createCompanyInvoice } from "@/lib/company-invoices";
import { buildReport } from "@/lib/reports";
import { cashIn } from "@/lib/cash";
import { freeIntervals, windowCandidates } from "@/lib/window-finder";
import { addDaysKey, sessionRange, todayWib, wibToDate } from "@/lib/time";
import type { CurrentUser } from "@/lib/auth";

const actor = (id: string, role: CurrentUser["role"]): CurrentUser => ({ id, role, fullName: id, username: id, email: `${id}@x`, emailVerified: true }) as CurrentUser;
const t = (k: string, hm: string) => wibToDate(k, hm);

describe("pencari jendela berdurasi tetap (murni)", () => {
  const day = "2027-01-10";
  it("tidak pernah mengubah durasi dan mengutamakan jam yang sama", () => {
    const free = freeIntervals([{ startAt: t(day, "16:00"), endAt: t(day, "22:00") }, { startAt: t("2027-01-11", "16:00"), endAt: t("2027-01-11", "22:00") }], [{ startAt: t(day, "19:00"), endAt: t(day, "21:00") }]);
    const orig = { startAt: t(day, "19:00"), endAt: t(day, "21:00") };
    const c = windowCandidates({ free, durationMs: 2 * 3_600_000, original: orig, notBefore: t(day, "00:00") });
    expect(c.length).toBeGreaterThan(0);
    for (const x of c) expect(x.endAt.getTime() - x.startAt.getTime()).toBe(2 * 3_600_000);
    // 16:00–19:00 muat 2 jam (16:00 atau 17:00), 21:00–22:00 tidak muat.
    expect(c[0]).toEqual({ startAt: t(day, "17:00"), endAt: t(day, "19:00") });
    expect(c.some((x) => x.startAt.getTime() === t("2027-01-11", "19:00").getTime())).toBe(true);
    expect(c.some((x) => x.startAt >= t(day, "21:00") && x.startAt < t(day, "23:59"))).toBe(false);
  });
  it("assertSameDuration menolak perubahan durasi", () => {
    expect(() => assertSameDuration({ startAt: t(day, "19:00"), endAt: t(day, "21:00") }, sessionRange(day, "FULL_DAY"))).toThrow(/Durasi/);
    expect(() => assertSameDuration({ startAt: t(day, "19:00"), endAt: t(day, "21:00") }, { startAt: t(day, "08:00"), endAt: t(day, "10:00") })).not.toThrow();
  });
});

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 12);
let ffs = "";
let ftd = "";
let unitId = "";
let userId = "";
let admin: CurrentUser;

async function openDry(k: string, from: string, to: string) {
  await prisma.scheduleOpening.create({ data: { unitId, leaseType: "DRY", startAt: t(k, from), endAt: t(k, to) } });
}
async function dryBooking(k: string, from: string, to: string, price = 3_000_000) {
  const range = { startAt: t(k, from), endAt: t(k, to) };
  const b = await prisma.booking.create({ data: { code: `D-${Math.random().toString(36).slice(2, 8)}`, userId, createdById: userId, simulatorId: ffs, leaseType: "DRY", personCount: 1, status: "CONFIRMED", priceAmount: price, ...range } });
  await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range, seats: 2, bookingId: b.id }));
  return b;
}

d("QA batch 2: jadwal", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "ScheduleOpening","GuestUse","Reservation","InstructorBlock","Payment","Booking","Simulator","SimulatorUnit","Notification","AuditLog","User" RESTART IDENTITY CASCADE`);
    ffs = (await prisma.simulator.create({ data: { code: "A320-FFS", name: "A320 FFS", category: "AIRBUS", deviceType: "FFS", dryRatePerHour: 1_500_000, unit: { connectOrCreate: { where: { code: "AIRBUS-1" }, create: { code: "AIRBUS-1", name: "Unit A320", category: "AIRBUS" } } } } })).id;
    ftd = (await prisma.simulator.create({ data: { code: "A320-FTD", name: "A320 FTD", category: "AIRBUS", deviceType: "FTD", unit: { connect: { code: "AIRBUS-1" } } } })).id;
    unitId = (await prisma.simulatorUnit.findUniqueOrThrow({ where: { code: "AIRBUS-1" } })).id;
    userId = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } })).id;
    admin = actor((await prisma.user.create({ data: { username: "adm", email: "adm@test.local", passwordHash: "x", role: "ADMIN" } })).id, "ADMIN");
  });
  afterAll(async () => prisma.$disconnect());

  it("BUG-03: relokasi maintenance memindah dry 2 jam ke jendela 2 jam (bukan Satu Hari), harga tetap sesuai", async () => {
    await openDry(DATE, "17:00", "22:00");
    await openDry(addDaysKey(DATE, 1), "17:00", "22:00");
    // Sesi wet pagi hari sebelumnya dibuka & terisi 1 kursi: dulu disarankan sebagai "Satu Hari".
    await prisma.scheduleOpening.createMany({ data: (["MORNING", "AFTERNOON"] as const).map((s) => ({ unitId, leaseType: "WET" as const, ...sessionRange(addDaysKey(DATE, -1), s) })) });
    const b = await dryBooking(DATE, "19:00", "21:00");
    const res = await relocateBookings(admin, [b.id], { unitId, startAt: t(DATE, "19:00"), endAt: t(DATE, "21:00") });
    expect(res[0].ok).toBe(true);
    const moved = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(moved.endAt.getTime() - moved.startAt.getTime()).toBe(2 * 3_600_000);
    expect(moved.startAt.getTime()).toBe(t(DATE, "17:00").getTime()); // jendela terdekat yang muat, di luar maintenance
    expect(moved.priceAmount).toBe(3_000_000);
  });

  it("BUG-03: tidak ada jendela berdurasi sama → gagal dengan jelas, booking tidak diubah", async () => {
    const b = await dryBooking(DATE, "19:00", "21:00");
    const res = await relocateBookings(admin, [b.id], { unitId, startAt: t(DATE, "19:00"), endAt: t(DATE, "21:00") });
    expect(res[0]).toMatchObject({ ok: false });
    const same = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(same.startAt.getTime()).toBe(t(DATE, "19:00").getTime());
  });

  it("BUG-07: saran untuk dry tidak memakai slot yang terisi sebagian dan selalu bisa diterapkan", async () => {
    await openDry(addDaysKey(DATE, 2), "07:00", "16:00");
    // 1 kursi wet terisi di pagi hari itu → dry tidak boleh di 07:30–11:30.
    const wet = await prisma.booking.create({ data: { code: "W-1", userId, createdById: userId, simulatorId: ffs, leaseType: "WET", personCount: 1, status: "CONFIRMED", ...sessionRange(addDaysKey(DATE, 2), "MORNING") } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range: sessionRange(addDaysKey(DATE, 2), "MORNING"), seats: 1, bookingId: wet.id }));
    const b = await dryBooking(DATE, "19:00", "21:00");
    const s = await suggestForBooking(b.id, { limit: 5 });
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) {
      expect(x.session).toBe("CUSTOM");
      expect(new Date(x.endAt).getTime() - new Date(x.startAt).getTime()).toBe(2 * 3_600_000);
      expect(new Date(x.startAt) >= sessionRange(addDaysKey(DATE, 2), "MORNING").endAt || new Date(x.endAt) <= sessionRange(addDaysKey(DATE, 2), "MORNING").startAt).toBe(true);
    }
    await moveBooking(admin, b.id, { startAt: new Date(s[0].startAt), endAt: new Date(s[0].endAt) });
  });

  it("pindah jadwal manual yang mengubah durasi ditolak", async () => {
    const b = await dryBooking(DATE, "19:00", "21:00");
    await expect(moveBooking(admin, b.id, sessionRange(addDaysKey(DATE, 1), "FULL_DAY"))).rejects.toThrow(/Durasi/);
  });

  it("BUG-06: kapasitas laporan dihitung per unit fisik (FFS+FTD satu unit), peserta per hari terisi", async () => {
    const k = addDaysKey(todayWib(), -3);
    const b1 = await prisma.booking.create({ data: { code: "R-1", userId, createdById: userId, simulatorId: ffs, leaseType: "WET", personCount: 2, status: "COMPLETED", priceAmount: 1, ...sessionRange(k, "MORNING") } });
    await prisma.booking.create({ data: { code: "R-2", userId, createdById: userId, simulatorId: ftd, leaseType: "DRY", personCount: 1, status: "COMPLETED", priceAmount: 1, ...sessionRange(k, "AFTERNOON") } });
    const r = await buildReport({ from: addDaysKey(k, -4), to: addDaysKey(k, 5) }); // 10 hari
    expect(r.units).toHaveLength(1);
    expect(r.units[0].capacity).toBe(80);
    expect(r.units[0].used).toBe(8);
    expect(r.kpi.utilization).toBeCloseTo(10, 5); // 8 / 80, bukan 8 / 160
    expect(r.byWeekday.reduce((n, x) => n + x.persons, 0)).toBe(3);
    void b1;
  });
});

d("QA batch 2: perusahaan & kas", () => {
  let sim = "";
  let companyId = "";
  let pilot = "";
  const file = { storageKey: "k", fileName: "f.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "x" };
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "CompanyInvoice","CompanyDocument","ScheduleOpening","Reservation","Refund","Payment","Booking","Document","Profile","Simulator","SimulatorUnit","Notification","AuditLog","AppSetting","User","Company" RESTART IDENTITY CASCADE`);
    sim = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } }, dryRatePerHour: 1_500_000 } })).id;
    companyId = (await prisma.company.create({ data: { name: "QA Aviasi", kind: "ATO", status: "APPROVED", billingMode: "INVOICE", billingCycle: "MONTHLY", paymentTermDays: 30 } })).id;
    pilot = (
      await prisma.user.create({
        data: { username: "pic", email: "pic@test.local", passwordHash: "x", companyId, companyRole: "MANAGER", profile: { create: { fullName: "PIC", status: "APPROVED", documents: { create: (["ID", "NOMINATION_LETTER", "EMPLOYEE_ID"] as const).map((type) => ({ type, status: "APPROVED" as const, ...file })) } } } },
      })
    ).id;
  });
  afterAll(async () => prisma.$disconnect());

  const dry = (k: string) => ({ userId: pilot, simulatorId: sim, leaseType: "DRY" as const, programId: null, personCount: 1, startAt: t(k, "08:00"), endAt: t(k, "10:00") });

  it("BUG-10: batal >= 7 hari setelah diinvoice → biaya 0, invoice disesuaikan/dibatalkan otomatis", async () => {
    const adminU = await prisma.user.create({ data: { username: "adm", email: "adm@test.local", passwordHash: "x", role: "ADMIN" } });
    const adm = actor(adminU.id, "ADMIN");
    const far = addDaysKey(todayWib(), 20);
    const b1 = await createBooking(adm, dry(far));
    const b2 = await createBooking(adm, dry(addDaysKey(far, 1)));
    const inv = await createCompanyInvoice(adm, companyId, { bookingIds: [b1.id, b2.id] });
    expect(inv!.total).toBe(6_000_000);
    await cancelBooking(actor(pilot, "USER"), b1.id, "jadwal berubah");
    const after1 = await prisma.companyInvoice.findUniqueOrThrow({ where: { id: inv!.id } });
    expect(after1.total).toBe(3_000_000);
    expect(after1.status).toBe("ISSUED");
    const c1 = await prisma.booking.findUniqueOrThrow({ where: { id: b1.id } });
    expect(c1.priceAmount).toBe(0);
    expect(c1.companyInvoiceId).toBeNull();
    await cancelBooking(actor(pilot, "USER"), b2.id, "jadwal berubah");
    expect((await prisma.companyInvoice.findUniqueOrThrow({ where: { id: inv!.id } })).status).toBe("VOID");
  });

  it("BUG-12/BUG-01: tren kas & kas masuk dashboard memasukkan pelunasan invoice perusahaan", async () => {
    const k = addDaysKey(todayWib(), -2);
    const b = await prisma.booking.create({ data: { code: "P-1", userId: pilot, createdById: pilot, simulatorId: sim, leaseType: "DRY", personCount: 1, status: "COMPLETED", priceAmount: 2_000_000, ...sessionRange(k, "MORNING") } });
    await prisma.payment.create({ data: { bookingId: b.id, amount: 2_000_000, method: "TRANSFER", status: "PAID", paidAt: t(k, "09:00"), validatedAt: null, expiresAt: new Date(), invoiceNumber: "INV-P" } });
    await prisma.companyInvoice.create({ data: { number: "INV-C-1", companyId, dueAt: new Date(), dpp: 1, taxAmount: 0, total: 5_000_000, status: "PAID", paidAt: t(k, "10:00") } });
    const r = await buildReport({ from: addDaysKey(k, -1), to: addDaysKey(k, 1) });
    expect(r.kpi.cashIn).toBe(7_000_000);
    expect(r.trend.points.reduce((s, p) => s + p.cash, 0)).toBe(r.kpi.cashIn);
    expect((await cashIn(t(addDaysKey(k, -1), "00:00"))).amount).toBe(7_000_000);
  });
});
