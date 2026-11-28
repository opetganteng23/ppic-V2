import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { DOC_LABEL } from "@/lib/documents";
import { fmtShortDate } from "@/lib/time";

export const metadata = { title: "Peserta saya" };

/** Peserta yang pernah/akan diajar instruktur ini: dokumen, riwayat sesi, rata-rata nilai. */
export default async function TraineesPage() {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const now = new Date();
  const soon = new Date(now.getTime() + 30 * 86_400_000);
  const bookings = await prisma.booking.findMany({
    where: { instructorBlocks: { some: { instructorId: me.id, releasedAt: null, kind: "ASSIGNMENT" } }, status: { notIn: ["CANCELLED", "REJECTED", "EXPIRED", "DRAFT"] } },
    include: {
      program: true,
      user: { include: { company: true, profile: { include: { documents: { where: { status: { not: "REJECTED" } }, orderBy: { createdAt: "desc" } } } } } },
      logbookEntries: { include: { grades: true } },
    },
    orderBy: { startAt: "desc" },
  });
  const byUser = new Map<string, typeof bookings>();
  for (const b of bookings) byUser.set(b.userId, [...(byUser.get(b.userId) ?? []), b]);

  return (
    <>
      <PageHeader title="Peserta saya" subtitle="Status dokumen, riwayat sesi, dan nilai kompetensi peserta yang Anda ajar." />
      <Card>
        <Table head={["Peserta", "Dokumen", "Sesi", "Rata-rata nilai", "Terakhir / berikutnya"]} empty="Belum ada peserta">
          {[...byUser.values()].map((list) => {
            const u = list[0].user;
            const p = u.profile;
            const latest = new Map<string, (typeof p extends null ? never : NonNullable<typeof p>["documents"])[number]>();
            for (const d of p?.documents ?? []) if (!latest.has(d.type)) latest.set(d.type, d);
            const grades = list.flatMap((b) => b.logbookEntries.flatMap((e) => e.grades.map((g) => g.score)));
            const avg = grades.length ? (grades.reduce((a, b) => a + b, 0) / grades.length).toFixed(1) : "-";
            const past = list.filter((b) => b.endAt < now);
            const future = list.filter((b) => b.endAt >= now).reverse();
            return (
              <tr key={u.id}>
                <Td>
                  <div className="font-medium">{p?.fullName ?? u.username}</div>
                  <div className="text-xs text-slate-500">{u.company?.name ?? p?.companyName ?? "Personal"}{p?.flightHours != null ? ` · ${p.flightHours} jam terbang` : ""}{p?.typeRating ? ` · ${p.typeRating}` : ""}</div>
                </Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    {(["ID", "LICENSE", "MEDICAL"] as const).map((t) => {
                      const d = latest.get(t);
                      if (!d) return <Badge key={t} tone="red">{DOC_LABEL[t]}: belum ada</Badge>;
                      const expired = d.expiresAt && d.expiresAt < now;
                      const expiring = d.expiresAt && d.expiresAt < soon;
                      const tone = expired ? "red" : d.status !== "APPROVED" ? "amber" : expiring ? "amber" : "green";
                      return <Badge key={t} tone={tone}>{DOC_LABEL[t]}{d.expiresAt ? ` s/d ${fmtShortDate(d.expiresAt)}` : ""}{d.status !== "APPROVED" ? " (belum diverifikasi)" : ""}</Badge>;
                    })}
                  </div>
                </Td>
                <Td>{past.length} selesai{future.length ? `, ${future.length} mendatang` : ""}</Td>
                <Td>{avg}</Td>
                <Td className="text-sm">
                  {past[0] && <div>Terakhir: <Link className="text-brand-700 hover:underline" href={`/instructor/sessions/${past[0].id}`}>{fmtShortDate(past[0].startAt)}</Link> {past[0].program?.name}</div>}
                  {future[0] && <div>Berikutnya: <Link className="text-brand-700 hover:underline" href={`/instructor/sessions/${future[0].id}`}>{fmtShortDate(future[0].startAt)}</Link> {future[0].program?.name}</div>}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
