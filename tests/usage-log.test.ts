/**
 * Log aktual penggunaan alat (OPET 2026-12-15): selisih menit jadwal vs aktual, alasan wajib di atas
 * ambang (diatur admin), tanpa persetujuan admin tetapi lengkap jejak audit, peringatan bila sesi molor
 * menabrak slot berikutnya, dan rekap di laporan operasional. Tagihan tidak berubah.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { computeDeviation, checkReason, deviationKind, extensionWindows, fmtDiff, reasonRequired } from "@/lib/usage-deviation";

const at = (hm: string) => new Date(`2027-01-04T${hm}:00+07:00`);
const SCHED = { startAt: at("07:30"), endAt: at("11:30") };

describe("usage-deviation (murni)", () => {
  it("menghitung selisih mulai, selesai, dan durasi", () => {
    const d = computeDeviation(SCHED, { startAt: at("07:50"), endAt: at("11:45") });
    expect(d).toEqual({ startDiffMin: 20, endDiffMin: 15, durationDiffMin: -5 });
    expect(deviationKind(d)).toBe("UNDER");
    expect(deviationKind(computeDeviation(SCHED, { startAt: at("07:30"), endAt: at("12:10") }))).toBe("OVER");
    expect(deviationKind(computeDeviation(SCHED, { startAt: at("07:40"), endAt: at("11:40") }))).toBe("ON_SCHEDULE");
  });
  it("alasan wajib hanya bila selisih LEBIH dari ambang; 'Lainnya' butuh catatan", () => {
    const d15 = computeDeviation(SCHED, { startAt: at("07:30"), endAt: at("11:45") });
    expect(reasonRequired(d15, 15)).toBe(false);
    const d16 = computeDeviation(SCHED, { startAt: at("07:30"), endAt: at("11:46") });
    expect(reasonRequired(d16, 15)).toBe(true);
    expect(checkReason(d16, 15, null, null)).toMatch(/pilih alasan/);
    expect(checkReason(d16, 15, "OTHER", " ")).toMatch(/catatan/);
    expect(checkReason(d16, 15, "OTHER", "listrik padam")).toBeNull();
    expect(checkReason(d16, 30, null, null)).toBeNull();
  });
  it("bagian di luar jadwal (yang bisa menabrak slot lain)", () => {
    expect(extensionWindows(SCHED, { startAt: at("07:40"), endAt: at("11:00") })).toEqual([]);
    expect(extensionWindows(SCHED, { startAt: at("07:00"), endAt: at("12:00") })).toEqual([
      { startAt: at("07:00"), endAt: at("07:30") },
      { startAt: at("11:30"), endAt: at("12:00") },
    ]);
    expect(fmtDiff(0)).toBe("0");
    expect(fmtDiff(25)).toBe("+25 mnt");
    expect(fmtDiff(-75)).toBe("−1 j 15 mnt");
  });
});

// ───────────── Dengan database ─────────────
const hasDb = Boolean(process.env.TEST_DATABASE_URL);
const d = describe.skipIf(!hasDb);

d("log aktual (database)", async () => {
  const { prisma } = await import("@/lib/prisma");
  const { holdSeats } = await import("@/lib/reservations");
  const { ActualHoursError, setActualHours } = await import("@/lib/actual-hours");
  const { moveBooking } = await import("@/lib/bookings");
  const { createGuestUse, moveGuestUse } = await import("@/lib/guest-use");
  const { buildOpsReport } = await import("@/lib/ops-report");
  const { saveOpsSettings } = await import("@/lib/settings");
  const { addDaysKey, sessionRange, todayWib, wibToDate } = await import("@/lib/time");
  type CurrentUser = import("@/lib/auth").CurrentUser;

  const DATE = addDaysKey(todayWib(), 10);
  const MORNING = sessionRange(DATE, "MORNING");
  const AFTERNOON = sessionRange(DATE, "AFTERNOON");
  const h = (hm: string, day = DATE) => wibToDate(day, hm);
  const actor = (id: string, role: CurrentUser["role"]): CurrentUser => ({ id, role, fullName: id, username: id, email: `${id}@x`, emailVerified: true });
  let unitId = "", ffs = "", pilot = "";
  let ops: CurrentUser, ops2: CurrentUser, admin: CurrentUser;

  async function mkBooking(range = MORNING, status: "CONFIRMED" | "COMPLETED" = "CONFIRMED") {
    const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId: pilot, createdById: pilot, simulatorId: ffs, leaseType: "WET", personCount: 1, status, priceAmount: 5_000_000, ...range } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range, seats: 1, bookingId: b.id }));
    return b;
  }

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "ScheduleOpening","GuestUse","Reservation","InstructorBlock","Booking","Simulator","SimulatorUnit","Notification","AuditLog","AppSetting","Profile","User" RESTART IDENTITY CASCADE`,
    );
    unitId = (await prisma.simulatorUnit.create({ data: { code: "B737-1", name: "Simulator Boeing 737", category: "BOEING" } })).id;
    ffs = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unitId, dryRatePerHour: 1_000_000 } })).id;
    pilot = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x", profile: { create: { fullName: "Pilot Uji", status: "APPROVED" } } } })).id;
    const mk = async (u: string, role: "OPS142" | "ADMIN") => actor((await prisma.user.create({ data: { username: u, email: `${u}@test.local`, passwordHash: "x", role, profile: { create: { fullName: u } } } })).id, role);
    ops = await mk("ops-a", "OPS142");
    ops2 = await mk("ops-b", "OPS142");
    admin = await mk("admin", "ADMIN");
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("142 mencatat tanpa persetujuan admin; selisih menit, alasan, pencatat tersimpan; tagihan tidak berubah", async () => {
    const b = await mkBooking();
    // Selisih 10 menit (≤ ambang 15) → tanpa alasan boleh.
    await setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:40"), endAt: h("11:30") });
    let row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ actualStartDiffMin: 10, actualEndDiffMin: 0, actualDurationDiffMin: -10, actualReason: null, actualRecordedById: ops.id, priceAmount: 5_000_000 });
    expect(row.actualRecordedAt).toBeInstanceOf(Date);

    // Selisih 40 menit → alasan wajib.
    await expect(setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:30"), endAt: h("12:10") })).rejects.toThrow(ActualHoursError);
    await expect(setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:30"), endAt: h("12:10") }, { reason: "OTHER" })).rejects.toThrow(/catatan/);
    const r = await setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:30"), endAt: h("12:10") }, { reason: "EXTENDED", note: " tambahan latihan engine failure " });
    expect(r.deviation).toEqual({ startDiffMin: 0, endDiffMin: 40, durationDiffMin: 40 });
    row = await prisma.booking.findUniqueOrThrow({ where: { id: b.id } });
    expect(row).toMatchObject({ actualDurationDiffMin: 40, actualReason: "EXTENDED", actualNote: "tambahan latihan engine failure", priceAmount: 5_000_000, status: "CONFIRMED" });

    const logs = await prisma.auditLog.findMany({ where: { action: "ACTUAL_HOURS_UPDATED", targetId: b.id }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect(logs[1].actorId).toBe(ops.id);
    expect(logs[1].metadata).toMatchObject({
      actualEndAt: { dari: h("11:30").toISOString(), ke: h("12:10").toISOString() },
      actualReason: { dari: null, ke: "EXTENDED" },
      selisihMenit: { durationDiffMin: 40 },
      alasan: "EXTENDED",
    });
    // Simpan ulang nilai yang sama → tidak ada log baru.
    expect((await setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:30"), endAt: h("12:10") }, { reason: "EXTENDED", note: "tambahan latihan engine failure" })).changed).toBe(false);
    // Kembalikan ke jadwal → semua kolom log kosong lagi.
    await setActualHours(ops, { type: "booking", id: b.id }, null);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ actualStartAt: null, actualDurationDiffMin: null, actualReason: null, actualRecordedById: null });
  });

  it("ambang diatur admin (tercatat di audit)", async () => {
    const b = await mkBooking();
    await saveOpsSettings(admin, { actualReasonThresholdMin: 30 });
    await setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("07:55"), endAt: h("11:30") }); // 25 mnt, di bawah 30
    expect(await prisma.auditLog.count({ where: { action: "SETTINGS_UPDATED", targetId: "ops", actorId: admin.id } })).toBe(1);
  });

  it("sesi molor menabrak slot berikutnya di unit yang sama → peringatan + notifikasi ke 142 lain", async () => {
    const morning = await mkBooking(MORNING);
    const afternoon = await mkBooking(AFTERNOON);
    const r = await setActualHours(ops, { type: "booking", id: morning.id }, { startAt: h("07:30"), endAt: h("12:15") }, { reason: "TECHNICAL" });
    expect(r.conflicts.map((c) => c.id)).toEqual([afternoon.id]);
    expect(await prisma.notification.count({ where: { userId: ops2.id, kind: "OPS_ACTUAL_CONFLICT" } })).toBe(1);
    expect(await prisma.notification.count({ where: { userId: ops.id, kind: "OPS_ACTUAL_CONFLICT" } })).toBe(0);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: "ACTUAL_HOURS_UPDATED", targetId: morning.id } });
    expect(audit.metadata).toMatchObject({ menabrak: [{ kind: "BOOKING", id: afternoon.id }] });
    // Selesai tepat sebelum sesi siang → tidak bentrok.
    const r2 = await setActualHours(ops, { type: "booking", id: morning.id }, { startAt: h("07:30"), endAt: h("11:45") });
    expect(r2.conflicts).toEqual([]);
  });

  it("booking/tamu digeser → log aktual lama direset", async () => {
    const b = await mkBooking(MORNING);
    await setActualHours(ops, { type: "booking", id: b.id }, { startAt: h("08:00"), endAt: h("11:30") }, { reason: "LATE_TRAINEE" });
    await moveBooking(ops, b.id, AFTERNOON);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ actualStartAt: null, actualReason: null, actualDurationDiffMin: null });

    const g = await createGuestUse(ops, { unitId, simulatorId: ffs, guestName: "Garuda", purpose: "Kunjungan", startAt: h("17:00"), endAt: h("18:00") });
    await setActualHours(ops, { type: "guest", id: g.id }, { startAt: h("17:00"), endAt: h("18:30") }, { reason: "EXTENDED" });
    expect(await prisma.guestUse.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ actualDurationDiffMin: 30, actualReason: "EXTENDED" });
    await moveGuestUse(ops, g.id, { startAt: h("19:00"), endAt: h("20:00") });
    expect(await prisma.guestUse.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ actualStartAt: null, actualReason: null });
  });

  it("rekap selisih per unit/alasan di laporan operasional; sesi lewat belum dicatat ditandai", async () => {
    const past = addDaysKey(todayWib(), -3);
    const p1 = await mkBooking(sessionRange(past, "MORNING"), "COMPLETED");
    const p2 = await mkBooking(sessionRange(past, "AFTERNOON"), "COMPLETED");
    await mkBooking(sessionRange(addDaysKey(past, 1), "MORNING"), "COMPLETED"); // lewat, belum dicatat
    await setActualHours(ops, { type: "booking", id: p1.id }, { startAt: h("07:30", past), endAt: h("12:00", past) }, { reason: "EXTENDED" }); // +30, menabrak sesi siang
    await setActualHours(ops, { type: "booking", id: p2.id }, { startAt: h("12:00", past), endAt: h("15:15", past) }, { reason: "LATE_TRAINEE" }); // −45
    const r = await buildOpsReport({ from: past, to: addDaysKey(past, 1) });
    const dv = r.deviation;
    expect(dv).toMatchObject({ thresholdMin: 15, sessions: 3, recorded: 2, over: 1, under: 1, overMin: 30, underMin: 45, netMin: -15, beyond: 2, conflicts: 1, unrecordedPast: 1 });
    expect(dv.byUnit[0]).toMatchObject({ key: unitId, overMin: 30, underMin: 45 });
    expect(dv.byReason.map((x) => [x.key, x.count])).toEqual([["LATE_TRAINEE", 1], ["EXTENDED", 1]]);
    const row = r.sessions.find((s) => s.id === p1.id)!;
    expect(row).toMatchObject({ durationDiffMin: 30, reason: "EXTENDED", recordedBy: "ops-a", kind: "OVER" });
    expect(row.conflicts).toHaveLength(1);
    expect(r.notes.some((n) => n.includes("menabrak"))).toBe(true);
    // Excel & PPT tetap bisa dibuat dengan bagian log aktual.
    const { buildOpsXlsx } = await import("@/lib/ops-report-xlsx");
    const ExcelJS = (await import("exceljs")).default;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load((await buildOpsXlsx(r)) as never);
    expect(wb.getWorksheet("Log aktual")).toBeTruthy();
    const { buildOpsPptx } = await import("@/lib/ops-report-pptx");
    expect((await buildOpsPptx(r)).length).toBeGreaterThan(10_000);
  });
});
