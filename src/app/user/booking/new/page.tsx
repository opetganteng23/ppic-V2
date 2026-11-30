import { getAircraftLogos } from "@/lib/aircraft-logos";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { PageHeader, Alert } from "@/components/ui";
import { addDaysKey, sessionOf, todayWib, wibDateKey } from "@/lib/time";
import { RULES } from "@/lib/config";
import { checkDocs } from "@/lib/documents";
import { requiredDocs } from "@/lib/doc-settings";
import { BookingForm } from "./booking-form";

export const metadata = { title: "Booking baru" };

export default async function NewBookingPage({ searchParams }: PageProps<"/user/booking/new">) {
  const me = await requireRole("USER");
  const logos = await getAircraftLogos();
  const sp = await searchParams;
  const [simulators, programs, user] = await Promise.all([
    prisma.simulator.findMany({ where: { isActive: true, unit: { isActive: true } }, include: { unit: true }, orderBy: [{ category: "asc" }, { deviceType: "asc" }, { name: "asc" }] }),
    prisma.trainingProgram.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
    prisma.user.findUniqueOrThrow({ where: { id: me.id }, include: { profile: { include: { documents: true } }, company: { include: { members: { include: { profile: true } } } } } }),
  ]);
  const waitlistId = typeof sp.waitlist === "string" ? sp.waitlist : undefined;
  const waitlist = waitlistId ? await prisma.waitlistEntry.findFirst({ where: { id: waitlistId, userId: me.id, status: "OFFERED" } }) : null;
  const minDate = addDaysKey(todayWib(), RULES.minLeadDays);
  const docsWet = checkDocs(user.profile?.documents ?? [], await requiredDocs("WET", Boolean(user.companyId)), new Date());
  const members = user.companyRole === "MANAGER" && user.company ? user.company.members.map((m) => ({ id: m.id, name: m.profile?.fullName ?? m.username })) : [];

  return (
    <>
      <PageHeader title="Booking baru" subtitle="Pilih pesawat, jenis sewa, lalu jadwal yang masih tersedia." />
      {docsWet.blocking.length > 0 && (
        <div className="mb-4">
          <Alert tone="amber">
            Untuk wet lease, lengkapi dulu dokumen Anda: {docsWet.blocking.join("; ")}. <a href="/user/documents" className="underline">Unggah dokumen</a>
          </Alert>
        </div>
      )}
      <BookingForm
        logoSrc={Object.fromEntries((["BOEING", "AIRBUS"] as const).map((c) => [c, logos[c] ? `/api/aircraft-logo/${c.toLowerCase()}?v=${logos[c]!.v}` : `/brand/${c.toLowerCase()}.svg`]))}
        simulators={simulators.map((s) => ({ id: s.id, name: s.name, category: s.category, deviceType: s.deviceType, seatCount: s.unit.seatCount, dryRatePerHour: s.dryRatePerHour }))}
        programs={programs.map((p) => ({ id: p.id, name: p.name, category: p.category, deviceType: p.deviceType, price: p.pricePerPersonSession, description: p.description }))}
        minDate={minDate}
        maxDate={addDaysKey(todayWib(), RULES.maxLeadDays)}
        members={members}
        selfId={me.id}
        defaultName={user.profile?.fullName ?? ""}
        waitlist={
          waitlist
            ? { id: waitlist.id, simulatorId: waitlist.simulatorId, programId: waitlist.programId, date: wibDateKey(waitlist.startAt), session: sessionOf(waitlist.startAt, waitlist.endAt), personCount: waitlist.personCount }
            : null
        }
      />
    </>
  );
}
