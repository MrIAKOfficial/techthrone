import { createHash } from "node:crypto";
import { headers } from "next/headers";
import { sessionEnv } from "@/lib/env";

export async function clientIp(): Promise<string> {
  const h = await headers();
  return h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "unknown";
}

/** Salted, truncated hash: enough to correlate abuse, not to identify anyone. */
export function hashIp(ip: string): string {
  let salt = "techthrone";
  try {
    salt = sessionEnv().SESSION_SECRET;
  } catch {
    /* unsalted in misconfigured dev */
  }
  return createHash("sha256").update(`${salt}:${ip}`).digest("hex").slice(0, 16);
}

export async function requestIpHash(): Promise<string> {
  return hashIp(await clientIp());
}
