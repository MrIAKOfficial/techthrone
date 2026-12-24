# TechThrone — ISP Billing System

Subscription billing and customer management for a small ISP reseller:
packages bought at a base price and resold monthly in advance, with bills
delivered as WhatsApp links.

- **Stack:** Next.js 16 (App Router), React 19, TypeScript strict, Tailwind v4
- **Database:** one Google Sheets workbook, one tab per table, via a hand-rolled REST client
- **Coordination:** Upstash Redis — ledger lock, idempotency, rate limits, read cache
- **Auth:** Google Sign-In; the Staff tab is the directory; roles owner / manager / collector / viewer
- **Hosting:** Vercel `bom1`, nightly encrypted backup to Vercel Blob

| Document | What |
|---|---|
| [PROPOSAL.md](PROPOSAL.md) | Data model, operations, billing rules, decisions |
| [docs/SETUP.md](docs/SETUP.md) | Google Cloud, workbook, OAuth, Upstash, first run |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Vercel, env vars, cron, backup and restore |

```bash
npm install
npm run setup:workbook -- --owner-email you@gmail.com
npm run dev
npm run typecheck && npm run lint && npm test
```

## Where things live

```
src/proxy.ts                 route protection (Next 16 middleware)
src/lib/pipeline/            executeWrite — the single write path, lock, transaction
src/lib/domain/              operations (customers, billing, admin, imports) and derived views
src/lib/sheets/              REST client, row codec, setup-workbook logic
src/lib/schema.ts            typed workbook schema — the source of truth for tabs and columns
src/lib/testing/             fake Sheets client, in-memory world, local demo seed
src/app/                     screens, server actions, public /bill route, cron
scripts/                     setup-workbook, decrypt-backup, dev-session
tests/                       vitest suites
```
