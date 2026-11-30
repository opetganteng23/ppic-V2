import "server-only";
import { prisma } from "./prisma";
import { notify } from "./notify";
import { freeSeats } from "./reservations";
import { fmtRange } from "./time";

const OFFER_HOURS = 12;

/**
 * Saat slot terbuka (batal/kedaluwarsa/reschedule), tawarkan ke antrean terdepan
 * yang muat. Penawaran berlaku OFFER_HOURS jam; user tetap harus booking seperti biasa
 * (siapa cepat dia dapat — exclusion constraint tetap menjaga tidak ada dobel).
 */
export async function offerToWaitlist(simulatorId: string, startAt: Date, endAt: Date) {
  await expireOffers();
  // FFS & FTD satu unit fisik: slot yang dilepas mode mana pun bisa ditawarkan ke antrean kedua mode.
  const sim = await prisma.simulator.findUniqueOrThrow({ where: { id: simulatorId }, select: { unitId: true } });
  const modes = await prisma.simulator.findMany({ where: { unitId: sim.unitId }, select: { id: true } });
  for (const m of modes) await offerForMode(m.id, startAt, endAt);
}

async function offerForMode(simulatorId: string, startAt: Date, endAt: Date) {
  const free = await freeSeats(prisma, simulatorId, { startAt, endAt });
  if (!free.length) return;
  const candidates = await prisma.waitlistEntry.findMany({
    where: { simulatorId, status: "WAITING", startAt: { lt: endAt }, endAt: { gt: startAt } },
    orderBy: { createdAt: "asc" },
  });
  let seatsLeft = free.length;
  for (const w of candidates) {
    if (w.personCount > seatsLeft) continue;
    if (w.startAt < new Date()) continue;
    seatsLeft -= w.personCount;
    await prisma.waitlistEntry.update({
      where: { id: w.id },
      data: { status: "OFFERED", offeredAt: new Date(), offerExpiresAt: new Date(Date.now() + OFFER_HOURS * 3_600_000) },
    });
    await notify({
      userId: w.userId,
      kind: "waitlist",
      link: `/user/booking/new?waitlist=${w.id}`,
      title: "Slot yang Anda tunggu tersedia",
      body: `Jadwal ${fmtRange(w.startAt, w.endAt)} sekarang kosong. Segera booking dalam ${OFFER_HOURS} jam sebelum ditawarkan ke antrean berikutnya.`,
    });
    if (seatsLeft <= 0) break;
  }
}

export async function expireOffers() {
  await prisma.waitlistEntry.updateMany({ where: { status: "OFFERED", offerExpiresAt: { lt: new Date() } }, data: { status: "EXPIRED" } });
}
