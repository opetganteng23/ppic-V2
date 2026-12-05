import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";
import { fmtDateTime, fmtRange } from "@/lib/time";

export const metadata = { title: "Waitlist" };

const STATUS_LABEL = { WAITING: "Menunggu", OFFERED: "Ditawarkan", BOOKED: "Sudah booking", EXPIRED: "Hangus", CANCELLED: "Keluar" } as const;
const STATUSES = Object.keys(STATUS_LABEL) as (keyof typeof STATUS_LABEL)[];

/** Hanya melihat: antrean semua pengguna. Penawaran tetap diatur otomatis oleh sistem. */
export default async function AdminWaitlistPage({ searchParams }: PageProps<"/admin/waitlist">) {
  await requireRole("ADMIN");
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const status = oneOf(str("status"), STATUSES);
  const sims = await prisma.simulator.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } });
  const simulator = oneOf(str("simulator"), sims.map((s) => s.id));
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const session = dateRange(from, to);
  const where = {
    // Tanpa filter status: hanya antrean yang masih berjalan.
    status: status ?? { in: ["WAITING" as const, "OFFERED" as const] },
    ...(simulator ? { simulatorId: simulator } : {}),
    ...(session ? { startAt: session } : {}),
    ...(q
      ? { user: { OR: [{ username: { contains: q, mode: "insensitive" as const } }, { email: { contains: q, mode: "insensitive" as const } }, { profile: { fullName: { contains: q, mode: "insensitive" as const } } }] } }
      : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.waitlistEntry.count({ where }),
    prisma.waitlistEntry.findMany({ where, include: { user: { include: { profile: true } } }, orderBy: [{ startAt: "asc" }, { simulatorId: "asc" }, { createdAt: "asc" }], skip: (page - 1) * size, take: size }),
  ]);
  // Nomor antrean dihitung dari semua yang masih menunggu pada sesi yang sama (tidak terpengaruh filter/halaman).
  const waiting = rows.length
    ? await prisma.waitlistEntry.findMany({ where: { status: "WAITING", startAt: { in: rows.map((r) => r.startAt) } }, orderBy: { createdAt: "asc" }, select: { id: true, simulatorId: true, startAt: true, endAt: true } })
    : [];
  const position = (r: (typeof rows)[number]) => waiting.filter((w) => w.simulatorId === r.simulatorId && +w.startAt === +r.startAt && +w.endAt === +r.endAt).findIndex((w) => w.id === r.id) + 1;
  const simName = Object.fromEntries(sims.map((s) => [s.id, s.name]));

  return (
    <>
      <PageHeader title="Waitlist" subtitle="Antrean sesi penuh. Saat ada kursi kosong, sistem menawarkan otomatis sesuai urutan daftar; penawaran berlaku 12 jam." />
      <Card>
        <FilterBar
          base="/admin/waitlist"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari nama / username / email", value: q },
            { type: "select", name: "status", label: "Status", value: status ?? "", all: "Masih antre", options: STATUSES.map((s) => [s, STATUS_LABEL[s]]) },
            { type: "select", name: "simulator", label: "Simulator", value: simulator ?? "", all: "Semua simulator", options: sims.map((s) => [s.id, s.name]) },
            { type: "date", name: "from", label: "Tanggal sesi dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Sesi", "Simulator", "Antrean", "Pengguna", "Orang", "Status", "Didaftarkan"]} empty={rows.length === 0}>
          {rows.map((w) => (
            <tr key={w.id}>
              <Td>{fmtRange(w.startAt, w.endAt)}</Td>
              <Td>{simName[w.simulatorId]}</Td>
              <Td>{w.status === "WAITING" ? `#${position(w)}` : "-"}</Td>
              <Td>
                <Link className="text-brand-700 hover:underline" href={`/admin/users/${w.userId}`}>{w.user.profile?.fullName ?? w.user.username}</Link>
                <div className="text-xs text-slate-500">{[w.user.email, w.user.profile?.phone].filter(Boolean).join(" · ")}</div>
              </Td>
              <Td>{w.personCount}</Td>
              <Td>
                <StatusBadge status={w.status} label={STATUS_LABEL[w.status]} />
                {w.status === "OFFERED" && w.offerExpiresAt && <div className="text-xs text-slate-500">s/d {fmtDateTime(w.offerExpiresAt)}</div>}
              </Td>
              <Td>{fmtDateTime(w.createdAt)}</Td>
            </tr>
          ))}
        </ScrollTable>
        <Pager base="/admin/waitlist" params={{ q, status: status ?? "", simulator: simulator ?? "", from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
