# TechThrone — Proposal

Spec-first summary of what is being built, written before code. The build brief
(`techthrone-build-spec.md`) is authoritative; this document records how it is
interpreted and every decision the brief left open.

---

## 1. Shape of the system

```
Browser (staff, phone-first)          Customer's phone
        │  Google Sign-In                    │  wa.me link → /bill/INV-00042?k=…
        ▼                                    ▼
 src/proxy.ts  ── session cookie check ── public: /signin, /api/auth/*, /bill/*, /api/cron/*
        │
 Server Components (read)            Server Actions (write)
        │                                    │
 snapshot cache (Redis, short TTL)    executeWrite()  ── the single write path
        │                                    │   ├─ idempotency  (Redis)
        └────────────┬───────────────────────┘   ├─ ledger lock  (Redis)
                     ▼                           └─ one atomic spreadsheets.batchUpdate
            Hand-rolled Sheets REST client (google-auth-library JWT → fetch, retry)
                     ▼
            One Google Sheets workbook, one tab per table
```

Nightly cron → encrypted JSON backup of the whole workbook → Vercel Blob.

## 2. Data model

Exactly the tabs and columns in brief §5. Facts only, no formulas.

| Tab | Kind | ID format |
|---|---|---|
| Customers | mutable rows | `C-0001` |
| Packages | mutable rows | `PKG-001` |
| Invoices | mutable status only | `{invoice_prefix}-00001` (default `INV`) |
| Payments | append-only | `PAY-000001` |
| Expenses | append-only | `EXP-00001` |
| Staff | mutable rows | `S-001` |
| Settings | key/value | — |
| Audit_Log | append-only | `AUD-0000001` |

IDs are sequential per table (max existing suffix + 1), generated **inside the
ledger lock against a fresh read**, so two writers can never mint the same ID.
Row numbers are used only transiently inside the lock to address a row for the
`updateCells` request; they are never stored or exposed.

Cell encoding: text (including dates, phone numbers, IDs) is written as
`stringValue`, so Sheets never parses it into a date serial or strips a leading
zero, and never evaluates a leading `=`. Money is written as `numberValue`
(integer rupees). `is_active` is a boolean. Reads use `UNFORMATTED_VALUE`.
If a human types a date into the sheet and Sheets stores a serial, the reader
converts it back to `YYYY-MM-DD` and reports a data issue on the dashboard.

Derived, never stored: `days_left`, expired, expiry buckets, profit, margin,
active counts, MRR, collection rate, churn.

## 3. The write pipeline

`executeWrite(deps, { requestId, actor, operation, input })`, exactly brief §2:

1. Idempotency check (`idem:{spreadsheetId}:{requestId}`) → stored result returned.
2. Acquire the ledger lock (`lock:{spreadsheetId}`, `SET NX PX 30000`, random
   token, compare-and-delete release via Lua). Waits up to 15s, then fails with
   "busy, try again".
3. Idempotency check again.
4. Fresh read of every schema tab (never the cache).
5. If `requestId` already appears in any tab's `request_id` column → the write
   committed but its result was never stored. The operation's `recover()` builds
   the result from the sheet; nothing is re-applied.
6. `operation.plan(ctx)` validates against the snapshot and queues changes on a
   transaction (`insert`, `update`, `remove`, `addSheet`, `audit`).
7. Guards: changes without an audit row → throw. More than 20s since the lock
   was acquired → refuse. Then one `batchUpdate` with every change.
8. Invalidate the read cache (errors logged, not thrown), store the result
   (7-day TTL), release the lock.

Errors are not stored under the request ID, so a corrected resubmission can
succeed. The browser generates one `requestId` (UUID) per form submission and
reuses it on retry, so double-taps and network retries are safe.

Permissions are checked inside the operation (`operation.permission`), before
the lock is taken, and again implicitly because the actor is resolved from the
Staff tab server-side, never from the client.

## 4. Operations

