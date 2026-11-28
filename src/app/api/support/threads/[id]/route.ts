import { NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentUser } from "@/lib/auth";
import { markStaffRead, postStaffReply, SupportError, SUPPORT_ROLES, threadMessages, MAX_BODY } from "@/lib/support";
import { audit } from "@/lib/audit";

async function staff() {
  const me = await getCurrentUser();
  return me && (SUPPORT_ROLES as readonly string[]).includes(me.role) ? me : null;
}

export async function GET(_: Request, ctx: RouteContext<"/api/support/threads/[id]">) {
  const me = await staff();
  if (!me) return NextResponse.json({ ok: false }, { status: 403 });
  const { id } = await ctx.params;
  try {
    const { items, thread } = await threadMessages(id);
    await markStaffRead(id);
    return NextResponse.json({ ok: true, items, status: thread.status });
  } catch {
    return NextResponse.json({ ok: false }, { status: 404 });
  }
}

const body = z.object({ message: z.string().min(1).max(MAX_BODY) });

export async function POST(req: Request, ctx: RouteContext<"/api/support/threads/[id]">) {
  const me = await staff();
  if (!me) return NextResponse.json({ ok: false }, { status: 403 });
  const { id } = await ctx.params;
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Pesan tidak valid" }, { status: 400 });
  try {
    await postStaffReply(me, id, parsed.data.message);
    await audit({ actor: me, action: "SUPPORT_REPLY", targetType: "SupportThread", targetId: id });
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof SupportError) return NextResponse.json({ ok: false, error: e.message }, { status: 400 });
    throw e;
  }
}
