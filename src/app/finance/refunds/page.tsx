import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm } from "@/components/forms";
import { fmtDateTime, fmtIdr } from "@/lib/time";
import { refundAction } from "../actions";
import { getBusinessSettings, refundPolicyText } from "@/lib/settings";

export const metadata = { title: "Refund" };

export default async function RefundsPage() {
  await requireRole("FINANCE", "ADMIN");
  const settings = await getBusinessSettings();
  const rows = await prisma.refund.findMany({ include: { payment: { include: { booking: { include: { user: { include: { profile: true } } } } } }, processedBy: { include: { profile: true } } }, orderBy: [{ status: "asc" }, { createdAt: "desc" }], take: 200 });
  return (
    <>
      <PageHeader title="Refund" subtitle={`Dibuat otomatis saat booking berbayar dibatalkan, sesuai kebijakan di Pengaturan: ${refundPolicyText(settings)} Dibatalkan PPI ${settings.staffCancelRefundPercent}%.`} />
      <Card>
        <Table head={["Booking", "Pembayaran", "Refund", "Alasan", "Status", "Aksi"]} empty="Belum ada refund">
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
        </Table>
      </Card>
    </>
  );
}
