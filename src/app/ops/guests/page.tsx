import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { actualHours, actualRange, addDaysKey, fmtDateTime, fmtRange, todayWib, wibDateKey, wibToDate } from "@/lib/time";

export const metadata = { title: "Tamu & kunjungan" };

const month = (key: string) => key.slice(0, 7);

/** Daftar pemakaian tamu/maskapai (alasan & detail hanya untuk 142 dan admin). */
export default async function GuestsPage({ searchParams }: PageProps<"/ops/guests">) {
  await requireRole("OPS142", "ADMIN");
  const sp = await searchParams;
  const m = typeof sp.m === "string" && /^\d{4}-\d{2}$/.test(sp.m) ? sp.m : month(todayWib());
  const [y, mo] = m.split("-").map(Number);
  const from = `${m}-01`;
  const to = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 10);
  const prev = new Date(Date.UTC(y, mo - 2, 1)).toISOString().slice(0, 7);
  const next = new Date(Date.UTC(y, mo, 1)).toISOString().slice(0, 7);
  const rows = await prisma.guestUse.findMany({
    where: { startAt: { gte: wibToDate(from, "00:00"), lt: wibToDate(to, "00:00") } },
    include: { unit: true, simulator: { select: { deviceType: true } }, createdBy: { select: { username: true, profile: { select: { fullName: true } } } } },
    orderBy: { startAt: "desc" },
  });
  const active = rows.filter((r) => !r.cancelledAt);
  const hours = active.reduce((h, r) => h + actualHours(r), 0);
  const label = new Date(Date.UTC(y, mo - 1, 1)).toLocaleDateString("id-ID", { month: "long", year: "numeric", timeZone: "UTC" });
  return (
    <>
      <PageHeader
        title="Tamu & kunjungan"
        subtitle="Pemakaian simulator oleh tamu/maskapai tanpa akun dan tanpa pembayaran. Catat dari kalender (klik slot kosong → Catat tamu)."
        actions={
          <div className="flex gap-1.5 text-sm">
            <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-sm hover:bg-slate-50" href={`?m=${prev}`}>‹</Link>
            <span className="rounded-xl bg-white px-3 py-1.5 font-medium shadow-sm ring-1 ring-slate-200">{label}</span>
            <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-sm hover:bg-slate-50" href={`?m=${next}`}>›</Link>
          </div>
        }
      />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Pemakaian tamu" value={active.length} />
        <Stat label="Jam aktual" value={hours.toLocaleString("id-ID", { maximumFractionDigits: 1 })} hint="Masuk laporan kategori Tamu" />
        <Stat label="Dibatalkan" value={rows.length - active.length} />
      </div>
      <Card>
        <Table head={["Waktu", "Unit", "Tamu", "Tujuan", "Jam aktual", "Dicatat"]} empty="Belum ada pemakaian tamu bulan ini.">
          {rows.map((r) => {
            const a = actualRange(r);
            const changed = r.actualStartAt || r.actualEndAt;
            return (
              <tr key={r.id} className={r.cancelledAt ? "opacity-50" : ""}>
                <Td>
                  <Link className="font-medium text-brand-700 hover:underline" href={`/ops?unit=${r.unitId}&date=${wibDateKey(r.startAt)}&open=${r.id}`}>{fmtRange(r.startAt, r.endAt)}</Link>
                  {r.cancelledAt && <div className="mt-1"><Badge tone="gray">Dibatalkan: {r.cancelReason}</Badge></div>}
                </Td>
                <Td>{r.unit.code} · {r.simulator.deviceType}</Td>
                <Td className="font-medium">{r.guestName}</Td>
                <Td>{r.purpose}{r.note && <div className="text-xs text-slate-500">{r.note}</div>}</Td>
                <Td>{actualHours(r).toLocaleString("id-ID", { maximumFractionDigits: 2 })} jam{changed && <div className="text-xs text-slate-500">{fmtDateTime(a.startAt)} – {fmtDateTime(a.endAt)}</div>}</Td>
                <Td className="text-xs text-slate-500">{r.createdBy?.profile?.fullName ?? r.createdBy?.username ?? "-"}<div>{fmtDateTime(r.createdAt)}</div></Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <p className="mt-3 text-xs text-slate-500">Rentang {from} s/d {addDaysKey(to, -1)}. Di kalender publik pemakaian tamu tampil netral sebagai &ldquo;Terpakai&rdquo;.</p>
    </>
  );
}
