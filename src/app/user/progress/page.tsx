import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { COMPETENCIES } from "@/lib/competency";
import { actualHours, fmtShortDate } from "@/lib/time";

export const metadata = { title: "Progres & jam terbang" };

export default async function ProgressPage() {
  const me = await requireRole("USER");
  const [profile, done] = await Promise.all([
    prisma.profile.findUnique({ where: { userId: me.id } }),
    prisma.booking.findMany({
      where: { userId: me.id, status: "COMPLETED" },
      include: { simulator: true, program: true, logbookEntries: { include: { grades: true } }, certificate: true },
      orderBy: { startAt: "desc" },
    }),
  ]);
  // Jam simulator = jam aktual di perangkat (diisi instruktur/petugas 142), bukan jam jadwal.
  const hours = (b: Parameters<typeof actualHours>[0]) => actualHours(b);
  const simHours = done.reduce((s, b) => s + hours(b), 0);
  const byDevice = done.reduce<Record<string, number>>((m, b) => ((m[`${b.simulator.category} ${b.simulator.deviceType}`] = (m[`${b.simulator.category} ${b.simulator.deviceType}`] ?? 0) + hours(b)), m), {});
  // Rata-rata nilai per kompetensi dari semua sesi
  const grades = done.flatMap((b) => b.logbookEntries.flatMap((l) => l.grades));
  const avg = COMPETENCIES.map((c) => {
    const g = grades.filter((x) => x.competency === c.code);
    return { ...c, n: g.length, avg: g.length ? g.reduce((s, x) => s + x.score, 0) / g.length : null };
  });
  return (
    <>
      <PageHeader title="Progres & jam terbang" />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Jam simulator di PPI Curug" value={simHours.toFixed(1)} hint={Object.entries(byDevice).map(([k, v]) => `${k}: ${v.toFixed(1)} j`).join(" · ") || undefined} />
        <Stat label="Jam terbang tercatat (profil)" value={profile?.flightHours ?? 0} />
        <Stat label="Sesi selesai" value={done.length} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Rata-rata kompetensi (skala 1–5)">
          <ul className="space-y-2 text-sm">
            {avg.map((c) => (
              <li key={c.code}>
                <div className="flex justify-between">
                  <span>
                    {c.code} · {c.label}
                  </span>
                  <span className="font-medium">{c.avg ? c.avg.toFixed(1) : "-"}</span>
                </div>
                <div className="mt-1 h-1.5 rounded bg-slate-100 dark:bg-slate-800">
                  <div className="h-1.5 rounded bg-brand-600" style={{ width: `${((c.avg ?? 0) / 5) * 100}%` }} />
                </div>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Riwayat sesi">
          <Table head={["Tanggal", "Layanan", "Jam", "Sertifikat"]} empty="Belum ada sesi selesai">
            {done.map((b) => (
              <tr key={b.id}>
                <Td>{fmtShortDate(b.startAt)}</Td>
                <Td>{b.leaseType === "WET" ? b.program?.name : `Dry ${b.simulator.deviceType}`}</Td>
                <Td>{hours(b).toFixed(1)}</Td>
                <Td>{b.certificate ? <a href={`/certificates/${b.certificate.qrValue}`} className="text-brand-700 underline">Lihat</a> : "-"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
