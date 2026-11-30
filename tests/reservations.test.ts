/**
 * Test integrasi penjadwalan. Butuh database Postgres KOSONG khusus test
 * (jangan pakai database utama): set TEST_DATABASE_URL lalu `npm test`.
 * Migrasi harus sudah dijalankan ke database test tersebut.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import {
  InstructorConflictError,
  ModeConflictError,
  SlotConflictError,
  assignInstructor,
  freeSeats,
  holdSeats,
  releaseBooking,
  rescheduleBooking,
} from "@/lib/reservations";

const url = process.env.TEST_DATABASE_URL;
const prisma = url ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }) : (null as never);
const d = describe.skipIf(!url);

const at = (iso: string) => new Date(iso);
// Sesi WET pagi 07:30–11:30 WIB = 00:30–04:30 UTC
const MORNING = { startAt: at("2027-01-10T00:30:00Z"), endAt: at("2027-01-10T04:30:00Z") };
const AFTERNOON = { startAt: at("2027-01-10T04:45:00Z"), endAt: at("2027-01-10T08:45:00Z") };

let simId = "";
let ftdId = "";
let unitId = "";
let userId = "";

async function newBooking(personCount = 1, range = MORNING, simulatorId?: string, leaseType: "WET" | "DRY" = "WET") {
  const b = await prisma.booking.create({
    data: {
      code: `T-${Math.random().toString(36).slice(2, 10)}`,
      userId,
      createdById: userId,
      simulatorId: simulatorId ?? simId,
      leaseType,
      personCount,
      ...range,
    },
  });
  return b;
}

d("reservasi simulator", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "Reservation","InstructorBlock","Booking","Simulator","SimulatorUnit","User" RESTART IDENTITY CASCADE`,
    );
    const sim = await prisma.simulator.create({
      data: { code: "A320-FFS-1", name: "A320 FFS", category: "AIRBUS", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "AIRBUS-1" }, create: { code: "AIRBUS-1", name: "Unit AIRBUS", category: "AIRBUS" } } } },
    });
    const user = await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } });
    simId = sim.id;
    unitId = sim.unitId;
    // Unit fisik yang sama, mode FTD.
    ftdId = (await prisma.simulator.create({ data: { code: "A320-FTD-1", name: "A320 FTD", category: "AIRBUS", deviceType: "FTD", unitId } })).id;
    userId = user.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("dua booking 1 orang boleh berbagi sesi 2 kursi, yang ketiga ditolak", async () => {
    const a = await newBooking();
    const b = await newBooking();
    const c = await newBooking();
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: b.id });
    await expect(holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: c.id })).rejects.toBeInstanceOf(
      SlotConflictError,
    );
  });

  it("database menolak overlap walau pengecekan aplikasi dilewati (race condition)", async () => {
    const a = await newBooking();
    const b = await newBooking();
    await prisma.reservation.create({ data: { simulatorId: simId, unitId, seat: 1, bookingId: a.id, ...MORNING } });
    await expect(
      prisma.reservation.create({
        data: { simulatorId: simId, unitId, seat: 1, bookingId: b.id, startAt: at("2027-01-10T02:00:00Z"), endAt: at("2027-01-10T03:00:00Z") },
      }),
    ).rejects.toThrow();
  });

  it("permintaan bersamaan untuk kursi terakhir: hanya satu yang berhasil", async () => {
    const bookings = await Promise.all(Array.from({ length: 5 }, () => newBooking(2)));
    const results = await Promise.allSettled(
      bookings.map((b) =>
        prisma.$transaction((tx) => holdSeats(tx, { simulatorId: simId, range: MORNING, seats: 2, bookingId: b.id })),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.reservation.count({ where: { releasedAt: null } })).toBe(2);
  });

  it("BUG LAMA: pindah jadwal membuat slot lama kembali tersedia", async () => {
    const a = await newBooking(2);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: a.id });
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([]);

    await rescheduleBooking(prisma, a.id, AFTERNOON);

    expect(await freeSeats(prisma, simId, MORNING)).toEqual([1, 2]);
    expect(await freeSeats(prisma, simId, AFTERNOON)).toEqual([]);
    // Slot lama bisa langsung dibooking orang lain
    const b = await newBooking(2);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: b.id });
  });

  it("pindah ke jadwal yang bentrok: tidak ada yang berubah", async () => {
    const a = await newBooking(2, MORNING);
    const b = await newBooking(2, AFTERNOON);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: a.id });
    await holdSeats(prisma, { simulatorId: simId, range: AFTERNOON, seats: 2, bookingId: b.id });

    await expect(rescheduleBooking(prisma, a.id, AFTERNOON)).rejects.toBeInstanceOf(SlotConflictError);

    expect(await freeSeats(prisma, simId, MORNING)).toEqual([]);
    const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    expect(fresh.startAt.toISOString()).toBe(MORNING.startAt.toISOString());
  });

  it("batal booking melepas slot", async () => {
    const a = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    await releaseBooking(prisma, a.id, "CANCELLED");
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([1, 2]);
  });

  it("maintenance mengunci semua kursi", async () => {
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, kind: "MAINTENANCE", note: "servis" });
    const a = await newBooking();
    await expect(holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id })).rejects.toBeInstanceOf(
      SlotConflictError,
    );
  });

  it("kursi di luar kapasitas simulator ditolak database", async () => {
    await expect(prisma.reservation.create({ data: { simulatorId: simId, unitId, seat: 3, ...MORNING } })).rejects.toThrow();
  });

  // ── FFS & FTD = mode pada unit fisik yang sama ──

  it("slot yang terisi FFS otomatis penuh untuk FTD (walau masih ada kursi kosong)", async () => {
    const a = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    expect(await freeSeats(prisma, ftdId, MORNING)).toEqual([]);
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([2]);
    const b = await newBooking(1, MORNING, ftdId);
    await expect(holdSeats(prisma, { simulatorId: ftdId, range: MORNING, seats: 1, bookingId: b.id })).rejects.toBeInstanceOf(ModeConflictError);
    // FFS kedua tetap boleh bergabung (wet maks 2 orang per sesi)
    const c = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: c.id });
    // sesi lain tetap bebas untuk FTD
    expect(await freeSeats(prisma, ftdId, AFTERNOON)).toEqual([1, 2]);
  });

  it("database menolak FFS dan FTD di unit yang sama pada waktu yang sama (tanpa lewat aplikasi)", async () => {
    const a = await newBooking(1);
    const b = await newBooking(1, MORNING, ftdId);
    await prisma.reservation.create({ data: { simulatorId: simId, unitId, seat: 1, bookingId: a.id, ...MORNING } });
    // kursi 2 masih kosong, tapi mode berbeda → ditolak oleh Reservation_one_mode
    await expect(prisma.reservation.create({ data: { simulatorId: ftdId, unitId, seat: 2, bookingId: b.id, ...MORNING } })).rejects.toThrow(/Reservation_one_mode|exclusion/);
  });

  it("FFS dan FTD berebut sesi yang sama secara bersamaan: hanya satu mode yang menang", async () => {
    const list = await Promise.all([newBooking(1), newBooking(1, MORNING, ftdId), newBooking(1), newBooking(1, MORNING, ftdId)]);
    const results = await Promise.allSettled(
      list.map((b) => prisma.$transaction((tx) => holdSeats(tx, { simulatorId: b.simulatorId, range: MORNING, seats: 1, bookingId: b.id }))),
    );
    const held = await prisma.reservation.findMany({ where: { releasedAt: null }, select: { mode: true } });
    expect(results.some((r) => r.status === "fulfilled")).toBe(true);
    expect(new Set(held.map((h) => h.mode)).size).toBe(1);
    expect(held.length).toBeLessThanOrEqual(2);
  });

  it("unitId & mode diisi database dari simulator, tidak bisa dipalsukan", async () => {
    const a = await newBooking(1, MORNING, ftdId);
    const r = await prisma.reservation.create({ data: { simulatorId: ftdId, unitId, mode: "FFS", seat: 1, bookingId: a.id, ...MORNING } });
    expect(r.mode).toBe("FTD");
    expect(r.unitId).toBe(unitId);
  });

  it("dry lease memakai seluruh unit: wet (mode apa pun) tidak bisa masuk", async () => {
    const dry = await newBooking(1, { startAt: at("2027-01-10T02:00:00Z"), endAt: at("2027-01-10T04:00:00Z") }, simId, "DRY");
    await holdSeats(prisma, { simulatorId: simId, range: dry, seats: "ALL", bookingId: dry.id });
    const wetFfs = await newBooking(1);
    const wetFtd = await newBooking(1, MORNING, ftdId);
    await expect(holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: wetFfs.id })).rejects.toBeInstanceOf(SlotConflictError);
    await expect(holdSeats(prisma, { simulatorId: ftdId, range: MORNING, seats: 1, bookingId: wetFtd.id })).rejects.toBeInstanceOf(SlotConflictError);
  });

  it("wet yang sudah ada menghalangi dry di sesi yang sama", async () => {
    const wet = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: wet.id });
    const dry = await newBooking(1, { startAt: at("2027-01-10T03:00:00Z"), endAt: at("2027-01-10T05:00:00Z") }, simId, "DRY");
    await expect(holdSeats(prisma, { simulatorId: simId, range: dry, seats: "ALL", bookingId: dry.id })).rejects.toBeInstanceOf(SlotConflictError);
  });

  it("pindah jadwal booking FFS: slot lama langsung tersedia lagi untuk FTD", async () => {
    const a = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    expect(await freeSeats(prisma, ftdId, MORNING)).toEqual([]);
    await rescheduleBooking(prisma, a.id, AFTERNOON);
    expect(await freeSeats(prisma, ftdId, MORNING)).toEqual([1, 2]);
    expect(await freeSeats(prisma, ftdId, AFTERNOON)).toEqual([]);
    const b = await newBooking(2, MORNING, ftdId);
    await holdSeats(prisma, { simulatorId: ftdId, range: MORNING, seats: 2, bookingId: b.id });
  });

  it("maintenance mengunci unit untuk FFS dan FTD", async () => {
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: "ALL", kind: "MAINTENANCE", note: "servis" });
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([]);
    expect(await freeSeats(prisma, ftdId, MORNING)).toEqual([]);
  });

  it("instruktur tidak bisa ditugaskan ke dua sesi yang overlap", async () => {
    const ins = await prisma.user.create({ data: { username: "ins", email: "ins@test.local", passwordHash: "x", role: "INSTRUCTOR" } });
    const a = await newBooking(1, MORNING);
    const b = await newBooking(1, { startAt: at("2027-01-10T03:00:00Z"), endAt: at("2027-01-10T05:00:00Z") });
    const c = await newBooking(1, AFTERNOON);
    await assignInstructor(prisma, a.id, ins.id);
    await expect(assignInstructor(prisma, b.id, ins.id)).rejects.toBeInstanceOf(InstructorConflictError);
    await expect(assignInstructor(prisma, c.id, ins.id)).resolves.toBeTruthy();
  });
});
