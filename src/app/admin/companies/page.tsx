import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Td } from "@/components/ui";
import { COMPANY_STATUS_LABEL } from "@/lib/company";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { COMPANY_KIND_LABEL } from "@/lib/reports-shared";
import { saveCompanyAction } from "../actions";

import { FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Perusahaan" };

export default async function CompaniesPage({ searchParams }: PageProps<"/admin/companies">) {
  await requireRole("ADMIN");
  const ORDER = { PENDING: 0, REJECTED: 1, DRAFT: 2, APPROVED: 3 } as const;
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const status = oneOf(str("status"), ["DRAFT", "PENDING", "APPROVED", "REJECTED"] as const);
  const kind = oneOf(str("kind"), ["AIRLINE", "ATO", "OTHER"] as const);
  const billing = oneOf(str("billing"), ["PREPAID", "INVOICE"] as const);
  const matched = (
    await prisma.company.findMany({
      where: { ...(status ? { status } : {}), ...(kind ? { kind } : {}), ...(billing ? { billingMode: billing } : {}), ...(q ? { OR: [{ name: { contains: q, mode: "insensitive" } }, { npwp: { contains: q } }, { picName: { contains: q, mode: "insensitive" } }, { billingEmail: { contains: q, mode: "insensitive" } }] } : {}) },
      include: { _count: { select: { members: true, bookings: true } } },
      orderBy: { name: "asc" },
    })
  ).sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const total = matched.length;
  const companies = matched.slice((page - 1) * size, page * size);
  return (
    <>
      <PageHeader title="Perusahaan / maskapai" subtitle="Verifikasi dokumen perusahaan, syarat bayar (di depan / invoice bertermin), harga kontrak, dan kuota jam." />
      <div className="space-y-4">
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">+ Tambah perusahaan</summary>
          <div className="mt-3 max-w-2xl">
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
        </details>
        <Card className="min-w-0">
          <FilterBar
            base="/admin/companies"
            size={size}
            fields={[
              { type: "search", name: "q", label: "Cari nama / NPWP / PIC", value: q },
              { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: Object.entries(COMPANY_STATUS_LABEL) },
              { type: "select", name: "kind", label: "Jenis", value: kind ?? "", all: "Semua", options: Object.entries(COMPANY_KIND_LABEL) },
              { type: "select", name: "billing", label: "Cara bayar", value: billing ?? "", all: "Semua", options: [["INVOICE", "Invoice bertermin"], ["PREPAID", "Bayar di depan"]] },
            ]}
          />
          <ScrollTable head={["Nama", "Status", "Jenis", "Anggota", "Booking", "Cara bayar"]} empty={companies.length === 0}>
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
          </ScrollTable>
          <Pager base="/admin/companies" params={{ q, status: status ?? "", kind: kind ?? "", billing: billing ?? "" }} page={page} size={size} total={total} />
        </Card>

      </div>
    </>
  );
}
