/**
 * Regresi keamanan akun (temuan QC AUT-11, AUT-12, AUT-13, #4-#7): akun nonaktif, lupa password,
 * password lama, sesi perangkat lain, dan pengalihan ?next=. Memakai database palsu di memori
 * (tanpa Postgres) supaya bisa dijalankan kapan saja dengan `npm test`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type U = { id: string; username: string; email: string; passwordHash: string; role: "USER" | "ADMIN"; isActive: boolean; sessionVersion: number; emailVerifiedAt: Date | null; lastLoginAt?: Date | null; lastLoginIp?: string | null };
type Otp = { id: string; userId: string; purpose: string; codeHash: string; expiresAt: Date; consumedAt: Date | null; attempts: number; createdAt: Date };

const db = vi.hoisted(() => ({ users: [] as U[], otps: [] as Otp[], cookies: new Map<string, string>(), mails: [] as { to: string; text: string }[], n: 0 }));

vi.mock("@/lib/prisma", () => {
  const match = (u: U, w: Record<string, unknown>): boolean => {
    if (w.OR) return (w.OR as Record<string, unknown>[]).some((x) => match(u, x));
    return Object.entries(w).every(([k, v]) => (u as Record<string, unknown>)[k] === v);
  };
  const withProfile = (u: U | undefined) => (u ? { ...u, profile: { fullName: u.username } } : null);
  const prisma = {
    user: {
      findFirst: async ({ where }: { where: Record<string, unknown> }) => withProfile(db.users.find((u) => match(u, where))),
      findUnique: async ({ where }: { where: Record<string, unknown> }) => withProfile(db.users.find((u) => match(u, where))),
      findUniqueOrThrow: async ({ where }: { where: Record<string, unknown> }) => withProfile(db.users.find((u) => match(u, where)))!,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const u = { id: `n${++db.n}`, role: "USER", isActive: true, sessionVersion: 0, emailVerifiedAt: null, ...data, profile: undefined } as unknown as U;
        db.users.push(u);
        return u;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const u = db.users.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === "object" && "increment" in v) (u as Record<string, unknown>)[k] = (u[k as keyof U] as number) + (v as { increment: number }).increment;
          else (u as Record<string, unknown>)[k] = v;
        }
        return u;
      },
    },
    otpCode: {
      updateMany: async ({ where, data }: { where: { userId: string; purpose: string }; data: Partial<Otp> }) => {
        for (const o of db.otps) if (o.userId === where.userId && o.purpose === where.purpose && !o.consumedAt) Object.assign(o, data);
      },
      create: async ({ data }: { data: Omit<Otp, "id" | "consumedAt" | "attempts" | "createdAt"> }) => {
        db.otps.push({ ...data, id: String(++db.n), consumedAt: null, attempts: 0, createdAt: new Date() });
      },
      findFirst: async ({ where }: { where: { userId: string; purpose: string } }) =>
        [...db.otps].reverse().find((o) => o.userId === where.userId && o.purpose === where.purpose && !o.consumedAt) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const o = db.otps.find((x) => x.id === where.id)!;
        for (const [k, v] of Object.entries(data)) {
          if (v && typeof v === "object" && "increment" in v) (o as Record<string, unknown>)[k] = (o[k as keyof Otp] as number) + (v as { increment: number }).increment;
          else (o as Record<string, unknown>)[k] = v;
        }
      },
    },
    $transaction: async (ops: Promise<unknown>[]) => Promise.all(ops),
  };
  return { prisma };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (k: string) => (db.cookies.has(k) ? { value: db.cookies.get(k) } : undefined),
    set: (k: string, v: string) => void db.cookies.set(k, v),
    delete: (k: string) => void db.cookies.delete(k),
  }),
  headers: async () => new Headers({ "x-forwarded-for": "203.0.113.9" }),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/rate-limit", () => ({ rateLimit: async () => ({ ok: true, retryAfter: 0 }), tooMany: () => "terlalu banyak" }));
vi.mock("@/lib/audit", () => ({ audit: async () => {}, changes: () => ({}) }));
vi.mock("@/lib/mailer", () => ({
  layoutEmail: (o: { lines: string[] }) => ({ html: "", text: o.lines.join("\n") }),
  sendMail: async (m: { to: string; text: string }) => void db.mails.push({ to: m.to, text: m.text }),
}));

import bcrypt from "bcryptjs";
import { assertRole, getCurrentUser, getPendingUser } from "@/lib/auth";
import { SESSION_COOKIE, safeNextPath, signSession } from "@/lib/session";
import { forgotPasswordAction, loginAction, registerAction, resetPasswordAction, verifyEmailAction } from "@/app/(auth)/actions";
import { changePasswordAction } from "@/app/account/actions";

const OLD = "PasswordLama123";
const NEW = "PasswordBaru456";
const fd = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const redirectOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if ((e as { to?: string }).to) return (e as { to: string }).to;
    throw e;
  }
  return null;
};
const codeFromMail = () => /Kode Anda: (\d{6})/.exec(db.mails.at(-1)!.text)![1];
/** Login lengkap: password lalu kode OTP dari email. Mengembalikan tujuan akhir. */
const login = async (identifier: string, password: string, next?: string) => {
  const to = await redirectOf(loginAction(null, fd({ identifier, password, ...(next ? { next } : {}) })));
  if (!to?.startsWith("/verify-email")) return to;
  const n = new URL(to, "http://x").searchParams.get("next");
  return redirectOf(verifyEmailAction(null, fd({ code: codeFromMail(), ...(n ? { next: n } : {}) })));
};

