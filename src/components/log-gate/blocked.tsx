import { prisma } from "@/lib/prisma";
import { ActionForm, SubmitButton } from "@/components/forms";
import { Card } from "@/components/ui";
import { fmtDateTime } from "@/lib/time";
import { unblockAction } from "./actions";
import { ScrollTable } from "./table";

// Batas & jendela (detik) harus sama dengan pemanggil rateLimit(). Urutan penting: awalan yang lebih spesifik dulu.
const RULES: [prefix: string, label: string, limit: number, window: number][] = [
  ["login:id:", "Login (akun)", 8, 900],
  ["login:ip:", "Login (IP)", 20, 900],
  ["register:", "Daftar (IP)", 5, 3600],
  ["otp:send:", "Kirim OTP", 3, 900],
  ["otp:verify:", "Cek OTP", 10, 900],
  ["pwreset:email:", "Reset password (email)", 3, 900],
  ["pwreset:verify:", "Kode reset password", 10, 900],
  ["pwreset:", "Reset password (IP)", 5, 900],
  ["chpw:", "Ganti password", 5, 900],
  ["chat:ip:", "Chatbot (IP)", 30, 3600],
  ["chat:s:", "Chatbot (sesi)", 40, 86400],
];

export async function BlockedList() {
  const now = new Date();
  const rows = await prisma.rateLimit.findMany({ where: { windowStart: { gt: new Date(now.getTime() - 86_400_000) } }, orderBy: { windowStart: "desc" } });
  const blocked = rows.flatMap((r) => {
    const rule = RULES.find(([p]) => r.key.startsWith(p));
    if (!rule) return [];
    const [prefix, label, limit, window] = rule;
    const until = new Date(r.windowStart.getTime() + window * 1000);
    return r.count > limit && until > now ? [{ key: r.key, who: r.key.slice(prefix.length), label, count: r.count, limit, until }] : [];
  });
  // Blokir akun/sesi memakai id pengguna; tampilkan namanya bila dikenal.
  const users = await prisma.user.findMany({ where: { id: { in: blocked.map((b) => b.who) } }, select: { id: true, username: true } });
  const name = new Map(users.map((u) => [u.id, u.username]));

  return (
    <Card title={`Sedang diblokir (${blocked.length})`}>
      <ScrollTable head={["Akun / IP", "Jenis", "Percobaan", "Terbuka sendiri", "Aksi"]} empty={blocked.length === 0}>
        {blocked.map((b) => (
          <tr key={b.key}>
            <td className="font-mono text-xs">{name.get(b.who) ?? b.who}</td>
            <td>{b.label}</td>
            <td>{b.count} / {b.limit}</td>
            <td className="whitespace-nowrap">{fmtDateTime(b.until)}</td>
            <td>
              <ActionForm action={unblockAction} confirm={`Buka blokir ${b.label} untuk ${name.get(b.who) ?? b.who}?`}>
                <input type="hidden" name="key" value={b.key} />
                <SubmitButton variant="secondary" className="px-3 py-1.5 text-xs">Buka blokir</SubmitButton>
              </ActionForm>
            </td>
          </tr>
        ))}
      </ScrollTable>
    </Card>
  );
}
