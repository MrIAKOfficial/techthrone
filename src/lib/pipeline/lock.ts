import { randomBytes } from "node:crypto";
import type { KvStore } from "@/lib/kv/store";
import { OpError } from "./errors";

export interface LockOptions {
  ttlMs: number;
  waitMs: number;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
  clock?: () => number;
}

export interface Lock {
  key: string;
  token: string;
  acquiredAt: number;
  release(): Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * One lock per workbook: SET key token NX PX ttl. Released with an atomic
 * compare-and-delete so a writer whose lock expired can never release a
 * lock someone else now holds.
 */
export async function acquireLock(kv: KvStore, key: string, opts: LockOptions): Promise<Lock> {
  const sleep = opts.sleep ?? defaultSleep;
  const clock = opts.clock ?? Date.now;
  const token = randomBytes(16).toString("hex");
  const deadline = clock() + opts.waitMs;
  let delay = opts.pollMs ?? 100;
  for (;;) {
    if (await kv.set(key, token, { nx: true, pxMs: opts.ttlMs })) {
      const acquiredAt = clock();
      return {
        key,
        token,
        acquiredAt,
        release: async () => {
          await kv.delIfEquals(key, token);
        },
      };
    }
    if (clock() >= deadline) {
      throw new OpError("busy", "Another change is being saved right now. Please try again in a moment.");
    }
    await sleep(delay + Math.floor(Math.random() * 50));
    delay = Math.min(delay * 1.5, 500);
  }
}
