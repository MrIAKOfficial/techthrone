# Setup

Everything here is a one-time manual step. Allow about 30 minutes. All services
used have free tiers that comfortably fit a small ISP reseller.

## 0. Prerequisites

- Node.js 20.9 or newer (`node -v`)
- A Google account that will own the workbook
- `npm install` in the project folder

## 1. Google Cloud project and Sheets API

1. Open <https://console.cloud.google.com/> and create a project (e.g. `techthrone`).
2. **APIs & Services → Library** → enable **Google Sheets API**.

## 2. Service account (the app's access to the workbook)

1. **IAM & Admin → Service Accounts → Create service account**. Name it
   `techthrone-sheets`. No roles are needed.
2. Open it → **Keys → Add key → Create new key → JSON**. A file downloads.
3. From that file copy:
   - `client_email` → `GOOGLE_SERVICE_ACCOUNT_EMAIL`
   - `private_key` → `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` (keep the `\n`
     sequences; wrap the whole value in double quotes in `.env.local`)
4. Store the JSON file somewhere safe, then delete it from Downloads.

## 3. The workbook

1. Create an empty Google Sheet (e.g. "TechThrone Billing").
2. Copy its ID from the URL — the part between `/d/` and `/edit` — into
   `SPREADSHEET_ID`.
3. **Share → add the service account email → Editor.**

> ⚠️ This is the single most common setup failure. If the workbook is not
> shared with the service account as **Editor**, everything else looks right
> and every tab comes back empty or the app reports a 403/404 from Google.

Do **not** add formulas, extra columns in the middle, or date formatting to the
tabs. The app stores facts only and addresses columns by position. You may add
columns at the far right of a tab if you need scratch notes, and you may read
or filter the sheet freely.

## 4. Google Sign-In (OAuth client)

1. **APIs & Services → OAuth consent screen**: User type **External**, app
   name "TechThrone Billing", your support email. Scopes: none beyond the
   defaults (`openid`, `email`, `profile`). Publish the app ("In production")
   so sign-in does not expire after 7 days; these scopes need no Google review.
2. **APIs & Services → Credentials → Create credentials → OAuth client ID →
   Web application.**
   - Authorised redirect URIs:
     - `http://localhost:3000/api/auth/callback`
     - `https://YOUR-DOMAIN/api/auth/callback` (add once you know it — see DEPLOYMENT.md)
3. Copy **Client ID** → `NEXT_PUBLIC_GOOGLE_CLIENT_ID` and **Client secret** →
   `GOOGLE_OAUTH_CLIENT_SECRET`.

## 5. Upstash Redis (lock, idempotency, rate limits, read cache)

1. <https://console.upstash.com/> → **Create database** → Redis, region
   **ap-south-1 (Mumbai)** to sit next to Vercel's `bom1`.
2. From **REST API** copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
   (If you add Upstash through the Vercel marketplace instead, it injects
   `KV_REST_API_URL` / `KV_REST_API_TOKEN`; the app accepts those too.)

Without Redis the app falls back to an in-process store **in local development
only**. Production refuses to write without it, because the ledger lock must be
shared by every server instance.

## 6. Secrets

Generate each with `openssl rand -base64 32` (or any password manager's
32-byte generator):

- `SESSION_SECRET` — signs the session cookie and salts IP hashes
- `CRON_SECRET` — protects the nightly backup endpoint (production)
- `BACKUP_ENCRYPTION_KEY` — encrypts backups (production). **Store a copy
  outside Vercel** (password manager). Without it no backup can be opened.

## 7. `.env.local`

```bash
cp .env.example .env.local
# fill in the values from steps 2–6
```

If you ran the local demo, `.env.local` currently contains demo settings —
replace the whole file, and make sure `TECHTHRONE_DEMO` is removed.

## 8. Create the tabs and the first owner

```bash
npm run setup:workbook -- --owner-email you@gmail.com --owner-name "Your Name"
```

This creates every tab, writes headers, freezes the header row, adds dropdowns
for status columns, formats date and phone columns as plain text, seeds the
Settings keys, and adds you as the first `owner`. It is safe to re-run at any
time: it never touches existing data rows. Use `--dry-run` to see what it
would do.

## 9. Run it

```bash
npm run dev
```

Open <http://localhost:3000>, sign in with the owner Google account, then:

1. **Settings** → set `brand_name`, `support_whatsapp`, `payment_methods`.
   Leave `app_url` empty locally.
2. **Packages** → add what you resell (base price = what you pay the parent
   company, sell price = what the customer pays).
3. **Customers** → add customers, or **Import / Export** → import a CSV.
4. **Staff** → add the Google accounts of anyone else who needs access.

## Checks

```bash
npm run typecheck
npm run lint
npm test
npm audit
```

All four must pass before every commit (CI runs them too).

## Local demo (no Google account needed)

For a look around before setting anything up:

```bash
# .env.local
TECHTHRONE_DEMO=1
TECHTHRONE_DEMO_EMAIL=demo@example.com
SESSION_SECRET=any-string-of-at-least-32-characters-long
```

`npm run dev`, then mint a session cookie with
`npm run dev-session -- demo@example.com` and set it in the browser
(DevTools → Application → Cookies → `tt_session`). The demo workbook lives in
memory, is seeded with sample customers through the real pipeline, and resets
when the server restarts. Demo mode cannot activate in a production build.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Every tab empty / "403" / "404" from Google | Workbook not shared with the service account as Editor, or wrong `SPREADSHEET_ID` |
| "Workbook is missing tabs" | Run `npm run setup:workbook` |
| Sign-in says "not on the staff list" | Add the account in Staff (or re-run setup with `--owner-email`) — email must match exactly and status must be `active` |
| `redirect_uri_mismatch` from Google | The exact callback URL is not in the OAuth client's authorised redirect URIs |
| "data issue … stored as a Sheets date serial" on the dashboard | Someone typed a date into the sheet by hand; re-enter it as text `YYYY-MM-DD` (or prefix with `'`) |
| `Invalid environment for …` in logs | The named variable is missing or malformed; the message lists which |
