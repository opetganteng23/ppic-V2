import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { checkDocs, DOC_LABEL, TRAINEE_DOC_TYPES } from "@/lib/documents";
import { getTraineeRules, requiredDocsFor } from "@/lib/doc-settings";
import { dayDiff, fmtShortDate, todayWib, wibDateKey, fmtDateTime } from "@/lib/time";
import { uploadDocumentAction } from "../actions";

export const metadata = { title: "Dokumen" };

export default async function DocumentsPage() {
  const me = await requireRole("USER");
  const profile = await prisma.profile.findUnique({ where: { userId: me.id }, include: { documents: { orderBy: { createdAt: "desc" } } } });
  const current = (profile?.documents ?? []).filter((d) => !d.supersededAt);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { companyId: true } });
  const viaCompany = Boolean(user.companyId);
  const rules = await getTraineeRules();
  const expiry = TRAINEE_DOC_TYPES.filter((t) => rules[t].expiry);
  const reqWet = requiredDocsFor(rules, "WET", viaCompany);
  const reqDry = requiredDocsFor(rules, "DRY", viaCompany);
  const status = (t: (typeof reqWet)[number]) => {
    const c = checkDocs(profile?.documents ?? [], [t], new Date());
    return c.blocking.length ? { tone: "red", text: "Belum ada / ditolak / kedaluwarsa" } : c.pending.length ? { tone: "amber", text: "Menunggu pemeriksaan" } : { tone: "green", text: "OK" };
  };
  const history = (profile?.documents ?? []).filter((d) => d.supersededAt);
  return (
    <>
      <PageHeader title="Dokumen" subtitle={viaCompany ? "Anda terdaftar sebagai peserta dari perusahaan. Daftar wajib di bawah mengikuti ketentuan jalur perusahaan." : "Daftar dokumen wajib mengikuti jenis booking (wet/dry)."} />
      <Card title="Dokumen wajib untuk Anda" className="mb-6">
        <ul className="grid gap-2 text-sm sm:grid-cols-2">
          {reqWet.map((t) => {
            const st = status(t);
            return (
              <li key={t} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 px-3 py-2 dark:border-slate-800">
                <span>{DOC_LABEL[t]} <span className="text-xs text-slate-500">{reqDry.includes(t) ? "(semua booking)" : "(wet lease)"}</span></span>
                <span className={st.tone === "green" ? "text-emerald-700" : st.tone === "amber" ? "text-amber-700" : "text-red-700"}>{st.text}</span>
              </li>
            );
          })}
        </ul>
      </Card>
      {!profile && <Alert tone="amber">Lengkapi profil terlebih dahulu sebelum mengunggah dokumen.</Alert>}
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card title="Dokumen aktif">
          <Table head={["Jenis", "Nomor", "Berlaku sampai", "Status", "File"]} empty="Belum ada dokumen">
            {current.map((d) => {
              const left = d.expiresAt ? dayDiff(todayWib(), wibDateKey(d.expiresAt)) : null;
              return (
                <tr key={d.id}>
                  <Td>{DOC_LABEL[d.type]}</Td>
                  <Td>{d.documentNumber ?? "-"}</Td>
                  <Td>
                    {fmtShortDate(d.expiresAt)}
                    {left !== null && left <= 30 && <div className={left < 0 ? "text-xs text-red-600" : "text-xs text-amber-600"}>{left < 0 ? "Kedaluwarsa" : `${left} hari lagi`}</div>}
                  </Td>
                  <Td>
                    <StatusBadge status={d.status} />
                    {d.reviewNote && <div className="text-xs text-slate-500">{d.reviewNote}</div>}
                  </Td>
                  <Td>
                    <a href={`/api/files/document/${d.id}`} className="text-brand-700 hover:underline" target="_blank">
                      Lihat
                    </a>
                  </Td>
                </tr>
              );
            })}
          </Table>
          {history.length > 0 && <p className="mt-4 text-xs text-slate-500">{history.length} versi lama tersimpan (terakhir diganti {fmtDateTime(history[0].supersededAt)}).</p>}
        </Card>
        <Card title="Unggah / perbarui dokumen">
          <ActionForm action={uploadDocumentAction} resetOnSuccess>
            <Select name="type" label="Jenis dokumen" options={TRAINEE_DOC_TYPES.map((t) => ({ value: t, label: DOC_LABEL[t] + (expiry.includes(t) ? " *" : "") }))} />
            <Input name="documentNumber" label="Nomor dokumen" />
            <div className="grid grid-cols-2 gap-3">
              <Input type="date" name="issuedAt" label="Tanggal terbit" />
              <Input type="date" name="expiresAt" label="Berlaku sampai" hint="* wajib untuk dokumen bertanda bintang" />
            </div>
            <Input type="file" name="file" label="File" accept=".pdf,.png,.jpg,.jpeg" required hint="PDF/PNG/JPG, maks 5 MB" />
            <label className="flex items-start gap-2 text-xs text-slate-600">
              <input type="checkbox" name="dateConfirmed" value="1" className="mt-0.5" />
              <span>Saya menyatakan tanggal terbit/berlaku di atas sama dengan yang tertera pada file dokumen. Admin akan mencocokkannya saat verifikasi; dokumen yang tanggalnya tidak sesuai ditolak.</span>
            </label>
            <SubmitButton>Unggah</SubmitButton>
          </ActionForm>
          <p className="mt-3 text-xs text-slate-500">Mengunggah dokumen jenis yang sama akan menggantikan versi sebelumnya dan perlu diverifikasi ulang. Anda akan diingatkan 30, 14, 7, dan 1 hari sebelum dokumen kedaluwarsa.</p>
        </Card>
      </div>
    </>
  );
}
