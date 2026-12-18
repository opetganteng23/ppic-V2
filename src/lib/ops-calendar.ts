import "server-only";
import { prisma } from "./prisma";
import { addDaysKey, wibToDate } from "./time";
import { STATUS_LABEL } from "./bookings";
import { getOpsSettings } from "./settings";

/**
 * Data kalender operasional petugas 142 untuk satu unit fisik. Tidak memuat data keuangan
 * (harga, pembayaran, invoice) sama sekali, jadi aman ditampilkan ke peran OPS142.
 */
export type OpsOpening = { id: string; leaseType: "WET" | "DRY"; startAt: string; endAt: string; note: string | null; createdBy: string | null };
export type OpsInstructor = { id: string; name: string; accepted: boolean };
export type OpsBooking = {
  type: "BOOKING";
  id: string;
  code: string;
  status: string;
  statusLabel: string;
  leaseType: "WET" | "DRY";
  mode: string;
  simulatorId: string;
  program: string | null;
  personCount: number;
  pilotName: string | null;
  customer: string;
  company: string | null;
  startAt: string;
  endAt: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  actualReason: string | null;
  actualNote: string | null;
  /** Dry selesai lebih cepat: unit dilepas mulai jam ini (sisa dibuka lagi). Jadwal & tagihan tetap. */
  remainderReleasedAt: string | null;
  instructors: OpsInstructor[];
  notes: string | null;
};
export type OpsGuest = {
  type: "GUEST";
  id: string;
  guestName: string;
  purpose: string;
  note: string | null;
  mode: string;
  startAt: string;
  endAt: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  actualReason: string | null;
  actualNote: string | null;
  createdBy: string | null;
};
export type OpsMaintenance = { type: "MAINTENANCE"; id: string; note: string | null; startAt: string; endAt: string };
export type OpsItem = OpsBooking | OpsGuest | OpsMaintenance;
export type OpsCalendar = {
  unit: { id: string; code: string; name: string; category: string; seatCount: number; modes: { id: string; deviceType: string; name: string }[] };
  from: string;
  days: number;
  openings: OpsOpening[];
  items: OpsItem[];
  /** Ambang (menit) selisih jam aktual yang mewajibkan alasan (Pengaturan admin). */
  actualThresholdMin: number;
};

const name = (u: { username: string; profile: { fullName: string } | null } | null) => (u ? (u.profile?.fullName ?? u.username) : null);

export async function opsUnits() {
  return prisma.simulatorUnit.findMany({
    where: { isActive: true },
    orderBy: [{ category: "desc" }, { code: "asc" }],
    select: { id: true, code: true, name: true, category: true },
  });
}

export async function loadOpsCalendar(unitId: string, from: string, days: number): Promise<OpsCalendar> {
  const unit = await prisma.simulatorUnit.findUniqueOrThrow({
    where: { id: unitId },
    include: { modes: { where: { isActive: true }, orderBy: { deviceType: "asc" }, select: { id: true, deviceType: true, name: true } } },
  });
  const start = wibToDate(from, "00:00");
  const end = wibToDate(addDaysKey(from, days), "00:00");
  const userSel = { select: { username: true, profile: { select: { fullName: true } } } } as const;
  const [openings, res] = await Promise.all([
    prisma.scheduleOpening.findMany({
      where: { unitId, closedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      include: { createdBy: userSel },
      orderBy: { startAt: "asc" },
    }),
    prisma.reservation.findMany({
      where: { unitId, releasedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      include: {
        simulator: { select: { deviceType: true } },
        booking: {
          select: {
            id: true, code: true, status: true, leaseType: true, simulatorId: true, personCount: true, pilotName: true, notes: true,
            startAt: true, endAt: true, actualStartAt: true, actualEndAt: true, actualReason: true, actualNote: true, remainderReleasedAt: true,
            program: { select: { name: true } },
            company: { select: { name: true } },
            user: { select: { username: true, profile: { select: { fullName: true, companyName: true } } } },
            instructorBlocks: { where: { releasedAt: null }, select: { instructorId: true, acceptedAt: true, instructor: userSel } },
          },
        },
        guestUse: { include: { createdBy: userSel, simulator: { select: { deviceType: true } } } },
      },
      orderBy: { startAt: "asc" },
    }),
  ]);
  const items = new Map<string, OpsItem>();
  for (const r of res) {
    if (r.booking) {
      const b = r.booking;
      if (items.has(b.id)) continue;
      items.set(b.id, {
        type: "BOOKING",
        id: b.id,
        code: b.code,
        status: b.status,
        statusLabel: STATUS_LABEL[b.status] ?? b.status,
        leaseType: b.leaseType,
        mode: r.simulator.deviceType,
        simulatorId: b.simulatorId,
        program: b.program?.name ?? null,
        personCount: b.personCount,
        pilotName: b.pilotName,
        customer: b.user.profile?.fullName ?? b.user.username,
        company: b.company?.name ?? b.user.profile?.companyName ?? null,
        startAt: b.startAt.toISOString(),
        endAt: b.endAt.toISOString(),
        actualStartAt: b.actualStartAt?.toISOString() ?? null,
        actualEndAt: b.actualEndAt?.toISOString() ?? null,
        actualReason: b.actualReason,
        actualNote: b.actualNote,
        remainderReleasedAt: b.remainderReleasedAt?.toISOString() ?? null,
        instructors: b.instructorBlocks.map((i) => ({ id: i.instructorId, name: name(i.instructor) ?? "-", accepted: Boolean(i.acceptedAt) })),
        notes: b.notes,
      });
    } else if (r.guestUse) {
      const g = r.guestUse;
      if (items.has(g.id)) continue;
      items.set(g.id, {
        type: "GUEST",
        id: g.id,
        guestName: g.guestName,
        purpose: g.purpose,
        note: g.note,
        mode: g.simulator.deviceType,
        startAt: g.startAt.toISOString(),
        endAt: g.endAt.toISOString(),
        actualStartAt: g.actualStartAt?.toISOString() ?? null,
        actualEndAt: g.actualEndAt?.toISOString() ?? null,
        actualReason: g.actualReason,
        actualNote: g.actualNote,
        createdBy: name(g.createdBy),
      });
    } else {
      const key = `M${r.startAt.getTime()}-${r.endAt.getTime()}`;
      if (items.has(key)) continue;
      items.set(key, { type: "MAINTENANCE", id: key, note: r.note, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString() });
    }
  }
  return {
    unit: { id: unit.id, code: unit.code, name: unit.name, category: unit.category, seatCount: unit.seatCount, modes: unit.modes },
    from,
    days,
    openings: openings.map((o) => ({ id: o.id, leaseType: o.leaseType, startAt: o.startAt.toISOString(), endAt: o.endAt.toISOString(), note: o.note, createdBy: name(o.createdBy) })),
    items: [...items.values()],
    actualThresholdMin: (await getOpsSettings()).actualReasonThresholdMin,
  };
}
