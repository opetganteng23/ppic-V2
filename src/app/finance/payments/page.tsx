import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtIdr, fmtRange } from "@/lib/time";
import { setTaxInvoiceAction, validatePaymentAction } from "../actions";

import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Pembayaran" };

export default async function PaymentsPage({ searchParams }: PageProps<"/finance/payments">) {
  const me = await requireRole("FINANCE", "ADMIN");
  const sp = await searchParams;
  const { str, size, page } = pageParams(sp);
  const tab = str("tab") === "tax" ? "tax" : "";
  const q = str("q");
  const status = oneOf(str("status"), ["UNPAID", "PAID", "REJECTED", "EXPIRED", "REFUNDED"] as const);
  const method = oneOf(str("method"), ["DOKU", "TRANSFER", "QRIS"] as const);
  const kind = oneOf(str("kind"), ["FULL", "DEPOSIT", "BALANCE"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const dibuat = dateRange(from, to);
  const historyWhere = {
    AND: [
      tab ? { status: "PAID" as const, taxInvoiceNumber: null } : { status: { not: "PENDING_VALIDATION" as const } },
      ...(status ? [{ status }] : []),
      ...(method ? [{ method }] : []),
      ...(kind ? [{ kind }] : []),
      ...(dibuat ? [{ createdAt: dibuat }] : []),
      ...(q ? [{ OR: [{ invoiceNumber: { contains: q, mode: "insensitive" as const } }, { booking: { code: { contains: q, mode: "insensitive" as const } } }, { booking: { user: { profile: { fullName: { contains: q, mode: "insensitive" as const } } } } }] }] : []),
    ],
  };
  const [pending, total, recent] = await Promise.all([
    prisma.payment.findMany({ where: { status: "PENDING_VALIDATION" }, include: { booking: { include: { user: { include: { profile: true } }, simulator: true } } }, orderBy: { paidAt: "asc" } }),
    prisma.payment.count({ where: historyWhere }),
    prisma.payment.findMany({ where: historyWhere, include: { booking: { include: { user: { include: { profile: true } } } }, validatedBy: { include: { profile: true } } }, orderBy: { updatedAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  return (
    <>
      <PageHeader title="Pembayaran" actions={<a href="/api/reports/export?type=payments" className="text-sm text-brand-700 hover:underline">Ekspor CSV</a>} />
      <div className="space-y-6">
        <Card title={`Menunggu validasi (${pending.length})`}>
          {pending.length === 0 && <p className="text-sm text-slate-500">Tidak ada antrean.</p>}
          <div className="space-y-4">
            {pending.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="mb-3 flex flex-wrap justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium">{p.booking.code} · {p.booking.user.profile?.fullName} · <b>{fmtIdr(p.amount)}</b> ({p.kind})</div>
                    <div className="text-slate-500">{p.invoiceNumber} · {p.method} · dikirim {fmtDateTime(p.paidAt)} · sesi {fmtRange(p.booking.startAt, p.booking.endAt)}</div>
                  </div>
                  <a href={`/api/files/payment/${p.id}`} target="_blank" className="text-brand-700 hover:underline">Lihat bukti</a>
                </div>
                <ActionForm action={validatePaymentAction} className="flex flex-wrap items-end gap-2 space-y-0">
                  <input type="hidden" name="paymentId" value={p.id} />
                  <div className="min-w-56 flex-1"><Input name="note" label="Catatan (wajib jika ditolak)" /></div>
                  <button name="decision" value="approve" className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white">Sah, konfirmasi</button>
                  <button name="decision" value="reject" className="rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white">Tolak</button>
                </ActionForm>
              </div>
            ))}
          </div>
        </Card>
        <Card title={tab ? "Lunas tanpa nomor faktur pajak" : "Riwayat"} actions={<Link href={tab ? "?" : "?tab=tax"} className="text-sm text-brand-700 hover:underline">{tab ? "Semua riwayat" : "Belum ada faktur pajak"}</Link>}>
          <FilterBar
            base="/finance/payments"
            size={size}
            fields={[
              { type: "search", name: "q", label: "Cari invoice / booking / nama", value: q },
              { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: [["UNPAID", "Belum dibayar"], ["PAID", "Lunas"], ["REJECTED", "Ditolak"], ["EXPIRED", "Kedaluwarsa"], ["REFUNDED", "Direfund"]] },
              { type: "select", name: "method", label: "Metode", value: method ?? "", all: "Semua", options: [["DOKU", "DOKU"], ["TRANSFER", "Transfer"], ["QRIS", "QRIS"]] },
              { type: "select", name: "kind", label: "Jenis", value: kind ?? "", all: "Semua", options: [["FULL", "Penuh"], ["DEPOSIT", "Uang muka"], ["BALANCE", "Pelunasan"]] },
              { type: "select", name: "tab", label: "Faktur pajak", value: tab, all: "Semua", options: [["tax", "Lunas, belum ada faktur"]] },
              { type: "date", name: "from", label: "Dibuat dari", value: from },
              { type: "date", name: "to", label: "sampai", value: to },
            ]}
          />
          <ScrollTable head={["Invoice", "Booking", "Jumlah", "Status", "Faktur pajak"]} empty={recent.length === 0}>
            {recent.map((p) => (
              <tr key={p.id}>
                <Td><a href={`/api/invoices/${p.id}`} target="_blank" className="text-brand-700 hover:underline">{p.invoiceNumber}</a><div className="text-xs text-slate-500">{p.method} · {fmtDateTime(p.validatedAt ?? p.updatedAt)}</div></Td>
                <Td>{p.booking.code}<div className="text-xs text-slate-500">{p.booking.user.profile?.fullName}</div></Td>
                <Td>{fmtIdr(p.amount)}</Td>
                <Td><StatusBadge status={p.status} /></Td>
                <Td>
                  {p.status === "PAID" && (me.role === "FINANCE" || me.role === "ADMIN") ? (
                    <ActionForm action={setTaxInvoiceAction} className="flex items-end gap-1 space-y-0">
                      <input type="hidden" name="paymentId" value={p.id} />
                      <input name="taxInvoiceNumber" defaultValue={p.taxInvoiceNumber ?? ""} placeholder="No. e-Faktur" className="w-36 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950" />
                      <SubmitButton variant="secondary" className="px-2 py-1 text-xs">Simpan</SubmitButton>
                    </ActionForm>
                  ) : (p.taxInvoiceNumber ?? "-")}
                </Td>
              </tr>
            ))}
          </ScrollTable>
          <Pager base="/finance/payments" params={{ q, status: status ?? "", method: method ?? "", kind: kind ?? "", tab, from, to }} page={page} size={size} total={total} />
        </Card>
      </div>
    </>
  );
}
