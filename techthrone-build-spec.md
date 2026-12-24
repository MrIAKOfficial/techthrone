# TechThrone — ISP Billing System

**Build brief for Claude Code.** Read this entire file before writing any code.

You are building a subscription billing and customer management system for a
small ISP reseller in Pakistan. The operator buys internet packages from parent
companies at a base price and resells them to household customers at a markup,
billed monthly in advance.

This system is modelled on an existing, working project by the same owner (a
hostel shared-expense tracker). **Its architecture is not up for
reinterpretation** — the write pipeline, the atomic batch write, the audit
requirement and the Sheets client design are all load-bearing and must be
reproduced. Where this brief and your instincts disagree, follow the brief.

---

## 1. Non-negotiable constraints

| Area | Decision |
|---|---|
| Framework | Next.js 16.x (App Router), React 19.x, TypeScript strict |
| Styling | Tailwind CSS v4 |
| Node | `>=20.9`, declared in `engines` |
| Database | **Google Sheets** — one workbook, one tab per table |
| Sheets access | Hand-rolled REST client. **Do not use the `googleapis` SDK** |
| Auth | Google Sign-In (OAuth), per-person roles |
| Coordination | Upstash Redis — distributed lock, idempotency, rate limiting |
| Validation | `zod`, at every boundary including environment variables |
| Tests | `vitest`, with a fake Sheets client and in-memory stores |
| Hosting | Vercel, region `bom1` (Mumbai — closest to Pakistan) |
| Cost | Everything must fit free tiers |

Dependencies should stay close to:

```json
{
  "dependencies": {
    "@upstash/redis": "^1.41.1",
    "@vercel/blob": "^2.9.0",
    "google-auth-library": "^11.4.1",
    "next": "16.5.3",
    "react": "19.3.1",
    "react-dom": "19.3.1",
    "zod": "^4.6.7"
  },
  "devDependencies": {
    "@tailwindcss/turbopack": "4.3.3",
    "tailwindcss": "4.3.3",
    "tsx": "^4.23.16",
    "typescript": "^5",
    "vitest": "^5.1.2",
    "eslint": "^10",
    "eslint-config-next": "16.5.3"
  }
}
```

**Security:** run `npm audit` before the first commit and after every dependency
change. Next.js has shipped critical advisories (RSC remote code execution, and
an authorization bypass in middleware). Middleware is where this app's auth
lives, so a vulnerable Next version is an open door. Do not pin an old minor.

---

## 2. Why Sheets needs a write pipeline

Google Sheets has no transactions, no unique constraints and no row locking.
Two staff recording payments at the same moment will corrupt a balance. The
existing project solves this and you must copy the solution.

`spreadsheets.batchUpdate` is the only atomic primitive available: Google
applies **all** subrequests or **none**. Everything else is built on that.

### The single write path

Every write that touches money or customer state goes through one function:

1. **Idempotency check** — a repeated request ID returns the stored result
2. **Acquire the ledger lock** in Redis (one lock per workbook)
3. **Check idempotency again** — a twin request may have finished while waiting
4. **Fresh read of the whole workbook** — never from cache, always under the lock
5. **If the request ID already appears in the sheet** → recover, do not re-apply
6. **Plan** — the operation validates against the snapshot and queues row changes
7. **One atomic `batchUpdate`** containing every change plus at least one audit row
8. **Store the result** under the request ID, release the lock

Additional rules the pipeline enforces by itself:

- An operation that changes data but queues **no audit row** throws. No silent writes.
- If more than ~20 seconds have passed since the lock was acquired, refuse to
  write. The lock TTL is 30s; writing after it could have expired risks a
  second writer having taken it.
- Cache invalidation happens after commit, still under the lock, and a failure
  there is logged rather than thrown — the write already succeeded.

### Money is never edited in place

Corrections and reversals are **new rows** that reference the original. A
payment recorded wrongly is reversed, not overwritten. This keeps the ledger
auditable and makes every historical total reproducible.

---

## 3. No formulas in the workbook

The earlier attempt at this system put `ARRAYFORMULA` columns in the Packages
tab to calculate profit. **Do not do this.** The pipeline rewrites whole rows on
update, which destroys spilled array formulas.

