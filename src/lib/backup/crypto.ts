import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";

/**
 * Backup file format: "TTB1" | iv (12) | auth tag (16) | AES-256-GCM(gzip(JSON)).
 * The magic doubles as authenticated data, so a file from another format
 * fails loudly instead of decrypting to garbage.
 */
const MAGIC = Buffer.from("TTB1");

export function keyFromBase64(b64: string): Buffer {
  const key = Buffer.from(b64, "base64");
  if (key.length !== 32) throw new Error("Backup key must be 32 bytes (base64)");
  return key;
}

export function encryptBackup(payload: unknown, key: Buffer): Buffer {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(MAGIC);
  const body = Buffer.concat([cipher.update(gzipSync(Buffer.from(JSON.stringify(payload)))), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup<T = unknown>(file: Buffer, key: Buffer): T {
  if (file.length < 32 || !file.subarray(0, 4).equals(MAGIC)) throw new Error("Not a TechThrone backup file");
  const iv = file.subarray(4, 16);
  const tag = file.subarray(16, 32);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(MAGIC);
  decipher.setAuthTag(tag);
  const plain = Buffer.concat([decipher.update(file.subarray(32)), decipher.final()]);
  return JSON.parse(gunzipSync(plain).toString("utf8")) as T;
}