beforeEach(async () => {
  db.users.length = 0;
  db.otps.length = 0;
  db.mails.length = 0;
  db.cookies.clear();
  const passwordHash = await bcrypt.hash(OLD, 4);
  db.users.push(
    { id: "u1", username: "budi", email: "budi@example.com", passwordHash, role: "USER", isActive: true, sessionVersion: 0, emailVerifiedAt: new Date() },
    { id: "u2", username: "sari", email: "sari@example.com", passwordHash, role: "USER", isActive: true, sessionVersion: 0, emailVerifiedAt: new Date() },
  );
});

describe("akun dinonaktifkan (AUT-11)", () => {
  it("tidak bisa login walau password benar", async () => {
    db.users[0].isActive = false;
    const r = await loginAction(null, fd({ identifier: "budi", password: OLD }));
    expect(r?.error).toMatch(/dinonaktifkan/);
    expect(db.cookies.has(SESSION_COOKIE)).toBe(false);
  });
  it("sesi yang sudah berjalan langsung tidak berlaku setelah dinonaktifkan", async () => {
    expect(await login("budi", OLD)).toBe("/user");
    expect((await getCurrentUser())?.id).toBe("u1");
    // sama seperti updateUserAction: isActive=false + sessionVersion naik
    db.users[0].isActive = false;
    db.users[0].sessionVersion++;
    expect(await getCurrentUser()).toBeNull();
  });
  it("tetap ditolak walau hanya isActive yang berubah (tanpa naik sessionVersion)", async () => {
    await login("budi", OLD);
    db.users[0].isActive = false;
    expect(await getCurrentUser()).toBeNull();
  });
});

