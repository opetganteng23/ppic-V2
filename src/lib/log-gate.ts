import "server-only";
import { createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";
import { env } from "./env";
import { prisma } from "./prisma";

/**
 * Pengaman berlapis untuk data sensitif log (target, IP, keterangan):
 * secret key (LOG_SECRET_KEY) → captcha → OTP email admin → terbuka OPEN_MINUTES menit.
 * Tahapan disimpan di cookie httpOnly bertanda tangan HMAC dan terikat ke akun admin.
 * Tanpa LOG_SECRET_KEY (minimal 8 karakter) data tetap terkunci.
 */
const COOKIE = "ppic_loggate";
export const OPEN_MINUTES = 10;
export const BLOCK_MINUTES = 30;

// Satu kali salah di tahap mana pun = diblokir. Disimpan di database agar tidak bisa dihapus dari browser.
const blockKey = (uid: string) => `loggate:block:${uid}`;
export async function blockedUntil(uid: string): Promise<Date | null> {
  const row = await prisma.rateLimit.findUnique({ where: { key: blockKey(uid) } });
  const until = row && new Date(row.windowStart.getTime() + BLOCK_MINUTES * 60_000);
  return until && until > new Date() ? until : null;
}
export async function block(uid: string) {
  const data = { windowStart: new Date(), count: 1 };
  await prisma.rateLimit.upsert({ where: { key: blockKey(uid) }, update: data, create: { key: blockKey(uid), ...data } });
  (await cookies()).delete(COOKIE);
}

export type GateStep = "captcha" | "otp" | "open";
type State = { uid: string; step: GateStep; exp: number; data: string };

const mac = (s: string) => createHmac("sha256", env.sessionSecret).update(`loggate:${s}`).digest("hex");
const same = (a: string, b: string) => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Super admin = peran ADMIN dengan email yang terdaftar di SUPERADMIN_EMAILS (pisahkan koma). Kosong = tidak ada. */
export const isSuperAdmin = (u: { role: string; email: string }) =>
  u.role === "ADMIN" && (process.env.SUPERADMIN_EMAILS ?? "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean).includes(u.email.toLowerCase());

export const secretConfigured = () => (process.env.LOG_SECRET_KEY?.length ?? 0) >= 8;

// ── 16 secret key. Hanya hash yang disimpan. Selama belum diatur, dipakai LOG_SECRET_KEY (kunci awal). ──
export const KEY_COUNT = 16;
const KEYS = "logKeys";
const slotKey = (uid: string) => `logKeySlot:${uid}`;
const keyHash = (slot: number, input: string) => mac(`key:${slot}:${input}`);

async function storedKeys(): Promise<string[] | null> {
  const v = (await prisma.appSetting.findUnique({ where: { key: KEYS } }))?.value;
  return Array.isArray(v) && v.length === KEY_COUNT ? (v as string[]) : null;
}
export const hasStoredKeys = async () => !!(await storedKeys());

/** Ganti nomor kunci yang diminta (dipanggil setelah setiap percobaan). */
export async function rotateSlot(uid: string) {
  const value = randomInt(1, KEY_COUNT + 1);
  await prisma.appSetting.upsert({ where: { key: slotKey(uid) }, update: { value }, create: { key: slotKey(uid), value } });
  return value;
}
/** Nomor kunci yang sedang diminta; null bila 16 kunci belum diatur. Memuat ulang halaman tidak menggantinya. */
export async function currentSlot(uid: string): Promise<number | null> {
  if (!(await storedKeys())) return null;
  const v = Number((await prisma.appSetting.findUnique({ where: { key: slotKey(uid) } }))?.value);
  return v >= 1 && v <= KEY_COUNT ? v : rotateSlot(uid);
}
export async function secretMatches(uid: string, input: string) {
  const keys = await storedKeys();
  if (!keys) return secretConfigured() && same(mac(`env:${input}`), mac(`env:${process.env.LOG_SECRET_KEY}`));
  const slot = (await currentSlot(uid))!;
  return same(keyHash(slot, input), keys[slot - 1]);
}
export async function saveKeys(keys: string[]) {
  const value = keys.map((k, i) => keyHash(i + 1, k));
  await prisma.appSetting.upsert({ where: { key: KEYS }, update: { value }, create: { key: KEYS, value } });
}

export async function readGate(uid: string): Promise<State | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  const [body, sig] = raw?.split(".") ?? [];
  if (!body || !sig || !same(sig, mac(body))) return null;
  const s = JSON.parse(Buffer.from(body, "base64url").toString()) as State;
  return s.uid === uid && s.exp > Date.now() ? s : null;
}

async function writeGate(uid: string, step: GateStep, minutes: number, data = "") {
  const body = Buffer.from(JSON.stringify({ uid, step, data, exp: Date.now() + minutes * 60_000 } satisfies State)).toString("base64url");
  (await cookies()).set(COOKIE, `${body}.${mac(body)}`, { httpOnly: true, sameSite: "strict", secure: env.isProd, path: "/", maxAge: minutes * 60 });
}

export const clearGate = async () => void (await cookies()).delete(COOKIE);
export const isUnlocked = async (uid: string) => (await readGate(uid))?.step === "open";
export const openGate = (uid: string) => writeGate(uid, "open", OPEN_MINUTES);

// ── Captcha: jawaban diturunkan dari nonce, digambar sebagai garis (bukan teks di dalam SVG) ──
const captchaCode = (nonce: string) => (parseInt(mac(`captcha:${nonce}`).slice(0, 12), 16) % 100000).toString().padStart(5, "0");
export const startCaptcha = (uid: string) => writeGate(uid, "captcha", 3, randomBytes(12).toString("hex"));
export const captchaMatches = (nonce: string, input: string) => same(input.trim().padEnd(5, " "), captchaCode(nonce));

// Tujuh segmen: a b c d e f g
const SEGMENTS = ["abcdef", "bc", "abged", "abgcd", "fgbc", "afgcd", "afgedc", "abc", "abcdefg", "abcdfg"];
const LINES: Record<string, [number, number, number, number]> = { a: [0, 0, 20, 0], b: [20, 0, 20, 20], c: [20, 20, 20, 40], d: [0, 40, 20, 40], e: [0, 20, 0, 40], f: [0, 0, 0, 20], g: [0, 20, 20, 20] };

export function captchaImage(nonce: string) {
  const j = (n: number) => randomInt(-n, n + 1);
  const line = (x1: number, y1: number, x2: number, y2: number, color: string, w: number) => `<path d="M${x1} ${y1}Q${(x1 + x2) / 2 + j(3)} ${(y1 + y2) / 2 + j(3)} ${x2} ${y2}" stroke="${color}" stroke-width="${w}" fill="none" stroke-linecap="round"/>`;
  let body = "";
  [...captchaCode(nonce)].forEach((d, i) => {
    const ox = 16 + i * 34 + j(3);
    const oy = 12 + j(4);
    for (const s of SEGMENTS[Number(d)]) {
      const [x1, y1, x2, y2] = LINES[s];
      body += line(ox + x1 + j(2), oy + y1 + j(2), ox + x2 + j(2), oy + y2 + j(2), "#0b1f4d", 3.5);
    }
  });
  for (let i = 0; i < 6; i++) body += line(randomInt(0, 190), randomInt(0, 66), randomInt(0, 190), randomInt(0, 66), "#94a3b8", 1);
  return `data:image/svg+xml;base64,${Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="190" height="66" viewBox="0 0 190 66"><rect width="190" height="66" fill="#f1f5f9"/>${body}</svg>`).toString("base64")}`;
}

// ── OTP email ──
export async function startOtp(uid: string) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await writeGate(uid, "otp", 5, mac(`otp:${uid}:${code}`));
  return code;
}
export const otpMatches = (uid: string, expected: string, input: string) => same(mac(`otp:${uid}:${input.trim()}`), expected);
