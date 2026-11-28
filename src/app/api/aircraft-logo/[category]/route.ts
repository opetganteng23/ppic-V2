import { NextResponse } from "next/server";
import { getObject } from "@/lib/storage";
import { sniff } from "@/lib/upload";
import { getAircraftLogos } from "@/lib/aircraft-logos";

/** Logo pabrikan (publik). */
export async function GET(_: Request, ctx: RouteContext<"/api/aircraft-logo/[category]">) {
  const { category } = await ctx.params;
  const logo = (await getAircraftLogos())[category.toUpperCase() as "BOEING" | "AIRBUS"];
  if (!logo) return NextResponse.json({ ok: false }, { status: 404 });
  const body = await getObject(logo.key);
  return new NextResponse(new Uint8Array(body), {
    headers: { "Content-Type": sniff(body)?.mime ?? "application/octet-stream", "Cache-Control": "public, max-age=86400", "X-Content-Type-Options": "nosniff" },
  });
}
