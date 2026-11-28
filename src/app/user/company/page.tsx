import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Badge, Card, DL, PageHeader, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton, Textarea } from "@/components/forms";
import { COMPANY_STATUS_LABEL, companyDocChecklist, companyExposure } from "@/lib/company";
import { getCompanyDocTypes } from "@/lib/doc-settings";
import { INVOICE_STATUS_LABEL, isOverdue } from "@/lib/company-invoices";
import { COMPANY_KIND_LABEL } from "@/lib/reports-shared";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtIdr, fmtRange, fmtShortDate } from "@/lib/time";
import { saveCompanyProfileAction, submitCompanyAction, uploadCompanyDocAction } from "./actions";

export const metadata = { title: "Perusahaan" };

const DOC_STATE = { MISSING: ["red", "Belum diunggah"], PENDING: ["amber", "Menunggu pemeriksaan"], APPROVED: ["green", "Disetujui"], REJECTED: ["red", "Ditolak"], EXPIRED: ["red", "Kedaluwarsa"] } as const;
const STATUS_TONE = { DRAFT: "gray", PENDING: "amber", APPROVED: "green", REJECTED: "red" } as const;

export default async function CompanyPage() {
  const me = await requireRole("USER");
  const u = await prisma.user.findUniqueOrThrow({
    where: { id: me.id },
    include: { company: { include: { members: { include: { profile: true } }, quotas: { orderBy: { periodStart: "desc" } }, contractPrices: true, documents: { orderBy: { createdAt: "desc" } }, invoices: { orderBy: { issuedAt: "desc" }, take: 24 } } } },
  });
  if (!u.company) {
    return (
      <>
        <PageHeader title="Perusahaan" />
        <Card>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Akun Anda belum terhubung ke perusahaan. Jika perusahaan Anda sudah terdaftar, minta PIC perusahaan atau admin PPI Curug menghubungkan akun Anda. Untuk mendaftarkan perusahaan baru, buat akun baru dengan jenis pendaftaran &quot;Perusahaan / maskapai&quot;.
          </p>
        </Card>
      </>
    );
  }
  const c = u.company;
  const isManager = u.companyRole === "MANAGER";
  const [types, bookings, exposure] = await Promise.all([
    getCompanyDocTypes(),
    prisma.booking.findMany({ where: { companyId: c.id }, include: { user: { include: { profile: true } }, program: true }, orderBy: { startAt: "desc" }, take: 50 }),
    companyExposure(c.id),
  ]);
  const checklist = companyDocChecklist(types, c.kind, c.documents);
  const quota = c.quotas.find((q) => q.periodStart <= new Date() && q.periodEnd >= new Date());
  const usedHours = quota
    ? bookings.filter((b) => ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED", "COMPLETED"].includes(b.status) && b.startAt >= quota.periodStart && b.startAt <= quota.periodEnd).reduce((h, b) => h + (b.endAt.getTime() - b.startAt.getTime()) / 3_600_000, 0)
    : 0;
  const editable = isManager && c.status !== "PENDING";
  const legalLocked = c.status === "APPROVED";

  return (
    <>
      <PageHeader title={c.name} subtitle={`${COMPANY_KIND_LABEL[c.kind]} · ${isManager ? "Anda PIC/manajer perusahaan" : "Anggota perusahaan"}`} actions={<Badge tone={STATUS_TONE[c.status]}>{COMPANY_STATUS_LABEL[c.status]}</Badge>} />

      {c.status === "REJECTED" && c.reviewNote && <div className="mb-4"><Alert tone="red">Perlu perbaikan: {c.reviewNote}</Alert></div>}
      {isManager && (c.status === "DRAFT" || c.status === "REJECTED") && (
        <div className="mb-4"><Alert tone="amber">Lengkapi data dan dokumen perusahaan, lalu klik &quot;Ajukan verifikasi&quot;. Selama belum terverifikasi, booking perusahaan dibayar di depan seperti booking perorangan.</Alert></div>
      )}
      {c.status === "PENDING" && <div className="mb-4"><Alert tone="blue">Dokumen sedang diperiksa admin. Anda akan mendapat notifikasi setelah selesai.</Alert></div>}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Syarat pembayaran">
          <DL
            items={[
              ["Cara bayar", c.billingMode === "INVOICE" && c.status === "APPROVED" ? `Ditagih belakangan (invoice ${c.billingCycle === "MONTHLY" ? "bulanan" : "per booking"})` : c.depositPercent ? `Bayar di depan: DP ${c.depositPercent}%, pelunasan H-7` : "Bayar di depan per booking"],
              ["Termin", c.billingMode === "INVOICE" ? `${c.paymentTermDays} hari sejak invoice terbit` : "-"],
              ["Batas kredit", c.billingMode === "INVOICE" ? (c.creditLimit != null ? fmtIdr(c.creditLimit) : "Tanpa batas") : "-"],
              ["Tagihan berjalan", c.billingMode === "INVOICE" ? `${fmtIdr(exposure.total)} (belum diinvoice ${fmtIdr(exposure.unbilled)}, invoice terbuka ${fmtIdr(exposure.invoiced)})` : "-"],
              ["Kuota periode berjalan", quota ? `${usedHours.toFixed(1)} / ${quota.hours} jam (${fmtShortDate(quota.periodStart)} – ${fmtShortDate(quota.periodEnd)})` : "Tidak dibatasi"],
              ["Harga kontrak", c.contractPrices.length ? c.contractPrices.map((p) => `${p.priceKey.split(":")[1]}: ${fmtIdr(p.amount)}`).join(", ") : "Harga umum"],
            ]}
          />
        </Card>
        <Card title="Data perusahaan & PIC">
          {editable ? (
            <ActionForm action={saveCompanyProfileAction}>
              <div className="grid gap-3 sm:grid-cols-2">
                <Input name="name" label="Nama perusahaan" defaultValue={c.name} disabled={legalLocked} />
                <Select name="kind" label="Jenis" defaultValue={c.kind} disabled={legalLocked} options={Object.entries(COMPANY_KIND_LABEL).map(([value, label]) => ({ value, label }))} />
                <Input name="npwp" label="NPWP perusahaan" defaultValue={c.npwp ?? ""} disabled={legalLocked} />
                <Input name="billingEmail" type="email" label="Email penagihan" defaultValue={c.billingEmail ?? ""} />
                <Input name="picName" label="Nama PIC" defaultValue={c.picName ?? ""} />
                <Input name="picTitle" label="Jabatan PIC" defaultValue={c.picTitle ?? ""} />
                <Input name="picPhone" label="HP PIC" defaultValue={c.picPhone ?? ""} />
              </div>
              <Textarea name="address" label="Alamat (untuk invoice)" defaultValue={c.address ?? ""} rows={2} />
              {legalLocked && <p className="text-xs text-slate-500">Nama, jenis, dan NPWP sudah terverifikasi. Hubungi admin untuk mengubahnya.</p>}
              <SubmitButton variant="secondary">Simpan</SubmitButton>
            </ActionForm>
          ) : (
            <DL items={[["NPWP", c.npwp], ["Alamat", c.address], ["Email penagihan", c.billingEmail], ["PIC", [c.picName, c.picTitle, c.picPhone].filter(Boolean).join(" · ")]]} />
          )}
        </Card>
      </div>

      {isManager && (
        <Card title="Dokumen perusahaan" className="mt-6">
          <Table head={["Dokumen", "Status", "Berlaku s/d", "File"]}>
            {checklist.map((d) => (
              <tr key={d.key}>
                <Td>{d.label}{!d.required && <span className="text-xs text-slate-500"> (opsional)</span>}</Td>
                <Td><Badge tone={DOC_STATE[d.state][0]}>{DOC_STATE[d.state][1]}</Badge>{d.doc?.reviewNote && <div className="mt-1 text-xs text-red-700">{d.doc.reviewNote}</div>}</Td>
                <Td>{fmtShortDate(d.doc?.expiresAt)}</Td>
                <Td>{d.doc ? <a href={`/api/files/company-document/${d.doc.id}`} target="_blank" className="text-brand-700 hover:underline">Lihat</a> : "-"}</Td>
              </tr>
            ))}
          </Table>
          {editable && (
            <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_auto]">
              <ActionForm action={uploadCompanyDocAction} resetOnSuccess className="grid gap-3 sm:grid-cols-2">
                <Select name="type" label="Jenis dokumen" options={checklist.map((d) => ({ value: d.key, label: `${d.label}${d.expiry ? " *" : ""}` }))} />
                <Input name="documentNumber" label="Nomor dokumen" />
                <Input type="date" name="expiresAt" label="Berlaku sampai" hint="* wajib untuk dokumen bertanda bintang" />
                <Input type="file" name="file" label="File (PDF/PNG/JPG, maks 5 MB)" accept=".pdf,.png,.jpg,.jpeg" required />
                <div className="sm:col-span-2"><SubmitButton>Unggah dokumen</SubmitButton></div>
              </ActionForm>
              {(c.status === "DRAFT" || c.status === "REJECTED") && (
                <ActionForm action={submitCompanyAction} className="self-end">
                  <SubmitButton>Ajukan verifikasi</SubmitButton>
                </ActionForm>
              )}
            </div>
          )}
        </Card>
      )}

      {isManager && c.invoices.length > 0 && (
        <Card title="Invoice perusahaan" className="mt-6">
          <Table head={["Nomor", "Periode", "Jatuh tempo", "Total", "Status"]}>
            {c.invoices.map((i) => (
              <tr key={i.id}>
                <Td><Link href={`/user/company/invoices/${i.id}`} className="text-brand-700 hover:underline">{i.number}</Link></Td>
                <Td>{fmtShortDate(i.periodStart)} – {fmtShortDate(i.periodEnd)}</Td>
                <Td>{fmtShortDate(i.dueAt)}</Td>
                <Td>{fmtIdr(i.total)}</Td>
                <Td>{isOverdue(i) ? <Badge tone="red">Lewat jatuh tempo</Badge> : <Badge tone={i.status === "PAID" ? "green" : i.status === "VOID" ? "gray" : "amber"}>{INVOICE_STATUS_LABEL[i.status]}</Badge>}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      )}

      {isManager && (
        <div className="mt-6 grid gap-6 lg:grid-cols-[1fr_2fr]">
          <Card title="Anggota / peserta">
            <ul className="text-sm">
              {c.members.map((m) => (
                <li key={m.id} className="py-1">{m.profile?.fullName ?? m.username} <span className="text-xs text-slate-500">{m.companyRole === "MANAGER" ? "(PIC)" : ""}</span></li>
              ))}
            </ul>
            <p className="mt-3 text-xs text-slate-500">Peserta mendaftar akun perorangan, lalu admin menghubungkannya ke perusahaan. Dokumen peserta (surat penugasan, ID karyawan, lisensi, medical, dll) diunggah di akun masing-masing.</p>
          </Card>
          <Card title="Booking perusahaan">
            <Table head={["Kode", "Peserta", "Layanan", "Jadwal", "Status", "Tagihan"]}>
              {bookings.map((b) => (
                <tr key={b.id}>
                  <Td>{b.code}</Td>
                  <Td>{b.user.profile?.fullName}</Td>
                  <Td>{b.leaseType === "WET" ? b.program?.name : "Dry"}</Td>
                  <Td>{fmtRange(b.startAt, b.endAt)}</Td>
                  <Td>{STATUS_LABEL[b.status]}</Td>
                  <Td>{b.billedToCompany ? (b.companyInvoiceId ? "Sudah diinvoice" : "Belum diinvoice") : "Bayar di depan"}</Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
      )}
    </>
  );
}