| Operation | Permission | Effect |
|---|---|---|
| `package.create` / `package.update` | `packages.write` | Packages row |
| `customer.create` / `customer.update` | `customers.write` | Customers row |
| `customer.setStatus` | `customers.write` | `account_status` (suspend / reactivate / cancel), reason required |
| `invoice.generate` | `invoices.generate` | new Invoices row, customer `bill_status=unpaid`, `last_invoice_no`. If an unpaid invoice already exists it is reused (no write) unless `replace` is set, which voids it and issues a new one |
| `invoice.void` | `invoices.void` | invoice `status=void`, customer `bill_status=paid` if nothing else is open |
| `payment.record` | `payments.record` | Payments row with margin snapshot, invoice paid, customer period from invoice, `bill_status=paid`. With no open invoice, one is generated and paid in the same atomic write |
| `payment.reverse` | `payments.reverse` | new negative Payments row with `reverses_payment_id`, invoice back to unpaid, customer `activated_on`/`expires_on` restored from the original payment's audit `before_json` |
| `expense.record` / `expense.reverse` | `expenses.write` | Expenses rows (reversal = negative row, notes reference the original) |
| `staff.upsert` | `staff.manage` | Staff row; the last active owner cannot be demoted or disabled |
| `settings.update` | `settings.manage` | Settings rows |
| `import.commit` | `import` | backup tab + batched customer upsert, one atomic write |
| `import.rollback` | `import` | restore rows from the backup tab, delete rows the import created |

Every operation writes at least one Audit_Log row with actor id and role,
before/after JSON (truncated to fit a cell), reason and a hashed IP.

## 5. Billing rules

Prepaid. `days_left = expires_on − today`, today in `Asia/Karachi`.

Bill generation locks the next period onto the invoice:

```
daysLeft > 0  → period_from = expires_on
daysLeft <= 0 → period_from = today      (also when expires_on is empty)
period_to     = same date next month       (billing_cycle "monthly", the default)
              = period_from + duration_days (billing_cycle "days")
amount        = package_amount + Σ extra_charges
package_amount defaults to package.sell_price; both can be edited when sending
due_on        = issued_on + invoice_due_days
```

Monthly terms follow the calendar (28–31 days). Customers.billing_day keeps the
renewal day so a customer billed on the 31st gets 28 Feb, then 31 Mar — not a
drift to the 28th. It is set from the first term (or a hand-set expiry) and
moves to today's day when a lapsed customer restarts.

Extra charges (wire change, router repair; negative = discount) are stored as
JSON on the invoice (`extra_charges`). Re-sending an open bill with edited
lines updates it in place and writes an `invoice.edit` audit row. Payments
snapshot the full bill amount; booked profit is amount − package base price,
so charges count as income (record their costs as expenses).

"Activate now, pay later" (`invoice.activate_credit`, owner/manager via the
`credit.grant` permission) starts the term on the open bill without a payment
and stamps `credit_activated_on`; the bill becomes an outstanding due with a
promised `due_on`. Dues are separate from the one open bill, so the next month
can be billed and paid while dues remain. Paying a due settles it without
moving the term (its payment audit row records `term_moved: false`, so it can
be reversed in any order); voiding a due is a write-off (`invoice.write_off`)
that leaves the term alone. `bill_status` stays unpaid while any bill or due
is unpaid.

Payment accounts live in the `payment_accounts` setting, one per line
(`Name | Account holder | Account number`), and appear on unpaid bills, the
PDF and the WhatsApp message.

Payment is the only thing that moves `expires_on`, and it copies the
invoice's period verbatim. Paying early never loses days.

Reversal rules: only a payment that is not itself a reversal and has not been
reversed; only the customer's latest effective payment (reverse later ones
first) so the restored term is unambiguous.

Expiry views (cumulative): Active `>7`, `≤1`, `≤2`, `≤3`, `≤7` (all `>= 0`),
Expired `<0`, Unpaid `bill_status != paid`. Each chip shows a count.
Suspended/cancelled customers are excluded from the expiry chips and shown
under their own chip.

## 6. Bill delivery

