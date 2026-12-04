import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { InvoiceStatusBadge } from "@/components/company/invoice-view";
import { isOverdue, unbilledWhere } from "@/lib/company-invoices";
import { addDaysKey, fmtIdr, fmtShortDate, todayWib, wibToDate } from "@/lib/time";
import { createInvoiceAction } from "./actions";

import { dateRange, dayKey, FilterBar, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Invoice perusahaan" };

const FILTERS = { open: "Belum lunas", overdue: "Lewat jatuh tempo", validation: "Menunggu validasi", paid: "Lunas", void: "Dibatalkan", all: "Semua" } as const;

export default async function CompanyInvoicesPage({ searchParams }: PageProps<"/finance/invoices">) {
  await requireRole("FINANCE", "ADMIN");
  const sp = await searchParams;
  const { str, size, page } = pageParams(sp);
  const q = str("q");
  const company = str("company");
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const terbit = dateRange(from, to);
  const f = (typeof sp.f === "string" && sp.f in FILTERS ? sp.f : "open") as keyof typeof FILTERS;
  const now = new Date();
  const today = todayWib();
  const yesterday = addDaysKey(today, -1);
  const statusWhere = {
    open: { status: { in: ["ISSUED", "PENDING_VALIDATION"] as ("ISSUED" | "PENDING_VALIDATION")[] } },
    overdue: { status: { in: ["ISSUED", "PENDING_VALIDATION"] as ("ISSUED" | "PENDING_VALIDATION")[] }, dueAt: { lt: now } },
    validation: { status: "PENDING_VALIDATION" as const },
    paid: { status: "PAID" as const },
    void: { status: "VOID" as const },
    all: {},
  }[f];
  const listWhere = { ...statusWhere, ...(company ? { companyId: company } : {}), ...(terbit ? { issuedAt: terbit } : {}), ...(q ? { number: { contains: q, mode: "insensitive" as const } } : {}) };
  const [total, allCompanies] = await Promise.all([prisma.companyInvoice.count({ where: listWhere }), prisma.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } })]);
  const [unbilled, companies, invoices, openAgg, overdueAgg] = await Promise.all([
    prisma.booking.groupBy({ by: ["companyId"], where: unbilledWhere(undefined, wibToDate(today, "00:00")), _sum: { priceAmount: true }, _count: true, _min: { startAt: true } }),
    prisma.company.findMany({ where: { billingMode: "INVOICE" }, select: { id: true, name: true, billingCycle: true, paymentTermDays: true } }),
    prisma.companyInvoice.findMany({ where: listWhere, include: { company: true }, orderBy: [{ dueAt: "asc" }], skip: (page - 1) * size, take: size }),
    prisma.companyInvoice.aggregate({ where: { status: { in: ["ISSUED", "PENDING_VALIDATION"] } }, _sum: { total: true }, _count: true }),
    prisma.companyInvoice.aggregate({ where: { status: { in: ["ISSUED", "PENDING_VALIDATION"] }, dueAt: { lt: now } }, _sum: { total: true }, _count: true }),
  ]);
  const nameOf = new Map(companies.map((c) => [c.id, c]));
  const unbilledTotal = unbilled.reduce((s, u) => s + (u._sum.priceAmount ?? 0), 0);
  return (
    <>
      <PageHeader title="Invoice perusahaan" subtitle="Perusahaan terverifikasi dengan termin: sesi dikonfirmasi tanpa bayar di depan, lalu ditagih lewat invoice gabungan." />
      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Belum diinvoice" value={fmtIdr(unbilledTotal)} hint={`${unbilled.reduce((s, u) => s + u._count, 0)} sesi s/d kemarin`} />
        <Stat label="Piutang invoice" value={fmtIdr(openAgg._sum.total ?? 0)} hint={`${openAgg._count} invoice belum lunas`} />
        <Stat label="Lewat jatuh tempo" value={fmtIdr(overdueAgg._sum.total ?? 0)} hint={`${overdueAgg._count} invoice`} />
      </div>
      <Card title="Sesi belum ditagih per perusahaan">
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Invoice bulanan terbit otomatis tiap tanggal 1 untuk sesi bulan sebelumnya. Tombol di bawah untuk menerbitkan lebih awal atau sampai tanggal tertentu.</p>
        <Table head={["Perusahaan", "Sesi", "Sesi tertua", "Jumlah", "Terbitkan invoice"]} empty="Semua sesi sudah ditagih">
          {unbilled.map((u) => {
            const c = u.companyId ? nameOf.get(u.companyId) : undefined;
            return (
              <tr key={u.companyId ?? "x"}>
                <Td>{c ? <Link href={`/admin/companies/${c.id}`} className="text-brand-700 hover:underline">{c.name}</Link> : u.companyId}<div className="text-xs text-slate-500">{c ? `${c.billingCycle === "MONTHLY" ? "Bulanan" : "Per booking"} · termin ${c.paymentTermDays} hari` : "Mode bayar di depan (sisa lama)"}</div></Td>
                <Td>{u._count}</Td>
                <Td>{fmtShortDate(u._min.startAt)}</Td>
                <Td>{fmtIdr(u._sum.priceAmount)}</Td>
                <Td>
                  {u.companyId && (
                    <ActionForm action={createInvoiceAction} className="flex flex-wrap items-end gap-2 space-y-0">
                      <input type="hidden" name="companyId" value={u.companyId} />
                      <Input name="until" type="date" label="Sesi sampai" defaultValue={yesterday} max={yesterday} />
                      <SubmitButton variant="secondary">Terbitkan</SubmitButton>
                    </ActionForm>
                  )}
                </Td>
              </tr>
            );
          })}
        </Table>
      </Card>
      <Card title="Daftar invoice" className="mt-6">
        <FilterBar
          base="/finance/invoices"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari nomor invoice", value: q },
            { type: "select", name: "f", label: "Status", value: f === "open" ? "" : f, all: FILTERS.open, options: Object.entries(FILTERS).filter(([k]) => k !== "open") },
            { type: "select", name: "company", label: "Perusahaan", value: company, all: "Semua", options: allCompanies.map((c) => [c.id, c.name]) },
            { type: "date", name: "from", label: "Terbit dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Nomor", "Perusahaan", "Terbit", "Jatuh tempo", "Total", "Status"]} empty={invoices.length === 0}>
          {invoices.map((i) => (
            <tr key={i.id}>
              <Td><Link href={`/finance/invoices/${i.id}`} className="text-brand-700 hover:underline">{i.number}</Link></Td>
              <Td>{i.company.name}</Td>
              <Td>{fmtShortDate(i.issuedAt)}</Td>
              <Td>{fmtShortDate(i.dueAt)}{isOverdue(i, now) && <div className="text-xs text-red-700">{Math.floor((now.getTime() - i.dueAt.getTime()) / 86_400_000)} hari lewat</div>}</Td>
              <Td className="text-right">{fmtIdr(i.total)}</Td>
              <Td><InvoiceStatusBadge inv={i} /></Td>
            </tr>
          ))}
        </ScrollTable>
        <Pager base="/finance/invoices" params={{ q, f: f === "open" ? "" : f, company, from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
