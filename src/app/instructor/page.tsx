import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Badge, Card, Stat, StatusBadge, Table, Td, WelcomeBanner, BannerLink } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { STATUS_LABEL } from "@/lib/bookings";
import { actualHours, fmtRange, fmtShortDate, fmtTime } from "@/lib/time";
import { weekBounds, wib } from "@/lib/instructor-availability";
import { acceptAssignmentAction, declineAssignmentAction } from "./actions";

export const metadata = { title: "Beranda instruktur" };

const ACTIVE = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"] as const;

export default async function InstructorHome() {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const now = new Date();
  const week = weekBounds(now);
  const w = wib(now);
  const monthStart = new Date(Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), 1) - 7 * 3600_000);
  const include = { booking: { include: { simulator: true, program: true, user: { include: { profile: true } } } } } as const;
  const [upcoming, pending, needLog, monthBlocks, pattern] = await Promise.all([
    prisma.instructorBlock.findMany({ where: { instructorId: me.id, releasedAt: null, endAt: { gte: now } }, include, orderBy: { startAt: "asc" }, take: 20 }),
    prisma.instructorBlock.findMany({ where: { instructorId: me.id, kind: "ASSIGNMENT", releasedAt: null, acceptedAt: null, endAt: { gte: now }, booking: { status: { in: [...ACTIVE] } } }, include, orderBy: { startAt: "asc" } }),
    prisma.instructorBlock.findMany({
      where: { instructorId: me.id, kind: "ASSIGNMENT", releasedAt: null, endAt: { lt: now }, booking: { status: { in: ["CONFIRMED", "COMPLETED"] }, logbookEntries: { none: { instructorId: me.id } } } },
      include,
      orderBy: { startAt: "desc" },
      take: 20,
    }),
    prisma.instructorBlock.findMany({ where: { instructorId: me.id, kind: "ASSIGNMENT", releasedAt: null, startAt: { gte: monthStart, lt: now }, booking: { status: { in: ["CONFIRMED", "COMPLETED"] } } }, select: { startAt: true, endAt: true, booking: { select: { startAt: true, endAt: true, actualStartAt: true, actualEndAt: true } } } }),
    prisma.instructorSetting.findUnique({ where: { userId: me.id } }),
  ]);
  const teaching = upcoming.filter((b) => b.kind === "ASSIGNMENT" && b.booking && (ACTIVE as readonly string[]).includes(b.booking.status));
  const thisWeek = teaching.filter((b) => b.startAt < week.end).length;
  const next = teaching[0];
  const monthHours = monthBlocks.reduce((s, b) => s + actualHours(b.booking ?? b), 0);
  const who = (b: (typeof upcoming)[number]) => b.booking?.pilotName ?? b.booking?.user.profile?.fullName ?? "-";

  return (
    <>
      <WelcomeBanner title={`Halo, Capt. ${me.fullName.split(" ")[0]}`} subtitle="Ringkasan jadwal mengajar Anda." actions={<BannerLink href="/instructor/calendar">Kalender minggu ini</BannerLink>} />
      {!pattern && me.role === "INSTRUCTOR" && (
        <div className="mb-4"><Alert tone="amber">Pola kerja belum diatur, jadi Anda dianggap siap di semua hari & sesi. <Link href="/instructor/availability" className="font-medium underline">Atur sekarang</Link>.</Alert></div>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Sesi minggu ini" value={thisWeek} hint={pattern?.maxSessionsPerWeek ? `batas ${pattern.maxSessionsPerWeek}` : undefined} />
        <Stat label="Sesi berikutnya" value={next ? `${fmtShortDate(next.startAt)} ${fmtTime(next.startAt)}` : "-"} hint={next?.booking?.simulator.name} />
        <Stat label="Menunggu konfirmasi" value={pending.length} />
        <Stat label="Jam mengajar bulan ini" value={`${Math.round(monthHours * 10) / 10} jam`} hint={<Link href="/instructor/hours" className="underline">rekap</Link>} />
      </div>

      {pending.length > 0 && (
        <Card title="Penugasan baru, mohon konfirmasi" className="mb-6">
          <div className="divide-y divide-slate-100 dark:divide-slate-800">
            {pending.map((b) => (
              <div key={b.id} className="grid gap-3 py-3 md:grid-cols-[1fr_auto]">
                <div>
                  <div className="font-medium">{fmtRange(b.startAt, b.endAt)}</div>
                  <div className="text-sm text-slate-500">{b.booking?.code} · {b.booking?.program?.name ?? "Dry"} · {b.booking?.simulator.name} · {who(b)}</div>
                </div>
                <div className="flex flex-wrap items-start gap-2">
                  <form action={acceptAssignmentAction.bind(null, b.id)}><SubmitButton>Terima</SubmitButton></form>
                  <details className="text-sm">
                    <summary className="cursor-pointer rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700">Tolak</summary>
                    <ActionForm action={declineAssignmentAction} className="mt-2 w-72">
                      <input type="hidden" name="blockId" value={b.id} />
                      <Input name="reason" label="Alasan" required minLength={3} />
                      <SubmitButton variant="danger">Tolak penugasan</SubmitButton>
                    </ActionForm>
                  </details>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {needLog.length > 0 && (
        <Card title="Logbook belum diisi" className="mb-6">
          <ul className="space-y-1 text-sm">
            {needLog.map((b) => (
              <li key={b.id}><Link href={`/instructor/sessions/${b.bookingId}`} className="text-brand-700 hover:underline">{b.booking?.code}</Link> · {fmtRange(b.startAt, b.endAt)} · {who(b)}</li>
            ))}
          </ul>
        </Card>
      )}

      <Card title="Jadwal mendatang">
        <Table head={["Waktu", "Jenis", "Peserta", "Program / simulator", "Status"]} empty="Tidak ada jadwal mendatang">
          {upcoming.map((b) => (
            <tr key={b.id}>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td>{b.kind === "ASSIGNMENT" ? <>Mengajar {b.acceptedAt ? <Badge tone="green">diterima</Badge> : <Badge tone="amber">belum dikonfirmasi</Badge>}</> : `Tidak tersedia${b.note ? ` (${b.note})` : ""}`}</Td>
              <Td>{b.booking ? <Link href={`/instructor/sessions/${b.booking.id}`} className="text-brand-700 hover:underline">{who(b)}</Link> : "-"}</Td>
              <Td>{b.booking ? `${b.booking.program?.name ?? "Dry"} · ${b.booking.simulator.name}` : "-"}</Td>
              <Td>{b.booking && <StatusBadge status={b.booking.status} label={STATUS_LABEL[b.booking.status]} />}</Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
