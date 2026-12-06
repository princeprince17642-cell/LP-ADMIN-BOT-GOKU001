# Super Admin (Users + all Landing Pages)

Added inside the existing project. No new dependency, no new template, no change to existing tables.

## How to use
Open the Mini App as the admin account (`ADMIN_TELEGRAM_ID`, i.e. 8343576029) > **Account** > **ADMIN: USERS & LANDING PAGES** > **OPEN SUPER ADMIN**.
* **USERS**: search by Telegram ID, @username, name or page ID/name; filter (with/without/active/paused pages); sort. Tap a user for the full profile (details, pages, analytics, campaigns, orders, transactions, deposits, activity, admin changes).
* **ALL LANDING PAGES**: every page of every user, with owner. Search by page ID, name, channel, owner ID or @username. Details, PREVIEW (tracking off, works for paused pages), OPEN LIVE PAGE, PAUSE/RESUME.
* **EDIT**: design, page name, channel name, button text, channel link, logo, Pixel ID, new CAPI token, Test Event Code, Turnstile, status. **PREVIEW CHANGES** renders your unsaved edits. **SAVE & PUBLISH** updates the original record; the next screen shows proof (same record, read back from the database, rendered output, live URL check).

## Security
* All routes are `/api/admin/*`, behind the existing Telegram login (`X-Telegram-Init-Data`) + the existing `ADMIN_TELEGRAM_ID` check, re-checked inside every handler. Non-admin = 403, not logged in / forged = 401. Fails closed when `ADMIN_TELEGRAM_ID` is empty.
* Bot tokens, CAPI tokens and webhook secrets are never returned. A new CAPI token is validated with Meta and stored encrypted, like the owner flow.
* Admin cannot change owner, bot or channel through the edit route (same limits as the owner). IDs are validated; every value is a bound SQL parameter; LIKE wildcards are escaped.
* Every admin change is saved in `admin_user_audit_log` (who, which page/user, which fields; never token values) and shown under "Admin changes".

## Database
One new additive table, created automatically at start: `admin_user_audit_log`. No existing table or row is altered. Before deploying anyway: `pg_dump "$DATABASE_URL" > backup.sql`.

## Files
New: `admin-users.js`, `admin-ui.js`, `SUPER_ADMIN.md`, `tests/admin-run.js`, `tests/admin-ui-run.js`, `tests/support/*`.
Changed: `projects.js` (shared patch columns, admin-only `updateByPublicId`, shared `preparePatch`, mounts admin routes; owner behaviour identical), `server.js` (passes the existing admin check, serves `/admin-ui.js`, warns when `ADMIN_TELEGRAM_ID` is empty), `projects-ui.js` (exports `ensureStyles`), `index.html` (admin-only panel + loader), `package.json` (test scripts), `.env.example`.

## Not included on purpose
Deleting a user's page (destructive, cascades analytics), changing a page's bot/channel, banning users (no such field in the database).

## Tests
`npm run test:admin` (88 checks, HTTP against the real server code) and `npm run test:admin-ui` (browser). They use an in-memory SQLite twin of the schema and stubbed Telegram/Meta, so they never touch real data. They do NOT prove PostgreSQL-specific behaviour: do the staging check below.

## Check on Railway after deploy (5 minutes)
1. Variables: `ADMIN_TELEGRAM_ID=8343576029`, `TOKEN_ENCRYPTION_KEY` already set.
2. Start log shows "Project schema ready" and no "Admin audit table setup failed".
3. As admin: open Users, a user, a page; edit the channel name; Save; open the public URL.
4. As a normal account: the admin panel must not appear.
