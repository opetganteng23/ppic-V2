import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { ButtonLink, Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtIdr, fmtRange } from "@/lib/time";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Booking" };

export default async function AdminBookings({ searchParams }: PageProps<"/admin/bookings">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const status = typeof sp.status === "string" && sp.status in STATUS_LABEL ? (sp.status as BookingStatus) : undefined;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const where: Prisma.BookingWhereInput = {
    ...(status ? { status } : {}),
    ...(sp.unassigned ? { leaseType: "WET", status: { in: ["CONFIRMED", "PAYMENT_VALIDATION", "WAIT_PAYMENT"] }, startAt: { gte: new Date() }, instructorBlocks: { none: { releasedAt: null } } } : {}),
    ...(q ? { OR: [{ code: { contains: q, mode: "insensitive" } }, { user: { profile: { fullName: { contains: q, mode: "insensitive" } } } }, { pilotName: { contains: q, mode: "insensitive" } }] } : {}),
  };
  const rows = await prisma.booking.findMany({ where, include: { simulator: true, program: true, user: { include: { profile: true } } }, orderBy: { startAt: "desc" }, take: 200 });
  return (
    <>
      <PageHeader title="Booking" actions={<ButtonLink href="/admin/bookings/new">+ Booking atas nama pengguna</ButtonLink>} />
      <Card>
        <form className="mb-4 flex flex-wrap gap-2 text-sm">
          <input name="q" defaultValue={q} placeholder="Cari kode / nama" className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950" />
          <select name="status" defaultValue={status ?? ""} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950">
            <option value="">Semua status</option>
            {Object.entries(STATUS_LABEL).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
          <button className="rounded-lg bg-slate-800 px-3 py-1.5 text-white">Filter</button>
        </form>
        <Table head={["Kode", "Peserta", "Layanan", "Jadwal", "Biaya", "Status"]} empty="Tidak ada booking">
          {rows.map((b) => (
            <tr key={b.id}>
              <Td><Link href={`/admin/bookings/${b.id}`} className="font-medium text-brand-700 hover:underline">{b.code}</Link></Td>
              <Td>{b.user.profile?.fullName}<div className="text-xs text-slate-500">{b.user.profile?.companyName}</div></Td>
              <Td>{b.leaseType === "WET" ? `Wet – ${b.program?.name}` : "Dry"}<div className="text-xs text-slate-500">{b.simulator.name}</div></Td>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td>{fmtIdr(b.priceAmount)}</Td>
              <Td><StatusBadge status={b.status} label={STATUS_LABEL[b.status]} /></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
