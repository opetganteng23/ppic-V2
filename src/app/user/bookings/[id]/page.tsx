import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { INVOICE_STATUS_LABEL } from "@/lib/company-invoices";
import { requireRole } from "@/lib/auth";
import { ACTIVE_STATUSES, STATUS_LABEL } from "@/lib/bookings";
import { Alert, Card, DL, PageHeader, StatusBadge } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton, Textarea } from "@/components/forms";
import { addDaysKey, dayDiff, fmtDateTime, fmtIdr, fmtRange, sessionOf, todayWib, wibDateKey, WET_SESSIONS, fmtTime } from "@/lib/time";
import { RULES } from "@/lib/config";
import { env } from "@/lib/env";
import { refundPercent } from "@/lib/refunds";
import { getBusinessSettings, refundPolicyText } from "@/lib/settings";
import { cancelMyBookingAction, payWithDokuAction, rescheduleMyBookingAction, uploadProofAction } from "../../actions";

export const metadata = { title: "Detail booking" };

const PAY_KIND: Record<string, string> = { FULL: "Pelunasan penuh", DEPOSIT: "Uang muka (DP)", BALANCE: "Pelunasan sisa" };

export default async function BookingDetail({ params }: PageProps<"/user/bookings/[id]">) {
  const me = await requireRole("USER");
  const { id } = await params;
  const b = await prisma.booking.findUnique({
    where: { id },
    include: {
      simulator: true,
      program: true,
      payments: { include: { refunds: true }, orderBy: { createdAt: "asc" } },
      company: { select: { name: true } },
      companyInvoice: { select: { id: true, number: true, status: true, dueAt: true } },
      instructorBlocks: { where: { releasedAt: null }, include: { instructor: { include: { profile: true } } } },
      certificate: true,
      legalDocuments: { where: { status: "ISSUED", storageKey: { not: null } } },
      logbookEntries: { include: { grades: true }, orderBy: { createdAt: "desc" } },
      user: { include: { profile: true } },
    },
  });
  if (!b || (b.userId !== me.id && b.createdById !== me.id)) notFound();

  const active = (ACTIVE_STATUSES as readonly string[]).includes(b.status);
  const daysLeft = dayDiff(todayWib(), wibDateKey(b.startAt));
  const selfService = active && daysLeft >= RULES.selfServiceCutoffDays;
  const paidSomething = b.payments.some((p) => p.status === "PAID");
  const currentSession = sessionOf(b.startAt, b.endAt);

  return (
    <>
      <PageHeader title={`Booking ${b.code}`} subtitle={fmtRange(b.startAt, b.endAt)} actions={<StatusBadge status={b.status} label={STATUS_LABEL[b.status]} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          {b.status === "PENDING_REVIEW" && <Alert tone="amber">Admin sedang memeriksa profil & dokumen Anda. Jadwal ditahan sampai {fmtDateTime(b.holdExpiresAt)}.</Alert>}
          {b.status === "WAIT_PAYMENT" && <Alert tone="blue">Selesaikan pembayaran sebelum {fmtDateTime(b.holdExpiresAt)}. Lewat dari itu jadwal otomatis dilepas.</Alert>}
          {b.status === "EXPIRED" && <Alert tone="red">Booking kedaluwarsa karena belum dibayar/diverifikasi tepat waktu. Silakan buat booking baru.</Alert>}
          {b.status === "REJECTED" && <Alert tone="red">Ditolak admin: {b.cancelReason}</Alert>}
          {b.status === "CANCELLED" && <Alert tone="gray">Dibatalkan: {b.cancelReason}</Alert>}

          <Card title="Detail">
            <DL
              items={[
                ["Pemesan", b.user.profile?.fullName ?? b.user.username],
                ["Layanan", b.leaseType === "WET" ? `Wet lease – ${b.program?.name}` : "Dry lease"],
                ["Simulator", `${b.simulator.name} (${b.simulator.deviceType})`],
                ["Jadwal", fmtRange(b.startAt, b.endAt)],
                ["Jumlah orang", `${b.personCount}`],
                ["Nama pilot", b.pilotName],
                ["Instruktur", b.instructorBlocks.map((i) => i.instructor.profile?.fullName ?? i.instructor.username).join(", ") || (b.leaseType === "WET" ? "Akan ditugaskan admin" : "Tanpa instruktur")],
                ["Total biaya", <span key="p">{fmtIdr(b.priceAmount)}{b.discountAmount > 0 && <span className="ml-1 text-xs text-emerald-700">(hemat {fmtIdr(b.discountAmount)} · {b.discountCode})</span>}</span>],
                ["Catatan", b.notes],
              ]}
            />
          </Card>

          <Card title="Pembayaran">
            {b.billedToCompany && b.payments.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-400">
                Ditagihkan ke {b.company?.name ?? "perusahaan"} lewat invoice perusahaan, tidak perlu bayar di depan.
                {b.companyInvoice ? ` Masuk invoice ${b.companyInvoice.number} (${INVOICE_STATUS_LABEL[b.companyInvoice.status]}).` : " Belum diinvoice: terbit setelah sesi berlangsung (otomatis awal bulan), atau lebih awal bila diterbitkan Finance."}
              </p>
            ) : b.payments.length === 0 ? (
              <p className="text-sm text-slate-500">Tagihan akan muncul setelah booking disetujui.</p>
            ) : (
              <div className="space-y-5">
                {b.payments.map((p) => (
                  <div key={p.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-medium">
                          {PAY_KIND[p.kind]} · {fmtIdr(p.amount)}
                        </div>
                        <div className="text-xs text-slate-500">
                          {p.invoiceNumber} · jatuh tempo {fmtDateTime(p.expiresAt)}
                        </div>
                      </div>
                      <div className="flex items-center gap-3">
                        <StatusBadge status={p.status} />
                        <a href={`/api/invoices/${p.id}`} className="text-sm text-brand-700 hover:underline" target="_blank">
                          {p.status === "PAID" ? "Kuitansi PDF" : "Invoice PDF"}
                        </a>
                      </div>
                    </div>
                    {p.status === "REJECTED" && p.rejectNote && <p className="mt-2 text-sm text-red-600">Ditolak: {p.rejectNote}</p>}
                    {p.refunds.map((r) => (
                      <p key={r.id} className="mt-2 text-sm">
                        Refund {r.policyPercent}% ({fmtIdr(r.amount)}): <StatusBadge status={r.status} />
                      </p>
                    ))}
                    {p.status === "UNPAID" && p.expiresAt > new Date() && b.userId === me.id && (
                      <div className="mt-4 grid gap-4 md:grid-cols-2">
                        {env.dokuEnabled && (
                          <ActionForm action={payWithDokuAction}>
                            <input type="hidden" name="paymentId" value={p.id} />
                            <p className="text-sm text-slate-600">Bayar online (VA, QRIS, kartu) via DOKU. Booking terkonfirmasi otomatis.</p>
                            <SubmitButton>Bayar online</SubmitButton>
                          </ActionForm>
                        )}
                        <ActionForm action={uploadProofAction}>
                          <input type="hidden" name="paymentId" value={p.id} />
                          <p className="whitespace-pre-line text-sm text-slate-600">Transfer manual: {env.bankInfo}</p>
                          <Select name="method" label="Metode" options={[{ value: "TRANSFER", label: "Transfer bank" }, { value: "QRIS", label: "QRIS" }]} />
                          <Input type="file" name="file" label="Bukti pembayaran" accept=".pdf,.png,.jpg,.jpeg" required hint="PDF/PNG/JPG, maks 5 MB" />
                          <SubmitButton variant="secondary">Kirim bukti</SubmitButton>
                        </ActionForm>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>

          {b.logbookEntries.length > 0 && (
            <Card title="Hasil sesi">
              {b.logbookEntries.map((l) => (
                <div key={l.id} className="mb-3 text-sm">
                  <div className="font-medium">{l.result ?? "Catatan instruktur"}</div>
                  <p className="whitespace-pre-line text-slate-600">{l.notes}</p>
                  {l.grades.length > 0 && <p className="mt-1 text-xs text-slate-500">Nilai: {l.grades.map((g) => `${g.competency} ${g.score}`).join(" · ")}</p>}
                </div>
              ))}
              {b.certificate && (
                <Link href={`/certificates/${b.certificate.qrValue}`} className="text-sm text-brand-700 underline">
                  Lihat sertifikat
                </Link>
              )}
            </Card>
          )}
          {b.legalDocuments.length > 0 && (
            <Card title="Dokumen legal">
              <ul className="space-y-1 text-sm">
                {b.legalDocuments.map((l) => (
                  <li key={l.id}>
                    <a href={`/api/files/legal/${l.id}`} target="_blank" className="text-brand-700 underline">
                      {l.type === "PKS" ? "Perjanjian Kerja Sama (PKS)" : "Berita Acara"}
                    </a>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>

        <aside className="space-y-6">
          {active && b.userId === me.id && (
            <Card title="Pindah jadwal">
              {selfService ? (
                <ActionForm action={rescheduleMyBookingAction}>
                  <input type="hidden" name="bookingId" value={b.id} />
                  <Input type="date" name="date" label="Tanggal baru" min={addDaysKey(todayWib(), RULES.minLeadDays)} required />
                  {b.leaseType === "WET" ? (
                    <Select name="session" label="Sesi" defaultValue={currentSession ?? "MORNING"} options={Object.entries(WET_SESSIONS).map(([k, v]) => ({ value: k, label: v.label }))} />
                  ) : (
                    <div className="grid grid-cols-2 gap-2">
                      <Input type="time" name="startTime" label="Mulai" defaultValue={fmtTime(b.startAt)} step={1800} />
                      <Input type="time" name="endTime" label="Selesai" defaultValue={fmtTime(b.endAt)} step={1800} />
                    </div>
                  )}
                  <SubmitButton variant="secondary">Pindah jadwal</SubmitButton>
                  <p className="text-xs text-slate-500">Jadwal lama langsung dilepas setelah jadwal baru berhasil dipegang.</p>
                </ActionForm>
              ) : (
                <p className="text-sm text-slate-500">Reschedule mandiri hanya sampai H-{RULES.selfServiceCutoffDays}. Hubungi admin untuk perubahan.</p>
              )}
            </Card>
          )}
          {active && b.userId === me.id && (
            <Card title="Batalkan booking">
              {selfService ? (
                <ActionForm action={cancelMyBookingAction} confirm="Yakin membatalkan booking ini?">
                  <input type="hidden" name="bookingId" value={b.id} />
                  <Textarea name="reason" label="Alasan" required />
                  {paidSomething && <p className="text-sm text-slate-600">Perkiraan refund sesuai kebijakan: {await refundPercent(b.startAt, false)}%.</p>}
                  <SubmitButton variant="danger">Batalkan</SubmitButton>
                </ActionForm>
              ) : (
                <p className="text-sm text-slate-500">Pembatalan mandiri hanya sampai H-{RULES.selfServiceCutoffDays}. Hubungi admin.</p>
              )}
              <p className="mt-3 text-xs text-slate-500">Kebijakan refund: {refundPolicyText(await getBusinessSettings())}</p>
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
