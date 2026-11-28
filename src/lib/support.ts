import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { prisma } from "./prisma";
import { notify, notifyRole } from "./notify";
import { layoutEmail, sendMail } from "./mailer";
import { env } from "./env";

/** Role yang melayani chat operator. */
export const SUPPORT_ROLES = ["ADMIN", "FINANCE"] as const;
export const MAX_BODY = 2000;

export class SupportError extends Error {}

const hashToken = (t: string) => createHash("sha256").update(t).digest("hex");

export type ChatItem = { id: string; fromStaff: boolean; author: string; body: string; createdAt: string };

function toItems(msgs: { id: string; fromStaff: boolean; body: string; createdAt: Date; author: { profile: { fullName: string } | null; username: string } | null }[], guestName?: string | null): ChatItem[] {
  return msgs.map((m) => ({
    id: m.id,
    fromStaff: m.fromStaff,
    author: m.fromStaff ? `Operator${m.author ? ` (${m.author.profile?.fullName ?? m.author.username})` : ""}` : (m.author?.profile?.fullName ?? guestName ?? "Anda"),
    body: m.body,
    createdAt: m.createdAt.toISOString(),
  }));
}

const msgInclude = { author: { select: { username: true, profile: { select: { fullName: true } } } } } as const;

export async function threadMessages(threadId: string, take = 200) {
  const t = await prisma.supportThread.findUniqueOrThrow({
    where: { id: threadId },
    include: { messages: { orderBy: { createdAt: "asc" }, take, include: msgInclude } },
  });
  return { thread: t, items: toItems(t.messages, t.guestName) };
}

/** Thread milik user login (satu thread per user, dibuka ulang bila ditutup). */
export async function userThread(userId: string) {
  return prisma.supportThread.findFirst({ where: { userId }, orderBy: { createdAt: "desc" } });
}

export async function guestThread(token: string) {
  if (!/^[A-Za-z0-9_-]{20,80}$/.test(token)) return null;
  return prisma.supportThread.findUnique({ where: { guestTokenHash: hashToken(token) } });
}

function cleanBody(body: string) {
  const b = body.trim();
  if (!b) throw new SupportError("Pesan kosong");
  if (b.length > MAX_BODY) throw new SupportError(`Pesan maksimal ${MAX_BODY} karakter`);
  return b;
}

async function alertStaff(threadId: string, who: string, body: string, wasWaiting: boolean) {
  // Hanya beri notifikasi saat percakapan baru "menunggu balasan", supaya staf tidak dibanjiri.
  if (wasWaiting) return;
  const msg = { kind: "support", title: `Chat baru dari ${who}`, body: body.slice(0, 140) };
  await Promise.all([
    notifyRole(["ADMIN"], { ...msg, link: `/admin/chat/${threadId}` }),
    notifyRole(["FINANCE"], { ...msg, link: `/finance/chat/${threadId}` }),
  ]);
}

/** Ada pesan pengguna yang belum dibalas staf? */
async function awaitingStaff(threadId: string) {
  const last = await prisma.supportMessage.findFirst({ where: { threadId }, orderBy: { createdAt: "desc" }, select: { fromStaff: true } });
  return Boolean(last && !last.fromStaff);
}

export async function postUserMessage(user: { id: string; fullName: string }, body: string) {
  const text = cleanBody(body);
  let t = await userThread(user.id);
  const waiting = t ? await awaitingStaff(t.id) : false;
  const now = new Date();
  if (!t) t = await prisma.supportThread.create({ data: { userId: user.id, lastMessageAt: now, userReadAt: now } });
  await prisma.$transaction([
    prisma.supportMessage.create({ data: { threadId: t.id, authorId: user.id, body: text } }),
    prisma.supportThread.update({ where: { id: t.id }, data: { status: "OPEN", lastMessageAt: now, userReadAt: now } }),
  ]);
  await alertStaff(t.id, user.fullName, text, waiting);
  return t.id;
}

export async function startGuestThread(input: { name: string; email: string; body: string }) {
  const text = cleanBody(input.body);
  const token = randomBytes(24).toString("base64url");
  const now = new Date();
  const t = await prisma.supportThread.create({
    data: {
      guestName: input.name.trim().slice(0, 100),
      guestEmail: input.email.trim().toLowerCase().slice(0, 200),
      guestTokenHash: hashToken(token),
      lastMessageAt: now,
      userReadAt: now,
      messages: { create: { body: text } },
    },
  });
  await alertStaff(t.id, `${t.guestName} (tamu)`, text, false);
  return { token, threadId: t.id };
}

