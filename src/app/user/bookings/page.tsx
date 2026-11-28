import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { STATUS_LABEL } from "@/lib/bookings";
import { ButtonLink, Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { fmtIdr, fmtRange } from "@/lib/time";

export const metadata = { title: "Booking saya" };

export default async function MyBookings() {
  const me = await requireRole("USER");
  const rows = await prisma.booking.findMany({
    where: { OR: [{ userId: me.id }, { createdById: me.id }] },
    include: { simulator: true, program: true, user: { include: { profile: true } } },
    orderBy: { startAt: "desc" },
    take: 200,
  });
  return (
    <>
      <PageHeader title="Booking saya" actions={<ButtonLink href="/user/booking/new">+ Booking baru</ButtonLink>} />
      <Card>
        <Table head={["Kode", "Layanan", "Jadwal", "Biaya", "Status"]} empty="Belum ada booking">
          {rows.map((b) => (
            <tr key={b.id}>
              <Td>
                <Link href={`/user/bookings/${b.id}`} className="font-medium text-brand-700 hover:underline">
                  {b.code}
                </Link>
                {b.userId !== me.id && <div className="text-xs text-slate-500">a.n. {b.user.profile?.fullName}</div>}
              </Td>
              <Td>
                {b.leaseType === "WET" ? `Wet – ${b.program?.name}` : "Dry lease"}
                <div className="text-xs text-slate-500">{b.simulator.name}</div>
              </Td>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td>{fmtIdr(b.priceAmount)}</Td>
              <Td>
                <StatusBadge status={b.status} label={STATUS_LABEL[b.status]} />
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
