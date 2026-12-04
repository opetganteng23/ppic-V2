import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime, fmtRange, fromNow } from "@/lib/time";
import { issueLegalAction } from "../actions";

import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";

export const metadata = { title: "Dokumen legal" };

export default async function LegalPage({ searchParams }: PageProps<"/finance/legal">) {
  await requireRole("FINANCE", "ADMIN");
  const { str, size, page } = pageParams(await searchParams);
  const q = str("q");
  const type = oneOf(str("type"), ["PKS", "BERITA_ACARA"] as const);
  const status = oneOf(str("status"), ["DRAFT", "ISSUED"] as const);
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const dibuat = dateRange(from, to);
  const where = {
    ...(type ? { type } : {}),
    ...(status ? { status } : {}),
    ...(dibuat ? { createdAt: dibuat } : {}),
    ...(q ? { booking: { OR: [{ code: { contains: q, mode: "insensitive" as const } }, { user: { profile: { fullName: { contains: q, mode: "insensitive" as const } } } }] } } : {}),
  };
  const total = await prisma.legalDocument.count({ where });
  const [docs, bookings] = await Promise.all([
    prisma.legalDocument.findMany({ include: { booking: { include: { user: { include: { profile: true } } } } }, orderBy: { createdAt: "desc" }, where, skip: (page - 1) * size, take: size }),
    prisma.booking.findMany({ where: { status: { in: ["CONFIRMED", "COMPLETED", "PAYMENT_VALIDATION", "WAIT_PAYMENT"] }, startAt: { gte: fromNow(-60 * 86_400_000) } }, include: { user: { include: { profile: true } } }, orderBy: { startAt: "asc" }, take: 300 }),
  ]);
  return (
    <>
      <PageHeader title="Dokumen legal" subtitle="PKS (Perjanjian Kerja Sama) dan Berita Acara per booking." />
      <div className="space-y-4">
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">+ Terbitkan dokumen</summary>
          <div className="mt-3 max-w-2xl">
            <Card title="Terbitkan dokumen">
          <ActionForm action={issueLegalAction} resetOnSuccess>
            <Select name="bookingId" label="Booking" options={bookings.map((b) => ({ value: b.id, label: `${b.code} – ${b.user.profile?.fullName} – ${fmtRange(b.startAt, b.endAt)}` }))} />
            <Select name="type" label="Jenis" options={[{ value: "PKS", label: "PKS" }, { value: "BERITA_ACARA", label: "Berita Acara" }]} />
            <Input type="file" name="file" label="File (PDF bertanda tangan)" accept=".pdf" required />
            <SubmitButton>Terbitkan</SubmitButton>
          </ActionForm>
        
            </Card>
          </div>
        </details>
        <Card className="min-w-0">
          <FilterBar
            base="/finance/legal"
            size={size}
            fields={[
              { type: "search", name: "q", label: "Cari kode booking / nama", value: q },
              { type: "select", name: "type", label: "Jenis", value: type ?? "", all: "Semua", options: [["PKS", "PKS"], ["BERITA_ACARA", "Berita Acara"]] },
              { type: "select", name: "status", label: "Status", value: status ?? "", all: "Semua", options: [["DRAFT", "Draft"], ["ISSUED", "Terbit"]] },
              { type: "date", name: "from", label: "Dibuat dari", value: from },
              { type: "date", name: "to", label: "sampai", value: to },
            ]}
          />
          <ScrollTable head={["Booking", "Jenis", "Status", "Terbit", "File"]} empty={docs.length === 0}>
            {docs.map((d) => (
              <tr key={d.id}>
                <Td>{d.booking.code}<div className="text-xs text-slate-500">{d.booking.user.profile?.fullName}</div></Td>
                <Td>{d.type === "PKS" ? "PKS" : "Berita Acara"}</Td>
                <Td><StatusBadge status={d.status === "ISSUED" ? "APPROVED" : "PENDING"} label={d.status.toLowerCase()} /></Td>
                <Td>{fmtDateTime(d.issuedAt)}</Td>
                <Td>{d.storageKey ? <a href={`/api/files/legal/${d.id}`} target="_blank" className="text-brand-700 hover:underline">{d.fileName}</a> : "-"}</Td>
              </tr>
            ))}
          </ScrollTable>
          <Pager base="/finance/legal" params={{ q, type: type ?? "", status: status ?? "", from, to }} page={page} size={size} total={total} />
        </Card>

      </div>
    </>
  );
}
