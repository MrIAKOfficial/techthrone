import { businessEnv, isProduction, redisEnv, sheetsEnv } from "@/lib/env";
import { MemoryKvStore, UpstashKvStore, type KvStore } from "@/lib/kv/store";
import { RestSheetsClient, type SheetsClient } from "@/lib/sheets/client";
import { DemoSheetsClient } from "@/lib/testing/demo";
import { FakeSheetsClient } from "@/lib/testing/fake-sheets";

/** Process-wide singletons for the real Sheets client and Redis store. */

// On globalThis: Next can load this module in several bundles (pages, route
// handlers, actions); in-memory stores must still be one instance.
const g = globalThis as typeof globalThis & { __ttSheets?: SheetsClient; __ttKv?: KvStore };

/** Local preview with an in-memory workbook. Impossible in production builds. */
export const isDemo = () => !isProduction() && process.env.TECHTHRONE_DEMO === "1";

export function getSheets(): SheetsClient {
  return (g.__ttSheets ??= createSheets());
}

function createSheets(): SheetsClient {
  if (isDemo()) {
    console.warn("[techthrone] DEMO MODE — in-memory workbook, nothing is saved to Google Sheets.");
    return new DemoSheetsClient(new FakeSheetsClient(), getKv(), businessTz(), process.env.TECHTHRONE_DEMO_EMAIL ?? "demo@example.com");
  }
  const env = sheetsEnv();
  return new RestSheetsClient({
    spreadsheetId: env.SPREADSHEET_ID,
    serviceAccountEmail: env.GOOGLE_SERVICE_ACCOUNT_EMAIL,
    privateKey: env.GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY,
  });
}

export function getKv(): KvStore {
  return (g.__ttKv ??= createKv());
}

function createKv(): KvStore {
  const env = redisEnv();
  if (env && !isDemo()) return new UpstashKvStore(env.url, env.token);
  if (isProduction()) {
    throw new Error("Upstash Redis is not configured (UPSTASH_REDIS_REST_URL / UPSTASH_REDIS_REST_TOKEN). Writes are refused without a distributed lock.");
  }
  console.warn("[techthrone] Upstash Redis not configured — using an in-process store. Fine for local dev only.");
  return new MemoryKvStore();
}

export function businessTz(): string {
  return businessEnv().BUSINESS_TZ;
}
