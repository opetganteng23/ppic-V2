import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Badge, Card, DL, PageHeader, Table, Td } from "@/components/ui";
import { COMPANY_STATUS_LABEL, companyDocChecklist, companyExposure } from "@/lib/company";
import { getCompanyDocTypes } from "@/lib/doc-settings";
import { TermsFields } from "@/components/company/terms-fields";
import { InvoiceStatusBadge } from "@/components/company/invoice-view";
import { adminUploadCompanyDocAction, approveCompanyAction, rejectCompanyAction, reviewCompanyDocAction, setCompanyTermsAction } from "../actions";
import { ActionForm, Input, Select, SubmitButton, Textarea } from "@/components/forms";
import { fmtDateTime, fmtIdr, fmtShortDate, todayWib } from "@/lib/time";
import { addContractPriceAction, addQuotaAction, deleteContractPriceAction, saveCompanyAction } from "../../actions";

export const metadata = { title: "Perusahaan" };

export default async function CompanyDetail({ params }: PageProps<"/admin/companies/[id]">) {
  await requireRole("ADMIN");
  const { id } = await params;
  const c = await prisma.company.findUnique({ where: { id }, include: { members: { include: { profile: true } }, contractPrices: { orderBy: { validFrom: "desc" } }, quotas: { orderBy: { periodStart: "desc" } }, documents: { orderBy: { createdAt: "desc" } }, invoices: { orderBy: { issuedAt: "desc" }, take: 12 } } });
  if (!c) notFound();
  const [sims, programs, docTypes, exposure] = await Promise.all([prisma.simulator.findMany({ orderBy: { code: "asc" } }), prisma.trainingProgram.findMany({ orderBy: { code: "asc" } }), getCompanyDocTypes(), companyExposure(id)]);
  const checklist = companyDocChecklist(docTypes, c.kind, c.documents);
  const history = c.documents.filter((d) => d.supersededAt);
  const docsOk = checklist.every((d) => !d.required || d.state === "APPROVED");
  const DOC_TONE = { MISSING: "gray", PENDING: "amber", APPROVED: "green", REJECTED: "red", EXPIRED: "red" } as const;
  const DOC_TXT = { MISSING: "Belum ada", PENDING: "Perlu diperiksa", APPROVED: "Disetujui", REJECTED: "Ditolak", EXPIRED: "Kedaluwarsa" } as const;
  const keyLabel = (k: string) => {
    const [t, code] = k.split(":");
    return t === "dry" ? `Dry ${code} / jam` : `Program ${code} / orang / sesi`;
  };
  return (
    <>
      <PageHeader title={c.name} subtitle={c.submittedAt ? `Diajukan ${fmtDateTime(c.submittedAt)}` : undefined} actions={<Badge tone={({ DRAFT: "gray", PENDING: "amber", APPROVED: "green", REJECTED: "red" } as const)[c.status]}>{COMPANY_STATUS_LABEL[c.status]}</Badge>} />
      {c.status === "REJECTED" && c.reviewNote && <div className="mb-4"><Alert tone="red">Catatan ke perusahaan: {c.reviewNote}</Alert></div>}

      <Card title="Dokumen perusahaan" className="mb-6">
        <Table head={["Dokumen", "Nomor", "Berlaku s/d", "Status", "File", "Periksa"]}>
          {checklist.map((d) => (
            <tr key={d.key}>
              <Td>{d.label}{!d.required && <span className="text-xs text-slate-500"> (opsional)</span>}</Td>
              <Td>{c.documents.find((x) => x.id === d.doc?.id)?.documentNumber ?? "-"}</Td>
              <Td>{fmtShortDate(d.doc?.expiresAt)}</Td>
              <Td><Badge tone={DOC_TONE[d.state]}>{DOC_TXT[d.state]}</Badge>{d.doc?.reviewNote && <div className="mt-1 text-xs text-red-700">{d.doc.reviewNote}</div>}</Td>
              <Td>{d.doc ? <a href={`/api/files/company-document/${d.doc.id}`} target="_blank" className="text-brand-700 hover:underline">Buka</a> : "-"}</Td>
              <Td>
                {d.doc && d.state !== "EXPIRED" && (
                  <div className="flex flex-wrap items-center gap-2">
                    {d.state !== "APPROVED" && (
                      <ActionForm action={reviewCompanyDocAction}>
                        <input type="hidden" name="docId" value={d.doc.id} /><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="decision" value="approve" />
                        <SubmitButton variant="secondary">Setujui</SubmitButton>
                      </ActionForm>
                    )}
                    {d.state !== "REJECTED" && (
                      <ActionForm action={reviewCompanyDocAction} className="flex items-end gap-2">
                        <input type="hidden" name="docId" value={d.doc.id} /><input type="hidden" name="companyId" value={c.id} /><input type="hidden" name="decision" value="reject" />
                        <input name="note" placeholder="Alasan tolak" className="w-32 rounded border border-slate-300 px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900" />
                        <SubmitButton variant="danger">Tolak</SubmitButton>
                      </ActionForm>
                    )}
                  </div>
                )}
              </Td>
            </tr>
          ))}
        </Table>
        {history.length > 0 && <p className="mt-2 text-xs text-slate-500">{history.length} versi dokumen lama tersimpan untuk jejak audit.</p>}
        <details className="mt-4">
          <summary className="cursor-pointer text-sm text-brand-700">Unggah dokumen atas nama perusahaan</summary>
          <ActionForm action={adminUploadCompanyDocAction} resetOnSuccess className="mt-3 grid gap-3 sm:grid-cols-4">
            <input type="hidden" name="companyId" value={c.id} />
            <Select name="type" label="Jenis" options={checklist.map((d) => ({ value: d.key, label: d.label }))} />
            <Input name="documentNumber" label="Nomor" />
            <Input name="expiresAt" type="date" label="Berlaku s/d" />
            <Input name="file" type="file" label="File" accept=".pdf,.png,.jpg,.jpeg" required />
            <div><SubmitButton variant="secondary">Unggah</SubmitButton></div>
          </ActionForm>
        </details>
      </Card>

      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        {c.status !== "APPROVED" ? (
          <Card title="Keputusan verifikasi">
            {!docsOk && <div className="mb-3"><Alert tone="amber">Masih ada dokumen wajib yang belum disetujui. Setujui dokumen dulu, atau isi alasan pengecualian (tercatat di log).</Alert></div>}
            <ActionForm action={approveCompanyAction}>
              <input type="hidden" name="companyId" value={c.id} />
              <TermsFields c={{ ...c, billingMode: c.reviewedAt ? c.billingMode : "INVOICE" }} />
              {!docsOk && <Input name="overrideReason" label="Alasan pengecualian (opsional)" />}
              <SubmitButton>Setujui perusahaan</SubmitButton>
            </ActionForm>
            <ActionForm action={rejectCompanyAction} className="mt-6 border-t border-slate-200 pt-4 dark:border-slate-800">
              <input type="hidden" name="companyId" value={c.id} />
              <Textarea name="note" label="Kembalikan untuk diperbaiki" rows={2} placeholder="Contoh: NIB tidak terbaca, surat PIC belum distempel" />
              <SubmitButton variant="danger">Kembalikan</SubmitButton>
            </ActionForm>
          </Card>
        ) : (
          <Card title="Syarat pembayaran">
            <ActionForm action={setCompanyTermsAction}>
              <input type="hidden" name="companyId" value={c.id} />
              <TermsFields c={c} />
              <SubmitButton variant="secondary">Simpan syarat</SubmitButton>
            </ActionForm>
          </Card>
        )}
        <Card title="Tagihan">
          <DL items={[["Belum diinvoice", fmtIdr(exposure.unbilled)], ["Invoice terbuka", fmtIdr(exposure.invoiced)], ["Total tagihan berjalan", fmtIdr(exposure.total)], ["Batas kredit", c.creditLimit != null ? fmtIdr(c.creditLimit) : "Tanpa batas"]]} />
          <Table head={["Invoice", "Jatuh tempo", "Total", "Status"]} empty="Belum ada invoice">
            {c.invoices.map((i) => (
              <tr key={i.id}>
                <Td><Link href={`/finance/invoices/${i.id}`} className="text-brand-700 hover:underline">{i.number}</Link></Td>
                <Td>{fmtShortDate(i.dueAt)}</Td>
                <Td>{fmtIdr(i.total)}</Td>
                <Td><InvoiceStatusBadge inv={i} /></Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Data perusahaan">
          <ActionForm action={saveCompanyAction}>
            <input type="hidden" name="companyId" value={c.id} />
            <Input name="name" label="Nama" defaultValue={c.name} required />
            <Select name="kind" label="Jenis pelanggan" defaultValue={c.kind} options={[{ value: "AIRLINE", label: "Maskapai" }, { value: "ATO", label: "Sekolah penerbangan / ATO" }, { value: "OTHER", label: "Perusahaan lain" }]} />
            <Input name="npwp" label="NPWP" defaultValue={c.npwp ?? ""} />
            <Input name="billingEmail" type="email" label="Email penagihan" defaultValue={c.billingEmail ?? ""} />
            <Textarea name="address" label="Alamat" defaultValue={c.address ?? ""} />
            <div className="grid gap-2 sm:grid-cols-3">
              <Input name="picName" label="Nama PIC" defaultValue={c.picName ?? ""} />
              <Input name="picTitle" label="Jabatan PIC" defaultValue={c.picTitle ?? ""} />
              <Input name="picPhone" label="HP PIC" defaultValue={c.picPhone ?? ""} />
            </div>
            <SubmitButton>Simpan</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Anggota">
          <ul className="space-y-1 text-sm">
            {c.members.map((m) => (
              <li key={m.id}><Link href={`/admin/users/${m.id}`} className="text-brand-700 hover:underline">{m.profile?.fullName ?? m.username}</Link> {m.companyRole === "MANAGER" && <span className="text-xs text-slate-500">(manajer)</span>}</li>
            ))}
            {c.members.length === 0 && <li className="text-slate-500">Belum ada. Hubungkan dari halaman detail pengguna.</li>}
          </ul>
        </Card>
        <Card title="Harga kontrak">
          <Table head={["Item", "Harga", "Berlaku", ""]}>
            {c.contractPrices.map((p) => (
              <tr key={p.id}>
                <Td>{keyLabel(p.priceKey)}</Td>
                <Td>{fmtIdr(p.amount)}</Td>
                <Td>{fmtShortDate(p.validFrom)} – {p.validTo ? fmtShortDate(p.validTo) : "seterusnya"}</Td>
                <Td><form action={deleteContractPriceAction.bind(null, p.id, c.id)}><button className="text-xs text-red-600 hover:underline">Hapus</button></form></Td>
              </tr>
            ))}
          </Table>
          <ActionForm action={addContractPriceAction} className="mt-4" resetOnSuccess>
            <input type="hidden" name="companyId" value={c.id} />
            <Select name="priceKey" label="Item" options={[...programs.map((p) => ({ value: `program:${p.code}`, label: `Program ${p.code} – ${p.name}` })), ...sims.map((s) => ({ value: `dry:${s.code}`, label: `Dry lease ${s.name}` }))]} />
            <Input name="amount" type="number" min={1} label="Harga kontrak (IDR)" required />
            <div className="grid grid-cols-2 gap-2">
              <Input name="validFrom" type="date" label="Mulai" defaultValue={todayWib()} required />
              <Input name="validTo" type="date" label="Sampai (opsional)" />
            </div>
            <SubmitButton variant="secondary">Tambah harga</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Kuota jam simulator">
          <Table head={["Periode", "Jam", "Catatan"]}>
            {c.quotas.map((q) => (
              <tr key={q.id}><Td>{fmtShortDate(q.periodStart)} – {fmtShortDate(q.periodEnd)}</Td><Td>{q.hours}</Td><Td>{q.note}</Td></tr>
            ))}
          </Table>
          <ActionForm action={addQuotaAction} className="mt-4" resetOnSuccess>
            <input type="hidden" name="companyId" value={c.id} />
            <div className="grid grid-cols-2 gap-2">
              <Input name="periodStart" type="date" label="Mulai" required />
              <Input name="periodEnd" type="date" label="Sampai" required />
            </div>
            <Input name="hours" type="number" min={1} label="Jumlah jam" required />
            <Input name="note" label="Catatan" />
            <SubmitButton variant="secondary">Tambah kuota</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
