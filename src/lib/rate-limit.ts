import "server-only";
import { prisma } from "./prisma";
import { clientInfo } from "./request";

/**
 * Pengecualian sementara untuk QA: IP di QA_BYPASS_IPS tidak dibatasi sampai waktu QA_BYPASS_UNTIL.
 * Keduanya wajib diisi; tanpa tanggal yang valid pengecualian tidak aktif.
 * Hanya melewati batas percobaan, tidak memberi hak akses apa pun.
 */
export function isQaBypass(ip: string, now = new Date(), env: Record<string, string | undefined> = process.env) {
  const until = Date.parse(env.QA_BYPASS_UNTIL ?? "");
  if (!(until > now.getTime())) return false;
  return (env.QA_BYPASS_IPS ?? "").split(",").map((s) => s.trim()).filter(Boolean).includes(ip);
}

/**
 * Rate limit fixed-window di Postgres (tanpa layanan tambahan).
 * Mengembalikan false bila batas terlampaui.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number, opts: { noBypass?: boolean } = {}): Promise<{ ok: boolean; retryAfter: number }> {
  const now = new Date();
  const rows = await prisma.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count") VALUES (${key}, ${now}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < ${new Date(now.getTime() - windowSeconds * 1000)} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < ${new Date(now.getTime() - windowSeconds * 1000)} THEN ${now} ELSE "RateLimit"."windowStart" END
    RETURNING "count", "windowStart"`;
  const r = rows[0];
  const retryAfter = Math.max(0, Math.ceil((r.windowStart.getTime() + windowSeconds * 1000 - now.getTime()) / 1000));
  // IP QA tetap dihitung (terlihat di Log IP), hanya tidak diblokir.
  const bypass = !opts.noBypass && r.count > limit && !!process.env.QA_BYPASS_IPS && isQaBypass((await clientInfo()).ip, now);
  return { ok: r.count <= limit || bypass, retryAfter };
}

export function tooMany(retryAfter: number) {
  const m = Math.ceil(retryAfter / 60);
  return `Terlalu banyak percobaan. Coba lagi dalam ${m} menit.`;
}
