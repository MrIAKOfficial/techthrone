import { CodeChallengeMethod, OAuth2Client } from "google-auth-library";
import { authEnv } from "@/lib/env";

/** Google OAuth authorization-code flow with PKCE. */

function client(redirectUri: string) {
  const env = authEnv();
  return new OAuth2Client({
    clientId: env.NEXT_PUBLIC_GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_OAUTH_CLIENT_SECRET,
    redirectUri,
  });
}

export async function buildAuthUrl(redirectUri: string, state: string) {
  const c = client(redirectUri);
  const { codeVerifier, codeChallenge } = await c.generateCodeVerifierAsync();
  const url = c.generateAuthUrl({
    access_type: "online",
    scope: ["openid", "email", "profile"],
    state,
    prompt: "select_account",
    code_challenge_method: CodeChallengeMethod.S256,
    code_challenge: codeChallenge,
  });
  return { url, codeVerifier };
}

export interface GoogleIdentity {
  email: string;
  name: string;
}

export async function exchangeCode(redirectUri: string, code: string, codeVerifier: string): Promise<GoogleIdentity> {
  const c = client(redirectUri);
  const { tokens } = await c.getToken({ code, codeVerifier, redirect_uri: redirectUri });
  if (!tokens.id_token) throw new Error("Google did not return an ID token");
  const ticket = await c.verifyIdToken({ idToken: tokens.id_token, audience: authEnv().NEXT_PUBLIC_GOOGLE_CLIENT_ID });
  const p = ticket.getPayload();
  if (!p?.email || !p.email_verified) throw new Error("Google account email is not verified");
  return { email: p.email.toLowerCase(), name: p.name ?? p.email };
}
