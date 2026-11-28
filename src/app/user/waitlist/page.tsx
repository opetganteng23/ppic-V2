import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { fmtDateTime, fmtRange } from "@/lib/time";
import { leaveWaitlistAction } from "../actions";

export const metadata = { title: "Waitlist" };

export default async function WaitlistPage() {
  const me = await requireRole("USER");
  const rows = await prisma.waitlistEntry.findMany({ where: { userId: me.id }, orderBy: { createdAt: "desc" }, take: 100 });
  const sims = Object.fromEntries((await prisma.simulator.findMany()).map((s) => [s.id, s.name]));
  return (
    <>
      <PageHeader title="Waitlist" subtitle="Saat slot yang Anda tunggu kosong, kami kirim email. Penawaran berlaku 12 jam." />
      <Card>
        <Table head={["Jadwal", "Simulator", "Orang", "Status", ""]} empty="Tidak ada antrean">
          {rows.map((w) => (
            <tr key={w.id}>
              <Td>{fmtRange(w.startAt, w.endAt)}</Td>
              <Td>{sims[w.simulatorId]}</Td>
              <Td>{w.personCount}</Td>
              <Td>
                <StatusBadge status={w.status} />
                {w.status === "OFFERED" && <div className="text-xs text-slate-500">s/d {fmtDateTime(w.offerExpiresAt)}</div>}
              </Td>
              <Td className="space-x-3 text-right">
                {w.status === "OFFERED" && (
                  <Link className="text-brand-700 underline" href={`/user/booking/new?waitlist=${w.id}`}>
                    Booking sekarang
                  </Link>
                )}
                {(w.status === "WAITING" || w.status === "OFFERED") && (
                  <form action={leaveWaitlistAction.bind(null, w.id)} className="inline">
                    <button className="text-slate-500 hover:text-red-600">Keluar</button>
                  </form>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
