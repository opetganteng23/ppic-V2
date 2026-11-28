import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton, Textarea } from "@/components/forms";
import { WET_SESSIONS, todayWib, addDaysKey } from "@/lib/time";
import { staffBookAction } from "../../actions";

export const metadata = { title: "Booking atas nama pengguna" };

export default async function StaffBookPage() {
  await requireRole("ADMIN");
  const [users, sims, programs] = await Promise.all([
    prisma.user.findMany({ where: { role: "USER", isActive: true }, include: { profile: true }, orderBy: { username: "asc" } }),
    prisma.simulator.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { name: "asc" }] }),
    prisma.trainingProgram.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
  ]);
  return (
    <>
      <PageHeader title="Booking atas nama pengguna" subtitle="Untuk pemesanan lewat telepon/walk-in. Aturan dokumen & slot tetap berlaku; staf boleh booking kurang dari H+2." />
      <Card>
        <ActionForm action={staffBookAction} className="grid gap-4 space-y-0 sm:grid-cols-2">
          <Select name="userId" label="Pengguna" options={users.map((u) => ({ value: u.id, label: `${u.profile?.fullName ?? u.username} (${u.email})` }))} />
          <Select name="simulatorId" label="Simulator" options={sims.map((s) => ({ value: s.id, label: `${s.name} (${s.category} ${s.deviceType})` }))} />
          <Select name="leaseType" label="Jenis sewa" options={[{ value: "WET", label: "Wet lease (program)" }, { value: "DRY", label: "Dry lease" }]} />
          <Select name="programId" label="Program (wet lease)" options={programs.map((p) => ({ value: p.id, label: `${p.category} – ${p.name}` }))} hint="Harus sesuai pesawat & perangkat simulator" />
          <Input type="date" name="date" label="Tanggal" defaultValue={addDaysKey(todayWib(), 7)} required />
          <Select name="session" label="Sesi" options={[...Object.entries(WET_SESSIONS).map(([k, v]) => ({ value: k, label: v.label })), { value: "CUSTOM", label: "Jam khusus (dry lease)" }]} />
          <Input type="time" name="startTime" label="Jam mulai (khusus)" defaultValue="08:00" step={1800} />
          <Input type="time" name="endTime" label="Jam selesai (khusus)" defaultValue="12:00" step={1800} />
          <Input type="number" name="personCount" label="Jumlah orang" min={1} max={4} defaultValue={1} />
          <Input name="pilotName" label="Nama pilot" />
          <div className="sm:col-span-2"><Textarea name="notes" label="Catatan" /></div>
          <div className="sm:col-span-2"><SubmitButton>Buat booking</SubmitButton></div>
        </ActionForm>
      </Card>
    </>
  );
}
