import { z } from "zod";

/**
 * Environment validation, split per area so a script only requires the
 * variables it actually uses. Each getter parses once and memoises.
 */

function normalisePrivateKey(raw: string): string {
  let key = raw.trim();
  // Strip surrounding quotes that Vercel's UI or a copy-paste may keep.
  if ((key.startsWith('"') && key.endsWith('"')) || (key.startsWith("'") && key.endsWith("'"))) {
    key = key.slice(1, -1);
  }
  // Literal "\n" sequences → real newlines.
  key = key.replace(/\\n/g, "\n").replace(/\r\n/g, "\n");
  return key;
}

const nonEmpty = (name: string) => z.string({ error: `${name} is required` }).trim().min(1, `${name} is required`);

const sheetsSchema = z.object({
  GOOGLE_SERVICE_ACCOUNT_EMAIL: nonEmpty("GOOGLE_SERVICE_ACCOUNT_EMAIL").email(),
  GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY: nonEmpty("GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY")
    .transform(normalisePrivateKey)
    .refine((k) => k.includes("BEGIN PRIVATE KEY") && k.includes("END PRIVATE KEY"), {
      message: "GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY does not look like a PEM private key",
    }),
  SPREADSHEET_ID: nonEmpty("SPREADSHEET_ID").regex(/^[A-Za-z0-9_-]{20,}$/, "SPREADSHEET_ID looks wrong"),
});

const authSchema = z.object({
  NEXT_PUBLIC_GOOGLE_CLIENT_ID: nonEmpty("NEXT_PUBLIC_GOOGLE_CLIENT_ID"),
  GOOGLE_OAUTH_CLIENT_SECRET: nonEmpty("GOOGLE_OAUTH_CLIENT_SECRET"),
});

const sessionSchema = z.object({
  SESSION_SECRET: nonEmpty("SESSION_SECRET").min(32, "SESSION_SECRET must be at least 32 characters"),
});

const redisSchema = z.object({
  url: z.string().url(),
  token: z.string().min(1),
});

const cronSchema = z.object({
  CRON_SECRET: nonEmpty("CRON_SECRET").min(16, "CRON_SECRET must be at least 16 characters"),
});

const backupSchema = z.object({
  BACKUP_ENCRYPTION_KEY: nonEmpty("BACKUP_ENCRYPTION_KEY").refine(
    (v) => Buffer.from(v, "base64").length === 32,
    "BACKUP_ENCRYPTION_KEY must be 32 random bytes, base64-encoded",
  ),
});

const blobSchema = z.object({
  BLOB_READ_WRITE_TOKEN: nonEmpty("BLOB_READ_WRITE_TOKEN"),
});

const pushSchema = z.object({
  NEXT_PUBLIC_VAPID_PUBLIC_KEY: nonEmpty("NEXT_PUBLIC_VAPID_PUBLIC_KEY"),
  VAPID_PRIVATE_KEY: nonEmpty("VAPID_PRIVATE_KEY"),
  /** A contact URL (or mailto:) the push services can use; the app's own address is fine. */
  VAPID_SUBJECT: nonEmpty("VAPID_SUBJECT").refine((v) => /^(https:\/\/|mailto:)/.test(v), "VAPID_SUBJECT must start with https:// or mailto:"),
});

const businessSchema = z.object({
  BUSINESS_TZ: z
    .string()
    .default("Asia/Karachi")
    .refine((tz) => {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: tz });
        return true;
      } catch {
        return false;
      }
    }, "BUSINESS_TZ is not a valid IANA time zone"),
});

export class EnvError extends Error {
  constructor(area: string, issues: string[]) {
    super(`Invalid environment for ${area}:\n  - ${issues.join("\n  - ")}`);
    this.name = "EnvError";
  }
}

function parse<T extends z.ZodType>(area: string, schema: T, source: Record<string, unknown>): z.infer<T> {
  const result = schema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      area,
      result.error.issues.map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message)),
    );
  }
  return result.data;
}

function memo<T>(fn: () => T): (() => T) & { reset: () => void } {
  let cached: { value: T } | undefined;
  const get = () => (cached ??= { value: fn() }).value;
  get.reset = () => {
    cached = undefined;
  };
  return get;
}

const blank = (v: string | undefined) => (v && v.trim() !== "" ? v : undefined);

export const sheetsEnv = memo(() => parse("Google Sheets", sheetsSchema, process.env));
export const authEnv = memo(() => parse("Google Sign-In", authSchema, process.env));
export const sessionEnv = memo(() => parse("Session", sessionSchema, process.env));
export const cronEnv = memo(() => parse("Cron", cronSchema, process.env));
export const backupEnv = memo(() => parse("Backup", backupSchema, process.env));
export const blobEnv = memo(() => parse("Vercel Blob", blobSchema, process.env));
export const pushEnv = memo(() => parse("Push notifications", pushSchema, process.env));
export const businessEnv = memo(() => parse("Business", businessSchema, { BUSINESS_TZ: blank(process.env.BUSINESS_TZ) }));

/** Upstash variables, accepting Vercel KV's names too. Returns null when unset. */
export const redisEnv = memo(() => {
  const url = blank(process.env.UPSTASH_REDIS_REST_URL) ?? blank(process.env.KV_REST_API_URL);
  const token = blank(process.env.UPSTASH_REDIS_REST_TOKEN) ?? blank(process.env.KV_REST_API_TOKEN);
  if (!url && !token) return null;
  return parse("Upstash Redis", redisSchema, { url, token });
});

export const isProduction = () => process.env.NODE_ENV === "production";

/** Exposed for tests. */
export const _internal = { normalisePrivateKey };
