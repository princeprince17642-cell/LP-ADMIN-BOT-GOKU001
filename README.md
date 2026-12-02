# LP-ADMIN-BOT-GOKU001 (with the payment system)

Telegram Mini App + bot (Node.js / Express / PostgreSQL). This version adds a deposit system:
**manual UPI** and **USDT on BNB Smart Chain (BEP20)**. No UPI payment gateway is integrated, and TRC20 is not offered.

> **Status:** the code has been tested only against mocks (in-memory database, mock block explorer, recorded Telegram
> messages, real Chromium for the UI). It has **not** been run against a real PostgreSQL database, a real blockchain
> explorer or the real Telegram API. Do a staging run first (section 6). Nothing here has been deployed.

## 1. What is in this project
| Area | Files |
|---|---|
| Existing app (unchanged unless listed) | `integrations.js`, `landing-*.js`, `landing.html`, `projects*.js`, `project-schema.js`, `secure.js`, `start-message.js`, `logo.png`, `*.md` notes |
| Modified | `server.js` (payment wiring, migration on start, fixed support link), `index.html` (Add Funds, deposit detail, history, admin payments), `package.json` (`test:e2e` script) |
| New payment modules | `payments-core.js` (validation, amounts, BEP20 verifier), `payments-service.js` (lifecycle, idempotent crediting, admin actions), `payments-repo-pg.js` (SQL + migrations), `payments-routes.js` (HTTP routes) |
| New docs / tests | `PAYMENTS.md`, `README.md`, `tests/run.js`, `tests/fake-repo.js`, `tests/e2e-server.js`, `tests/e2e-deposit.py`, `tests/fixtures/server.js.orig` (copy of the original `server.js`, used only to prove the tracking code is unchanged) |

Meta Pixel, Conversions API and Subscribe tracking were not touched (`server.js` tracking code and `integrations.js` are identical to the original).

## 2. Requirements
* Node.js **18 or newer** (uses built-in `fetch`)
* PostgreSQL (the same database the app already uses)
* Telegram bot token and your Telegram user ID (already required by the app)

## 3. Install and run
```bash
npm install          # installs express and pg
npm start            # node server.js
npm test             # 53 mocked backend tests (no database/network needed)
npm run test:e2e     # optional browser test; needs python3 + playwright + chromium
```
The server reads its settings from environment variables only. There is no `.env` file in this archive; never commit one.

## 4. Environment variables
**Existing (unchanged):** `BOT_TOKEN`, `ADMIN_TELEGRAM_ID`, `DATABASE_URL`, `PORT`, `PUBLIC_BASE_URL`, `TELEGRAM_WEBHOOK_SECRET`,
`TOKEN_ENCRYPTION_KEY`, `RAILWAY_VOLUME_MOUNT_PATH`, `TURNSTILE_*`, `META_API_VERSION`, `JOIN_ATTRIBUTION_WINDOW_MIN`,
`ALLOW_MULTI_PAGE_PER_CHANNEL`, `ANALYTICS_TIMEZONE`.
`SUPPORT_URL` is **no longer read**: the CONTACT SUPPORT button always opens https://t.me/iamgoku007.

**New (payments).** Set only what you need. A method with missing/invalid settings is switched off and the admin sees which variable names are missing:

| Variable | Method | Required | Notes |
|---|---|---|---|
| `UPI_ID` | UPI | yes | your UPI ID, e.g. `name@bank` |
| `UPI_QR_IMAGE_URL` | UPI | no | `https://` URL of your QR image |
| `UPI_PAYEE_NAME` | UPI | no | shown in the UPI app |
| `USDT_BEP20_WALLET_ADDRESS` | USDT | yes | receiving wallet, `0x` + 40 hex characters |
| `USDT_BEP20_TOKEN_CONTRACT` | USDT | yes | official USDT BEP20 contract. **You must supply and verify it yourself; it is not defaulted** |
| `BLOCKCHAIN_EXPLORER_API_KEY` | USDT | yes | Etherscan API V2 key (covers BNB Smart Chain, chain id 56) |
| `USDT_INR_RATE` | USDT | yes | INR per 1 USDT, e.g. `90`. You control it; nothing is guessed |
| `BEP20_MIN_CONFIRMATIONS` | USDT | no | default 15 |
| `USDT_BEP20_DECIMALS` | USDT | no | default 18 |
| `USDT_AMOUNT_TOLERANCE` | USDT | no | default 0 (exact amount required) |
| `BLOCKCHAIN_EXPLORER_API_URL` | USDT | no | default `https://api.etherscan.io/v2/api` |
| `DEPOSIT_MIN_INR`, `DEPOSIT_MAX_INR` | both | no | defaults 10 and 100000 |
| `PAYMENT_PROOF_MAX_BYTES` | both | no | default 3 MB, maximum 5 MB |

