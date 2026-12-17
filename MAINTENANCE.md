# Multiple pages per channel + monthly maintenance

## Rules
- Creation price is unchanged (Rs 1,499 in code; referral discount unchanged). It includes the first 30 days.
- Maintenance: Rs 1,000 per page per 30 days, from the existing wallet, recorded in `transactions` (type `purchase`).
- Pages that already exist get 30 free days from the first start of this version. Auto-renewal is OFF for them.
- Early renewal adds 30 days to the current expiry. Renewing an expired page gives 30 days from the payment.
- Auto-renewal charges up to 10 minutes before expiry, once per cycle. If the balance is short, nothing is taken, the owner is told, and it is NOT retried. The owner renews manually.
- Enabling auto-renewal on an already expired page does not charge it; renew once manually.
- After downtime, auto-renewal still catches pages that expired up to 3 days earlier.
- Paused pages still follow their maintenance settings (auto-renew ON is charged).
- Expired page: public page, view tracking and new invite links are blocked. Data, analytics, editing and the URL are kept. Join requests from links issued before expiry (30 minute life) are still recorded.
- Telegram messages come from your main bot (BOT_TOKEN); a user who never started or blocked it cannot receive them.

## One bot, several pages
Multiple pages may target the same owner and channel. Each page has a unique public ID/URL and must use a different Telegram bot, because the existing architecture assigns one webhook to each bot. The bot/channel pair is verified independently for each page.

## Database changes (automatic on start, no rows deleted)
- `projects`: add `maint_started_at`, `maint_expires_at`, `auto_renew`, `maint_auto_failed_for`.
- New tables `maintenance_payments` (history, unique `idem_key`) and `maintenance_notices` (message queue).
- The unique index `ux_projects_bot` is retained so a bot cannot be attached to multiple page webhooks.
- Unique index `ux_projects_owner_channel` is dropped.

## Deploy
1. Back up: `pg_dump "$DATABASE_URL" > backup.sql` (or Railway > PostgreSQL > Backups).
2. Staging first: a copy of the database, a DIFFERENT `BOT_TOKEN`, and a changed `RAILWAY_DOMAIN` in `server.js` (it is hardcoded; otherwise staging points webhooks at production). Keep the same `TOKEN_ENCRYPTION_KEY`.
   A database copy holds real users and real page bot tokens, so do not create, edit or delete copied pages in staging; use new test bots.
3. Deploy the files (keep your `assets/` folder and Railway variables). Look for `Project schema ready` in the log. If you see `Project feature setup failed`, stop and check before taking payments.
4. Tell existing users about the 30-day period.

## Rollback (read before doing it)
Old code recreates the unique bot index at start and has no `/api/tgbot` route. If any pages share a bot
(`SELECT bot_id FROM projects GROUP BY bot_id HAVING COUNT(*) > 1;`), rolling back breaks their join tracking and the old startup migration fails.
In that case fix forward. Old code also ignores maintenance expiry.

## Live test checklist (not possible offline)
1. Start log is clean; an old page opens and shows Active with a date about 30 days away.
2. Create 2 pages with one bot and channel; join through each link; each page counts only its own join and Meta Test Events shows it.
3. Delete one of them; join through the other.
4. Staging only: `UPDATE projects SET maint_expires_at = NOW() + INTERVAL '2 days' WHERE public_id = '...';` expect one reminder within a minute.
5. Same with `+ INTERVAL '5 minutes'` and auto-renew ON: one Rs 1,000 deduction. Repeat with balance below 1,000: failure message, no deduction.
6. Set `NOW() - INTERVAL '1 minute'`: page blocked; renew; same URL works again. Restart the service: no repeat charge or message.

## Current code integration
The maintenance module is initialized from `projects.setup().init()`, its owner-only routes are mounted with the existing Telegram auth, and its scheduler runs once per minute in the Railway web process. It uses `BOT_TOKEN` for Telegram notices. Public pages and new tracking/invite requests are blocked after expiry; the project row and all analytics remain intact. The page creation form stores the selected auto-renew preference in the same project insert transaction.
