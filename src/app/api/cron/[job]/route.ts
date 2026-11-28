import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { JOBS, runAll } from "@/lib/jobs";

/**
 * Endpoint cron. Vercel Cron mengirim header Authorization: Bearer <CRON_SECRET>.
 * /api/cron/all menjalankan semua job; /api/cron/<nama> satu job.
 */
function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== "production";
  const got = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  return got.length === want.length && timingSafeEqual(got, want);
}

export async function GET(req: Request, ctx: RouteContext<"/api/cron/[job]">) {
  if (!authorized(req)) return NextResponse.json({ ok: false }, { status: 401 });
  const { job } = await ctx.params;
  if (job === "all") return NextResponse.json({ ok: true, result: await runAll() });
  const fn = JOBS[job as keyof typeof JOBS];
  if (!fn) return NextResponse.json({ ok: false, error: "Job tidak dikenal" }, { status: 404 });
  return NextResponse.json({ ok: true, result: await fn() });
}
