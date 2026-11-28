import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { prisma } from "./prisma";

/**
 * Penyimpanan file privat di database (tabel StoredFile, kolom bytea).
 * File tidak pernah disajikan langsung — selalu lewat route yang cek otorisasi.
 * Batas ukuran per file diatur di upload.ts (MAX_UPLOAD_BYTES).
 */
export async function putObject(key: string, body: Buffer, contentType: string) {
  await prisma.storedFile.upsert({
    where: { key },
    update: { data: new Uint8Array(body), contentType, size: body.length },
    create: { key, data: new Uint8Array(body), contentType, size: body.length },
  });
}

// File lama hasil development sebelum pindah ke database ada di folder `.storage/`.
const LEGACY_ROOT = path.join(process.cwd(), ".storage");

export async function getObject(key: string): Promise<Buffer> {
  const row = await prisma.storedFile.findUnique({ where: { key }, select: { data: true } });
  if (row) return Buffer.from(row.data);
  const p = path.join(LEGACY_ROOT, key);
  if (!p.startsWith(LEGACY_ROOT + path.sep)) throw new Error("Key tidak valid");
  return readFile(p);
}
