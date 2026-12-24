import type { KvStore } from "@/lib/kv/store";

/** Fixed-window rate limit. Fails open if Redis is down: availability over strictness. */
export async function rateLimit(kv: KvStore, bucket: string, limit: number, windowMs: number): Promise<boolean> {
  try {
    const window = Math.floor(Date.now() / windowMs);
    const n = await kv.incrWithExpiry(`rl:${bucket}:${window}`, windowMs);
    return n <= limit;
  } catch (err) {
    console.error("[ratelimit] check failed; allowing", err);
    return true;
  }
}
