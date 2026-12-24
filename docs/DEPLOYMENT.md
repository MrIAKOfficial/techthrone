# Deployment (Vercel, region bom1)

Complete [SETUP.md](SETUP.md) first and confirm the app works locally against
the real workbook.

## 1. Before every deploy

```bash
npm audit            # must report 0 high/critical
npm run typecheck && npm run lint && npm test
```

Next.js has shipped critical advisories, including an authorization bypass in
middleware — and this app's route protection lives in `src/proxy.ts`. Keep
`next` on the latest patch of the current minor (`npm view next version`), and
re-run `npm audit` after every dependency change.

## 2. Create the Vercel project

1. Push the repository to GitHub (private).
2. <https://vercel.com/new> → import the repository. Framework: Next.js
   (auto-detected). No build settings to change.
3. `vercel.json` pins functions to **`bom1` (Mumbai)** and registers the
   nightly cron. Nothing to set in the UI for either.

## 3. Storage

- **Upstash Redis**: either paste the variables from SETUP step 5, or
  Vercel → Storage → Marketplace → Upstash → Redis, region Mumbai (injects
  `KV_REST_API_URL` / `KV_REST_API_TOKEN`).
- **Vercel Blob** (backups): Vercel → Storage → Create → **Blob**, access
  **Private**, connect it to the project. This injects `BLOB_READ_WRITE_TOKEN`.

## 4. Environment variables (Production)

Vercel → Project → Settings → Environment Variables:

| Variable | Value |
|---|---|
| `GOOGLE_SERVICE_ACCOUNT_EMAIL` | service account email |
| `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY` | the whole PEM including `-----BEGIN…` / `-----END…`. Pasting it with literal `\n` or with real line breaks both work — the app normalises it |
| `SPREADSHEET_ID` | workbook ID |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | OAuth client ID (public by design) |
| `GOOGLE_OAUTH_CLIENT_SECRET` | OAuth client secret |
| `SESSION_SECRET` | 32+ random bytes |
| `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` | unless injected by the integration |
| `CRON_SECRET` | 32 random bytes — Vercel Cron sends it as `Authorization: Bearer …` automatically |
| `BACKUP_ENCRYPTION_KEY` | 32 random bytes, base64. Keep a copy in a password manager |
| `BLOB_READ_WRITE_TOKEN` | injected by the Blob store |
| `BUSINESS_TZ` | `Asia/Karachi` |

Never prefix a secret with `NEXT_PUBLIC_` — that ships it to every browser.
Do **not** set `TECHTHRONE_DEMO` in Vercel (it is ignored in production anyway).

Deploy (Vercel → Deployments → Redeploy) after changing variables.

## 5. Domain and sign-in

1. Note the production URL (e.g. `https://techthrone.vercel.app`, or add a
   custom domain under Settings → Domains).
2. Google Cloud → Credentials → your OAuth client → add the authorised
   redirect URI `https://YOUR-DOMAIN/api/auth/callback`.
3. Sign in, open **Settings** and set `app_url` to `https://YOUR-DOMAIN`.
   Bill links in WhatsApp messages use it; without it they use whatever host
   the operator happened to be on.

## 6. After the first deploy — verify

- [ ] `/signin` loads; signing in with a non-staff Google account is refused
- [ ] Owner sign-in works; Dashboard shows no "missing tabs" warning
- [ ] Create a test package and customer, **Send bill** → WhatsApp opens with
      the bill link; the link opens on a phone **without** signing in
- [ ] Change one character of the `k=` token → friendly "Bill not found"
- [ ] **Record payment** → expiry moves; the same bill link now shows PAID
- [ ] **Reverse** the test payment → negative row in Payments, expiry restored
- [ ] Vercel → Settings → Cron Jobs → run `/api/cron/nightly` once → response
      `{"ok":true,…}` and a `backups/techthrone-….ttb` file in the Blob store
- [ ] Decrypt that backup locally (below)
- [ ] Open the app at 390px wide (phone): tables become cards

## 7. Nightly backup and restore

The cron (`0 21 * * *` UTC = 02:00 Pakistan time) reads every tab, gzips,
encrypts with AES-256-GCM and writes `backups/techthrone-<timestamp>.ttb` to
the private Blob store. A backup nobody can open is not a backup — test it:

```bash
# file downloaded from the Blob dashboard, or its URL (uses BLOB_READ_WRITE_TOKEN)
npm run decrypt-backup -- backups/techthrone-20261225T020000.ttb --out backup.json --csv-dir restore
```

`restore/` then holds one CSV per tab. To restore: create a fresh workbook,
share it with the service account, `File → Import` each CSV into a tab with
the same name (Import location: *Replace current sheet*; uncheck *Convert text
to numbers, dates and formulas*), point `SPREADSHEET_ID` at it, and run
`npm run setup:workbook` to re-apply dropdowns and formatting.

Blob free tier is ample (backups are small and compressed). Prune old backups
from the Blob dashboard occasionally if you like.

## 8. Free-tier fit

| Service | Usage | Free tier |
|---|---|---|
| Vercel Hobby | a few thousand requests/day, 1 daily cron | Hobby allows daily crons; functions in `bom1` |
| Google Sheets API | reads are cached ~60s in Redis and invalidated on every write; each write is 2–3 calls | 300 reads/min/project |
| Upstash Redis | a few commands per page view and write | 500K commands/month |
| Vercel Blob | one small file per night | 1 GB storage |

> Vercel Hobby is for non-commercial use under Vercel's terms. If the business
> outgrows that, Vercel Pro is the paid step; nothing in the app changes.

## 9. Rotating secrets

- `SESSION_SECRET`: change it and redeploy → everyone is signed out.
- `CRON_SECRET`: change and redeploy; Vercel picks it up automatically.
- `BACKUP_ENCRYPTION_KEY`: old backups need the **old** key — keep it.
- Service-account key: create a new key, update the variable, redeploy, then
  delete the old key in Google Cloud.
- Staff leaving: set them to `disabled` in **Staff**. Their next request is
  refused (writes check the Staff tab fresh, inside the lock).