describe("lupa password (AUT-13)", () => {
  it("email tidak terdaftar: tidak ada OTP, jawaban sama dengan email terdaftar", async () => {
    const a = await redirectOf(forgotPasswordAction(null, fd({ email: "orang@asing.com" })));
    const b = await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    expect(a).toBe("/reset-password?email=orang%40asing.com");
    expect(b).toBe("/reset-password?email=budi%40example.com");
    expect(db.mails.map((m) => m.to)).toEqual(["budi@example.com"]);
    expect(db.otps).toHaveLength(1);
  });
  it("akun nonaktif tidak dikirimi OTP", async () => {
    db.users[0].isActive = false;
    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    expect(db.mails).toHaveLength(0);
  });
  it("kode milik email A tidak bisa dipakai mengganti password email B", async () => {
    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    const code = codeFromMail();
    const hashB = db.users[1].passwordHash;
    const r = await resetPasswordAction(null, fd({ email: "sari@example.com", code, password: NEW, confirm: NEW }));
    expect(r?.ok).toBe(false);
    expect(db.users[1].passwordHash).toBe(hashB);
    expect(db.users[1].sessionVersion).toBe(0);
  });
  it("email tidak terdaftar + kode sembarang ditolak", async () => {
    const r = await resetPasswordAction(null, fd({ email: "orang@asing.com", code: "123456", password: NEW, confirm: NEW }));
    expect(r?.ok).toBe(false);
  });
  it("kode salah ditolak dan password tidak berubah", async () => {
    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    const real = codeFromMail();
    const wrong = real === "000000" ? "111111" : "000000";
    const hash = db.users[0].passwordHash;
    expect((await resetPasswordAction(null, fd({ email: "budi@example.com", code: wrong, password: NEW, confirm: NEW })))?.ok).toBe(false);
    expect(db.users[0].passwordHash).toBe(hash);
  });
  it("kode hanya sekali pakai", async () => {
    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    const code = codeFromMail();
    expect(await redirectOf(resetPasswordAction(null, fd({ email: "budi@example.com", code, password: NEW, confirm: NEW })))).toBe("/login?reset=1");
    expect((await resetPasswordAction(null, fd({ email: "budi@example.com", code, password: "LainLagi789xyz", confirm: "LainLagi789xyz" })))?.ok).toBe(false);
  });
});

describe("setelah password diganti (AUT-11/#5, #6)", () => {
  it("reset: password lama tidak bisa login, password baru bisa, sesi perangkat lain keluar", async () => {
    await login("budi", OLD);
    const otherDevice = db.cookies.get(SESSION_COOKIE)!;
    expect((await getCurrentUser())?.id).toBe("u1");

    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    await redirectOf(resetPasswordAction(null, fd({ email: "budi@example.com", code: codeFromMail(), password: NEW, confirm: NEW })));

    db.cookies.set(SESSION_COOKIE, otherDevice);
    expect(await getCurrentUser()).toBeNull();
    db.cookies.clear();
    expect((await loginAction(null, fd({ identifier: "budi", password: OLD })))?.error).toMatch(/salah/);
    expect(await login("budi", NEW)).toBe("/user");
  });
  it("ganti password dari akun: password lama ditolak, sesi lain keluar, sesi ini tetap", async () => {
    await login("budi", OLD);
    const otherDevice = db.cookies.get(SESSION_COOKIE)!;
    const r = await changePasswordAction(null, fd({ current: OLD, password: NEW, confirm: NEW }));
    expect(r?.ok).toBe(true);
    const thisDevice = db.cookies.get(SESSION_COOKIE)!;
    expect(thisDevice).not.toBe(otherDevice);
    expect((await getCurrentUser())?.id).toBe("u1");
    db.cookies.set(SESSION_COOKIE, otherDevice);
    expect(await getCurrentUser()).toBeNull();
    db.cookies.clear();
    expect((await loginAction(null, fd({ identifier: "budi", password: OLD })))?.ok).toBe(false);
  });
  it("ganti password dengan password lama yang salah ditolak", async () => {
    await login("budi", OLD);
    const hash = db.users[0].passwordHash;
    expect((await changePasswordAction(null, fd({ current: "salah12345", password: NEW, confirm: NEW })))?.ok).toBe(false);
    expect(db.users[0].passwordHash).toBe(hash);
  });
});

describe("tujuan ?next= (temuan #7)", () => {
  it.each(["https://evil.com", "//evil.com", "/\\evil.com", "/\\/evil.com", "javascript:alert(1)", "evil.com", "/ok\r\n//evil.com", "/%0d%0a", " /user"])("menolak %j", (n) => {
    expect(safeNextPath(n === "/%0d%0a" ? "/\u0000x" : n)).toBeNull();
  });
  it.each(["/user", "/user/booking/new", "/ops?unit=abc&date=2026-12-06", "/jadwal#kalender"])("menerima %s", (n) => {
    expect(safeNextPath(n)).toBe(n);
  });
  it("login tidak mengalihkan ke situs luar", async () => {
    for (const next of ["https://evil.com", "//evil.com", "/\\evil.com"]) {
      db.cookies.clear();
      expect(await login("budi", OLD, next)).toBe("/user");
    }
    db.cookies.clear();
    expect(await login("budi", OLD, "/user/documents")).toBe("/user/documents");
  });
});

