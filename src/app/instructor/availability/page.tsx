import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { fmtRange, todayWib } from "@/lib/time";
import { addUnavailabilityAction, removeUnavailabilityAction } from "../actions";
import { WorkPatternForm } from "@/components/instructor/work-pattern-form";

export const metadata = { title: "Ketersediaan" };

export default async function AvailabilityPage() {
  const me = await requireRole("INSTRUCTOR");
  const [blocks, pattern] = await Promise.all([
    prisma.instructorBlock.findMany({ where: { instructorId: me.id, kind: "UNAVAILABLE", releasedAt: null, endAt: { gte: new Date() } }, orderBy: { startAt: "asc" } }),
    prisma.instructorSetting.findUnique({ where: { userId: me.id } }),
  ]);
  return (
    <>
      <PageHeader title="Ketersediaan" subtitle="Atur pola kerja rutin dan tandai cuti. Admin maupun penugasan otomatis hanya memakai jadwal di dalam ketersediaan Anda." />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card title="Pola kerja rutin" className="lg:col-span-2">
          <WorkPatternForm value={pattern} />
        </Card>
        <Card title="Cuti / tidak tersedia">
          <Table head={["Waktu", "Keterangan", ""]} empty="Belum ada">
            {blocks.map((b) => (
              <tr key={b.id}>
                <Td>{fmtRange(b.startAt, b.endAt)}</Td>
                <Td>{b.note}</Td>
                <Td><form action={removeUnavailabilityAction.bind(null, b.id)}><button className="text-xs text-red-600 hover:underline">Hapus</button></form></Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Tambah waktu tidak tersedia">
          <ActionForm action={addUnavailabilityAction} resetOnSuccess>
            <div className="grid grid-cols-2 gap-2">
              <Input type="date" name="startDate" label="Dari tanggal" defaultValue={todayWib()} required />
              <Input type="time" name="startTime" label="Jam" defaultValue="00:00" />
              <Input type="date" name="endDate" label="Sampai tanggal" defaultValue={todayWib()} required />
              <Input type="time" name="endTime" label="Jam" defaultValue="23:59" />
            </div>
            <Input name="note" label="Keterangan" />
            <SubmitButton>Simpan</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
