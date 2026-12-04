import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";
import { STATUS_LABEL } from "@/lib/bookings";
import { ButtonLink, Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { fmtIdr, fmtRange } from "@/lib/time";

import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Booking saya" };

export default async function MyBookings({ searchParams }: PageProps<"/user/bookings">) {
  const me = await requireRole("USER");
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const status = str("status") in STATUS_LABEL ? (str("status") as BookingStatus) : undefined;
  const lease = oneOf(str("lease"), ["WET", "DRY"] as const);
  const category = oneOf(str("category"), ["BOEING", "AIRBUS"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const sesi = dateRange(from, to);
  // Batas kepemilikan selalu ada di AND pertama; filter hanya mempersempit.
  const where: Prisma.BookingWhereInput = {
    AND: [
      { OR: [{ userId: me.id }, { createdById: me.id }] },
      ...(status ? [{ status }] : []),
      ...(lease ? [{ leaseType: lease }] : []),
      ...(category ? [{ simulator: { category } }] : []),
      ...(sesi ? [{ startAt: sesi }] : []),
      ...(q ? [{ OR: [{ code: { contains: q, mode: "insensitive" as const } }, { pilotName: { contains: q, mode: "insensitive" as const } }] }] : []),
    ],
  };
  const [total, rows] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({ where, include: { simulator: true, program: true, user: { include: { profile: true } } }, orderBy: { startAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  return (
    <>
      <PageHeader title="Booking saya" actions={<ButtonLink href="/user/booking/new">+ Booking baru</ButtonLink>} />
      <Card>
        <FilterBar
          base="/user/bookings"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari kode / nama pilot", value: q },
            { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: Object.entries(STATUS_LABEL) },
            { type: "select", name: "lease", label: "Jenis sewa", value: lease ?? "", all: "Semua", options: [["WET", "Wet lease"], ["DRY", "Dry lease"]] },
            { type: "select", name: "category", label: "Pesawat", value: category ?? "", all: "Semua", options: [["BOEING", "Boeing"], ["AIRBUS", "Airbus"]] },
            { type: "date", name: "from", label: "Sesi dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Kode", "Layanan", "Jadwal", "Biaya", "Status"]} empty={rows.length === 0}>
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
        </ScrollTable>
          <Pager base="/user/bookings" params={{ q, status: status ?? "", lease: lease ?? "", category: category ?? "", from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
