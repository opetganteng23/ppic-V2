import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { putObject } from "./storage";

export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

const SIGNATURES: { mime: string; ext: string; test: (b: Buffer) => boolean }[] = [
  { mime: "application/pdf", ext: "pdf", test: (b) => b.subarray(0, 5).toString("latin1") === "%PDF-" },
  { mime: "image/png", ext: "png", test: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: "image/jpeg", ext: "jpg", test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
];

/** Deteksi tipe file dari isinya (magic bytes), bukan dari nama/MIME kiriman browser. */
export function sniff(buf: Buffer) {
  return SIGNATURES.find((s) => s.test(buf)) ?? null;
}

export type StoredFile = { storageKey: string; fileName: string; mimeType: string; sizeBytes: number; sha256: string };

export async function storeUpload(file: File, prefix: string): Promise<StoredFile> {
  if (!file || file.size === 0) throw new UploadError("File belum dipilih");
  if (file.size > MAX_UPLOAD_BYTES) throw new UploadError("Ukuran file maksimal 5 MB");
  const buf = Buffer.from(await file.arrayBuffer());
  const kind = sniff(buf);
  if (!kind) throw new UploadError("Format file harus PDF, PNG, atau JPG");
  const storageKey = `${prefix}/${randomUUID()}.${kind.ext}`;
  await putObject(storageKey, buf, kind.mime);
  const fileName = (file.name || `file.${kind.ext}`).replace(/[^\w.\- ]+/g, "_").slice(0, 120);
  return { storageKey, fileName, mimeType: kind.mime, sizeBytes: buf.length, sha256: createHash("sha256").update(buf).digest("hex") };
}

export class UploadError extends Error {}
