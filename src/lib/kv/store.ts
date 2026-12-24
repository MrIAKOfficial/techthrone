import { Redis } from "@upstash/redis";

/**
 * The small Redis surface the app needs: distributed lock, idempotency
 * results, rate limiting and the read cache. Injected everywhere so tests can
 * use the in-memory implementation.
 */
export interface KvStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, opts?: { pxMs?: number; nx?: boolean }): Promise<boolean>;
  del(key: string): Promise<void>;
  /** Delete only if the current value equals `expected` (atomic). */
  delIfEquals(key: string, expected: string): Promise<boolean>;
  /** INCR and set expiry on first increment (atomic). Returns the new count. */
  incrWithExpiry(key: string, ttlMs: number): Promise<number>;
}

const COMPARE_AND_DELETE = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
const INCR_EXPIRE = `local n = redis.call("incr", KEYS[1]) if n == 1 then redis.call("pexpire", KEYS[1], ARGV[1]) end return n`;

export class UpstashKvStore implements KvStore {
  private readonly redis: Redis;

  constructor(url: string, token: string) {
    // automaticDeserialization off: values are strings we serialise ourselves.
    this.redis = new Redis({ url, token, automaticDeserialization: false });
  }

  async get(key: string) {
    const v = await this.redis.get<string>(key);
    return v ?? null;
  }

  async set(key: string, value: string, opts: { pxMs?: number; nx?: boolean } = {}) {
    let res: unknown;
    if (opts.nx && opts.pxMs) res = await this.redis.set(key, value, { nx: true, px: opts.pxMs });
    else if (opts.nx) res = await this.redis.set(key, value, { nx: true });
    else if (opts.pxMs) res = await this.redis.set(key, value, { px: opts.pxMs });
    else res = await this.redis.set(key, value);
    return res === "OK";
  }

  async del(key: string) {
    await this.redis.del(key);
  }

  async delIfEquals(key: string, expected: string) {
    const n = await this.redis.eval(COMPARE_AND_DELETE, [key], [expected]);
    return Number(n) === 1;
  }

  async incrWithExpiry(key: string, ttlMs: number) {
    const n = await this.redis.eval(INCR_EXPIRE, [key], [String(ttlMs)]);
    return Number(n);
  }
}

/** In-process store. Test harness, and local dev when Upstash is not configured. */
export class MemoryKvStore implements KvStore {
  private readonly data = new Map<string, { value: string; expiresAt: number | null }>();

  constructor(private readonly clock: () => number = Date.now) {}

  private live(key: string) {
    const entry = this.data.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt !== null && entry.expiresAt <= this.clock()) {
      this.data.delete(key);
      return undefined;
    }
    return entry;
  }

  async get(key: string) {
    return this.live(key)?.value ?? null;
  }

  async set(key: string, value: string, opts: { pxMs?: number; nx?: boolean } = {}) {
    if (opts.nx && this.live(key)) return false;
    this.data.set(key, { value, expiresAt: opts.pxMs ? this.clock() + opts.pxMs : null });
    return true;
  }

  async del(key: string) {
    this.data.delete(key);
  }

  async delIfEquals(key: string, expected: string) {
    if (this.live(key)?.value !== expected) return false;
    this.data.delete(key);
    return true;
  }

  async incrWithExpiry(key: string, ttlMs: number) {
    const entry = this.live(key);
    const n = (entry ? Number(entry.value) : 0) + 1;
    this.data.set(key, { value: String(n), expiresAt: entry?.expiresAt ?? this.clock() + ttlMs });
    return n;
  }
}