"Send bill" → `invoice.generate` → token (32 random bytes hex) on the row →
`https://wa.me/{whatsapp}?text={message with {app_url}/bill/{invoice_no}?k={token}}`.
The bill page (HTML) and `/bill/{no}/pdf` are generated on every request from
the current row, so a paid bill shows PAID. Token compared with
`crypto.timingSafeEqual`; a wrong token gets a friendly HTML page (404). The
public route is rate-limited per hashed IP.

No automated WhatsApp sending is built or promised (brief §7).

PDF: a small dependency-free PDF writer (Helvetica, one page). The brief's
dependency list has no PDF library, and a bill is a handful of text lines.

## 7. Auth

Google OAuth authorization-code flow with PKCE, hand-rolled on
`google-auth-library` (`OAuth2Client.getToken` + `verifyIdToken`). The email
must be verified and be an `active` row in Staff. Session = HMAC-SHA256-signed
cookie (`httpOnly`, `secure`, `sameSite=lax`, 12h) holding only the email; the
role is re-read from Staff (cached snapshot) on every request so demotion and
disabling take effect within the cache TTL, and every write re-reads Staff
fresh inside the lock.

`src/proxy.ts` rejects requests without a valid session. Public: `/signin`,
`/api/auth/*` (start, callback, sign-out), `/bill/*`. `/api/cron/*` is also
excluded from the session check because Vercel Cron cannot sign in; it is
guarded by `CRON_SECRET` instead.

Roles (brief §8):

| Permission | owner | manager | collector | viewer |
|---|:-:|:-:|:-:|:-:|
| customers.read / packages.read | ✓ | ✓ | ✓ | ✓ |
| payments.read, expenses.read, reports.read, export | ✓ | ✓ | | ✓ |
| customers.write, packages.write, invoices.void, payments.reverse, expenses.write, import | ✓ | ✓ | | |
| invoices.generate, payments.record | ✓ | ✓ | ✓ | |
| staff.manage, settings.manage | ✓ | | | |

## 8. Decisions the brief left open

- **`SESSION_SECRET`** env var added (32+ random bytes) for the session cookie
  HMAC and the IP-hash salt. Not `NEXT_PUBLIC_`.
- **`BLOB_READ_WRITE_TOKEN`** is required by `@vercel/blob`; Vercel injects it
  when a Blob store is connected.
- **Redis in local dev:** if Upstash variables are missing and
  `NODE_ENV !== 'production'`, an in-process memory store is used with a
  warning. Production refuses to start writes without Redis.
- **Reports:** "Booked profit" = Σ `profit_at_payment`; "Cash net" = collected −
  expenses. Collection rate = paid ÷ (issued − void) for invoices issued in the
  month. Churn = customers whose term ended in the month and have not renewed,
  plus cancellations, ÷ customers active at the start of the month.
- **Import rollback** only touches rows whose `request_id` is still the
  import's (untouched since); a created customer that now has invoices or
  payments is not deleted. Skipped rows are listed.
- **Tailwind** uses `@tailwindcss/turbopack` as the brief's devDependencies
  indicate; versions bumped to the current patch (4.3.5).
- **`@vercel/blob` is `^3.0.1`, not the brief's `^2.9.0`:** `npm audit` flags
  every 2.x release (a vulnerable nested `zod` via `@vercel/oidc`). Backups are
  written with `access: "private"`.
- **Writes are never blindly retried.** The REST client retries reads on
  429/5xx but `batchUpdate` only on 429; an ambiguous failure (5xx, dropped
  connection) is settled by the pipeline re-reading the workbook under the
  lock and looking for the request_id.
- **Read cache** is keyed by a generation counter bumped after each commit, so
  a slow reader can never put stale data back under the live key.
- **Exports never include bill tokens** (they are capability secrets).
- **Remind** (a wa.me link to the customer) is shown only to roles that can
  generate bills; viewers stay strictly read-only.
- **Imports** are capped at 2,000 rows / 900 KB to stay under Next's 1 MB
  server-action body limit.
- **Local demo mode** (`TECHTHRONE_DEMO=1`, ignored when
  `NODE_ENV=production`) runs every screen against an in-memory workbook seeded
  through the real pipeline.