`ADMIN_TELEGRAM_ID` is the only account that can approve/reject deposits. Secrets are never sent to the browser, never put in
logs and never shown to users.

## 5. Database migration
Runs **automatically on start**, after the existing tables are created. It is additive and safe to re-run: no `DROP`,
`DELETE`, `TRUNCATE` or rewrite of existing rows; existing balances, transactions and deposits are untouched.

* `deposits`: new nullable columns (`method`, `expected_usdt`, `received_amount`, `ref_value`, `submitted_at`, `verified_at`, `reviewed_by`, `review_note`, `reject_reason`, `auto_verification`, `updated_at`). Old rows have `method = NULL` and show as plain "Deposit".
* `transactions`: new nullable column `deposit_id`.
* New tables: `deposit_proofs` (screenshots, stored in the database as bytes), `admin_audit_log`.
* New indexes that block double credits and reuse: one credit per deposit; one UTR/TXID per pending/verifying/approved deposit; unique exact USDT amount per open deposit; unique deposit reference (skipped with a log line if old data already has duplicates).
* Stored deposit statuses stay `pending`, `completed`, `failed`, plus the new `verifying`. Everything is mapped to Pending / Under Verification / Successful / Rejected in the UI.
* If the migration fails, payments are disabled and the rest of the app keeps running (see the start-up log).

## 6. Staging deployment (do this before production)
1. **Back up** the production database: `pg_dump "$DATABASE_URL" > backup.sql`.
2. Create a **separate staging service and a staging database** (restore the backup into it). Use a separate test bot token and your own Telegram ID as `ADMIN_TELEGRAM_ID`. Do not point staging at the production database.
3. Deploy this folder to staging and set the variables from section 4. Start it and confirm the log shows `Payments ready`.
4. Open the Mini App as admin: the **ADMIN: PAYMENTS** panel should list no missing variables (or only the warnings you accept).
5. Verify with small amounts:
   * UPI: create a deposit, pay it, submit the UTR, upload a screenshot, approve it as admin; confirm the balance rises once, the history shows Successful, and Telegram messages arrive.
   * Reject a deposit with a reason; confirm the user sees it and the balance is unchanged.
   * USDT: create a deposit, send the **exact** USDT amount shown on BNB Smart Chain, submit the TXID; confirm automatic approval only after enough confirmations. Try a wrong amount, wrong token and a reused TXID; confirm each is refused.
   * Confirm CONTACT SUPPORT opens https://t.me/iamgoku007 inside Telegram.
   * Confirm existing features (orders, gift codes, landing pages, tracking) behave as before.
6. Only after staging passes, deploy to production using the same steps (backup first).

**Rollback:** redeploy the previous version. The new columns/tables are ignored by the old code and no data is lost. Do not drop the new tables if any real deposits were recorded.

## 7. How USDT amounts are matched
Each USDT deposit gets a unique exact amount (the INR amount converted at `USDT_INR_RATE`, rounded up to the cent, plus a 0.0001-0.0099 tag).
The payment must be exactly that amount, in the configured token, to the configured wallet, on BSC, after the deposit was created, with enough confirmations.
Any other amount is rejected (over- or under-payments are not credited; the user is told to contact support). This prevents someone claiming another person's public transfer.
Screenshots and UTRs are never trusted on their own: UPI deposits always wait for an admin; USDT deposits are credited only after on-chain verification.

## 8. Tests: what they do and do not prove
* `npm test`: 53 tests with a mock database, mock explorer and recorded notifications, plus 5 tests that run the real `payments-repo-pg.js` code against a recording stub (they check statement/parameter consistency, migration re-runnability and the BEGIN/lock/credit/COMMIT order, but **never execute SQL on PostgreSQL**) (UPI flow, UTR/TXID duplicates, double-credit, wrong wallet/token/amount, confirmations, uploads, admin authorization, support link, additive migration, Meta code unchanged).
* `npm run test:e2e`: 16 checks in real Chromium (390 px) against the real `index.html` and payment modules, with a stand-in server.
* **Not tested:** real PostgreSQL (the SQL and the unique indexes have never executed on a database engine), the real explorer API, real Telegram delivery and the Telegram WebView, `server.js` as a running process, load/concurrency on a real database, and any previously existing regression suite (none was included in the archive).
