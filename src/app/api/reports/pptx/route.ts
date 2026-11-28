import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { buildReport, parseFilter } from "@/lib/reports";
import { buildReportPptx } from "@/lib/report-pptx";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  if (!["ADMIN", "FINANCE", "REPORT"].includes(me.role)) return NextResponse.json({ ok: false }, { status: 403 });
  const rl = await rateLimit(`report:pptx:${me.id}`, 30, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak unduhan, coba lagi nanti." }, { status: 429 });
  const f = parseFilter(Object.fromEntries(req.nextUrl.searchParams));
  const report = await buildReport(f);
  const buf = await buildReportPptx(report);
  await audit({ actor: me, action: "REPORT_EXPORTED", metadata: { format: "pptx", ...f } });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Disposition": `attachment; filename="Executive-Summary-Simulator-${f.from}_${f.to}.pptx"`,
      "Cache-Control": "no-store",
    },
  });
}
