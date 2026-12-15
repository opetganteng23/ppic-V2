import { requireRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { getBusinessSettings, getOpsSettings, refundPolicyText } from "@/lib/settings";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime } from "@/lib/time";
import { saveAircraftLogoAction, saveBusinessSettingsAction, saveOpsSettingsAction, saveCompanyDocTypesAction, saveTraineeDocRulesAction } from "../actions";
import { getAircraftLogos } from "@/lib/aircraft-logos";
import { AircraftLogo } from "@/components/aircraft-logo";
import { getCompanyDocTypes, getTraineeRules } from "@/lib/doc-settings";
import { DOC_LABEL, TRAINEE_DOC_TYPES } from "@/lib/documents";

const LEVELS = [{ value: "NONE", label: "Tidak wajib" }, { value: "WET", label: "Wajib untuk wet (training)" }, { value: "ALL", label: "Wajib semua booking" }];
const sel = "rounded border border-slate-300 bg-white px-2 py-1 text-xs dark:border-slate-700 dark:bg-slate-900";

export const metadata = { title: "Pengaturan" };

export default async function SettingsPage() {
  await requireRole("ADMIN");
  const [s, rules, companyDocs, logos, ops] = await Promise.all([getBusinessSettings(), getTraineeRules(), getCompanyDocTypes(), getAircraftLogos(), getOpsSettings()]);
  const docRows = [...companyDocs, ...Array.from({ length: 3 }, () => null)];
  const history = await prisma.auditLog.findMany({ where: { action: "SETTINGS_UPDATED" }, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, take: 20 });
  return (
    <>
      <PageHeader title="Pengaturan" subtitle="Kebijakan refund, pajak, dan dokumen wajib. Harga simulator & program diatur di menu Simulator dan Harga." />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Kebijakan refund & PPN">
          <ActionForm action={saveBusinessSettingsAction}>
            <p className="text-sm font-medium">Refund pembatalan oleh pengguna</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input name="refundFullDays" type="number" min={0} label="Batal ≥ (hari sebelum sesi)" defaultValue={s.refundFullDays} />
              <Input name="refundFullPercent" type="number" min={0} max={100} label="→ refund (%)" defaultValue={s.refundFullPercent} />
              <Input name="refundPartialDays" type="number" min={0} label="Batal ≥ (hari sebelum sesi)" defaultValue={s.refundPartialDays} />
              <Input name="refundPartialPercent" type="number" min={0} max={100} label="→ refund (%)" defaultValue={s.refundPartialPercent} />
              <Input name="refundLatePercent" type="number" min={0} max={100} label="Lebih mepet dari itu → refund (%)" defaultValue={s.refundLatePercent} />
              <Input name="staffCancelRefundPercent" type="number" min={0} max={100} label="Dibatalkan PPI Curug → refund (%)" defaultValue={s.staffCancelRefundPercent} />
            </div>
            <p className="text-sm font-medium">Pajak</p>
            <div className="grid gap-3 sm:grid-cols-2">
              <Input name="ppnPercent" type="number" min={0} max={100} label="PPN (%)" defaultValue={s.ppnPercent} hint="0 = tanpa PPN" />
              <Select name="pricesIncludeTax" label="Harga di katalog" defaultValue={s.pricesIncludeTax ? "1" : "0"} options={[{ value: "1", label: "Sudah termasuk PPN" }, { value: "0", label: "Belum termasuk (PPN ditambahkan)" }]} />
            </div>
            <p className="text-xs text-slate-500">Perubahan berlaku untuk booking/pembatalan berikutnya. Invoice lama tetap memakai PPN saat booking dibuat.</p>
            <SubmitButton>Simpan pengaturan</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Yang berlaku sekarang">
          <p className="text-sm">{refundPolicyText(s)} Dibatalkan PPI Curug: {s.staffCancelRefundPercent}%.</p>
          <p className="mt-2 text-sm">PPN {s.ppnPercent}% ({s.pricesIncludeTax ? "sudah termasuk dalam harga" : "ditambahkan di atas harga"}).</p>
        </Card>
      </div>
      <Card title="Log aktual penggunaan alat (petugas 142)" className="mt-6">
        <p className="mb-3 text-sm text-slate-600">Petugas 142 mencatat jam mulai/selesai aktual tiap sesi tanpa persetujuan admin; semua perubahan masuk jejak audit. Bila selisih dengan jam booking (mulai, selesai, atau durasi) lebih dari ambang ini, alasan wajib diisi. Tagihan tidak berubah.</p>
        <ActionForm action={saveOpsSettingsAction} className="flex flex-wrap items-end gap-3">
          <Input name="actualReasonThresholdMin" type="number" min={0} max={240} label="Ambang alasan wajib (menit)" defaultValue={ops.actualReasonThresholdMin} hint="Default 15. 0 = setiap selisih wajib beralasan." />
          <SubmitButton>Simpan ambang</SubmitButton>
        </ActionForm>
      </Card>
      <Card title="Logo pabrikan pesawat" className="mt-6">
        <p className="mb-4 text-sm text-slate-600">Tampil di halaman depan, katalog, dan pilihan simulator. Unggah file logo resmi (PNG berlatar transparan paling bagus). Selama belum diunggah, nama pabrikan tampil sebagai teks.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          {(["BOEING", "AIRBUS"] as const).map((cat) => (
            <div key={cat} className="rounded-xl border border-slate-200 p-4">
              <div className="mb-3 grid h-20 place-items-center rounded-lg bg-slate-50"><AircraftLogo category={cat} logos={logos} className="h-12" /></div>
              <ActionForm action={saveAircraftLogoAction} resetOnSuccess className="space-y-3">
                <input type="hidden" name="category" value={cat} />
                <Input type="file" name="file" label={`Logo ${cat === "BOEING" ? "Boeing" : "Airbus"}`} accept=".png,.jpg,.jpeg" />
                <div className="flex gap-2">
                  <SubmitButton variant="secondary">Unggah</SubmitButton>
                  {logos[cat] && <button name="remove" value="1" className="rounded-xl px-3 text-sm text-red-600 hover:bg-red-50">Hapus</button>}
                </div>
              </ActionForm>
            </div>
          ))}
        </div>
      </Card>
      <Card title="Dokumen wajib peserta" className="mt-6">
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Dicek saat booking dibuat dan saat admin menyetujui. &quot;Lewat perusahaan&quot; berlaku untuk peserta yang dibooking atas nama perusahaan. KTP dan paspor saling menggantikan.</p>
        <ActionForm action={saveTraineeDocRulesAction}>
          <Table head={["Dokumen", "Perorangan", "Lewat perusahaan", "Bermasa berlaku"]}>
            {TRAINEE_DOC_TYPES.map((t) => (
              <tr key={t}>
                <Td>{DOC_LABEL[t]}</Td>
                <Td><select name={`${t}.personal`} defaultValue={rules[t].personal} className={sel}>{LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></Td>
                <Td><select name={`${t}.company`} defaultValue={rules[t].company} className={sel}>{LEVELS.map((l) => <option key={l.value} value={l.value}>{l.label}</option>)}</select></Td>
                <Td><input type="checkbox" name={`${t}.expiry`} defaultChecked={rules[t].expiry} aria-label={`${DOC_LABEL[t]} bermasa berlaku`} /></Td>
              </tr>
            ))}
          </Table>
          <SubmitButton>Simpan aturan dokumen peserta</SubmitButton>
        </ActionForm>
      </Card>
      <Card title="Dokumen pendaftaran perusahaan" className="mt-6">
        <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Diunggah sekali oleh PIC perusahaan, lalu diverifikasi admin sebelum perusahaan boleh ditagih lewat invoice. Isi baris kosong untuk menambah jenis dokumen.</p>
        <ActionForm action={saveCompanyDocTypesAction}>
          <input type="hidden" name="rows" value={docRows.length} />
          <Table head={["Nama dokumen", "Berlaku untuk", "Wajib", "Bermasa berlaku", "Hapus"]}>
            {docRows.map((d, i) => (
              <tr key={d?.key ?? `new${i}`}>
                <Td>
                  {d && <input type="hidden" name={`r${i}.key`} value={d.key} />}
                  <input name={`r${i}.label`} defaultValue={d?.label ?? ""} placeholder={d ? "" : "Dokumen baru…"} className={`${sel} w-full min-w-56`} />
                </Td>
                <Td>
                  <select name={`r${i}.appliesTo`} defaultValue={d?.appliesTo ?? "ALL"} className={sel}>
                    <option value="ALL">Semua perusahaan</option><option value="AIRLINE">Maskapai</option><option value="ATO">Sekolah / ATO</option><option value="OTHER">Perusahaan lain</option>
                  </select>
                </Td>
                <Td><input type="checkbox" name={`r${i}.required`} defaultChecked={d?.required ?? true} aria-label="Wajib" /></Td>
                <Td><input type="checkbox" name={`r${i}.expiry`} defaultChecked={d?.expiry ?? false} aria-label="Bermasa berlaku" /></Td>
                <Td>{d && <input type="checkbox" name={`r${i}.remove`} aria-label="Hapus" />}</Td>
              </tr>
            ))}
          </Table>
          <SubmitButton>Simpan daftar dokumen perusahaan</SubmitButton>
        </ActionForm>
      </Card>
      <Card title="Riwayat perubahan" className="mt-6">
        <Table head={["Waktu", "Oleh", "Perubahan"]}>
          {history.map((h) => {
            const changed = ((h.metadata as { changed?: Record<string, { dari: unknown; ke: unknown }> } | null)?.changed) ?? {};
            return (
              <tr key={h.id}>
                <Td className="whitespace-nowrap">{fmtDateTime(h.createdAt)}</Td>
                <Td>{h.actor?.profile?.fullName ?? h.actor?.username ?? "-"}</Td>
                <Td className="text-xs">{Object.entries(changed).map(([k, v]) => `${k}: ${String(v.dari)} → ${String(v.ke)}`).join("; ") || "tanpa perubahan"}</Td>
              </tr>
            );
          })}
        </Table>
      </Card>
    </>
  );
}
