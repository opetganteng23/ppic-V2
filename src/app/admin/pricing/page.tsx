import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtIdr } from "@/lib/time";
import { saveDiscountAction, saveProgramAction, toggleDiscountAction } from "../actions";

export const metadata = { title: "Harga & diskon" };

export default async function PricingPage() {
  await requireRole("ADMIN");
  const [programs, sims, codes] = await Promise.all([
    prisma.trainingProgram.findMany({ orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
    prisma.simulator.findMany({ orderBy: { code: "asc" } }),
    prisma.discountCode.findMany({ orderBy: { createdAt: "desc" } }),
  ]);
  const programForm = (p?: (typeof programs)[number]) => (
    <ActionForm feedback="toast" key={p?.id ?? "new"} action={saveProgramAction} resetOnSuccess={!p} className="grid items-start gap-2 space-y-0 rounded-lg border border-slate-200 p-3 dark:border-slate-800 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-8">
      {p && <input type="hidden" name="programId" value={p.id} />}
      <Select name="category" label="Pesawat" defaultValue={p?.category} options={[{ value: "BOEING", label: "Boeing" }, { value: "AIRBUS", label: "Airbus" }]} />
      <Input name="code" label="Kode" defaultValue={p?.code} placeholder="B737-PPC" />
      <div className="sm:col-span-2"><Input name="name" label="Nama program" defaultValue={p?.name} /></div>
      <Select name="deviceType" label="Perangkat" defaultValue={p?.deviceType ?? "FFS"} options={[{ value: "FFS", label: "FFS" }, { value: "FTD", label: "FTD" }]} />
      <Input name="price" type="number" min={0} label="Harga / orang / sesi" defaultValue={p?.pricePerPersonSession} hint={p ? fmtIdr(p.pricePerPersonSession) : undefined} />
      <Select name="isActive" label="Status" defaultValue={p?.isActive === false ? "0" : "1"} options={[{ value: "1", label: "Aktif" }, { value: "0", label: "Nonaktif" }]} />
      <div className="flex flex-wrap items-end gap-2 [&>*]:min-w-0">
        <Input name="sortOrder" type="number" label="Urutan" defaultValue={p?.sortOrder ?? 0} />
        <SubmitButton variant={p ? "secondary" : "primary"}>{p ? "Simpan" : "Tambah"}</SubmitButton>
      </div>
    </ActionForm>
  );
  return (
    <>
      <PageHeader title="Harga & diskon" subtitle="Wet lease = harga program per orang per sesi. Dry lease = tarif per jam di halaman Simulator." />
      <div className="space-y-6">
        <Card title="Program wet lease (katalog)">
          <div className="space-y-3">
            {programs.map((p) => programForm(p))}
            {programForm()}
          </div>
        </Card>
        <Card title="Tarif dry lease">
          <ul className="grid gap-1 text-sm sm:grid-cols-2">
            {sims.map((s) => <li key={s.id}>{s.name}: <b>{s.dryRatePerHour ? `${fmtIdr(s.dryRatePerHour)} / jam` : "tidak dibuka"}</b></li>)}
          </ul>
          <p className="mt-2 text-xs text-slate-500">Ubah di menu Simulator & maintenance. Harga khusus per perusahaan diatur di menu Perusahaan.</p>
        </Card>
        <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
          <Card title="Kode diskon">
            <Table head={["Kode", "Potongan", "Dipakai", "Berlaku s/d", "Status", ""]}>
              {codes.map((c) => (
                <tr key={c.code}>
                  <Td><b>{c.code}</b><div className="text-xs text-slate-500">{c.description}</div></Td>
                  <Td>{c.percentOff ? `${c.percentOff}%` : fmtIdr(c.amountOff)}</Td>
                  <Td>{c.usedCount}{c.maxUses ? ` / ${c.maxUses}` : ""}</Td>
                  <Td>{fmtDateTime(c.validTo)}</Td>
                  <Td><StatusBadge status={c.isActive ? "APPROVED" : "CANCELLED"} label={c.isActive ? "aktif" : "nonaktif"} /></Td>
                  <Td><form action={toggleDiscountAction.bind(null, c.code, !c.isActive)}><button className="text-xs text-brand-700 hover:underline">{c.isActive ? "Nonaktifkan" : "Aktifkan"}</button></form></Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Buat / ubah kode">
            <ActionForm feedback="toast" action={saveDiscountAction} resetOnSuccess>
              <Input name="code" label="Kode" required />
              <Input name="description" label="Keterangan" />
              <div className="grid grid-cols-2 gap-2">
                <Input name="percentOff" type="number" min={1} max={100} label="Persen" />
                <Input name="amountOff" type="number" min={1} label="atau Nominal (IDR)" />
              </div>
              <Input name="maxUses" type="number" min={1} label="Maks. pemakaian" />
              <Input name="validTo" type="date" label="Berlaku sampai" />
              <SubmitButton>Simpan kode</SubmitButton>
            </ActionForm>
          </Card>
        </div>
      </div>
    </>
  );
}
