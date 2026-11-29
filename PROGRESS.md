# PROGRESS — LP-ADMIN-BOT-GOKU001 (merged build)

## State
- Base = GitHub `main` ZIP (LP-ADMIN-BOT-GOKU001-main.zip). Verified byte-identical to `lp-admin-update.zip/_original_backup` for server.js, integrations.js,
  projects.js, landing-page.js, landing-templates.js, projects-ui.js, project-schema.js, package.json => update is a clean overlay, NO merge conflicts.
- Merged = repo main + v4 files (landing-templates, landing-page, projects, projects-ui, project-schema) + v4 tests/evidence/DEPLOY_AND_ROLLBACK.
  server.js, integrations.js, secure.js, landing.html, logo.png unchanged. Old CHANGES.md kept as CHANGES_v3.md; empty stray file `{` removed (0 bytes).
- Mine (this session): index.html — replaced the "coming next" note with a YOUR SERVICES · YOUR LANDING PAGES button that lazy-loads /projects-ui.js and calls GDXProjects.openList();
  projects-ui.js — no longer injects a 5th bottom-nav tab (nav is a fixed 4-column grid; it would wrap), skips its own header button if #openServices exists;
  scripts/staging-verify.js — staging-only DB check (refuses to run without STAGING_CONFIRM, refuses if URL == DATABASE_URL).
- Bot assignment: v4 fix kept (bot_in_use / channel_in_use, 23505 mapped by constraint). Session-1 patch superseded (docs/bot-fix-session1.patch.reference).

## Tests actually run
- `node tests/run.js` on merged tree: 41/41 PASS (unit + mocked Telegram/Meta + in-memory store).
- real secure.js AES-GCM encrypt/decrypt roundtrip: PASS. index.html inline JS parses; all server JS syntax-checks.
- NOT run (blocked): real PostgreSQL (none here, no network, `pg` not installed), real Telegram, real Meta, Chromium browser suite (tests/browser/e2e.py), Railway staging.
- Static SQL review of the new analytics/overview/logo SQL: parameter counts and columns match the schema; no error found. Not executed.

## Blocked / pending
1. Run `scripts/staging-verify.js` against a COPY of the production DB (needs STAGING_DATABASE_URL).
2. Run browser suite where Chromium exists (tests/browser/e2e.py) and re-check the new #openServices button on the real index.html.
3. Live Telegram webhook (staging bot) + live Meta Test Events.
4. Decide: deleting a page hard-deletes its tracking rows (ON DELETE CASCADE) — add soft-delete/confirmation before go-live if history must survive.
5. Security items from v4 notes: no CSRF token (Telegram initData header auth), logos not re-encoded.
## Exact next step
Create a staging Railway service + a pg_dump copy DB, set TOKEN_ENCRYPTION_KEY etc., run `npm run staging:verify`, then the browser suite. Do NOT deploy to production.

---
## Test run (this session) — merged build, Chromium available at /opt/pw-browsers
- `node tests/run.js`: 41/41 PASS (unit + mocked Telegram/Meta + in-memory store). Includes webhook -> DB-first -> single Subscribe, dedup, retry, ownership, bot/channel conflicts.
- `tests/browser/e2e.py` (stub host page, mocked DB/Telegram/Meta): 67/67 PASS. (Needed `tests/browser/big.png`, a >1 MB fixture missing from the update ZIP; generated and added.)
- `tests/browser/real-index-e2e.py` (NEW, loads the REAL merged index.html, mocked backend): 18/18 PASS — 4-tab nav intact on one row, no 5th tab, YOUR SERVICES button -> Your Landing Pages -> 4 cards, Buy Now keeps design, no Image URL field, Orders/Account/Home still open, no JS errors.
- Still NOT tested: real PostgreSQL, live Telegram webhook, live Meta (Test Events), Railway staging, real Telegram WebApp initData auth.
Run: `PORT=4010 node tests/browser/server.js &` then `python3 tests/browser/e2e.py` and `python3 tests/browser/real-index-e2e.py`.

---
## Session — design & UX pass (see DESIGN_CHANGES.md)
- Presentation-only: index.html + projects-ui.js. Backend/tracking/public landing pages untouched (cmp-verified).
- Tests after the pass: unit 41/41; browser e2e 67/67; real-index 18/18; layout audit 12 screens x 6 widths PASS.
- New helpers: tests/browser/shots.py (screenshots), layout-audit.py, restart-server.py.
- Not verified: rendering inside the real Telegram webview on devices.
- Still open from before: real PostgreSQL staging run (scripts/staging-verify.js), live Telegram/Meta tests, soft-delete decision.

---
## Design v2 + /start feature
- Reverted flat redesign; restored original labels. New glow/glass polish layer (index.html, projects-ui.js). See DESIGN_CHANGES.md.
- New: start-message.js + server.js wiring (admin-only /set, /reset; webhook secret_token; table bot_settings). See BOT_START_MESSAGE.md.
- Tests: unit 49/49, e2e 67/67, real-index 18/18, layout audit PASS. server.js itself cannot be executed here (express/pg not installed) — syntax-checked; logic covered through start-message.js tests.
- Needs live check after staging deploy: /start default, /set, /reset with account 8343576029.