export async function postGuestMessage(token: string, body: string) {
  const t = await guestThread(token);
  if (!t) throw new SupportError("Percakapan tidak ditemukan");
  const text = cleanBody(body);
  const waiting = await awaitingStaff(t.id);
  const now = new Date();
  await prisma.$transaction([
    prisma.supportMessage.create({ data: { threadId: t.id, body: text } }),
    prisma.supportThread.update({ where: { id: t.id }, data: { status: "OPEN", lastMessageAt: now, userReadAt: now } }),
  ]);
  await alertStaff(t.id, `${t.guestName} (tamu)`, text, waiting);
  return t.id;
}

export async function postStaffReply(staff: { id: string; fullName: string }, threadId: string, body: string) {
  const text = cleanBody(body);
  const now = new Date();
  const t = await prisma.supportThread.update({
    where: { id: threadId },
    data: { lastMessageAt: now, staffReadAt: now, messages: { create: { authorId: staff.id, fromStaff: true, body: text } } },
  });
  if (t.userId) {
    await notify({ userId: t.userId, kind: "support", title: "Balasan dari operator PPI Curug", body: text.slice(0, 500), link: "/user/chat" });
  } else if (t.guestEmail) {
    // Tamu tidak punya akun: balasan juga dikirim via email (tanpa token akses).
    const { html, text: plain } = layoutEmail({
      title: "Balasan dari operator PPI Curug",
      lines: [...text.split("\n"), "", "Buka website dan klik tombol chat untuk melanjutkan percakapan dari browser yang sama, atau daftar akun untuk riwayat chat lengkap."],
      cta: { label: "Buka website", url: env.appUrl },
    });
    try {
      await sendMail({ to: t.guestEmail, subject: "Balasan dari operator PPI Curug", html, text: plain });
    } catch (e) {
      console.error("[support] gagal kirim email tamu", e);
    }
  }
}

export async function setThreadStatus(threadId: string, status: "OPEN" | "CLOSED") {
  await prisma.supportThread.update({ where: { id: threadId }, data: { status } });
}

export async function markStaffRead(threadId: string) {
  await prisma.supportThread.update({ where: { id: threadId }, data: { staffReadAt: new Date() } });
}
export async function markUserRead(threadId: string) {
  await prisma.supportThread.update({ where: { id: threadId }, data: { userReadAt: new Date() } });
}

/** Jumlah thread dengan pesan pengguna yang belum dibaca staf (badge sidebar). */
export async function staffUnreadCount() {
  const rows = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT COUNT(*)::bigint AS n FROM "SupportThread"
    WHERE "status" = 'OPEN' AND ("staffReadAt" IS NULL OR "staffReadAt" < "lastMessageAt")`;
  return Number(rows[0]?.n ?? 0);
}

/** Data kartu untuk dashboard chat staf. */
export async function staffThreadCards(filter: { status?: "OPEN" | "CLOSED"; q?: string }) {
  const q = filter.q?.trim();
  const threads = await prisma.supportThread.findMany({
    where: {
      ...(filter.status ? { status: filter.status } : {}),
      ...(q
        ? {
            OR: [
              { guestName: { contains: q, mode: "insensitive" } },
              { guestEmail: { contains: q, mode: "insensitive" } },
              { user: { email: { contains: q, mode: "insensitive" } } },
              { user: { profile: { fullName: { contains: q, mode: "insensitive" } } } },
            ],
          }
        : {}),
    },
    orderBy: { lastMessageAt: "desc" },
    take: 100,
    include: {
      user: { include: { profile: true, company: true } },
      messages: { orderBy: { createdAt: "desc" }, take: 1 },
    },
  });
  const userIds = threads.map((t) => t.userId).filter((x): x is string => Boolean(x));
  const hours = userIds.length
    ? await prisma.$queryRaw<{ userId: string; h: number }[]>`
        SELECT "userId", COALESCE(SUM(EXTRACT(EPOCH FROM ("endAt" - "startAt")) / 3600), 0)::float AS h
        FROM "Booking" WHERE "status" = 'COMPLETED' AND "userId" = ANY(${userIds}) GROUP BY "userId"`
    : [];
  const simHours = new Map(hours.map((r) => [r.userId, Math.round(r.h)]));
  return threads.map((t) => {
    const p = t.user?.profile;
    const last = t.messages[0];
    return {
      id: t.id,
      guest: !t.userId,
      role: t.user?.role ?? null,
      name: p?.fullName ?? t.user?.username ?? t.guestName ?? "Tamu",
      email: t.user?.email ?? t.guestEmail ?? "-",
      company: t.user?.company?.name ?? p?.companyName ?? null,
      rating: p?.typeRating ?? null,
      flightHours: p?.flightHours ?? null,
      simHours: t.userId ? (simHours.get(t.userId) ?? 0) : null,
      status: t.status,
      lastMessageAt: t.lastMessageAt,
      lastPreview: last ? `${last.fromStaff ? "Anda: " : ""}${last.body.slice(0, 120)}` : "",
      unread: t.status === "OPEN" && (!t.staffReadAt || t.staffReadAt < t.lastMessageAt) && Boolean(last && !last.fromStaff),
    };
  });
}
