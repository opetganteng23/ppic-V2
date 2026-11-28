import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { suggestSchedule } from "@/lib/scheduling-assistant";

const q = z.object({
  simulatorId: z.string().min(1),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  session: z.enum(["MORNING", "AFTERNOON", "FULL_DAY"]),
  people: z.coerce.number().int().min(1).max(4).default(1),
  wet: z.enum(["0", "1"]).default("1"),
});

/** Saran jadwal saat sesi penuh/maintenance (dipakai form booking user). */
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false, error: "Login dulu" }, { status: 401 });
  const rl = await rateLimit(`assist:${me.id}`, 120, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak permintaan" }, { status: 429 });
  const p = q.safeParse(Object.fromEntries(req.nextUrl.searchParams));
  if (!p.success) return NextResponse.json({ ok: false, error: "Parameter tidak valid" }, { status: 400 });
  try {
    const r = await suggestSchedule({ simulatorId: p.data.simulatorId, date: p.data.date, session: p.data.session, personCount: p.data.people, needInstructor: p.data.wet === "1" });
    return NextResponse.json({ ok: true, ...r });
  } catch {
    return NextResponse.json({ ok: false, error: "Simulator tidak ditemukan" }, { status: 404 });
  }
}
