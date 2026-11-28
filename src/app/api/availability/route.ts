import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { recommendSlots, sessionAvailability } from "@/lib/availability";
import { rateLimit } from "@/lib/rate-limit";
import { todayWib } from "@/lib/time";

const q = z.object({
  simulatorId: z.string().min(1),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  days: z.coerce.number().int().min(1).max(42).default(14),
  people: z.coerce.number().int().min(1).max(4).default(1),
  recommend: z.enum(["1"]).optional(),
});

/** Ketersediaan sesi publik (dipakai kalender publik & form booking). Tanpa data pribadi. */
export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const rl = await rateLimit(`avail:${ip}`, 120, 60);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak permintaan" }, { status: 429 });
  const parsed = q.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Parameter tidak valid" }, { status: 400 });
  const { simulatorId, from, days, people, recommend } = parsed.data;
  try {
    const fromKey = from ?? todayWib();
    const data = await sessionAvailability(simulatorId, fromKey, days);
    const recommendations = recommend ? await recommendSlots({ simulatorId, fromKey, personCount: people }) : undefined;
    return NextResponse.json({
      ok: true,
      data: data.map((d) => ({ date: d.date, sessions: d.sessions.map((s) => ({ session: s.session, free: s.free, total: s.total, maintenance: s.maintenance })) })),
      recommendations,
    });
  } catch {
    return NextResponse.json({ ok: false, error: "Simulator tidak ditemukan" }, { status: 404 });
  }
}
