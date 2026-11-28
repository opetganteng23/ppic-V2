import { prisma } from "@/lib/prisma";
import { Badge, Card, DL, Table, Td } from "@/components/ui";
import { INVOICE_STATUS_LABEL, isOverdue } from "@/lib/company-invoices";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtDateTime, fmtIdr, fmtRange, fmtShortDate } from "@/lib/time";

export async function loadCompanyInvoice(id: string) {
  return prisma.companyInvoice.findUnique({
    where: { id },
    include: { company: true, bookings: { include: { simulator: true, program: true, user: { include: { profile: true } } }, orderBy: { startAt: "asc" } } },
  });
}
type Inv = NonNullable<Awaited<ReturnType<typeof loadCompanyInvoice>>>;

export function InvoiceStatusBadge({ inv }: { inv: { status: Inv["status"]; dueAt: Date } }) {
  if (isOverdue(inv)) return <Badge tone="red">Lewat jatuh tempo</Badge>;
  return <Badge tone={inv.status === "PAID" ? "green" : inv.status === "VOID" ? "gray" : "amber"}>{INVOICE_STATUS_LABEL[inv.status]}</Badge>;
}

/** Ringkasan + rincian sesi invoice perusahaan (dipakai halaman perusahaan & finance). */
export function CompanyInvoiceView({ inv, showProof }: { inv: Inv; showProof?: boolean }) {
  return (
    <>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Invoice" actions={<InvoiceStatusBadge inv={inv} />}>
          <DL
            items={[
              ["Nomor", inv.number],
              ["Perusahaan", inv.company.name],
              ["Periode", inv.periodStart ? `${fmtShortDate(inv.periodStart)} – ${fmtShortDate(inv.periodEnd)}` : "-"],
              ["Terbit", fmtShortDate(inv.issuedAt)],
              ["Jatuh tempo", fmtShortDate(inv.dueAt)],
              ["Faktur pajak", inv.taxInvoiceNumber ?? "-"],
              ["Catatan", inv.note ?? "-"],
            ]}
          />
        </Card>
        <Card title="Jumlah">
          <DL
            items={[
              ["DPP", fmtIdr(inv.dpp)],
              ["PPN", fmtIdr(inv.taxAmount)],
              ["Total", <strong key="t">{fmtIdr(inv.total)}</strong>],
              ["Bayar via", inv.method ?? "-"],
              ["Bukti dikirim", inv.proofKey ? fmtDateTime(inv.paidAt) : "-"],
              ["Divalidasi", fmtDateTime(inv.validatedAt)],
              ...(inv.rejectNote ? ([["Bukti ditolak", inv.rejectNote]] as [string, string][]) : []),
            ]}
          />
          <div className="mt-4 flex flex-wrap gap-3 text-sm">
            <a href={`/api/company-invoices/${inv.id}`} target="_blank" className="text-brand-700 hover:underline">Unduh PDF {inv.status === "PAID" ? "kuitansi" : "invoice"}</a>
            {showProof && inv.proofKey && <a href={`/api/files/company-invoice-proof/${inv.id}`} target="_blank" className="text-brand-700 hover:underline">Lihat bukti bayar</a>}
          </div>
        </Card>
      </div>
      <Card title={`Rincian sesi (${inv.bookings.length})`} className="mt-6">
        <Table head={["Kode", "Peserta", "Layanan", "Jadwal", "Status", "Jumlah"]} empty="Tidak ada sesi">
          {inv.bookings.map((b) => (
            <tr key={b.id}>
              <Td>{b.code}</Td>
              <Td>{b.user.profile?.fullName ?? b.user.username}</Td>
              <Td>{b.simulator.name} · {b.leaseType === "WET" ? b.program?.name : "Dry lease"}</Td>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td>{b.status === "CANCELLED" ? "Dibatalkan (biaya batal)" : STATUS_LABEL[b.status]}</Td>
              <Td className="text-right">{fmtIdr(b.priceAmount)}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
