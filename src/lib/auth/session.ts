/**
 * HMAC-SHA256 signed cookies using Web Crypto, so the same code runs in
 * proxy.ts and in route handlers. The session carries only the email; the
 * role is always re-read from the Staff tab.
 */

export const SESSION_COOKIE = "tt_session";
export const OAUTH_COOKIE = "tt_oauth";
export const SESSION_TTL_S = 12 * 60 * 60;

export interface SessionPayload {
  e: string; // email
  iat: number;
  exp: number;
}

export interface OAuthPayload {
  state: string;
  verifier: string;
  next: string;
  exp: number;
}

const enc = new TextEncoder();

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromB64url(s: string): Uint8Array {
  const pad = s.length % 4 === 0 ? "" : "=".repeat(4 - (s.length % 4));
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + pad);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
    keyCache.set(secret, k);
  }
  return k;
}

export async function sign(payload: object, secret: string, purpose: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(`${purpose}.${body}`)));
  return `${body}.${b64url(sig)}`;
}

/** Returns the payload if the signature is valid and it has not expired. crypto.subtle.verify is constant-time. */
export async function verify<T extends { exp: number }>(token: string | undefined, secret: string, purpose: string, nowS = Math.floor(Date.now() / 1000)): Promise<T | null> {
  if (!token) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  try {
    const sigBytes = fromB64url(sig);
    const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sigBytes as BufferSource, enc.encode(`${purpose}.${body}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(body))) as T;
    if (typeof payload.exp !== "number" || payload.exp < nowS) return null;
    return payload;
  } catch {
    return null;
  }
}

export function newSession(email: string, nowS = Math.floor(Date.now() / 1000)): SessionPayload {
  return { e: email.toLowerCase(), iat: nowS, exp: nowS + SESSION_TTL_S };
}

export const verifySession = (token: string | undefined, secret: string) => verify<SessionPayload>(token, secret, "session");
export const signSession = (p: SessionPayload, secret: string) => sign(p, secret, "session");
export const verifyOAuth = (token: string | undefined, secret: string) => verify<OAuthPayload>(token, secret, "oauth");
export const signOAuth = (p: OAuthPayload, secret: string) => sign(p, secret, "oauth");

/** Only same-site relative paths are allowed as post-login redirects. */
export function safeNext(next: string | null | undefined): string {
  if (!next || !next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return "/";
  if (next.startsWith("/api/") || next.startsWith("/signin")) return "/";
  return next;
}
