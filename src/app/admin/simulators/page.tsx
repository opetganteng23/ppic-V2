import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Table, Td, Badge } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtIdr, todayWib } from "@/lib/time";
import { addMaintenanceAction, endMaintenanceAction, saveSimulatorAction, saveUnitAction } from "../actions";

export const metadata = { title: "Simulator & maintenance" };

export default async function SimulatorsPage() {
  await requireRole("ADMIN");
  const units = await prisma.simulatorUnit.findMany({ orderBy: [{ category: "asc" }, { code: "asc" }] });
  const sims = await prisma.simulator.findMany({ orderBy: [{ category: "asc" }, { code: "asc" }] });
  const unitOptions = units.map((u) => ({ value: u.id, label: `${u.name} (${u.code})` }));
  const maint = await prisma.reservation.findMany({ where: { kind: "MAINTENANCE", releasedAt: null, endAt: { gte: new Date() } }, orderBy: { startAt: "asc" } });
  // satu maintenance = beberapa baris (satu per kursi); tampilkan per (unit, mulai)
  const groups = Object.values(Object.fromEntries(maint.map((m) => [`${m.unitId}|${m.startAt.toISOString()}`, m])));
  const unitName = Object.fromEntries(units.map((u) => [u.id, u.name]));
  const CAT = [{ value: "BOEING", label: "Boeing" }, { value: "AIRBUS", label: "Airbus" }];
  return (
    <>
      <PageHeader title="Simulator & maintenance" />
      <div className="space-y-6">
        <Card title="Unit simulator fisik">
          <p className="mb-3 text-sm text-slate-500">Kursi dan jadwal milik unit. FFS dan FTD hanyalah mode booking pada unit yang sama: satu sesi hanya bisa dipakai satu mode, wet maksimal 2 orang, dry memakai seluruh unit.</p>
          <div className="space-y-3">
            {units.map((u) => (
              <ActionForm feedback="toast" key={u.id} action={saveUnitAction} className="grid items-start gap-2 space-y-0 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
                <input type="hidden" name="unitId" value={u.id} />
                <Input name="code" label="Kode" defaultValue={u.code} />
                <div className="sm:col-span-2"><Input name="name" label="Nama" defaultValue={u.name} /></div>
                <Select name="category" label="Pesawat" defaultValue={u.category} options={CAT} />
                <Input name="seatCount" type="number" min={1} label="Kursi" defaultValue={u.seatCount} />
                <div className="flex flex-wrap items-end gap-2 [&>*]:min-w-0">
                  <Select name="isActive" label="Status" defaultValue={u.isActive ? "1" : "0"} options={[{ value: "1", label: "Aktif" }, { value: "0", label: "Nonaktif" }]} />
                  <SubmitButton variant="secondary">Simpan</SubmitButton>
                </div>
              </ActionForm>
            ))}
            <ActionForm feedback="toast" action={saveUnitAction} resetOnSuccess className="grid items-start gap-2 space-y-0 rounded-lg border border-dashed border-slate-300 p-3 dark:border-slate-700 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              <Input name="code" label="Kode unit baru" placeholder="B737-2" />
              <div className="sm:col-span-2"><Input name="name" label="Nama" /></div>
              <Select name="category" label="Pesawat" options={CAT} />
              <Input name="seatCount" type="number" min={1} label="Kursi" defaultValue={2} />
              <SubmitButton className="self-end">Tambah unit</SubmitButton>
            </ActionForm>
          </div>
        </Card>
        <Card title="Mode booking (FFS / FTD)">
          <div className="space-y-3">
            {sims.map((s) => (
              <ActionForm feedback="toast" key={s.id} action={saveSimulatorAction} className="grid items-start gap-2 space-y-0 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
                <input type="hidden" name="simulatorId" value={s.id} />
                <Input name="code" label="Kode" defaultValue={s.code} />
                <div className="sm:col-span-2"><Input name="name" label="Nama" defaultValue={s.name} /></div>
                <Select name="unitId" label="Unit" defaultValue={s.unitId} options={unitOptions} />
                <Select name="deviceType" label="Mode" defaultValue={s.deviceType} options={[{ value: "FFS", label: "FFS" }, { value: "FTD", label: "FTD" }]} />
                <Input name="dryRatePerHour" type="number" min={0} label="Tarif dry / jam" defaultValue={s.dryRatePerHour} hint={s.dryRatePerHour ? fmtIdr(s.dryRatePerHour) : "0 = tidak dibuka"} />
                <div className="flex flex-wrap items-end gap-2 sm:col-span-2 [&>*]:min-w-0">
                  <Select name="isActive" label="Status" defaultValue={s.isActive ? "1" : "0"} options={[{ value: "1", label: "Aktif" }, { value: "0", label: "Nonaktif" }]} />
                  <SubmitButton variant="secondary">Simpan</SubmitButton>
                </div>
              </ActionForm>
            ))}
            {units.length > 0 && (
              <ActionForm feedback="toast" action={saveSimulatorAction} resetOnSuccess className="grid items-start gap-2 space-y-0 rounded-lg border border-dashed border-slate-300 p-3 dark:border-slate-700 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
                <Input name="code" label="Kode baru" placeholder="B737-FTD" />
                <div className="sm:col-span-2"><Input name="name" label="Nama" /></div>
                <Select name="unitId" label="Unit" options={unitOptions} />
                <Select name="deviceType" label="Mode" options={[{ value: "FFS", label: "FFS" }, { value: "FTD", label: "FTD" }]} />
                <Input name="dryRatePerHour" type="number" min={0} label="Tarif dry / jam" defaultValue={0} />
                <SubmitButton className="self-end">Tambah mode</SubmitButton>
              </ActionForm>
            )}
          </div>
        </Card>
        <div className="grid gap-6 lg:grid-cols-2">
          <Card title="Jadwalkan maintenance / downtime">
            <ActionForm feedback="toast" action={addMaintenanceAction} resetOnSuccess>
              <Select name="unitId" label="Unit (FFS & FTD ikut terkunci)" options={unitOptions} />
              <div className="grid grid-cols-2 gap-2">
                <Input name="startDate" type="date" label="Tanggal mulai" defaultValue={todayWib()} required />
                <Input name="startTime" type="time" label="Jam mulai" defaultValue="00:00" />
                <Input name="endDate" type="date" label="Tanggal selesai" defaultValue={todayWib()} required />
                <Input name="endTime" type="time" label="Jam selesai" defaultValue="23:59" />
              </div>
              <Input name="note" label="Keterangan" placeholder="mis. Recurrent check / perbaikan motion" />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="autoRelocate" className="mt-1" defaultChecked />
                <span>Pindahkan otomatis booking yang bentrok ke jadwal kosong terdekat (unit & mode yang sama, beserta instrukturnya). Peserta diberi tahu.</span>
              </label>
              <SubmitButton>Kunci slot</SubmitButton>
              <p className="text-xs text-slate-500">Ditolak bila masih ada booking aktif di rentang tersebut — pindahkan dulu bookingnya.</p>
            </ActionForm>
          </Card>
          <Card title="Maintenance aktif & mendatang">
            <Table head={["Unit", "Waktu", ""]} empty="Tidak ada">
              {groups.map((m) => (
                <tr key={m.id}>
                  <Td>{unitName[m.unitId]}<div><Badge>{m.note}</Badge></div></Td>
                  <Td>{fmtDateTime(m.startAt)} – {fmtDateTime(m.endAt)}</Td>
                  <Td><form action={endMaintenanceAction.bind(null, m.unitId, m.startAt.toISOString())}><button className="text-xs text-red-600 hover:underline">Akhiri</button></form></Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      </div>
    </>
  );
}
