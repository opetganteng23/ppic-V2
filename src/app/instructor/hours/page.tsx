import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { actualHours, fmtShortDate } from "@/lib/time";
import { wib } from "@/lib/instructor-availability";

export const metadata = { title: "Rekap jam mengajar" };

const MONTHS = ["Januari", "Februari", "Maret", "April", "Mei", "Juni", "Juli", "Agustus", "September", "Oktober", "November", "Desember"];

export default async function HoursPage(props: PageProps<"/instructor/hours">) {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const sp = await props.searchParams;
  const w = wib(new Date());
  const [y, m] = typeof sp.m === "string" && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m.split("-").map(Number) : [w.getUTCFullYear(), w.getUTCMonth() + 1];
  const start = new Date(Date.UTC(y, m - 1, 1) - 7 * 3600_000);
  const end = new Date(Date.UTC(y, m, 1) - 7 * 3600_000);
  const blocks = await prisma.instructorBlock.findMany({
    where: { instructorId: me.id, kind: "ASSIGNMENT", releasedAt: null, startAt: { gte: start, lt: end }, booking: { status: { in: ["CONFIRMED", "COMPLETED"] } } },
    include: { booking: { include: { simulator: true, program: true, user: { include: { profile: true } } } } },
    orderBy: { startAt: "asc" },
  });
  const done = blocks.filter((b) => b.booking?.status === "COMPLETED");
  const hours = (list: typeof blocks) => Math.round(list.reduce((s, b) => s + actualHours(b.booking ?? b), 0) * 10) / 10;
  const byDevice = new Map<string, number>();
  for (const b of done) {
    const k = `${b.booking!.simulator.category} ${b.booking!.simulator.deviceType}`;
    byDevice.set(k, (byDevice.get(k) ?? 0) + actualHours(b.booking ?? b));
  }
  const options = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth() - i, 1));
    return { v: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, l: `${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}` };
  });
  const current = `${y}-${String(m).padStart(2, "0")}`;

  return (
    <>
      <PageHeader
        title="Rekap jam mengajar"
        subtitle={`${MONTHS[m - 1]} ${y}`}
        actions={
          <form className="flex gap-2 text-sm">
            <select name="m" defaultValue={current} className="rounded-lg border border-slate-300 px-2 py-2 dark:border-slate-700 dark:bg-slate-900">
              {options.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
            </select>
            <button className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700">Tampilkan</button>
          </form>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Jam selesai" value={`${hours(done)} jam`} hint={`${done.length} sesi`} />
        <Stat label="Terjadwal (belum selesai)" value={`${hours(blocks.filter((b) => b.booking?.status !== "COMPLETED"))} jam`} />
        <Stat label="Per perangkat" value={[...byDevice].map(([k, h]) => `${k}: ${Math.round(h * 10) / 10}j`).join(" · ") || "-"} />
      </div>
      <Card>
        <Table head={["Tanggal", "Booking", "Program / simulator", "Peserta", "Jam", "Status"]} empty="Tidak ada sesi bulan ini">
          {blocks.map((b) => (
            <tr key={b.id}>
              <Td>{fmtShortDate(b.startAt)}</Td>
              <Td>{b.booking?.code}</Td>
              <Td>{b.booking?.program?.name ?? "Dry"} · {b.booking?.simulator.name}</Td>
              <Td>{b.booking?.pilotName ?? b.booking?.user.profile?.fullName}</Td>
              <Td>{Math.round(actualHours(b.booking ?? b) * 100) / 100}</Td>
              <Td>{b.booking?.status === "COMPLETED" ? "Selesai" : "Terjadwal"}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
