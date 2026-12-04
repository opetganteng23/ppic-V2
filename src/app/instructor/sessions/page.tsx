import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import type { BookingStatus, Prisma } from "@/generated/prisma/client";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtRange, fromNow } from "@/lib/time";

import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Sesi & logbook" };

export default async function SessionsPage({ searchParams }: PageProps<"/instructor/sessions">) {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const where = me.role === "ADMIN" ? { leaseType: "WET" as const, status: { in: ["CONFIRMED" as const, "COMPLETED" as const] } } : { instructorBlocks: { some: { instructorId: me.id, releasedAt: null } } };
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const status = str("status") in STATUS_LABEL ? (str("status") as BookingStatus) : undefined;
  const logbook = oneOf(str("logbook"), ["ada", "belum"] as const);
  const cert = oneOf(str("cert"), ["ada", "belum"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const sesi = dateRange(from, to);
  // Batas akses instruktur selalu ada di AND pertama; filter hanya mempersempit.
  const filtered: Prisma.BookingWhereInput = {
    AND: [
      where,
      { startAt: { lte: fromNow(86_400_000) } },
      ...(sesi ? [{ startAt: sesi }] : []),
      ...(status ? [{ status }] : []),
      ...(logbook ? [{ logbookEntries: logbook === "ada" ? { some: {} } : { none: {} } }] : []),
      ...(cert ? [{ certificate: cert === "ada" ? { isNot: null } : { is: null } }] : []),
      ...(q ? [{ OR: [{ code: { contains: q, mode: "insensitive" as const } }, { pilotName: { contains: q, mode: "insensitive" as const } }, { user: { profile: { fullName: { contains: q, mode: "insensitive" as const } } } }] }] : []),
    ],
  };
  const [total, rows] = await Promise.all([
    prisma.booking.count({ where: filtered }),
    prisma.booking.findMany({ where: filtered, include: { simulator: true, program: true, user: { include: { profile: true } }, _count: { select: { logbookEntries: true } }, certificate: true }, orderBy: { startAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  return (
    <>
      <PageHeader title="Sesi & logbook" subtitle="Isi logbook & penilaian setelah sesi, lalu terbitkan sertifikat." />
      <Card>
        <FilterBar
          base="/instructor/sessions"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari peserta / kode", value: q },
            { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: Object.entries(STATUS_LABEL) },
            { type: "select", name: "logbook", label: "Logbook", value: logbook ?? "", all: "Semua", options: [["belum", "Belum diisi"], ["ada", "Sudah diisi"]] },
            { type: "select", name: "cert", label: "Sertifikat", value: cert ?? "", all: "Semua", options: [["belum", "Belum terbit"], ["ada", "Sudah terbit"]] },
            { type: "date", name: "from", label: "Sesi dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Waktu", "Peserta", "Program", "Logbook", "Sertifikat", "Status"]} empty={rows.length === 0}>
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
        </ScrollTable>
          <Pager base="/instructor/sessions" params={{ q, status: status ?? "", logbook: logbook ?? "", cert: cert ?? "", from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
