import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { ButtonLink, Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { STATUS_LABEL } from "@/lib/bookings";
import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";
import { fmtIdr, fmtRange } from "@/lib/time";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";

export const metadata = { title: "Booking" };

export default async function AdminBookings({ searchParams }: PageProps<"/admin/bookings">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const { str, size, page } = pageParams(sp);
  const status = str("status") in STATUS_LABEL ? (str("status") as BookingStatus) : undefined;
  const q = str("q");
  const lease = oneOf(str("lease"), ["WET", "DRY"] as const);
  const category = oneOf(str("category"), ["BOEING", "AIRBUS"] as const);
  const sim = str("sim");
  const company = str("company");
  const pay = oneOf(str("pay"), ["perusahaan", "mandiri"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const unassigned = str("unassigned") ? "1" : "";
  const sesi = dateRange(from, to);
  const and: Prisma.BookingWhereInput[] = [
    ...(status ? [{ status }] : []),
    ...(unassigned ? [{ leaseType: "WET" as const, status: { in: ["CONFIRMED", "PAYMENT_VALIDATION", "WAIT_PAYMENT"] as BookingStatus[] }, startAt: { gte: new Date() }, instructorBlocks: { none: { releasedAt: null } } }] : []),
    ...(lease ? [{ leaseType: lease }] : []),
    ...(category ? [{ simulator: { category } }] : []),
    ...(sim ? [{ simulatorId: sim }] : []),
    ...(company ? [{ companyId: company }] : []),
    ...(pay ? [{ billedToCompany: pay === "perusahaan" }] : []),
    ...(sesi ? [{ startAt: sesi }] : []),
    ...(q ? [{ OR: [{ code: { contains: q, mode: "insensitive" as const } }, { user: { profile: { fullName: { contains: q, mode: "insensitive" as const } } } }, { user: { email: { contains: q, mode: "insensitive" as const } } }, { pilotName: { contains: q, mode: "insensitive" as const } }] }] : []),
  ];
  const where: Prisma.BookingWhereInput = { AND: and };
  const [total, rows, sims, companies] = await Promise.all([
    prisma.booking.count({ where }),
    prisma.booking.findMany({ where, include: { simulator: true, program: true, user: { include: { profile: true } } }, orderBy: { startAt: "desc" }, skip: (page - 1) * size, take: size }),
    prisma.simulator.findMany({ orderBy: { code: "asc" }, select: { id: true, name: true } }),
    prisma.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <>
      <PageHeader title="Booking" actions={<ButtonLink href="/admin/bookings/new">+ Booking atas nama pengguna</ButtonLink>} />
      <Card>
        <FilterBar
          base="/admin/bookings"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari kode / nama / email", value: q },
            { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: Object.entries(STATUS_LABEL) },
            { type: "select", name: "lease", label: "Jenis sewa", value: lease ?? "", all: "Semua", options: [["WET", "Wet lease"], ["DRY", "Dry lease"]] },
            { type: "select", name: "category", label: "Pesawat", value: category ?? "", all: "Semua", options: [["BOEING", "Boeing"], ["AIRBUS", "Airbus"]] },
            { type: "select", name: "sim", label: "Simulator", value: sim, all: "Semua", options: sims.map((s) => [s.id, s.name]) },
            { type: "select", name: "company", label: "Perusahaan", value: company, all: "Semua", options: companies.map((c) => [c.id, c.name]) },
            { type: "select", name: "pay", label: "Penagihan", value: pay ?? "", all: "Semua", options: [["perusahaan", "Ditagih ke perusahaan"], ["mandiri", "Bayar sendiri"]] },
            { type: "select", name: "unassigned", label: "Instruktur", value: unassigned, all: "Semua", options: [["1", "Belum ditugaskan"]] },
            { type: "date", name: "from", label: "Sesi dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Kode", "Peserta", "Layanan", "Jadwal", "Biaya", "Status"]} empty={rows.length === 0}>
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
        </ScrollTable>
        <Pager base="/admin/bookings" params={{ q, status: status ?? "", lease: lease ?? "", category: category ?? "", sim, company, pay: pay ?? "", unassigned, from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
