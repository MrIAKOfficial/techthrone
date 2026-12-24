import { cache } from "react";
import { loadSnapshot, type Snapshot } from "@/lib/snapshot";
import { getKv, getSheets } from "./deps";

/**
 * Read path cache. Pages read a snapshot (without Audit_Log) cached in Redis
 * for a short time; writes never use it — the pipeline always reads fresh.
 *
 * The cache key carries a generation number bumped on every commit, so a slow
 * reader that started before a write can never put stale data back under the
 * current key.
 */

const TTL_MS = 60_000;
const genKey = () => `snapgen:${getSheets().spreadsheetId}`;
const snapKey = (gen: string) => `snap:${getSheets().spreadsheetId}:${gen}`;

async function loadCached(): Promise<Snapshot> {
  const kv = getKv();
  let gen = "0";
  try {
    gen = (await kv.get(genKey())) ?? "0";
    const hit = await kv.get(snapKey(gen));
    if (hit) return JSON.parse(hit) as Snapshot;
  } catch (err) {
    console.error("[read] cache read failed; reading the sheet directly", err);
  }
  const snapshot = await loadSnapshot(getSheets(), { includeAudit: false });
  try {
    await kv.set(snapKey(gen), JSON.stringify(snapshot), { pxMs: TTL_MS });
  } catch (err) {
    console.error("[read] cache write failed", err);
  }
  return snapshot;
}

/** Deduplicated per request by React's cache(). */
export const getSnapshot = cache(loadCached);

export async function invalidateReadCache(): Promise<void> {
  await getKv().incrWithExpiry(genKey(), 30 * 24 * 60 * 60 * 1000);
}