Every derived value — profit, margin, active customer counts, days remaining,
monthly recurring revenue — is computed in TypeScript from the snapshot. The
sheet stores facts only.

---

## 4. Data conventions

**Dates** are plain `YYYY-MM-DD` **text**, never Sheets date serials. Vercel
runs in UTC, the business runs in UTC+5, and date serials shift across that
boundary. A customer whose service "expired yesterday" because of a timezone
bug is a support call. Read with `valueRenderOption: UNFORMATTED_VALUE`.

**Timestamps** are ISO-8601 strings with the business offset.

**Money** is stored as an integer number of rupees. No floats, no currency
symbols in cells.

**IDs** are generated by the app, never derived from row numbers. Row numbers
shift; IDs do not. Use a readable prefix per table (`C-0001`, `INV-00042`).

**`request_id`** column on every tab that the pipeline writes to. This is what
makes replay detection possible.

**Status fields** are only for states a human sets (`suspended`, `cancelled`).
Anything derivable from a date must be derived. `expired` is
`expires_on < today`, computed at read time — never a stored flag, because a
stored flag needs a nightly job to stay true and will drift.

---

## 5. Workbook schema

One tab per table. First row is headers. The app addresses columns by a typed
schema definition, not by reading the header row.

### `Customers`
```
customer_id, name, whatsapp, email, address, area,
package_id, connection_type, activated_on, expires_on,
bill_status, last_invoice_no, account_status, joined_on,
notes, request_id
```
- `whatsapp` — digits only with country code (`923001234567`). Normalise
  `03001234567` → `923001234567` on input.
- `expires_on` — **the field everything derives from**
- `account_status` — `active` | `suspended` | `cancelled`
- `bill_status` — `paid` | `unpaid`

### `Packages`
```
package_id, package_name, speed, base_price, sell_price,
duration_days, is_active, parent_company, notes, request_id
```
- `base_price` — what the operator pays the parent company
- `sell_price` — what the customer pays
- Profit and margin are **computed**, not stored

### `Invoices`
```
invoice_no, customer_id, package_id, package_name, amount, currency,
issued_on, due_on, period_from, period_to, status, token,
created_at, paid_on, request_id
```
- `token` — random hex, used to secure the public bill URL
- `status` — `unpaid` | `paid` | `void`
- The service period is **locked onto the invoice when it is generated**, so if
  the customer pays four days later, the dates on the bill they are holding and
  the dates the system activates are identical

### `Payments` — append-only
```
payment_id, customer_id, invoice_no, package_id, amount,
base_price_at_payment, sell_price_at_payment, profit_at_payment,
method, paid_on, period_from, period_to, recorded_by,
reverses_payment_id, notes, request_id
```
- The three `_at_payment` columns snapshot the economics at that moment. When
  prices change next year, historical margin stays correct.
- `method` — `easypaisa` | `jazzcash` | `bank` | `cash` | `other`
- A reversal is a new row with a negative amount and `reverses_payment_id` set

### `Expenses` — append-only
```
expense_id, date, category, parent_company, amount,
related_package_id, invoice_ref, recorded_by, notes, request_id
```
What the operator pays out: parent company bills, hardware, fuel, salaries.

### `Staff`
```
staff_id, email, name, role, status, added_on, notes, request_id
```
- `email` — the Google account that signs in
- `role` — `owner` | `manager` | `collector` | `viewer`
- `status` — `active` | `disabled`

### `Settings`
```
key, value, description
```
Seed keys: `brand_name`, `currency`, `invoice_prefix`, `invoice_due_days`,
`support_whatsapp`, `support_email`, `payment_methods`, `bill_note`, `app_url`.

### `Audit_Log` — append-only
```
audit_id, timestamp, actor_id, actor_role, action,
target_type, target_id, before_json, after_json, reason, ip_hash, request_id
```

A `scripts/setup-workbook.ts` run with `tsx` must create every tab, write
headers, apply dropdown validation and seed `Settings`. It must be safe to
re-run and must never touch existing data rows.

---

## 6. Billing rules

The business is **prepaid**: the bill comes first, the service follows.

