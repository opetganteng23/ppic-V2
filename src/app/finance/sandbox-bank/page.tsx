import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { mandiriConfig } from "@/lib/payments/mandiri/config";
import { Alert, Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { addDaysKey, fmtDateTime, fmtIdr, todayWib } from "@/lib/time";
import { sandboxReconcileAction, simulateVaAction } from "../reconciliation/actions";

export const metadata = { title: "Simulator bank" };

/** Bank Mandiri tiruan untuk uji alur VA sebelum API asli tersedia (MANDIRI_MODE=mock). */
export default async function SandboxBankPage() {
  await requireRole("FINANCE", "ADMIN");
  const cfg = mandiriConfig();
  if (cfg.mode !== "mock") {
    return (
      <>
        <PageHeader title="Simulator bank" />
        <Alert tone="gray">Simulator hanya aktif saat MANDIRI_MODE=mock. Mode sekarang: {cfg.mode}.</Alert>
      </>
    );
  }
  const [vas, txns] = await Promise.all([
    prisma.payment.findMany({
      where: { method: "MANDIRI_VA", vaNumber: { not: null } },
      include: { booking: { include: { user: { include: { profile: true } } } } },
      orderBy: { updatedAt: "desc" },
      take: 30,
    }),
    prisma.sandboxBankTxn.findMany({ orderBy: { paidAt: "desc" }, take: 30 }),
  ]);
  const yesterday = addDaysKey(todayWib(), -1);
  const today = todayWib();

  return (
    <>
      <PageHeader title="Simulator bank (Mandiri tiruan)" subtitle="Tidak ada uang sungguhan. Semua aksi tercatat di audit log." actions={<Link href="/finance/reconciliation" className="text-sm text-brand-700 hover:underline">Rekonsiliasi</Link>} />
      <div className="space-y-6">
        <Alert tone="amber">
          Notifikasi dari simulator ditandatangani RSA dan diproses oleh handler callback yang sama dengan produksi (cek signature, idempotensi, nominal, bayar terlambat). Prefix VA uji: {cfg.partnerServiceId}.
        </Alert>
        <Card title="Virtual Account yang diterbitkan">
          <Table head={["VA", "Booking", "Tagihan", "Status", "Simulasi"]} empty="Belum ada VA. Buat booking sebagai pengguna lalu klik 'Tampilkan nomor Virtual Account'.">
            {vas.map((p) => (
              <tr key={p.id}>
                <Td><span className="font-mono text-xs">{p.vaNumber}</span><div className="text-xs text-slate-500">s/d {fmtDateTime(p.expiresAt)}</div></Td>
                <Td>{p.booking.code}<div className="text-xs text-slate-500">{p.booking.user.profile?.fullName ?? p.booking.user.username}</div></Td>
                <Td>{fmtIdr(p.amount)}<div className="text-xs text-slate-500">{p.kind}</div></Td>
                <Td><StatusBadge status={p.status} /></Td>
                <Td>
                  <ActionForm action={simulateVaAction} noConfirm className="flex min-w-72 flex-col gap-2 space-y-0">
                    <input type="hidden" name="paymentId" value={p.id} />
                    <input name="amount" inputMode="numeric" placeholder={`Nominal (default ${p.amount})`} className="rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950" />
                    <div className="flex flex-wrap gap-1.5">
                      <button name="mode" value="pay" className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white">Bayar</button>
                      <button name="mode" value="replay" className="rounded-lg bg-slate-600 px-2.5 py-1 text-xs font-medium text-white">Kirim ulang notifikasi</button>
                      <button name="mode" value="bad-signature" className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white">Signature salah</button>
                      <button name="mode" value="silent" className="rounded-lg bg-amber-600 px-2.5 py-1 text-xs font-medium text-white">Dana masuk tanpa callback</button>
                    </div>
                  </ActionForm>
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Mutasi bank tiruan">
          <div className="mb-4 flex flex-wrap items-end gap-4">
            <ActionForm action={sandboxReconcileAction} noConfirm className="flex items-end gap-2 space-y-0">
              <Input type="date" name="date" label="Rekonsiliasi tanggal" defaultValue={today} />
              <SubmitButton variant="secondary">Jalankan</SubmitButton>
            </ActionForm>
            <a href={`/api/finance/sandbox-statement?date=${today}`} className="text-sm text-brand-700 hover:underline">Unduh CSV hari ini</a>
            <a href={`/api/finance/sandbox-statement?date=${yesterday}`} className="text-sm text-brand-700 hover:underline">Unduh CSV kemarin</a>
          </div>
          <Table head={["Waktu", "VA", "Nominal", "Referensi"]} empty="Belum ada transaksi.">
            {txns.map((t) => (
              <tr key={t.id}>
                <Td>{fmtDateTime(t.paidAt)}</Td>
                <Td><span className="font-mono text-xs">{t.vaNumber}</span></Td>
                <Td>{fmtIdr(t.amount)}</Td>
                <Td className="font-mono text-xs">{t.reference}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
