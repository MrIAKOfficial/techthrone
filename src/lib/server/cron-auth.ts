import { createHash, timingSafeEqual } from "node:crypto";
import type { NextRequest } from "next/server";
import { cronEnv } from "@/lib/env";

/** Vercel Cron sends `Authorization: Bearer $CRON_SECRET`. Compared in constant time. */
export function cronAuthorised(req: NextRequest): boolean {
  let secret: string;
  try {
    secret = cronEnv().CRON_SECRET;
  } catch {
    return false; // not configured: refuse, without saying why
  }
  const given = req.headers.get("authorization") ?? "";
  const a = createHash("sha256").update(given).digest();
  const b = createHash("sha256").update(`Bearer ${secret}`).digest();
  return timingSafeEqual(a, b);
}