### Generating a bill
Creates an invoice for the customer's **next** service period, sets
`bill_status = unpaid`, and returns a WhatsApp link with the bill URL already
written into the message.

### Recording a payment
The only operation that moves `expires_on` forward. It:
- appends a `Payments` row with the margin snapshot
- marks the invoice paid
- sets `activated_on` / `expires_on` from **the invoice's** locked period
- sets `bill_status = paid`

### The renewal rule — get this right
If the current term still has time left, the new term is added onto
`expires_on`. If the term has already lapsed, the new term starts today.

```
daysLeft > 0  →  period_from = expires_on
daysLeft <= 0 →  period_from = today
period_to = period_from + package.duration_days
```

Paying early must never cost the customer days. They will notice.

### Expiry views
All derived from `days_left = expires_on - today`, computed in the business
timezone (`Asia/Karachi`), never UTC:

| View | Filter |
|---|---|
| Active | `days_left > 7` |
| Expiring ≤ 1 day | `0 <= days_left <= 1` |
| Expiring ≤ 2 days | `0 <= days_left <= 2` |
| Expiring ≤ 3 days | `0 <= days_left <= 3` |
| Expiring ≤ 1 week | `0 <= days_left <= 7` |
| Expired | `days_left < 0` |
| Unpaid bill | `bill_status != paid` |

Make the buckets **cumulative**, not exact-day. "Who do I chase this week" is
the real question; exact-day buckets make the operator click four times to
answer it. Show a count badge on each.

---

## 7. WhatsApp bill delivery

There is a hard constraint here and the design must respect it.

Per WhatsApp's own documentation, a `wa.me` link can carry a phone number and
prefilled text — **it cannot attach a file**.

**Build this (free):**
1. "Send bill" generates the invoice plus a random token, both stored on the row
2. The bill lives at `/{app_url}/bill/{invoice_no}?k={token}` — the PDF is
   **generated on request, never stored**, so it always reflects current status
3. The button opens `https://wa.me/{number}?text={url-encoded message}`
4. The operator taps send in WhatsApp

The public bill route must be excluded from auth and guarded by a
constant-time token comparison. It must return a friendly HTML page, not a
stack trace, when the token is wrong.

**Do not promise automated delivery.** On Meta's Cloud API, proactive bills are
business-initiated template messages, billed from the first message. The free
tier covers only service messages inside the 24-hour window a customer opens by
messaging first. If automation is wanted later, invert it: a "Get my bill" link
in the reminder, with a webhook replying with the PDF.

---

## 8. Auth and permissions

Google Sign-In. The `Staff` tab is the directory: a Google account that is not
an `active` row there cannot get in.

| Role | Can |
|---|---|
| `owner` | everything, including staff and settings |
| `manager` | customers, packages, bills, payments, reversals, reports |
| `collector` | record payments, generate bills, view customers |
| `viewer` | read only |

Enforce permissions **server-side in the operation**, not only in the UI. Every
write records `actor_id` and `actor_role` in the audit row.

Route protection lives in `src/proxy.ts` (Next 16's renamed middleware
convention). Public paths: the sign-in page, the auth callback, and `/bill/*`.

---

## 9. Screens

- **Dashboard** — active customers, expiring this week, expired, unpaid bills;
  monthly recurring revenue, cost to parent companies, profit; collected and
  profit booked this month; a "needs attention" list
- **Customers** — table with the cumulative expiry chips, search, and per-row
  actions: Send bill, Remind, Record payment, Edit, Suspend
- **Packages** — catalog with computed profit, margin, active count, monthly profit
- **Payments** — full history with month filter and totals
- **Expenses** — what went out
- **Reports** — monthly P&L, collection rate, churn
- **Import / Export** — CSV both ways
- **Staff** — manage who can sign in (owner only)
- **Settings**

Mobile matters: the operator will use this on a phone, standing outside a
customer's house. Tables become cards below `md`. Test at 390px width.

---

## 10. Import / export

**Export** — build CSV client-side from data already loaded. Offer the raw tab
and a joined "everything the screen shows" variant.

**Import** — two-phase, and nothing is written until the operator confirms:
1. Parse the CSV
2. Validate every row: package exists (accept id *or* name), WhatsApp is usable,
   dates are `YYYY-MM-DD`