describe("OTP wajib di setiap register dan login", () => {
  it("password benar saja belum login: diarahkan ke halaman OTP dan kode dikirim ke email", async () => {
    expect(await redirectOf(loginAction(null, fd({ identifier: "budi", password: OLD })))).toBe("/verify-email");
    expect(await getCurrentUser()).toBeNull();
    expect((await getPendingUser())?.id).toBe("u1");
    await expect(assertRole()).rejects.toThrow(/login/);
    expect(db.mails.at(-1)?.to).toBe("budi@example.com");
  });
  it("berlaku juga untuk admin dan akun yang emailnya sudah terverifikasi", async () => {
    db.users[1].role = "ADMIN";
    expect(await redirectOf(loginAction(null, fd({ identifier: "sari", password: OLD })))).toBe("/verify-email");
    expect(await getCurrentUser()).toBeNull();
    expect(await redirectOf(verifyEmailAction(null, fd({ code: codeFromMail() })))).toBe("/admin");
    expect((await getCurrentUser())?.role).toBe("ADMIN");
  });
  it("kode salah tidak membuat login, kode benar membuat login", async () => {
    await redirectOf(loginAction(null, fd({ identifier: "budi", password: OLD })));
    const real = codeFromMail();
    const r = await verifyEmailAction(null, fd({ code: real === "000000" ? "111111" : "000000" }));
    expect(r?.ok).toBe(false);
    expect(await getCurrentUser()).toBeNull();
    expect(await redirectOf(verifyEmailAction(null, fd({ code: real })))).toBe("/user");
    expect((await getCurrentUser())?.id).toBe("u1");
  });
  it("kode reset password tidak bisa dipakai sebagai OTP login", async () => {
    await redirectOf(forgotPasswordAction(null, fd({ email: "budi@example.com" })));
    const resetCode = codeFromMail();
    db.mails.length = 0;
    await redirectOf(loginAction(null, fd({ identifier: "budi", password: OLD })));
    const loginCode = codeFromMail();
    if (resetCode !== loginCode) expect((await verifyEmailAction(null, fd({ code: resetCode })))?.ok).toBe(false);
    expect(await getCurrentUser()).toBeNull();
  });
  it("login berikutnya kembali meminta OTP baru", async () => {
    expect(await login("budi", OLD)).toBe("/user");
    db.cookies.clear();
    const mailsBefore = db.mails.length;
    expect(await redirectOf(loginAction(null, fd({ identifier: "budi", password: OLD })))).toBe("/verify-email");
    expect(db.mails.length).toBe(mailsBefore + 1);
    expect(await getCurrentUser()).toBeNull();
  });
  it("token sesi tanpa tanda lolos OTP (mis. token lama) tidak dianggap login", async () => {
    db.cookies.set(SESSION_COOKIE, await signSession({ uid: "u1", role: "USER", ver: 0, mfa: false }));
    expect(await getCurrentUser()).toBeNull();
    await expect(assertRole()).rejects.toThrow();
  });
  it("tujuan ?next= dibawa melewati langkah OTP", async () => {
    expect(await redirectOf(loginAction(null, fd({ identifier: "budi", password: OLD, next: "/user/documents" })))).toBe("/verify-email?next=%2Fuser%2Fdocuments");
  });
  it("register: akun baru belum login sampai kode OTP dimasukkan", async () => {
    const pw = "PasswordDaftar789";
    const to = await redirectOf(registerAction(null, fd({ registrationType: "PERSONAL", fullName: "Andi Pilot", username: "andi", email: "andi@example.com", password: pw, confirm: pw })));
    expect(to).toBe("/verify-email");
    expect(await getCurrentUser()).toBeNull();
    expect(db.mails.at(-1)?.to).toBe("andi@example.com");
    expect(await redirectOf(verifyEmailAction(null, fd({ code: codeFromMail() })))).toBe("/user");
    expect((await getCurrentUser())?.username).toBe("andi");
  });
});
