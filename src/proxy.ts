import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";

/**
 * Route protection (Next 16's renamed middleware). Everything requires a
 * valid signed session except the public paths below. Whether the account is
 * still an active staff member is checked again server-side on every page and
 * inside every write.
 */

// /account is the customers' own bills page (signed link, or ID + WhatsApp number).
const PUBLIC_PREFIXES = ["/signin", "/api/auth/", "/bill/", "/account/"];
// Vercel Cron cannot sign in; the route checks CRON_SECRET itself.
const SELF_GUARDED_PREFIXES = ["/api/cron/"];

export function isPublicPath(pathname: string): boolean {
  return [...PUBLIC_PREFIXES, ...SELF_GUARDED_PREFIXES].some((p) => pathname === p.replace(/\/$/, "") || pathname.startsWith(p));
}

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (isPublicPath(pathname)) return NextResponse.next();

  const secret = process.env.SESSION_SECRET;
  const session = secret && secret.length >= 32 ? await verifySession(req.cookies.get(SESSION_COOKIE)?.value, secret) : null;
  if (session) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthenticated" }, { status: 401 });
  }
  const url = new URL("/signin", req.url);
  if (pathname !== "/") url.searchParams.set("next", pathname + search);
  const res = NextResponse.redirect(url);
  res.cookies.delete(SESSION_COOKIE);
  return res;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|robots.txt|sw.js|manifest.webmanifest|icon-192.png|icon-512.png|badge-96.png|apple-icon.png).*)"],
};
