# Final changes (launch build)

## Landing page price = Rs 1499 (server-enforced)
- `projects.js`: page creation + wallet charge happen in ONE database transaction (user row locked). Not enough balance -> nothing is created, nothing is charged (HTTP 402).
- If connecting the bot fails after payment, the page is removed and Rs 1499 is refunded automatically (once only).
- Creates an order (amount 1499) and a `purchase` transaction; shown in Orders / Transactions.
- `projects-ui.js`: price + wallet balance shown on the BUY NOW form; button disabled with a clear message if balance is too low. Wallet refreshes after purchase.

## Gift codes
- Rule already enforced in the database (`UNIQUE (gift_code_id, telegram_id)` + row lock): one Telegram ID can use one code only once. `max_uses` = how many different people can use it.
- NEW: after 15 wrong codes in an hour a user is locked for 1 hour (stops code guessing). Limiter memory is cleaned automatically.

## Security
- `/api/create-client` was open to anyone -> now admin only. Legacy client landing page: all values escaped (XSS). Client webhooks get a secret token (new clients).
- `trust proxy` enabled (rate limits / audit logs saw Railway's proxy IP before).
- Security headers, JSON error handler (no stack traces), `/api/*` 404 as JSON, crash guards for stray errors.
- DB pool: timeouts + statement_timeout so nothing can hang forever.

## Speed
- index.html / projects-ui.js served pre-compressed (brotli/gzip, ~180 KB -> ~35 KB) with ETag (304 on repeat opens).
- CSS: removed live backdrop blur on header/nav/overlays and the per-frame glowing-shadow animation (main cause of scroll lag on phones); lighter list rendering; touch-action tuned.

## /start message + buttons (earlier work)
See BOT_START_MESSAGE.md.
