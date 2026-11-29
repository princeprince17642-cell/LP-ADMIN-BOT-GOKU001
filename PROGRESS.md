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
