import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge } from "@/components/ui";
import { ActionForm, Input } from "@/components/forms";
import { DOC_LABEL } from "@/lib/documents";
import { fmtDateTime, fmtShortDate } from "@/lib/time";
import { reviewDocumentAction, reviewProfileAction } from "../actions";

export const metadata = { title: "Verifikasi" };

function Decision({ name, id }: { name: string; id: string }) {
  return (
    <div className="flex flex-wrap items-end gap-2">
      <input type="hidden" name={name} value={id} />
      <div className="min-w-48 flex-1"><Input name="note" label="Catatan (wajib jika ditolak)" /></div>
      <button name="decision" value="APPROVED" className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white hover:bg-emerald-700">Setujui</button>
      <button name="decision" value="REJECTED" className="rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white hover:bg-red-700">Tolak</button>
    </div>
  );
}

export default async function VerificationsPage() {
  await requireRole("ADMIN");
  const [docs, profiles] = await Promise.all([
    prisma.document.findMany({ where: { status: "PENDING", supersededAt: null }, include: { profile: true }, orderBy: { createdAt: "asc" } }),
    prisma.profile.findMany({ where: { status: "PENDING", user: { role: "USER" } }, include: { user: true, documents: { where: { supersededAt: null } } }, orderBy: { createdAt: "asc" } }),
  ]);
  return (
    <>
      <PageHeader title="Verifikasi" subtitle="Periksa isi dokumen (nama, nomor, masa berlaku) — bukan hanya keberadaannya." />
      <div className="space-y-6">
        <Card title={`Dokumen menunggu (${docs.length})`}>
          {docs.length === 0 && <p className="text-sm text-slate-500">Tidak ada antrean.</p>}
          <div className="space-y-4">
            {docs.map((d) => (
              <div key={d.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="mb-3 flex flex-wrap justify-between gap-2 text-sm">
                  <div>
                    <div className="font-medium">{DOC_LABEL[d.type]} — <Link href={`/admin/users/${d.profile.userId}`} className="text-brand-700 hover:underline">{d.profile.fullName}</Link></div>
                    <div className="text-slate-500">No. {d.documentNumber ?? "-"} · berlaku s/d <b>{fmtShortDate(d.expiresAt)}</b> (cocokkan dengan file) · diunggah {fmtDateTime(d.createdAt)}</div>
                  </div>
                  <a href={`/api/files/document/${d.id}`} target="_blank" className="text-brand-700 hover:underline">Buka file ({d.fileName})</a>
                </div>
                <ActionForm action={reviewDocumentAction} className="space-y-2">
                  {d.expiresAt !== undefined && <Input type="date" name="expiresAt" label="Koreksi tanggal kedaluwarsa (bila beda dengan dokumen)" defaultValue={d.expiresAt ? d.expiresAt.toISOString().slice(0, 10) : ""} />}
                  <Decision name="documentId" id={d.id} />
                </ActionForm>
              </div>
            ))}
          </div>
        </Card>
        <Card title={`Profil menunggu (${profiles.length})`}>
          {profiles.length === 0 && <p className="text-sm text-slate-500">Tidak ada antrean.</p>}
          <div className="space-y-4">
            {profiles.map((p) => (
              <div key={p.id} className="rounded-lg border border-slate-200 p-4 dark:border-slate-800">
                <div className="mb-3 text-sm">
                  <div className="font-medium"><Link href={`/admin/users/${p.userId}`} className="text-brand-700 hover:underline">{p.fullName}</Link> · {p.user.email}</div>
                  <div className="text-slate-500">{p.registrationType === "COMPANY" ? `Perusahaan: ${p.companyName}` : "Perorangan"} · NIK {p.ktpNumber ?? "-"} · Lisensi {p.licenseNo ?? "-"} · {p.flightHours ?? 0} jam terbang</div>
                  <div className="mt-1 flex flex-wrap gap-2">{p.documents.map((d) => <span key={d.id}>{DOC_LABEL[d.type]} <StatusBadge status={d.status} /></span>)}</div>
                </div>
                <ActionForm action={reviewProfileAction}>
                  <Decision name="profileId" id={p.id} />
                </ActionForm>
              </div>
            ))}
          </div>
        </Card>
      </div>
    </>
  );
}
