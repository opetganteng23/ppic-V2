import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, DL, PageHeader, StatusBadge } from "@/components/ui";
import { ActionForm, Input, SubmitButton, Textarea } from "@/components/forms";
import { STATUS_LABEL } from "@/lib/bookings";
import { COMPETENCIES, SCORE_LABEL } from "@/lib/competency";
import { fmtDateTime, fmtRange } from "@/lib/time";
import { issueCertificateAction, saveLogbookAction } from "../../actions";
import { ActualHoursForm } from "@/components/ops/actual-hours-form";
import { getOpsSettings } from "@/lib/settings";

export const metadata = { title: "Sesi" };

export default async function SessionDetail({ params }: PageProps<"/instructor/sessions/[id]">) {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const { id } = await params;
  const b = await prisma.booking.findUnique({
    where: { id },
    include: { simulator: true, program: true, user: { include: { profile: true } }, logbookEntries: { include: { grades: true, instructor: { include: { profile: true } } }, orderBy: { createdAt: "desc" } }, certificate: true, instructorBlocks: { where: { releasedAt: null } } },
  });
  if (!b) notFound();
  if (me.role !== "ADMIN" && !b.instructorBlocks.some((i) => i.instructorId === me.id)) notFound();
  const ended = b.endAt <= new Date();
  return (
    <>
      <PageHeader title={`${b.program?.name ?? "Dry lease"} — ${b.pilotName ?? b.user.profile?.fullName}`} subtitle={fmtRange(b.startAt, b.endAt)} actions={<StatusBadge status={b.status} label={STATUS_LABEL[b.status]} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card title="Peserta">
            <DL items={[["Nama", b.user.profile?.fullName], ["Pilot", b.pilotName], ["No. lisensi", b.user.profile?.licenseNo], ["Jam terbang", b.user.profile?.flightHours], ["Simulator", b.simulator.name], ["Booking", b.code]]} />
          </Card>
          {["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED", "COMPLETED"].includes(b.status) && (
            <Card title="Jam aktual di simulator">
              <p className="mb-3 text-xs text-slate-500">Isi jam mulai/selesai sebenarnya di perangkat. Bisa diubah kapan saja; setiap perubahan tercatat. Bila selisih dengan jadwal besar, pilih alasannya. Rekap jam & flight hours peserta memakai jam aktual.</p>
              <ActualHoursForm target={{ type: "booking", id: b.id }} startAt={b.startAt.toISOString()} endAt={b.endAt.toISOString()} actualStartAt={b.actualStartAt?.toISOString() ?? null} actualEndAt={b.actualEndAt?.toISOString() ?? null} actualReason={b.actualReason} actualNote={b.actualNote} thresholdMin={(await getOpsSettings()).actualReasonThresholdMin} />
            </Card>
          )}
          <Card title="Logbook & penilaian">
            <ActionForm action={saveLogbookAction} resetOnSuccess>
              <input type="hidden" name="bookingId" value={b.id} />
              <Textarea name="notes" label="Catatan sesi (manuver, kejadian, saran)" rows={4} />
              <Input name="result" label="Hasil" placeholder="Satisfactory / Unsatisfactory / Perlu sesi tambahan" />
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-slate-500"><th className="py-1">Kompetensi</th><th>Nilai</th><th>Komentar</th></tr></thead>
                  <tbody>
                    {COMPETENCIES.map((c) => (
                      <tr key={c.code}>
                        <td className="py-1 pr-2">{c.code} · {c.label}</td>
                        <td className="pr-2">
                          <select name={`score_${c.code}`} className="rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" defaultValue="">
                            <option value="">—</option>
                            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{SCORE_LABEL[n]}</option>)}
                          </select>
                        </td>
                        <td><input name={`comment_${c.code}`} className="w-full rounded border border-slate-300 px-2 py-1 dark:border-slate-700 dark:bg-slate-950" /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {ended && b.status === "CONFIRMED" && (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="complete" value="1" defaultChecked /> Tandai sesi selesai</label>
              )}
              <SubmitButton>Simpan logbook</SubmitButton>
            </ActionForm>
          </Card>
          {b.logbookEntries.map((l) => (
            <Card key={l.id} title={`${fmtDateTime(l.createdAt)} · ${l.instructor.profile?.fullName ?? l.instructor.username}`}>
              <p className="whitespace-pre-line text-sm">{l.notes}</p>
              {l.result && <p className="mt-2 text-sm font-medium">Hasil: {l.result}</p>}
              {l.grades.length > 0 && <p className="mt-2 text-xs text-slate-500">{l.grades.map((g) => `${g.competency}: ${g.score}${g.comment ? ` (${g.comment})` : ""}`).join(" · ")}</p>}
            </Card>
          ))}
        </div>
        <Card title="Sertifikat">
          {b.certificate && <p className="mb-3 text-sm">Sudah terbit. <a href={`/certificates/${b.certificate.qrValue}`} target="_blank" className="text-brand-700 underline">Lihat / cetak</a></p>}
          {b.status === "COMPLETED" ? (
            <ActionForm action={issueCertificateAction}>
              <input type="hidden" name="bookingId" value={b.id} />
              <Input name="participant" label="Nama di sertifikat" defaultValue={b.pilotName ?? b.user.profile?.fullName ?? ""} />
              <Input name="result" label="Hasil" defaultValue="Satisfactory" />
              <SubmitButton>{b.certificate ? "Perbarui sertifikat" : "Terbitkan sertifikat"}</SubmitButton>
            </ActionForm>
          ) : (
            <p className="text-sm text-slate-500">Sertifikat bisa diterbitkan setelah sesi ditandai selesai.</p>
          )}
        </Card>
      </div>
    </>
  );
}
