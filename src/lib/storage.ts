import "server-only";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { env } from "./env";

/**
 * Penyimpanan file privat. Production: S3-compatible (Cloudflare R2 / AWS S3)
 * via S3_* env. Development tanpa S3: folder lokal `.storage/` (diabaikan git).
 * File tidak pernah disajikan langsung — selalu lewat route yang cek otorisasi.
 */
let s3: S3Client | null = null;
function client() {
  const c = env.s3();
  s3 ??= new S3Client({
    region: c.region,
    endpoint: c.endpoint,
    credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey },
  });
  return { s3, bucket: c.bucket };
}

const LOCAL_ROOT = path.join(process.cwd(), ".storage");
const safeLocal = (key: string) => {
  const p = path.join(LOCAL_ROOT, key);
  if (!p.startsWith(LOCAL_ROOT + path.sep)) throw new Error("Key tidak valid");
  return p;
};

export async function putObject(key: string, body: Buffer, contentType: string) {
  if (env.storageDriver === "s3") {
    const { s3, bucket } = client();
    await s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: body, ContentType: contentType }));
    return;
  }
  if (env.isProd && process.env.VERCEL) throw new Error("Object storage (S3_*) wajib diset di Vercel");
  const p = safeLocal(key);
  await mkdir(path.dirname(p), { recursive: true });
  await writeFile(p, body);
}

export async function getObject(key: string): Promise<Buffer> {
  if (env.storageDriver === "s3") {
    const { s3, bucket } = client();
    const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return Buffer.from(await res.Body!.transformToByteArray());
  }
  return readFile(safeLocal(key));
}
