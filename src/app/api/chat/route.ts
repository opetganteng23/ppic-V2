import { NextResponse, type NextRequest } from "next/server";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { answerChat, ChatUnavailableError, chatEnabled } from "@/lib/chatbot";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";

const body = z.object({
  sessionId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  message: z.string().trim().min(1).max(1000),
});

export async function GET() {
  return NextResponse.json({ ok: true, enabled: chatEnabled() });
}

/** Chatbot FAQ publik. Dibatasi per IP & per percakapan. */
export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Pesan tidak valid (maks 1000 karakter)" }, { status: 400 });
  const { sessionId, message } = parsed.data;

  const [perIp, perSession] = await Promise.all([rateLimit(`chat:ip:${ip}`, 30, 3600), rateLimit(`chat:s:${sessionId}`, 40, 86400)]);
  if (!perIp.ok || !perSession.ok)
    return NextResponse.json({ ok: false, error: "Batas pertanyaan tercapai. Coba lagi nanti atau hubungi admin." }, { status: 429 });

  const user = await getCurrentUser();
  try {
    const reply = await answerChat({ sessionId, userId: user?.id ?? null, message });
    return NextResponse.json({ ok: true, reply });
  } catch (e) {
    if (e instanceof ChatUnavailableError) return NextResponse.json({ ok: false, error: "Chatbot belum aktif." }, { status: 503 });
    if (e instanceof Anthropic.RateLimitError) return NextResponse.json({ ok: false, error: "Chatbot sedang sibuk, coba sebentar lagi." }, { status: 503 });
    if (e instanceof Anthropic.APIError) {
      console.error("[chat] API error", e.status, e.message);
      return NextResponse.json({ ok: false, error: "Chatbot sedang bermasalah." }, { status: 502 });
    }
    console.error("[chat]", e);
    return NextResponse.json({ ok: false, error: "Terjadi kesalahan." }, { status: 500 });
  }
}
