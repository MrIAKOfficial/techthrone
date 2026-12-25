import { describe, expect, it } from "vitest";
import { newSession, safeNext, signSession, verifySession, signOAuth, verifySession as vs } from "@/lib/auth/session";
import { isPublicPath } from "@/proxy";

const SECRET = "x".repeat(40);

describe("session cookie", () => {
  it("round-trips and lowercases the email", async () => {
    const token = await signSession(newSession("Owner@Example.com"), SECRET);
    expect((await verifySession(token, SECRET))?.e).toBe("owner@example.com");
  });

  it("rejects tampering, wrong secret, expiry and cross-purpose tokens", async () => {
    const token = await signSession(newSession("a@b.com"), SECRET);
    const [body, sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ e: "owner@b.com", iat: 0, exp: 9e9 })).toString("base64url");
    expect(await verifySession(`${forged}.${sig}`, SECRET)).toBeNull();
    expect(await verifySession(`${body}.${sig}`, "y".repeat(40))).toBeNull();
    expect(await verifySession(await signSession({ e: "a@b.com", iat: 0, exp: 10 }, SECRET), SECRET)).toBeNull();
    const oauth = await signOAuth({ state: "s", verifier: "v", next: "/", exp: 9e9 }, SECRET);
    expect(await vs(oauth, SECRET)).toBeNull();
    expect(await verifySession(undefined, SECRET)).toBeNull();
    expect(await verifySession("garbage", SECRET)).toBeNull();
  });
});

describe("redirects and public paths", () => {
  it("only allows same-site relative next paths", () => {
    expect(safeNext("/customers?chip=w1")).toBe("/customers?chip=w1");
    expect(safeNext("//evil.com")).toBe("/");
    expect(safeNext("https://evil.com")).toBe("/");
    expect(safeNext("/\\evil.com")).toBe("/");
    expect(safeNext(null)).toBe("/");
  });

  it("exposes only sign-in, auth, bills, the customer account pages and the self-guarded cron", () => {
    for (const p of ["/signin", "/api/auth/callback", "/api/auth/google", "/bill/INV-00001", "/bill/INV-00001/pdf", "/api/cron/nightly", "/account", "/account/C-0001"]) {
      expect(isPublicPath(p)).toBe(true);
    }
    for (const p of ["/", "/customers", "/api/export", "/staff", "/billing", "/settings", "/accounts", "/invoices"]) {
      expect(isPublicPath(p)).toBe(false);
    }
  });
});
