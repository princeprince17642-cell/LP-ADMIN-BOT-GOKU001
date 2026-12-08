# GDX STORE ADMIN upgrade - what changed

## Root causes found
* **Missing Bot Token / Channel ID in edit screens**: `serialize()` never returned the bot token, `validateProjectInput` rejected `botToken`/`channelId` on PATCH, and both edit forms said "the bot and channel cannot be changed here". Fixed with owner-only and admin-only credential endpoints plus a verified bot/channel change flow.
* **Laggy design list / page editor**: every design rendered a live iframe at once (26 full web pages), and opening one page ran ~21 SQL queries one after another. Previews are now mounted only near the viewport; the queries run in parallel.

## New / changed files
| File | Purpose |
|---|---|
| `admin-center.js` (new) | Dashboard stats, gift-code list/edit/deactivate, audited balance changes, ledger. Additive schema only (`transactions.admin_id`, `transactions.reason`). |
| `analytics-range.js` (new) | Today / Yesterday / 7d / 30d / This month / Custom resolver + range SQL (visitors, clicks, real join requests, clicked-but-left). |
| `admin-center-ui.js` (new) | The single GDX STORE ADMIN screen: Dashboard, Payments, Gift Codes, Users, Landing Pages. |
| `ui-kit.js` (new) | Shared styles, date-range bar, stat cards, dependency-free SVG charts. |
| `projects.js` | `GET /api/projects/:id/credentials`, bot/channel change with Telegram verification + webhook move + rollback, range analytics routes, parallel analytics queries. |
| `admin-users.js` | `GET /api/admin/landing-pages/:id/credentials` (audited), PATCH can change bot/channel, mounts admin-center. |
| `projects-ui.js`, `admin-ui.js`, `index.html`, `server.js` | UI + routes (see below). |

## API summary
* Owner: `GET /api/projects/:id/credentials`, `PATCH /api/projects/:id` (now accepts `botToken`, `channelId`), `GET /api/landing-pages/range`, `GET /api/projects/:id/analytics-range`.
* Admin only: `GET /api/admin/landing-pages/:id/credentials`, `GET /api/admin/dashboard`, `GET|PATCH /api/admin/gift-codes[/:id]`, `POST /api/admin/users/:telegramId/balance`, `GET /api/admin/users/:telegramId/ledger`.
* Date params: `range=today|yesterday|7d|30d|month|custom` (+ `from`,`to` as YYYY-MM-DD, max 366 days).

## Definitions
* Real Join Requests = rows in `join_events` (written only by the Telegram webhook for requests made through the page's own invite links).
* Clicked But Left = visitors whose last click is in the range, who never produced a `join_events` row, and whose last click is older than the attribution window. Counted once per visitor.
* Active users (admin) = users who opened the app in the period (`users.updated_at`). Admin balance changes deliberately do not touch it.

## Tests
`npm run test:center` runs `tests/backend.test.js` (26 tests, no database needed).
Browser suite: `node tests/browser/stub-server.js` then `python3 tests/browser/ui_test.py` (needs Playwright).
These use in-memory doubles; they do not execute SQL against PostgreSQL.

---
# Resell & Earn (added later)
See `MIGRATION-RESELL-EARN.md` for backup, migration, rollback and the money-flow rules.

| File | Purpose |
|---|---|
| `earn.js` (new) | Schema, atomic commission / withdrawal / reversal logic, user routes `/api/earn/*`, admin routes `/api/admin/earn/*` |
| `earn-ui.js` (new) | The **Earn** tab (the only place earnings are shown) |
| `admin-earn-ui.js` (new) | Super Admin "Resell & Earn" tab: overview, affiliates, purchases, commissions, withdrawals + payout details, fraud signals, audit |
| `projects.js`, `admin-users.js`, `server.js` | referral code at purchase, commission after the bot connects, routes, startup migration |
| `projects-ui.js`, `index.html` | referral field in Create Landing Page, Earn tab (5-tab nav), Account untouched by earnings, policy pages |

Tests: `npm run test:center` (45 tests, real SQL via Node's built-in SQLite). Browser: `tests/browser/earn-stub.js` + `earn_ui_test.py`.
Also fixed: the create form now always loads fresh price/wallet data (it did not when reached through the design picker).
