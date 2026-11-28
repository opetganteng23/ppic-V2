import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { Card, DL, StatusBadge } from "@/components/ui";
import { Conversation } from "@/components/support-chat";
import { fmtRange } from "@/lib/time";
import { setSupportStatusAction } from "./actions";

export async function SupportThreadView({ base, id, isAdmin }: { base: string; id: string; isAdmin: boolean }) {
  const t = await prisma.supportThread.findUnique({
    where: { id },
    include: {
      user: {
        include: {
          profile: true,
          company: true,
          bookings: { orderBy: { startAt: "desc" }, take: 5, include: { simulator: true, program: true } },
        },
      },
    },
  });
  if (!t) notFound();
  const p = t.user?.profile;
  const name = p?.fullName ?? t.user?.username ?? t.guestName ?? "Tamu";
  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div>
          <Link href={base} className="text-sm text-brand-700 underline">Semua chat</Link>
          <h1 className="mt-1 text-2xl font-semibold">{name}</h1>
        </div>
        <form action={setSupportStatusAction}>
          <input type="hidden" name="threadId" value={t.id} />
          <input type="hidden" name="status" value={t.status === "OPEN" ? "CLOSED" : "OPEN"} />
          <button className="rounded-md border px-3 py-1.5 text-sm">{t.status === "OPEN" ? "Tandai selesai" : "Buka kembali"}</button>
        </form>
      </div>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="flex h-[70vh] flex-col rounded-xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900 lg:col-span-2">
          <Conversation endpoint={`/api/support/threads/${t.id}`} viewer="staff" className="flex-1" />
        </div>
        <div className="space-y-6">
          <Card title={t.user ? "Pengguna" : "Tamu (belum punya akun)"}>
            <DL
              items={[
                ["Nama", name],
                ["Email", t.user?.email ?? t.guestEmail],
                ["Perusahaan", t.user?.company?.name ?? p?.companyName],
                ["Rating", p?.typeRating],
                ["Jam terbang", p?.flightHours != null ? `${p.flightHours} jam` : null],
                ["HP", p?.phone],
                ["No. lisensi", p?.licenseNo],
              ]}
            />
            {t.user && isAdmin && <Link href={`/admin/users/${t.user.id}`} className="mt-3 inline-block text-sm text-brand-700 underline">Buka profil lengkap</Link>}
          </Card>
          {t.user && t.user.bookings.length > 0 && (
            <Card title="Booking terakhir">
              <ul className="space-y-2 text-sm">
                {t.user.bookings.map((b) => (
                  <li key={b.id}>
                    <div className="flex items-center justify-between gap-2">
                      {isAdmin ? <Link href={`/admin/bookings/${b.id}`} className="font-medium text-brand-700 underline">{b.code}</Link> : <span className="font-medium">{b.code}</span>}
                      <StatusBadge status={b.status} />
                    </div>
                    <div className="text-xs text-slate-500">{b.program?.name ?? "Dry lease"} · {b.simulator.name} · {fmtRange(b.startAt, b.endAt)}</div>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
