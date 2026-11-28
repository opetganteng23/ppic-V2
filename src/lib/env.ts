import "server-only";

/** Akses env terpusat. Nilai wajib dicek saat dipakai, bukan saat import. */
function req(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Environment variable ${name} belum diset`);
  return v;
}

export const env = {
  get isProd() {
    return process.env.NODE_ENV === "production";
  },
  get appUrl() {
    return (process.env.APP_URL ?? (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")).replace(/\/$/, "");
  },
  get sessionSecret() {
    const s = process.env.SESSION_SECRET;
    if (s && s.length >= 32) return s;
    if (this.isProd) throw new Error("SESSION_SECRET minimal 32 karakter wajib diset di production");
    return "dev-only-session-secret-change-me-please-0123456789";
  },
  get otpSecret() {
    return process.env.OTP_SECRET ?? this.sessionSecret;
  },
  get cronSecret() {
    return process.env.CRON_SECRET;
  },
  // Email
  get mailTransport(): "smtp" | "log" {
    return process.env.SMTP_HOST ? "smtp" : "log";
  },
  smtp() {
    return {
      host: req("SMTP_HOST"),
      port: Number(process.env.SMTP_PORT ?? 465),
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
      from: process.env.SMTP_FROM ?? "PPI Curug Simulator <no-reply@localhost>",
    };
  },
  // Object storage (S3 / Cloudflare R2)
  get storageDriver(): "s3" | "local" {
    return process.env.S3_BUCKET ? "s3" : "local";
  },
  s3() {
    return {
      bucket: req("S3_BUCKET"),
      region: process.env.S3_REGION ?? "auto",
      endpoint: process.env.S3_ENDPOINT,
      accessKeyId: req("S3_ACCESS_KEY_ID"),
      secretAccessKey: req("S3_SECRET_ACCESS_KEY"),
    };
  },
  // DOKU
  get dokuEnabled() {
    return Boolean(process.env.DOKU_CLIENT_ID && process.env.DOKU_SECRET_KEY);
  },
  doku() {
    return {
      clientId: req("DOKU_CLIENT_ID"),
      secretKey: req("DOKU_SECRET_KEY"),
      baseUrl: process.env.DOKU_ENV === "production" ? "https://api.doku.com" : "https://api-sandbox.doku.com",
    };
  },
  // Rekening transfer manual (tampil di halaman pembayaran)
  get bankInfo() {
    return process.env.BANK_TRANSFER_INFO ?? "Hubungi admin untuk informasi rekening.";
  },
  // AI (Phase 4)
  get anthropicKey() {
    return process.env.ANTHROPIC_API_KEY;
  },
};
