import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { COMPANY_STATUS_LABEL } from "@/lib/company";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { COMPANY_KIND_LABEL } from "@/lib/reports-shared";
import { saveCompanyAction } from "../actions";

export const metadata = { title: "Perusahaan" };

export default async function CompaniesPage() {
  await requireRole("ADMIN");
  const ORDER = { PENDING: 0, REJECTED: 1, DRAFT: 2, APPROVED: 3 } as const;
  const companies = (await prisma.company.findMany({ include: { _count: { select: { members: true, bookings: true } } }, orderBy: { name: "asc" } })).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  return (
    <>
      <PageHeader title="Perusahaan / maskapai" subtitle="Verifikasi dokumen perusahaan, syarat bayar (di depan / invoice bertermin), harga kontrak, dan kuota jam." />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <Table head={["Nama", "Status", "Jenis", "Anggota", "Booking", "Cara bayar"]}>
            {companies.map((c) => (
              <tr key={c.id}>
                <Td><Link href={`/admin/companies/${c.id}`} className="font-medium text-brand-700 hover:underline">{c.name}</Link></Td>
                <Td><Badge tone={({ DRAFT: "gray", PENDING: "amber", APPROVED: "green", REJECTED: "red" } as const)[c.status]}>{COMPANY_STATUS_LABEL[c.status]}</Badge></Td>
                <Td>{COMPANY_KIND_LABEL[c.kind]}</Td>
                <Td>{c._count.members}</Td>
                <Td>{c._count.bookings}</Td>
                <Td>{c.billingMode === "INVOICE" ? `Invoice ${c.paymentTermDays} hari` : c.depositPercent ? `DP ${c.depositPercent}%` : "Di depan"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Tambah perusahaan">
          <ActionForm action={saveCompanyAction} resetOnSuccess>
            <Input name="name" label="Nama" required />
            <Select name="kind" label="Jenis pelanggan" defaultValue="AIRLINE" options={[{ value: "AIRLINE", label: "Maskapai" }, { value: "ATO", label: "Sekolah penerbangan / ATO" }, { value: "OTHER", label: "Perusahaan lain" }]} />
            <Input name="npwp" label="NPWP" />
            <Input name="billingEmail" type="email" label="Email penagihan" />
            <Input name="depositPercent" type="number" min={1} max={100} label="Uang muka (%)" hint="Kosongkan bila bayar penuh" />
            <SubmitButton>Simpan</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
