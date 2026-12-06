import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { INVOICE_STATUS_LABEL } from "@/lib/company-invoices";
import { requireRole } from "@/lib/auth";
import { ACTIVE_STATUSES, STATUS_LABEL } from "@/lib/bookings";
import { availableInstructors } from "@/lib/instructors";
import { suggestForBooking } from "@/lib/scheduling-assistant";
import { getBusinessSettings } from "@/lib/settings";
import { checkDocs, DOC_LABEL } from "@/lib/documents";
import { requiredDocs } from "@/lib/doc-settings";
import { Alert, Badge, Card, DL, PageHeader, StatusBadge } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton, Textarea } from "@/components/forms";
import { fmtDateTime, fmtIdr, fmtRange, fmtShortDate, fmtTime, sessionOf, wibDateKey, WET_SESSIONS } from "@/lib/time";
import { applySuggestionAction, approveBookingAction, assignInstructorAction, cancelBookingAdminAction, completeBookingAction, moveBookingAdminAction, rejectBookingAction, unassignInstructorAction } from "../../actions";

export const metadata = { title: "Detail booking" };

export default async function AdminBookingDetail({ params }: PageProps<"/admin/bookings/[id]">) {
  await requireRole("ADMIN");
  const { id } = await params;
  const b = await prisma.booking.findUnique({
    where: { id },
    include: {
      simulator: true,
      program: true,
      company: true,
      user: { include: { profile: { include: { documents: { where: { supersededAt: null } } } } } },
      createdBy: { include: { profile: true } },
      payments: { include: { refunds: true }, orderBy: { createdAt: "asc" } },
      companyInvoice: { select: { id: true, number: true, status: true } },
      instructorBlocks: { where: { releasedAt: null }, include: { instructor: { include: { profile: true } } } },
      reservations: { where: { releasedAt: null } },
    },
  });
  if (!b) notFound();
  const active = (ACTIVE_STATUSES as readonly string[]).includes(b.status);
  const docs = checkDocs(b.user.profile?.documents ?? [], await requiredDocs(b.leaseType, Boolean(b.companyId)), b.startAt);
  const instructors = b.leaseType === "WET" && active ? await availableInstructors(b.startAt, b.endAt, { category: b.simulator.category, excludeBookingId: b.id }) : [];
  const assigned = new Set(b.instructorBlocks.map((i) => i.instructorId));
  // Pindah jadwal tetap di unit & mode yang sama (FFS tidak pernah diganti FTD).
  const sims = await prisma.simulator.findMany({ where: { isActive: true, unitId: b.simulator.unitId, deviceType: b.simulator.deviceType } });
  const settings = await getBusinessSettings();
  // Saran selalu mempertahankan durasi & jenis layanan (dry = unit kosong penuh, durasi sama).
  const assist = active && b.startAt > new Date() ? { suggestions: await suggestForBooking(b.id, { limit: 5 }) } : null;
  const maintenanceHere = b.reservations.length === 0 ? false : await prisma.reservation.count({ where: { unitId: b.simulator.unitId, kind: "MAINTENANCE", releasedAt: null, startAt: { lt: b.endAt }, endAt: { gt: b.startAt } } }) > 0;
  const logs = await prisma.auditLog.findMany({ where: { targetId: { in: [b.id, ...b.payments.map((p) => p.id)] } }, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, take: 30 });

  return (
    <>
      <PageHeader title={`Booking ${b.code}`} subtitle={fmtRange(b.startAt, b.endAt)} actions={<StatusBadge status={b.status} label={STATUS_LABEL[b.status]} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          <Card title="Detail">
            <DL
              items={[
                ["Peserta", <Link key="u" href={`/admin/users/${b.userId}`} className="text-brand-700 hover:underline">{b.user.profile?.fullName ?? b.user.username}</Link>],
                ["Status profil", <StatusBadge key="s" status={b.user.profile?.status ?? "PENDING"} />],
                ["Perusahaan", b.company?.name ?? b.user.profile?.companyName],
                ["Dibuat oleh", b.createdById === b.userId ? "Pengguna sendiri" : (b.createdBy.profile?.fullName ?? b.createdBy.username)],
                ["Layanan", b.leaseType === "WET" ? `Wet lease – ${b.program?.name}` : "Dry lease"],
                ["Simulator", `${b.simulator.name} · kursi ${b.reservations.map((r) => r.seat).join(", ") || "-"}`],
                ["Jumlah orang", b.personCount],
                ["Nama pilot", b.pilotName],
                ["Total", `${fmtIdr(b.priceAmount)}${b.discountAmount ? ` (diskon ${fmtIdr(b.discountAmount)} ${b.discountCode})` : ""}`],
                ["Batas tahan slot", fmtDateTime(b.holdExpiresAt)],
                ["Catatan", b.notes],
                ["Alasan batal/tolak", b.cancelReason],
              ]}
            />
          </Card>

          <Card title="Dokumen wajib">
            {docs.blocking.length === 0 && docs.pending.length === 0 ? (
              <Alert tone="green">Semua dokumen wajib sudah disetujui dan berlaku pada tanggal sesi.</Alert>
            ) : (
              <Alert tone="amber">{[...docs.blocking, ...docs.pending].join(". ")}. <Link href="/admin/verifications" className="underline">Buka antrean verifikasi</Link></Alert>
            )}
            <ul className="mt-3 space-y-1 text-sm">
              {(b.user.profile?.documents ?? []).map((d) => (
                <li key={d.id} className="flex justify-between gap-2">
                  <a href={`/api/files/document/${d.id}`} target="_blank" className="text-brand-700 hover:underline">{DOC_LABEL[d.type]} {d.documentNumber ? `(${d.documentNumber})` : ""}</a>
                  <span className="text-xs">s/d {fmtShortDate(d.expiresAt)} <StatusBadge status={d.status} /></span>
                </li>
              ))}
            </ul>
          </Card>

          <Card title="Pembayaran">
            {b.billedToCompany && (
              <p className="mb-2 text-sm">
                Ditagihkan ke {b.company?.name} (invoice perusahaan).{" "}
                {b.companyInvoice ? <Link href={`/finance/invoices/${b.companyInvoice.id}`} className="text-brand-700 hover:underline">{b.companyInvoice.number} · {INVOICE_STATUS_LABEL[b.companyInvoice.status]}</Link> : <span className="text-slate-500">Belum diinvoice: terbit setelah sesi berlangsung (otomatis awal bulan), atau lebih awal bila diterbitkan Finance.</span>}
              </p>
            )}
            {b.payments.length === 0 && !b.billedToCompany && <p className="text-sm text-slate-500">Belum ada tagihan.</p>}
            <ul className="space-y-2 text-sm">
              {b.payments.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{p.kind} · {fmtIdr(p.amount)} · {p.method} · <a href={`/api/invoices/${p.id}`} target="_blank" className="text-brand-700 hover:underline">{p.invoiceNumber}</a></span>
                  <span className="flex items-center gap-2">
                    {p.proofKey && <a href={`/api/files/payment/${p.id}`} target="_blank" className="text-brand-700 hover:underline">Bukti</a>}
                    <StatusBadge status={p.status} />
                  </span>
                </li>
              ))}
            </ul>
          </Card>

          {assist && (
            <Card title="Asisten jadwal">
              <p className="mb-3 text-sm text-slate-500">
                {maintenanceHere ? "Simulator ini maintenance di jadwal booking. " : ""}Jadwal kosong terdekat di jenis simulator yang sama bila booking perlu dipindah, lengkap dengan instruktur yang bebas.
              </p>
              {assist.suggestions.length === 0 && <p className="text-sm text-slate-500">Tidak ada alternatif dalam 3 minggu ke depan.</p>}
              <ul className="space-y-2">
                {assist.suggestions.map((sg) => (
                  <li key={sg.simulatorId + sg.startAt} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-2 text-sm dark:border-slate-800">
                    <div>
                      <div className="font-medium">{sg.date} · {sg.sessionLabel} · {sg.simulatorName} ({sg.deviceType})</div>
                      <div className="text-xs text-slate-500">{sg.reason}{sg.instructor ? ` · Instruktur: ${sg.instructor.name}` : ""}{sg.session === "CUSTOM" ? "" : ` · ${sg.free} kursi kosong`}</div>
                    </div>
                    <ActionForm action={applySuggestionAction} confirm={`Pindahkan ${b.code} ke ${sg.simulatorName}, ${sg.date} ${sg.sessionLabel}? Peserta akan diberi tahu.`} className="space-y-0">
                      <input type="hidden" name="bookingId" value={b.id} />
                      <input type="hidden" name="simulatorId" value={sg.simulatorId} />
                      <input type="hidden" name="date" value={sg.date} />
                      <input type="hidden" name="session" value={sg.session} />
                      <input type="hidden" name="startAt" value={sg.startAt} />
                      <input type="hidden" name="endAt" value={sg.endAt} />
                      <input type="hidden" name="instructorId" value={sg.instructor?.id ?? ""} />
                      <SubmitButton variant="secondary">Pindahkan ke sini</SubmitButton>
                    </ActionForm>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Riwayat">
            <ul className="space-y-1 text-sm">
              {logs.map((l) => (
                <li key={l.id}><span className="text-slate-500">{fmtDateTime(l.createdAt)}</span> · {l.action} {l.actor ? `oleh ${l.actor.profile?.fullName ?? l.actor.username}` : "(sistem)"} {l.message ? `— ${l.message}` : ""}</li>
              ))}
            </ul>
          </Card>
        </div>

        <aside className="space-y-6">
          {b.status === "PENDING_REVIEW" && (
            <Card title="Verifikasi booking">
              <ActionForm action={approveBookingAction}>
                <input type="hidden" name="bookingId" value={b.id} />
                <SubmitButton className="w-full">Setujui & kirim tagihan</SubmitButton>
              </ActionForm>
              <ActionForm action={rejectBookingAction} className="mt-4">
                <input type="hidden" name="bookingId" value={b.id} />
                <Textarea name="reason" label="Alasan penolakan" />
                <SubmitButton variant="danger" className="w-full">Tolak</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {b.leaseType === "WET" && active && (
            <Card title="Instruktur">
              <ul className="mb-3 space-y-1 text-sm">
                {b.instructorBlocks.map((i) => (
                  <li key={i.id} className="flex justify-between">
                    <span>{i.instructor.profile?.fullName ?? i.instructor.username} {i.acceptedAt ? <Badge tone="green">diterima</Badge> : <Badge tone="amber">menunggu konfirmasi</Badge>}</span>
                    <form action={unassignInstructorAction.bind(null, b.id, i.instructorId)}><button className="text-xs text-red-600 hover:underline">Lepas</button></form>
                  </li>
                ))}
                {b.instructorBlocks.length === 0 && <li className="text-red-600">Belum ada instruktur</li>}
              </ul>
              <ActionForm action={assignInstructorAction}>
                <input type="hidden" name="bookingId" value={b.id} />
                <Select
                  name="instructorId"
                  label="Tugaskan instruktur"
                  options={instructors.filter((i) => !assigned.has(i.id)).map((i) => ({ value: i.id, label: `${i.name}${i.available ? ` (${i.weekLoad} sesi minggu ini)` : ` — ${i.reason}`}` }))}
                />
                <SubmitButton variant="secondary">Tugaskan</SubmitButton>
              </ActionForm>
              <p className="mt-2 text-xs text-slate-500">Sistem otomatis menugaskan instruktur yang tersedia dengan beban paling ringan saat booking disetujui. Admin boleh memilih instruktur di luar hari/sesi kerjanya (tercatat di log), tapi yang cuti atau sudah mengajar di jam itu ditolak sistem.</p>
            </Card>
          )}

          {active && (
            <Card title="Pindah jadwal">
              <ActionForm action={moveBookingAdminAction}>
                <input type="hidden" name="bookingId" value={b.id} />
                <Input type="date" name="date" label="Tanggal" defaultValue={wibDateKey(b.startAt)} required />
                <Select name="session" label="Sesi" defaultValue={sessionOf(b.startAt, b.endAt) ?? "CUSTOM"} options={[...Object.entries(WET_SESSIONS).map(([k, v]) => ({ value: k, label: v.label })), { value: "CUSTOM", label: "Jam khusus (isi di bawah)" }]} />
                <div className="grid grid-cols-2 gap-2">
                  <Input type="time" name="startTime" label="Mulai" defaultValue={fmtTime(b.startAt)} step={1800} />
                  <Input type="time" name="endTime" label="Selesai" defaultValue={fmtTime(b.endAt)} step={1800} />
                </div>
                {sims.length > 1 && <Select name="simulatorId" label="Simulator" defaultValue={b.simulatorId} options={sims.map((s) => ({ value: s.id, label: s.name }))} />}
                <SubmitButton variant="secondary">Pindahkan</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {b.status === "CONFIRMED" && b.endAt <= new Date() && (
            <Card title="Selesaikan sesi">
              <ActionForm action={completeBookingAction}>
                <input type="hidden" name="bookingId" value={b.id} />
                <SubmitButton className="w-full">Tandai selesai</SubmitButton>
              </ActionForm>
            </Card>
          )}

          {active && (
            <Card title="Batalkan">
              <ActionForm action={cancelBookingAdminAction} confirm="Batalkan booking ini? Slot akan dilepas.">
                <input type="hidden" name="bookingId" value={b.id} />
                <Textarea name="reason" label="Alasan" />
                <p className="text-xs text-slate-500">Pembatalan oleh PPI: refund {settings.staffCancelRefundPercent}% untuk pembayaran yang sudah masuk (sesuai Pengaturan).</p>
                <SubmitButton variant="danger" className="w-full">Batalkan booking</SubmitButton>
              </ActionForm>
            </Card>
          )}
        </aside>
      </div>
    </>
  );
}
