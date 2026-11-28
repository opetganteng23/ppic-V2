import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtRange, fromNow } from "@/lib/time";
import { issueLegalAction } from "../actions";

export const metadata = { title: "Dokumen legal" };

export default async function LegalPage() {
  await requireRole("FINANCE", "ADMIN");
  const [docs, bookings] = await Promise.all([
    prisma.legalDocument.findMany({ include: { booking: { include: { user: { include: { profile: true } } } } }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.booking.findMany({ where: { status: { in: ["CONFIRMED", "COMPLETED", "PAYMENT_VALIDATION", "WAIT_PAYMENT"] }, startAt: { gte: fromNow(-60 * 86_400_000) } }, include: { user: { include: { profile: true } } }, orderBy: { startAt: "asc" }, take: 300 }),
  ]);
  return (
    <>
      <PageHeader title="Dokumen legal" subtitle="PKS (Perjanjian Kerja Sama) dan Berita Acara per booking." />
      <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
        <Card>
          <Table head={["Booking", "Jenis", "Status", "Terbit", "File"]} empty="Belum ada dokumen">
            {docs.map((d) => (
              <tr key={d.id}>
                <Td>{d.booking.code}<div className="text-xs text-slate-500">{d.booking.user.profile?.fullName}</div></Td>
                <Td>{d.type === "PKS" ? "PKS" : "Berita Acara"}</Td>
                <Td><StatusBadge status={d.status === "ISSUED" ? "APPROVED" : "PENDING"} label={d.status.toLowerCase()} /></Td>
                <Td>{fmtDateTime(d.issuedAt)}</Td>
                <Td>{d.storageKey ? <a href={`/api/files/legal/${d.id}`} target="_blank" className="text-brand-700 hover:underline">{d.fileName}</a> : "-"}</Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Terbitkan dokumen">
          <ActionForm action={issueLegalAction} resetOnSuccess>
            <Select name="bookingId" label="Booking" options={bookings.map((b) => ({ value: b.id, label: `${b.code} – ${b.user.profile?.fullName} – ${fmtRange(b.startAt, b.endAt)}` }))} />
            <Select name="type" label="Jenis" options={[{ value: "PKS", label: "PKS" }, { value: "BERITA_ACARA", label: "Berita Acara" }]} />
            <Input type="file" name="file" label="File (PDF bertanda tangan)" accept=".pdf" required />
            <SubmitButton>Terbitkan</SubmitButton>
          </ActionForm>
        </Card>
      </div>
    </>
  );
}
