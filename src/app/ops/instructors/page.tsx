import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Card, PageHeader, Table, Td } from "@/components/ui";
import { addDaysKey, fmtRange, sessionRange, todayWib, wibDateKey, wibToDate } from "@/lib/time";
import { loadInstructorContext, statusesFrom } from "@/lib/instructor-availability";

export const metadata = { title: "Ketersediaan instruktur" };

const SESS = [["MORNING", "Pagi"], ["AFTERNOON", "Siang"]] as const;
const ACTIVE = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"] as const;

function monday(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const dow = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7;
  return addDaysKey(key, -dow);
}

/** Matriks ketersediaan instruktur per sesi (pola kerja, cuti, penugasan) + sesi wet yang belum punya instruktur. */
export default async function InstructorAvailabilityPage({ searchParams }: PageProps<"/ops/instructors">) {
  await requireRole("OPS142", "ADMIN");
  const sp = await searchParams;
  const from = monday(typeof sp.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : todayWib());
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(from, i));
  const start = wibToDate(from, "00:00");
  const end = wibToDate(addDaysKey(from, 7), "00:00");
  const [ctx, assigned, unstaffed] = await Promise.all([
    loadInstructorContext(start, end),
    prisma.instructorBlock.findMany({
      where: { kind: "ASSIGNMENT", releasedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      select: { instructorId: true, startAt: true, endAt: true, acceptedAt: true, booking: { select: { code: true, simulator: { select: { unit: { select: { code: true } } } } } } },
    }),
    prisma.booking.findMany({
      where: { leaseType: "WET", status: { in: [...ACTIVE] }, startAt: { gte: start < new Date() ? new Date() : start, lt: end }, instructorBlocks: { none: { releasedAt: null } } },
      include: { simulator: { include: { unit: true } }, user: { include: { profile: true } }, program: true },
      orderBy: { startAt: "asc" },
    }),
  ]);
  const cell = (insId: string, date: string, s: "MORNING" | "AFTERNOON") => {
    const r = sessionRange(date, s);
    const a = assigned.find((b) => b.instructorId === insId && b.startAt < r.endAt && b.endAt > r.startAt);
    if (a) return { tone: a.acceptedAt ? "bg-brand-600 text-white" : "bg-brand-100 text-brand-900", text: `${a.booking?.simulator.unit.code ?? ""} ${a.booking?.code.slice(-6) ?? ""}`.trim(), title: a.acceptedAt ? "Mengajar (sudah konfirmasi)" : "Ditugaskan, menunggu konfirmasi" };
    const st = statusesFrom(ctx, r).find((x) => x.id === insId);
    if (st?.ok) return { tone: "bg-emerald-50 text-emerald-800 ring-1 ring-inset ring-emerald-200", text: "Bebas", title: "Tersedia" };
    return { tone: "bg-slate-100 text-slate-500", text: st?.reason?.startsWith("Cuti") ? "Cuti" : "–", title: st?.reason ?? "Tidak tersedia" };
  };
  return (
    <>
      <PageHeader
        title="Ketersediaan instruktur"
        subtitle="Berdasarkan pola kerja, cuti, dan penugasan. Tugaskan instruktur dari kalender (klik booking wet)."
        actions={
          <div className="flex gap-1.5 text-sm">
            <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-sm hover:bg-slate-50" href={`?from=${addDaysKey(from, -7)}`}>‹</Link>
            <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-sm hover:bg-slate-50" href="?">Minggu ini</Link>
            <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 shadow-sm hover:bg-slate-50" href={`?from=${addDaysKey(from, 7)}`}>›</Link>
          </div>
        }
      />
      {unstaffed.length > 0 && (
        <div className="mb-6">
          <Alert tone="amber">
            <b>{unstaffed.length} sesi wet minggu ini belum punya instruktur:</b>
            <ul className="mt-1 list-disc pl-5">
              {unstaffed.map((b) => (
                <li key={b.id}><Link className="underline" href={`/ops?unit=${b.simulator.unitId}&date=${wibDateKey(b.startAt)}&open=${b.id}`}>{b.code}</Link> · {fmtRange(b.startAt, b.endAt)} · {b.simulator.unit.code} {b.simulator.deviceType} · {b.program?.name} · {b.user.profile?.fullName ?? b.user.username}</li>
              ))}
            </ul>
          </Alert>
        </div>
      )}
      <Card>
        <div className="-mx-5 overflow-x-auto px-5">
          <Table head={["Instruktur", ...days.map((d) => new Date(d + "T00:00:00Z").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }))]} empty="Belum ada instruktur aktif.">
            {ctx.all.map((i) => (
              <tr key={i.id}>
                <Td className="whitespace-nowrap font-medium">{i.profile?.fullName ?? i.username}<div className="text-xs font-normal text-slate-500">{i.instructorSetting?.categories.length ? i.instructorSetting.categories.map((c) => (c === "BOEING" ? "Boeing" : "Airbus")).join(", ") : "Boeing & Airbus"}</div></Td>
                {days.map((d) => (
                  <Td key={d} className="min-w-[92px]">
                    <div className="space-y-1">
                      {SESS.map(([s, l]) => {
                        const c = cell(i.id, d, s);
                        return <div key={s} title={`${l}: ${c.title}`} className={`truncate rounded-md px-1.5 py-1 text-[11px] font-medium ${c.tone}`}>{l} · {c.text}</div>;
                      })}
                    </div>
                  </Td>
                ))}
              </tr>
            ))}
          </Table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Biru = mengajar (muda: menunggu konfirmasi) · Hijau = bebas · Abu = di luar pola kerja / cuti / batas sesi. Minggu dimulai {wibDateKey(start)}.</p>
      </Card>
    </>
  );
}
