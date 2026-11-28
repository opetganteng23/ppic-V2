import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtRange, fromNow } from "@/lib/time";

export const metadata = { title: "Sesi & logbook" };

export default async function SessionsPage() {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const where = me.role === "ADMIN" ? { leaseType: "WET" as const, status: { in: ["CONFIRMED" as const, "COMPLETED" as const] } } : { instructorBlocks: { some: { instructorId: me.id, releasedAt: null } } };
  const rows = await prisma.booking.findMany({ where: { ...where, startAt: { lte: fromNow(86_400_000) } }, include: { simulator: true, program: true, user: { include: { profile: true } }, _count: { select: { logbookEntries: true } }, certificate: true }, orderBy: { startAt: "desc" }, take: 100 });
  return (
    <>
      <PageHeader title="Sesi & logbook" subtitle="Isi logbook & penilaian setelah sesi, lalu terbitkan sertifikat." />
      <Card>
        <Table head={["Waktu", "Peserta", "Program", "Logbook", "Sertifikat", "Status"]} empty="Belum ada sesi">
          {rows.map((b) => (
            <tr key={b.id}>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td><Link href={`/instructor/sessions/${b.id}`} className="text-brand-700 hover:underline">{b.pilotName ?? b.user.profile?.fullName}</Link></Td>
              <Td>{b.program?.name ?? "Dry"} · {b.simulator.code}</Td>
              <Td>{b._count.logbookEntries ? "✓" : "—"}</Td>
              <Td>{b.certificate ? "✓" : "—"}</Td>
              <Td><StatusBadge status={b.status} label={STATUS_LABEL[b.status]} /></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
