import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { buildAuthUrl } from "@/lib/auth/google";
import { OAUTH_COOKIE, safeNext, signOAuth } from "@/lib/auth/session";
import { sessionEnv } from "@/lib/env";

export const dynamic = "force-dynamic";

/** Start Google Sign-In: state + PKCE verifier in a short-lived signed cookie. */
export async function GET(req: NextRequest) {
  try {
    const origin = req.nextUrl.origin;
    const state = randomBytes(16).toString("hex");
    const { url, codeVerifier } = await buildAuthUrl(`${origin}/api/auth/callback`, state);
    const cookie = await signOAuth(
      { state, verifier: codeVerifier, next: safeNext(req.nextUrl.searchParams.get("next")), exp: Math.floor(Date.now() / 1000) + 600 },
      sessionEnv().SESSION_SECRET,
    );
    const res = NextResponse.redirect(url);
    res.cookies.set(OAUTH_COOKIE, cookie, { httpOnly: true, secure: origin.startsWith("https"), sameSite: "lax", path: "/api/auth", maxAge: 600 });
    return res;
  } catch (err) {
    console.error("[auth] start failed", err);
    return NextResponse.redirect(new URL("/signin?error=config", req.url));
  }
}
