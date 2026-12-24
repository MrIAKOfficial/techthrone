import { NextResponse, type NextRequest } from "next/server";
import { exchangeCode } from "@/lib/auth/google";
import { OAUTH_COOKIE, SESSION_COOKIE, SESSION_TTL_S, newSession, signSession, verifyOAuth } from "@/lib/auth/session";
import { sessionEnv } from "@/lib/env";
import { getKv, getSheets } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { hashIp } from "@/lib/server/request";
import { loadSnapshot } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

function fail(req: NextRequest, error: string) {
  const res = NextResponse.redirect(new URL(`/signin?error=${error}`, req.url));
  res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth" });
  return res;
}

export async function GET(req: NextRequest) {
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!(await rateLimit(getKv(), `signin:${hashIp(ip)}`, 20, 60_000))) return fail(req, "rate");

  const secret = sessionEnv().SESSION_SECRET;
  const flow = await verifyOAuth(req.cookies.get(OAUTH_COOKIE)?.value, secret);
  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  if (req.nextUrl.searchParams.get("error")) return fail(req, "cancelled");
  if (!flow || !code || !state || state !== flow.state) return fail(req, "state");

  let email: string;
  try {
    ({ email } = await exchangeCode(`${req.nextUrl.origin}/api/auth/callback`, code, flow.verifier));
  } catch (err) {
    console.error("[auth] code exchange failed", err);
    return fail(req, "google");
  }

  // The Staff tab is the directory. Read it fresh: a just-added account must work.
  let allowed = false;
  try {
    const snapshot = await loadSnapshot(getSheets(), { includeAudit: false });
    allowed = snapshot.staff.some((s) => s.data.email.toLowerCase() === email && s.data.status === "active");
  } catch (err) {
    console.error("[auth] staff lookup failed", err);
    return fail(req, "sheets");
  }
  if (!allowed) return fail(req, "notstaff");

  const res = NextResponse.redirect(new URL(flow.next, req.url));
  res.cookies.set(SESSION_COOKIE, await signSession(newSession(email), secret), {
    httpOnly: true,
    secure: req.nextUrl.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_S,
  });
  res.cookies.delete({ name: OAUTH_COOKIE, path: "/api/auth" });
  return res;
}