3. Show a preview — "12 new, 4 updated, 2 rejected" with a per-row reason
4. On confirm: snapshot the Customers tab to `_bak_Customers_<timestamp>`, then
   one batched upsert through the pipeline
5. Match on `customer_id`; failing that, on WhatsApp number, so a re-import
   updates rather than duplicating

Imports must be reversible by `request_id`.

---

## 11. Environment variables

```bash
# Google Sheets (service account)
GOOGLE_SERVICE_ACCOUNT_EMAIL=
GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY=   # quoted, \n preserved
SPREADSHEET_ID=

# Google Sign-In
NEXT_PUBLIC_GOOGLE_CLIENT_ID=
GOOGLE_OAUTH_CLIENT_SECRET=

# Upstash Redis (also accepts Vercel's KV_REST_API_* names)
UPSTASH_REDIS_REST_URL=
UPSTASH_REDIS_REST_TOKEN=

# Production
CRON_SECRET=
BACKUP_ENCRYPTION_KEY=                # 32 random bytes, base64
BUSINESS_TZ=Asia/Karachi
```

Validate these with `zod`, **per area**, so a script only requires the variables
it actually uses. Normalise the private key: strip surrounding quotes and
convert `\n` to real newlines — Vercel's UI mangles it otherwise.

Never prefix a secret with `NEXT_PUBLIC_`.

---

## 12. Testing

The pipeline is the part most worth testing, and it is testable because the
Sheets client and the stores are injected.

- Fake Sheets client and in-memory Redis, as test harnesses
- Cover: the renewal rule (early vs lapsed), idempotent replay of a payment,
  concurrent writes serialising on the lock, an operation missing its audit row
  being rejected, reversal maths, import validation and rollback,
  permission enforcement per role
- `npm run typecheck`, `npm run lint`, `npm test` must all pass before commit
- GitHub Actions workflow running all three

---

## 13. Deployment

`vercel.json`:
```json
{
  "$schema": "https://openapi.vercel.sh/vercel.json",
  "regions": ["bom1"],
  "crons": [{ "path": "/api/cron/nightly", "schedule": "0 21 * * *" }]
}
```

The nightly job writes an encrypted backup of the whole workbook to Vercel Blob
and is protected by `CRON_SECRET`. Provide a `scripts/decrypt-backup.ts` — a
backup nobody can open is not a backup.

The service account must be shared on the workbook as **Editor**. This is the
single most common setup failure: everything else looks correct and every tab
comes back empty.

---

## 14. Build order

Work in phases. Make each one run and pass tests before starting the next.

1. **Foundations** — project, env validation, Sheets client with retry, typed
   workbook schema, snapshot loader, `setup-workbook` script
2. **Pipeline** — Redis lock, idempotency, `executeWrite`, audit enforcement,
   plus the tests that prove replay and locking work
3. **Auth** — Google Sign-In, Staff directory, roles, `proxy.ts`
4. **Core domain** — packages, customers, invoice generation, payment recording,
   the renewal rule, reversals
5. **Screens** — dashboard, customers with expiry chips, packages, payments
6. **Billing output** — PDF bill on a token-gated route, WhatsApp links
7. **Data** — CSV import with preview and rollback, exports
8. **Operations** — nightly encrypted backup, reports, staff management

Write a `PROPOSAL.md` covering the data model, operations and billing rules
before phase 1, and keep `docs/SETUP.md` and `docs/DEPLOYMENT.md` current as you
go. The owner works spec-first; a phase is not done until its documentation is.

---

## 15. Mistakes already made on this project — do not repeat

- **Spreadsheet formulas for derived values.** Wiped by whole-row writes. Compute in code.
- **Sheets date values instead of ISO text.** Timezone drift between UTC and UTC+5.
- **Pinning an old Next.js minor.** Shipped a middleware authorization bypass
  into an app whose entire security model is middleware.
- **`googleapis` SDK.** Heavy, and its bundled auth types conflict with a
  separate `google-auth-library` dependency. The thin REST client avoids both.
- **A stored `expired` flag.** Derive it.
- **Storing only the latest payment on the customer row.** You lose history
  within three months. Payments is an append-only ledger from day one.
