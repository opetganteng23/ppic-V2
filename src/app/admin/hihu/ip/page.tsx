import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader } from "@/components/ui";
import { isQaBypass } from "@/lib/rate-limit";
import { fmtDateTime } from "@/lib/time";
import { BlockedList } from "@/components/log-gate/blocked";
import { LogGatePanel } from "@/components/log-gate/panel";
import { isSuperAdmin, isUnlocked } from "@/lib/log-gate";
import { pageParams, Pager, ScrollTable } from "@/components/log-gate/table";

export const metadata = { title: "Log IP" };

// Hitungan percobaan yang kuncinya berupa alamat IP. Batas & jendela harus sama dengan pemanggil rateLimit().
const RULES = [
  { prefix: "register:", label: "Daftar", limit: 5, window: 3600 },
  { prefix: "login:ip:", label: "Login", limit: 20, window: 900 },
  { prefix: "pwreset:", label: "Reset password", limit: 5, window: 900 },
  { prefix: "chat:ip:", label: "Chatbot", limit: 30, window: 3600 },
] as const;

export default async function IpLogPage({ searchParams }: PageProps<"/admin/hihu/ip">) {
  const me = await requireRole("ADMIN");
  if (!isSuperAdmin(me)) notFound();
  const open = await isUnlocked(me.id);
  const mask = (ip: string | null) => (open ? ip : "••••••");
  if (!open)
    return (
      <>
        <PageHeader title="Verifikasi berlapis" />
        <LogGatePanel userId={me.id} email={me.email} />
      </>
    );
  const { size, page } = pageParams(await searchParams);
  const [rows, total, events] = await Promise.all([
    prisma.rateLimit.findMany({ where: { OR: RULES.map((r) => ({ key: { startsWith: r.prefix } })) }, orderBy: { windowStart: "desc" }, take: 200 }),
    prisma.auditLog.count({ where: { ip: { not: null } } }),
    prisma.auditLog.findMany({ where: { ip: { not: null } }, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  const now = new Date();
  const attempts = rows.flatMap((row) => {
    const rule = RULES.find((r) => row.key.startsWith(r.prefix))!;
    const ip = row.key.slice(rule.prefix.length);
    // "pwreset:email:..." dan "pwreset:verify:..." berbasis email, bukan IP.
    if (rule.prefix === "pwreset:" && /^(email|verify):/.test(ip)) return [];
    const end = new Date(row.windowStart.getTime() + rule.window * 1000);
    const active = end > now;
    return [{ key: row.key, ip, rule, count: row.count, start: row.windowStart, end, active, blocked: active && row.count > rule.limit, qa: isQaBypass(ip, now) }];
  });

  return (
    <>
      <PageHeader title="Log IP & blokir" subtitle="Percobaan per alamat IP dan aktivitas terbaru." actions={<Link href="/admin/hihu" className="text-sm text-brand-700 hover:underline">Kembali ke log lengkap</Link>} />
      <LogGatePanel userId={me.id} email={me.email} />
      <div className="space-y-6">
        <BlockedList />
        <Card title="Batas percobaan">
          <ScrollTable head={["IP", "Aksi", "Percobaan", "Mulai", "Status"]} empty={attempts.length === 0}>
            {attempts.map((a) => (
              <tr key={`${a.rule.label}-${a.start.getTime()}-${mask(a.ip)}`}>
                <td className="font-mono text-xs">{mask(a.ip)}</td>
                <td>{a.rule.label}</td>
                <td>{a.count} / {a.rule.limit}</td>
                <td className="whitespace-nowrap">{fmtDateTime(a.start)}</td>
                <td>
                  {a.qa ? <Badge tone="blue">Pengecualian QA</Badge> : a.blocked ? <Badge tone="red">Diblokir sampai {fmtDateTime(a.end)}</Badge> : a.active ? <Badge tone="amber">Dalam hitungan</Badge> : <Badge>Sudah lewat</Badge>}
                </td>
              </tr>
            ))}
          </ScrollTable>
        </Card>
        <Card title="Aktivitas terbaru per IP">
          <ScrollTable head={["Waktu", "IP", "Pelaku", "Aksi"]} empty={events.length === 0}>
            {events.map((e) => (
              <tr key={e.id}>
                <td className="whitespace-nowrap">{fmtDateTime(e.createdAt)}</td>
                <td className="font-mono text-xs">{mask(e.ip)}</td>
                <td>{e.actor ? (e.actor.profile?.fullName ?? e.actor.username) : "sistem"}</td>
                <td className="font-mono text-xs">{e.action}</td>
              </tr>
            ))}
          </ScrollTable>
          <Pager base="/admin/hihu/ip" params={{}} page={page} size={size} total={total} />
        </Card>
      </div>
    </>
  );
}
