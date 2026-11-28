import "server-only";
import { prisma } from "./prisma";

/**
 * Rate limit fixed-window di Postgres (tanpa layanan tambahan).
 * Mengembalikan false bila batas terlampaui.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<{ ok: boolean; retryAfter: number }> {
  const now = new Date();
  const rows = await prisma.$queryRaw<{ count: number; windowStart: Date }[]>`
    INSERT INTO "RateLimit" ("key", "windowStart", "count") VALUES (${key}, ${now}, 1)
    ON CONFLICT ("key") DO UPDATE SET
      "count" = CASE WHEN "RateLimit"."windowStart" < ${new Date(now.getTime() - windowSeconds * 1000)} THEN 1 ELSE "RateLimit"."count" + 1 END,
      "windowStart" = CASE WHEN "RateLimit"."windowStart" < ${new Date(now.getTime() - windowSeconds * 1000)} THEN ${now} ELSE "RateLimit"."windowStart" END
    RETURNING "count", "windowStart"`;
  const r = rows[0];
  const retryAfter = Math.max(0, Math.ceil((r.windowStart.getTime() + windowSeconds * 1000 - now.getTime()) / 1000));
  return { ok: r.count <= limit, retryAfter };
}

export function tooMany(retryAfter: number) {
  const m = Math.ceil(retryAfter / 60);
  return `Terlalu banyak percobaan. Coba lagi dalam ${m} menit.`;
}
