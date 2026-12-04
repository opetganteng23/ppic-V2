import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Table, Td } from "@/components/ui";
import { isQaBypass } from "@/lib/rate-limit";
import { fmtDateTime } from "@/lib/time";

export const metadata = { title: "Log IP" };

// Hitungan percobaan yang kuncinya berupa alamat IP. Batas & jendela harus sama dengan pemanggil rateLimit().
const RULES = [
  { prefix: "register:", label: "Daftar", limit: 5, window: 3600 },
  { prefix: "login:ip:", label: "Login", limit: 20, window: 900 },
  { prefix: "pwreset:", label: "Reset password", limit: 5, window: 900 },
  { prefix: "chat:ip:", label: "Chatbot", limit: 30, window: 3600 },
] as const;

export default async function IpLogPage() {
  await requireRole("ADMIN");
  const [rows, events] = await Promise.all([
    prisma.rateLimit.findMany({ where: { OR: RULES.map((r) => ({ key: { startsWith: r.prefix } })) }, orderBy: { windowStart: "desc" }, take: 200 }),
    prisma.auditLog.findMany({ where: { ip: { not: null } }, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, take: 200 }),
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
      <PageHeader title="Log IP" subtitle="Percobaan per alamat IP dan aktivitas terbaru." actions={<Link href="/admin/logs" className="text-sm text-brand-700 hover:underline">Kembali ke Audit log</Link>} />
      <div className="space-y-6">
        <Card title="Batas percobaan">
          <Table head={["IP", "Aksi", "Percobaan", "Mulai", "Status"]} empty="Belum ada percobaan">
            {attempts.map((a) => (
              <tr key={a.key}>
                <Td className="font-mono text-xs">{a.ip}</Td>
                <Td>{a.rule.label}</Td>
                <Td>{a.count} / {a.rule.limit}</Td>
                <Td className="whitespace-nowrap">{fmtDateTime(a.start)}</Td>
                <Td>
                  {a.qa ? <Badge tone="blue">Pengecualian QA</Badge> : a.blocked ? <Badge tone="red">Diblokir sampai {fmtDateTime(a.end)}</Badge> : a.active ? <Badge tone="amber">Dalam hitungan</Badge> : <Badge>Sudah lewat</Badge>}
                </Td>
              </tr>
            ))}
          </Table>
        </Card>
        <Card title="Aktivitas terbaru per IP">
          <Table head={["Waktu", "IP", "Pelaku", "Aksi"]} empty="Belum ada aktivitas">
            {events.map((e) => (
              <tr key={e.id}>
                <Td className="whitespace-nowrap">{fmtDateTime(e.createdAt)}</Td>
                <Td className="font-mono text-xs">{e.ip}</Td>
                <Td>{e.actor ? (e.actor.profile?.fullName ?? e.actor.username) : "sistem"}</Td>
                <Td className="font-mono text-xs">{e.action}</Td>
              </tr>
            ))}
          </Table>
        </Card>
      </div>
    </>
  );
}
