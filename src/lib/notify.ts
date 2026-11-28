import "server-only";
import { prisma } from "./prisma";
import { layoutEmail, sendMail } from "./mailer";
import { env } from "./env";

/**
 * Notifikasi in-app + email sekaligus. Kegagalan email tidak menggagalkan aksi utama.
 */
export async function notify(opts: { userId: string; title: string; body: string; kind: string; link?: string; email?: boolean }) {
  await prisma.notification.create({
    data: { userId: opts.userId, title: opts.title, body: opts.body, kind: opts.kind, link: opts.link },
  });
  if (opts.email === false) return;
  const user = await prisma.user.findUnique({ where: { id: opts.userId }, select: { email: true } });
  if (!user) return;
  const { html, text } = layoutEmail({
    title: opts.title,
    lines: opts.body.split("\n"),
    cta: opts.link ? { label: "Buka di aplikasi", url: `${env.appUrl}${opts.link}` } : undefined,
  });
  try {
    await sendMail({ to: user.email, subject: opts.title, html, text });
  } catch (e) {
    console.error("[notify] gagal kirim email", e);
  }
}

/** Kirim ke semua user dengan role tertentu (mis. antrean admin/finance). */
export async function notifyRole(roles: ("ADMIN" | "FINANCE" | "INSTRUCTOR")[], opts: { title: string; body: string; kind: string; link?: string }) {
  const users = await prisma.user.findMany({ where: { role: { in: roles }, isActive: true }, select: { id: true } });
  await Promise.all(users.map((u) => notify({ ...opts, userId: u.id, email: false })));
}
