import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/session";

/** Akun yang sedang dipegang browser ini (tanpa query database). Dipakai untuk mendeteksi ganti akun di tab lain. */
export async function GET() {
  const s = await verifySession((await cookies()).get(SESSION_COOKIE)?.value);
  return NextResponse.json({ uid: s?.uid ?? null }, { headers: { "Cache-Control": "no-store" } });
}
