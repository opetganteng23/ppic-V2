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
      from: process.env.SMTP_FROM ?? "SAFE AI Flight Training & Assessment System <no-reply@localhost>",
    };
  },
  // Object storage (S3 / Cloudflare R2)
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
  /**
   * Provider pembayaran online yang aktif: "mandiri_va" | "doku" | "none".
   * Default (tidak diset): "doku" bila kredensial DOKU ada, selain itu "none".
   */
  get paymentProvider(): "mandiri_va" | "doku" | "none" {
    const v = (process.env.PAYMENT_PROVIDER || "").trim().toLowerCase();
    if (v === "mandiri_va" || v === "mandiri") return "mandiri_va";
    if (v === "doku") return "doku";
    if (v === "none" || v === "manual") return "none";
    return this.dokuEnabled ? "doku" : "none";
  },
  /** Alur transfer manual + unggah bukti tetap tersedia (default ya). */
  get manualProofEnabled() {
    return (process.env.PAYMENT_MANUAL_PROOF || "true").toLowerCase() !== "false";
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
