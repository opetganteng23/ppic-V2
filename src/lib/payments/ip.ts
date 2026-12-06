/** Cek IP terhadap daftar izin (IPv4 tunggal / CIDR, atau IPv6 tunggal). Daftar kosong = semua boleh. */
function v4ToInt(ip: string): number | null {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = m.slice(1).map(Number);
  if (parts.some((p) => p > 255)) return null;
  return ((parts[0] << 24) >>> 0) + (parts[1] << 16) + (parts[2] << 8) + parts[3];
}

function normalize(ip: string) {
  const t = ip.trim().toLowerCase();
  return t.startsWith("::ffff:") && t.includes(".") ? t.slice(7) : t; // IPv4-mapped IPv6
}

export function ipAllowed(ip: string | null, allowlist: string[]): boolean {
  if (allowlist.length === 0) return true;
  if (!ip) return false;
  const addr = normalize(ip);
  const n = v4ToInt(addr);
  return allowlist.some((entry) => {
    const [base, bitsRaw] = entry.split("/");
    if (bitsRaw == null) return normalize(base) === addr;
    const b = v4ToInt(base.trim());
    const bits = Number(bitsRaw);
    if (b == null || n == null || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
    const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
    return ((n & mask) >>> 0) === ((b & mask) >>> 0);
  });
}

/** IP klien di belakang proxy Vercel: entri pertama x-forwarded-for, lalu x-real-ip. */
export function requestIp(h: Headers): string | null {
  return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "").trim() || null;
}
