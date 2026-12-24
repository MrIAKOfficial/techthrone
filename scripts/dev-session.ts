/**
 * Prints a session cookie for local testing (e.g. demo mode or curl).
 *
 *   npm run dev-session -- you@gmail.com
 *
 * Signs with SESSION_SECRET from .env.local. The email must still be an
 * active row in the Staff tab for any page to load.
 */
import { loadEnvFiles } from "./_env";

loadEnvFiles();

async function main() {
  const { sessionEnv } = await import("../src/lib/env");
  const { SESSION_COOKIE, newSession, signSession } = await import("../src/lib/auth/session");
  const email = process.argv[2];
  if (!email) throw new Error("Usage: npm run dev-session -- you@gmail.com");
  const token = await signSession(newSession(email), sessionEnv().SESSION_SECRET);
  console.log(`${SESSION_COOKIE}=${token}`);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
