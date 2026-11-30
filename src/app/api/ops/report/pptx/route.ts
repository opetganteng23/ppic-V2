import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { buildOpsReport, parseOpsFilter } from "@/lib/ops-report";
import { buildOpsPptx } from "@/lib/ops-report-pptx";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Export operasional (tanpa data keuangan) untuk petugas 142, admin, dan peran laporan. */
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  if (!["OPS142", "ADMIN", "REPORT"].includes(me.role)) return NextResponse.json({ ok: false }, { status: 403 });
  const rl = await rateLimit(`ops-report:pptx:${me.id}`, 30, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak unduhan, coba lagi nanti." }, { status: 429 });
  const f = parseOpsFilter(Object.fromEntries(req.nextUrl.searchParams));
  const buf = await buildOpsPptx(await buildOpsReport(f));
  await audit({ actor: me, action: "OPS_REPORT_EXPORTED", metadata: { format: "pptx", ...f } });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      "Content-Disposition": `attachment; filename="Ringkasan-Operasional-${f.from}_${f.to}.pptx"`,
      "Cache-Control": "no-store",
    },
  });
}
