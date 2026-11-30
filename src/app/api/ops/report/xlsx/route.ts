import { NextResponse, type NextRequest } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { buildOpsReport, parseOpsFilter } from "@/lib/ops-report";
import { buildOpsXlsx } from "@/lib/ops-report-xlsx";
import { audit } from "@/lib/audit";
import { rateLimit } from "@/lib/rate-limit";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Export operasional (tanpa data keuangan) untuk petugas 142, admin, dan peran laporan. */
export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  if (!["OPS142", "ADMIN", "REPORT"].includes(me.role)) return NextResponse.json({ ok: false }, { status: 403 });
  const rl = await rateLimit(`ops-report:xlsx:${me.id}`, 30, 3600);
  if (!rl.ok) return NextResponse.json({ ok: false, error: "Terlalu banyak unduhan, coba lagi nanti." }, { status: 429 });
  const f = parseOpsFilter(Object.fromEntries(req.nextUrl.searchParams));
  const buf = await buildOpsXlsx(await buildOpsReport(f));
  await audit({ actor: me, action: "OPS_REPORT_EXPORTED", metadata: { format: "xlsx", ...f } });
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="Laporan-Operasional-${f.from}_${f.to}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
