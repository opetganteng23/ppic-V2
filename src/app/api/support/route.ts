import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { guestThread, markUserRead, postGuestMessage, postUserMessage, startGuestThread, SupportError, threadMessages, userThread, MAX_BODY } from "@/lib/support";

const ipOf = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

/** Riwayat chat operator untuk user login (cookie) atau tamu (token di header). */
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  const rl = await rateLimit(`support:get:${me?.id ?? ipOf(req)}`, 240, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak permintaan" }, { status: 429 });
  if (me && (me.role === "USER" || me.role === "INSTRUCTOR")) {
    const t = await userThread(me.id);
    if (!t) return NextResponse.json({ ok: true, mode: "user", name: me.fullName, items: [] });
    const { items } = await threadMessages(t.id);
    await markUserRead(t.id);
    return NextResponse.json({ ok: true, mode: "user", name: me.fullName, items, status: t.status });
  }
  if (me) return NextResponse.json({ ok: true, mode: "staff", items: [] });
  const token = req.headers.get("x-chat-token") ?? "";
  const t = token ? await guestThread(token) : null;
  if (!t) return NextResponse.json({ ok: true, mode: "guest", items: [] });
  const { items } = await threadMessages(t.id);
  await markUserRead(t.id);
  return NextResponse.json({ ok: true, mode: "guest", name: t.guestName, items, status: t.status });
}

const body = z.object({
  message: z.string().min(1).max(MAX_BODY),
  token: z.string().max(100).optional(),
  name: z.string().trim().min(2).max(100).optional(),
  email: z.email().max(200).optional(),
});

export async function POST(req: NextRequest) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Isian tidak valid. Nama minimal 2 huruf dan email harus benar." }, { status: 400 });
  const { message, token, name, email } = parsed.data;
  const me = await getCurrentUser();
  const rl = await rateLimit(`support:post:${me?.id ?? ipOf(req)}`, 30, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak pesan. Coba lagi nanti." }, { status: 429 });
  try {
    if (me) {
      if (me.role !== "USER" && me.role !== "INSTRUCTOR") return NextResponse.json({ ok: false, error: "Staf membalas lewat dashboard chat." }, { status: 400 });
      await postUserMessage(me, message);
      return NextResponse.json({ ok: true });
    }
    if (token) {
      await postGuestMessage(token, message);
      return NextResponse.json({ ok: true });
    }
    if (!name || !email) return NextResponse.json({ ok: false, error: "Isi nama dan email agar operator bisa membalas." }, { status: 400 });
    const created = await rateLimit(`support:new:${ipOf(req)}`, 5, 3600);
    if (!created.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak percakapan baru dari jaringan ini." }, { status: 429 });
    const r = await startGuestThread({ name, email, body: message });
    return NextResponse.json({ ok: true, token: r.token });
  } catch (e) {
    if (e instanceof SupportError) return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    throw e;
  }
}
