import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Table, Td, Badge } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtIdr, todayWib } from "@/lib/time";
import { addMaintenanceAction, endMaintenanceAction, saveSimulatorAction } from "../actions";

export const metadata = { title: "Simulator & maintenance" };

export default async function SimulatorsPage() {
  await requireRole("ADMIN");
  const sims = await prisma.simulator.findMany({ orderBy: [{ category: "asc" }, { code: "asc" }] });
  const maint = await prisma.reservation.findMany({ where: { kind: "MAINTENANCE", releasedAt: null, endAt: { gte: new Date() } }, orderBy: { startAt: "asc" } });
  // satu maintenance = beberapa baris (satu per kursi); tampilkan per (simulator, mulai)
  const groups = Object.values(Object.fromEntries(maint.map((m) => [`${m.simulatorId}|${m.startAt.toISOString()}`, m])));
  const simName = Object.fromEntries(sims.map((s) => [s.id, s.name]));
  return (
    <>
      <PageHeader title="Simulator & maintenance" />
      <div className="space-y-6">
        <Card title="Simulator">
          <div className="space-y-3">
            {sims.map((s) => (
              <ActionForm key={s.id} action={saveSimulatorAction} className="grid items-end gap-2 space-y-0 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-8">
                <input type="hidden" name="simulatorId" value={s.id} />
                <Input name="code" label="Kode" defaultValue={s.code} />
                <div className="sm:col-span-2"><Input name="name" label="Nama" defaultValue={s.name} /></div>
                <Select name="category" label="Pesawat" defaultValue={s.category} options={[{ value: "BOEING", label: "Boeing" }, { value: "AIRBUS", label: "Airbus" }]} />
                <Select name="deviceType" label="Perangkat" defaultValue={s.deviceType} options={[{ value: "FFS", label: "FFS" }, { value: "FTD", label: "FTD" }]} />
                <Input name="seatCount" type="number" min={1} label="Kursi" defaultValue={s.seatCount} />
                <Input name="dryRatePerHour" type="number" min={0} label="Tarif dry / jam" defaultValue={s.dryRatePerHour} hint={s.dryRatePerHour ? fmtIdr(s.dryRatePerHour) : "0 = tidak dibuka"} />
                <div className="flex items-center gap-2">
                  <Select name="isActive" label="Status" defaultValue={s.isActive ? "1" : "0"} options={[{ value: "1", label: "Aktif" }, { value: "0", label: "Nonaktif" }]} />
                  <SubmitButton variant="secondary">Simpan</SubmitButton>
                </div>
              </ActionForm>
            ))}
            <ActionForm action={saveSimulatorAction} resetOnSuccess className="grid items-end gap-2 space-y-0 rounded-lg border border-dashed border-slate-300 p-3 dark:border-slate-700 sm:grid-cols-8">
              <Input name="code" label="Kode baru" placeholder="B737-FFS-2" />
              <div className="sm:col-span-2"><Input name="name" label="Nama" /></div>
              <Select name="category" label="Pesawat" options={[{ value: "BOEING", label: "Boeing" }, { value: "AIRBUS", label: "Airbus" }]} />
              <Select name="deviceType" label="Perangkat" options={[{ value: "FFS", label: "FFS" }, { value: "FTD", label: "FTD" }]} />
              <Input name="seatCount" type="number" min={1} label="Kursi" defaultValue={2} />
              <Input name="dryRatePerHour" type="number" min={0} label="Tarif dry / jam" defaultValue={0} />
              <SubmitButton>Tambah</SubmitButton>
            </ActionForm>
          </div>
        </Card>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Jadwalkan maintenance / downtime">
            <ActionForm action={addMaintenanceAction} resetOnSuccess>
              <Select name="simulatorId" label="Simulator" options={sims.map((s) => ({ value: s.id, label: s.name }))} />
              <div className="grid grid-cols-2 gap-2">
                <Input name="startDate" type="date" label="Tanggal mulai" defaultValue={todayWib()} required />
                <Input name="startTime" type="time" label="Jam mulai" defaultValue="00:00" />
                <Input name="endDate" type="date" label="Tanggal selesai" defaultValue={todayWib()} required />
                <Input name="endTime" type="time" label="Jam selesai" defaultValue="23:59" />
              </div>
              <Input name="note" label="Keterangan" placeholder="mis. Recurrent check / perbaikan motion" />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="autoRelocate" className="mt-1" defaultChecked />
                <span>Pindahkan otomatis booking yang bentrok ke jadwal kosong terdekat (jenis simulator sama, beserta instrukturnya). Peserta diberi tahu.</span>
              </label>
              <SubmitButton>Kunci slot</SubmitButton>
              <p className="text-xs text-slate-500">Ditolak bila masih ada booking aktif di rentang tersebut — pindahkan dulu bookingnya.</p>
            </ActionForm>
          </Card>
          <Card title="Maintenance aktif & mendatang">
            <Table head={["Simulator", "Waktu", ""]} empty="Tidak ada">
              {groups.map((m) => (
                <tr key={m.id}>
                  <Td>{simName[m.simulatorId]}<div><Badge>{m.note}</Badge></div></Td>
                  <Td>{fmtDateTime(m.startAt)} – {fmtDateTime(m.endAt)}</Td>
                  <Td><form action={endMaintenanceAction.bind(null, m.simulatorId, m.startAt.toISOString())}><button className="text-xs text-red-600 hover:underline">Akhiri</button></form></Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </>
  );
}
