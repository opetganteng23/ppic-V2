import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { fmtDateTime, fmtIdr } from "@/lib/time";
import { refundAction } from "../actions";
import { getBusinessSettings, refundPolicyText } from "@/lib/settings";

import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Refund" };

export default async function RefundsPage({ searchParams }: PageProps<"/finance/refunds">) {
  await requireRole("FINANCE", "ADMIN");
  const settings = await getBusinessSettings();
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const status = oneOf(str("status"), ["REQUESTED", "APPROVED", "PAID", "REJECTED"] as const);
  const method = oneOf(str("method"), ["DOKU", "TRANSFER", "QRIS"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const created = dateRange(from, to);
  const where = {
    ...(status ? { status } : {}),
    ...(created ? { createdAt: created } : {}),
    ...(method || q
      ? { payment: { ...(method ? { method } : {}), ...(q ? { booking: { OR: [{ code: { contains: q, mode: "insensitive" as const } }, { user: { profile: { fullName: { contains: q, mode: "insensitive" as const } } } }] } } : {}) } }
      : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.refund.count({ where }),
    prisma.refund.findMany({ where, include: { payment: { include: { booking: { include: { user: { include: { profile: true } } } } } }, processedBy: { include: { profile: true } } }, orderBy: [{ status: "asc" }, { createdAt: "desc" }], skip: (page - 1) * size, take: size }),
  ]);
  return (
    <>
      <PageHeader title="Refund" subtitle={`Dibuat otomatis saat booking berbayar dibatalkan, sesuai kebijakan di Pengaturan: ${refundPolicyText(settings)} Dibatalkan PPI ${settings.staffCancelRefundPercent}%.`} />
      <Card>
        <FilterBar
          base="/finance/refunds"
          size={size}
          fields={[
            { type: "search", name: "q", label: "Cari kode booking / nama", value: q },
            { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua status", options: [["REQUESTED", "Diajukan"], ["APPROVED", "Disetujui"], ["PAID", "Sudah ditransfer"], ["REJECTED", "Ditolak"]] },
            { type: "select", name: "method", label: "Metode bayar", value: method ?? "", all: "Semua", options: [["DOKU", "DOKU"], ["TRANSFER", "Transfer"], ["QRIS", "QRIS"]] },
            { type: "date", name: "from", label: "Dibuat dari", value: from },
            { type: "date", name: "to", label: "sampai", value: to },
          ]}
        />
        <ScrollTable head={["Booking", "Pembayaran", "Refund", "Alasan", "Status", "Aksi"]} empty={rows.length === 0}>
          {rows.map((r) => (
            <tr key={r.id}>
              <Td>{r.payment.booking.code}<div className="text-xs text-slate-500">{r.payment.booking.user.profile?.fullName}</div></Td>
              <Td>{fmtIdr(r.payment.amount)}<div className="text-xs text-slate-500">{r.payment.method} {r.payment.externalRef ?? ""}</div></Td>
              <Td><b>{fmtIdr(r.amount)}</b> ({r.policyPercent}%)</Td>
              <Td className="max-w-xs text-xs">{r.reason}</Td>
              <Td><StatusBadge status={r.status} />{r.processedAt && <div className="text-xs text-slate-500">{fmtDateTime(r.processedAt)} · {r.processedBy?.profile?.fullName}</div>}</Td>
              <Td>
                {(r.status === "REQUESTED" || r.status === "APPROVED") && (
                  <ActionForm action={refundAction} className="flex gap-1 space-y-0">
                    <input type="hidden" name="refundId" value={r.id} />
                    {r.status === "REQUESTED" && <button name="action" value="APPROVED" className="rounded bg-brand-700 px-2 py-1 text-xs text-white">Setujui</button>}
                    {r.status === "APPROVED" && <button name="action" value="PAID" className="rounded bg-emerald-600 px-2 py-1 text-xs text-white">Sudah ditransfer</button>}
                    <button name="action" value="REJECTED" className="rounded bg-red-600 px-2 py-1 text-xs text-white">Tolak</button>
                  </ActionForm>
                )}
              </Td>
            </tr>
          ))}
        </ScrollTable>
          <Pager base="/finance/refunds" params={{ q, status: status ?? "", method: method ?? "", from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
