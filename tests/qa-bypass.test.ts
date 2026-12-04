import { describe, expect, it } from "vitest";
import { isQaBypass } from "@/lib/rate-limit";

const now = new Date("2026-12-04T10:00:00+07:00");
const env = { QA_BYPASS_IPS: "203.0.113.5, 198.51.100.7", QA_BYPASS_UNTIL: "2026-12-06T23:59:00+07:00" };

describe("pengecualian batas percobaan untuk QA", () => {
  it("hanya IP terdaftar", () => {
    expect(isQaBypass("198.51.100.7", now, env)).toBe(true);
    expect(isQaBypass("192.0.2.1", now, env)).toBe(false);
  });
  it("mati setelah lewat batas waktu atau tanpa tanggal", () => {
    expect(isQaBypass("203.0.113.5", new Date("2026-12-07T00:00:00+07:00"), env)).toBe(false);
    expect(isQaBypass("203.0.113.5", now, { QA_BYPASS_IPS: env.QA_BYPASS_IPS })).toBe(false);
    expect(isQaBypass("203.0.113.5", now, { ...env, QA_BYPASS_UNTIL: "besok" })).toBe(false);
  });
});
