import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { env } from "@/lib/env";
import { activeProvider } from "@/lib/payments";
import { CALLBACK_PATH, mandiriConfig, mandiriReady } from "@/lib/payments/mandiri/config";
import { Alert, Card, DL, PageHeader, Stat, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtIdr, fmtShortDate } from "@/lib/time";
import { resolveReconItemAction, uploadStatementAction } from "./actions";

export const metadata = { title: "Rekonsiliasi bank" };

const STATUS_TEXT: Record<string, string> = {
  MATCHED: "Cocok",
  AMOUNT_MISMATCH: "Nominal beda",
  MISSED_CALLBACK: "Dana masuk, sistem belum lunas",
  BANK_ONLY: "Hanya di bank",
  SYSTEM_ONLY: "Hanya di sistem",
  DUPLICATE: "Dibayar dobel",
};

export default async function ReconciliationPage({ searchParams }: PageProps<"/finance/reconciliation">) {
  await requireRole("FINANCE", "ADMIN");
  const sp = await searchParams;
  const runs = await prisma.reconciliationRun.findMany({ orderBy: { createdAt: "desc" }, take: 20 });
  const runId = typeof sp.run === "string" ? sp.run : runs[0]?.id;
  const showAll = sp.all === "1";
  const run = runId
    ? await prisma.reconciliationRun.findUnique({
        where: { id: runId },
        include: { items: { where: showAll ? {} : { status: { not: "MATCHED" } }, include: { payment: { include: { booking: { select: { id: true, code: true } } } } }, orderBy: [{ resolvedAt: { sort: "asc", nulls: "first" } }, { status: "asc" }] } },
      })
    : null;
  const callbacks = await prisma.paymentCallback.findMany({ orderBy: { createdAt: "desc" }, take: 30 });
  const cfg = mandiriConfig();
  const online = activeProvider();

  return (
    <>
      <PageHeader title="Rekonsiliasi bank" subtitle="Cocokkan mutasi Virtual Account Mandiri dengan pembayaran di sistem" />
      <div className="space-y-6">
        <Card title="Status konektor pembayaran" actions={cfg.mode === "mock" ? <Link href="/finance/sandbox-bank" className="text-sm text-brand-700 hover:underline">Buka simulator bank</Link> : undefined}>
          <DL
            items={[
              ["Provider aktif", online ? `${online.label} (${online.mode()})` : `Tidak ada (PAYMENT_PROVIDER=${env.paymentProvider}) · hanya transfer manual`],
              ["Mandiri VA", mandiriReady() ? `Siap · mode ${cfg.mode}` : `Belum siap · mode ${cfg.mode} (lengkapi env MANDIRI_*)`],
              ["URL callback untuk Mandiri", <code key="u" className="break-all text-xs">{env.appUrl}{CALLBACK_PATH}</code>],
              ["Whitelist IP callback", cfg.ipAllowlist.length ? cfg.ipAllowlist.join(", ") : "Tidak dibatasi"],
              ["Unggah bukti manual", env.manualProofEnabled ? "Aktif" : "Nonaktif"],
            ]}
          />
          {cfg.mode === "mock" && <Alert tone="amber">Mode simulator: nomor VA dan pembayaran tidak terhubung ke Bank Mandiri. Ganti MANDIRI_MODE setelah kredensial dari bank tersedia.</Alert>}
        </Card>

        <Card title="Impor mutasi bank">
          <ActionForm action={uploadStatementAction} className="grid gap-3 md:grid-cols-[1fr_160px_160px_auto] md:items-end md:space-y-0">
            <Input type="file" name="file" label="File mutasi / laporan VA (CSV)" accept=".csv,text/csv,text/plain" required hint="Kolom minimal: tanggal, nominal, dan no VA (atau VA di keterangan)." />
            <Input type="date" name="periodStart" label="Periode dari" hint="Kosong = dari isi file" />
            <Input type="date" name="periodEnd" label="Sampai" />
            <SubmitButton>Cocokkan</SubmitButton>
          </ActionForm>
          <p className="mt-3 text-xs text-slate-500">Rekonsiliasi tidak mengubah status pembayaran. Selisih ditandai di bawah dan ditindaklanjuti satu per satu (tercatat di audit log).</p>
        </Card>

        {run && (
          <Card
            title={`Hasil ${fmtShortDate(run.periodStart)}${+run.periodStart === +run.periodEnd ? "" : ` s/d ${fmtShortDate(run.periodEnd)}`} · ${run.source}${run.fileName ? ` · ${run.fileName}` : ""}`}
            actions={<Link href={`?run=${run.id}${showAll ? "" : "&all=1"}`} className="text-sm text-brand-700 hover:underline">{showAll ? "Hanya selisih" : "Tampilkan semua"}</Link>}
          >
            <div className="mb-4 grid gap-3 sm:grid-cols-4">
              <Stat label="Baris bank" value={run.lineCount} />
              <Stat label="Cocok" value={run.matchedCount} />
              <Stat label="Selisih" value={run.issueCount} />
              <Stat label="Total bank / sistem" value={<span className="text-base">{fmtIdr(run.bankTotal)}</span>} hint={fmtIdr(run.systemTotal)} />
            </div>
            <Table head={["Status", "VA / referensi", "Bank", "Sistem", "Booking", "Tindak lanjut"]} empty="Tidak ada selisih.">
              {run.items.map((i) => (
                <tr key={i.id}>
                  <Td>
                    <StatusBadge status={i.status} label={STATUS_TEXT[i.status]} />
                    {i.description && <div className="mt-1 max-w-56 text-xs text-slate-500">{i.description}</div>}
                  </Td>
                  <Td>
                    <span className="font-mono text-xs">{i.vaNumber ?? "-"}</span>
                    <div className="text-xs text-slate-500">{i.bankRef ?? ""} {i.bankTxnAt ? fmtDateTime(i.bankTxnAt) : ""}</div>
                  </Td>
                  <Td>{i.bankAmount != null ? fmtIdr(i.bankAmount) : "-"}</Td>
                  <Td>{i.systemAmount != null ? fmtIdr(i.systemAmount) : "-"}{i.payment && <div className="text-xs text-slate-500">{i.payment.invoiceNumber} · {i.payment.status}</div>}</Td>
                  <Td>{i.payment ? <Link href={`/admin/bookings/${i.payment.booking.id}`} className="text-brand-700 hover:underline">{i.payment.booking.code}</Link> : "-"}</Td>
                  <Td>
                    {i.status === "MATCHED" ? null : i.resolvedAt ? (
                      <div className="text-xs text-slate-500">Selesai {fmtDateTime(i.resolvedAt)}<div className="text-slate-700 dark:text-slate-300">{i.resolveNote}</div></div>
                    ) : (
                      <ActionForm action={resolveReconItemAction} className="flex min-w-64 flex-col gap-2 space-y-0">
                        <input type="hidden" name="itemId" value={i.id} />
                        <input name="note" required placeholder="Catatan tindak lanjut" className="rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-950" />
                        <div className="flex flex-wrap gap-2">
                          {i.status === "MISSED_CALLBACK" && (
                            <button name="action" value="apply-payment" className="rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-medium text-white">Terapkan sebagai pembayaran</button>
                          )}
                          <button name="action" value="note" className="rounded-lg bg-slate-700 px-2.5 py-1 text-xs font-medium text-white">Tandai selesai</button>
                        </div>
                      </ActionForm>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          </Card>
        )}

        <Card title="Riwayat rekonsiliasi">
          <Table head={["Dibuat", "Periode", "Sumber", "Baris", "Selisih"]} empty="Belum ada rekonsiliasi.">
            {runs.map((r) => (
              <tr key={r.id}>
                <Td><Link href={`?run=${r.id}`} className="text-brand-700 hover:underline">{fmtDateTime(r.createdAt)}</Link></Td>
                <Td>{fmtShortDate(r.periodStart)}{+r.periodStart === +r.periodEnd ? "" : ` s/d ${fmtShortDate(r.periodEnd)}`}</Td>
                <Td>{r.source}{r.fileName ? ` · ${r.fileName}` : ""}</Td>
                <Td>{r.lineCount}</Td>
                <Td>{r.issueCount > 0 ? <StatusBadge status="AMOUNT_MISMATCH" label={`${r.issueCount} selisih`} /> : <StatusBadge status="MATCHED" label="bersih" />}</Td>
              </tr>
            ))}
          </Table>
        </Card>

        <Card title="Log callback bank (30 terakhir)">
          <Table head={["Waktu", "Provider", "VA / invoice", "Nominal", "Signature", "Hasil"]} empty="Belum ada callback.">
            {callbacks.map((c) => (
              <tr key={c.id}>
                <Td>{fmtDateTime(c.createdAt)}<div className="text-xs text-slate-500">{c.ip ?? ""}</div></Td>
                <Td>{c.provider}</Td>
                <Td><span className="font-mono text-xs">{c.vaNumber ?? c.invoiceNumber ?? "-"}</span></Td>
                <Td>{c.amount != null ? fmtIdr(c.amount) : "-"}</Td>
                <Td>{c.signatureValid ? <StatusBadge status="PAID" label="valid" /> : <StatusBadge status="REJECTED" label="tidak valid" />}</Td>
                <Td>HTTP {c.httpStatus} · {c.result}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
