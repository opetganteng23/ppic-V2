/** Laporan: segmentasi pelanggan, nilai layanan vs kas, DPP/PPN, piutang. */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { buildReport, taxSplit } from "@/lib/reports";
import { addDaysKey, todayWib, wibToDate } from "@/lib/time";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DAY = addDaysKey(todayWib(), -5);

d("laporan finance", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "Refund","Payment","Reservation","InstructorBlock","Booking","Simulator","SimulatorUnit","Company","Profile","User" RESTART IDENTITY CASCADE`);
    const sim = await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } } } });
    const air = await prisma.company.create({ data: { name: "Maskapai Uji", kind: "AIRLINE" } });
    const pilotA = await prisma.user.create({ data: { username: "a", email: "a@t.local", passwordHash: "x", companyId: air.id } });
    const pilotB = await prisma.user.create({ data: { username: "b", email: "b@t.local", passwordHash: "x" } });
    const mk = (userId: string, price: number, status: "COMPLETED" | "WAIT_PAYMENT", companyId?: string) =>
      prisma.booking.create({ data: { code: `T-${price}`, userId, createdById: userId, simulatorId: sim.id, leaseType: "DRY", startAt: wibToDate(DAY, "07:30"), endAt: wibToDate(DAY, "11:30"), status, priceAmount: price, taxPercent: 11, taxIncluded: true, companyId } });
    const b1 = await mk(pilotA.id, 11_100_000, "COMPLETED", air.id);
    await mk(pilotB.id, 5_550_000, "COMPLETED");
    const b3 = await mk(pilotB.id, 2_000_000, "WAIT_PAYMENT");
    await prisma.payment.create({ data: { bookingId: b1.id, amount: 11_100_000, method: "TRANSFER", status: "PAID", paidAt: wibToDate(DAY, "09:00"), expiresAt: new Date(), invoiceNumber: "INV-1" } });
    await prisma.payment.create({ data: { bookingId: b3.id, amount: 2_000_000, method: "TRANSFER", status: "UNPAID", expiresAt: new Date(Date.now() + 86_400_000), invoiceNumber: "INV-2" } });
  });
  afterAll(async () => prisma.$disconnect());

  it("memisahkan maskapai vs perorangan dan menghitung kas/piutang/PPN", async () => {
    const r = await buildReport({ from: addDaysKey(DAY, -1), to: addDaysKey(DAY, 1) });
    expect(r.kpi.serviceValue).toBe(16_650_000);
    expect(r.kpi.ppn).toBe(1_650_000);
    expect(r.kpi.cashIn).toBe(11_100_000);
    expect(r.kpi.outstanding).toBe(2_000_000);
    expect(Object.fromEntries(r.bySegment.map((s) => [s.key, s.value]))).toEqual({ AIRLINE: 11_100_000, PERSONAL: 5_550_000 });
    const onlyAir = await buildReport({ from: addDaysKey(DAY, -1), to: addDaysKey(DAY, 1), segment: "AIRLINE" });
    expect(onlyAir.kpi.serviceValue).toBe(11_100_000);
    expect(onlyAir.kpi.outstanding).toBe(0);
  });

  it("taxSplit memecah harga termasuk PPN", () => {
    expect(taxSplit(1_110_000, 11, true)).toMatchObject({ dpp: 1_000_000, ppn: 110_000 });
    expect(taxSplit(500, 0, true)).toMatchObject({ dpp: 500, ppn: 0 });
  });
});
