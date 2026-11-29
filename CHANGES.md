# v4 — landing pages, templates, logo upload, edit, analytics, bot error (read this first)

## What was in the upload / what was NOT
Received: `server.js, projects.js, projects-ui.js, project-schema.js, integrations.js, landing-page.js, landing-templates.js, package.json, CHANGES.md, CHANGES_v2.md`, the preview screen recording and the analytics screenshot.
**Not received (so not inspected, not changed):** `index.html`, `secure.js`, `landing.html`, `project-theme.js`, `logo.png`, and the earlier `tests/` folder. The GitHub link could not be read from my environment (fetch rate-limited, no internet in the sandbox). Keep your own copies of those files.
Originals are untouched in `_original_backup/`.

## Files changed
`landing-templates.js`, `landing-page.js`, `projects.js`, `projects-ui.js`, `project-schema.js` (+ new `tests/`). **Unchanged, byte-identical:** `server.js`, `integrations.js`. The Telegram webhook route, `handleJoinRequest`, `sendWithRetry`, `eventFromJoin` (Join Request -> DB -> Meta Subscribe, dedup, retry) are byte-identical to the original.

## What changed
1. **Preview = published page.** `renderProjectPage` now calls the same `renderLandingTemplate` used by `/preview/landing/:key`. The old "channel name + JOIN NOW only" page is gone. Live pages add only: the tracked `<button data-join>`, Pixel (PageView/ViewContent), optional Turnstile, spinner/toast. Design CSS is identical (tested; computed styles compared in a browser).
2. **Your Services -> Your Landing Pages.** Services is a short menu with one "Your Landing Pages" entry (+ non-landing services). The new screen shows totals, a 14-day chart, best performer, a search box and one card per page: name, channel, design, status, EDIT, ANALYTICS, COPY LINK, PREVIEW; Back works at every level.
3. **Four design cards** (thumbnail, name, PREVIEW, BUY NOW) inside "+ NEW LANDING PAGE". Preview is a full-screen view with Back and creates nothing. BUY NOW saves the selection (`/api/landing/select`) and continues into the existing create form with that design. **Your own selection screen inside `index.html` was not available, so I could not change it**; the new cards live in the overlay. If you want them on the main screen, `index.html` must call `GDXProjects.openList()` / the cards flow, or send me that file.
4. **Logo upload** replaces the Image URL field (create + edit): type + size check (PNG/JPG/WebP, max 1 MB), preview before saving, stored in PostgreSQL (`project_logos`), served from `/p/<id>/logo` with `nosniff` + CSP, type checked by magic bytes (SVG refused). Old pages keep their saved https image link.
5. **Edit**: landing page name (new, optional), channel name, channel URL, logo (replace/remove), Pixel ID, new CAPI token (blank keeps the saved one; a changed Pixel/token is checked with Meta before saving), test event code, design, Turnstile. Bot and channel cannot be changed.
6. **Analytics** (per page, reference style): Total/Today visitors, Total/Today clicks, JOIN NOW clicks, Join Requests, Clicked but Left; Conversion / Join Request / Left rates (CTR removed). Download HTML, Send Test Event and Recent Activity removed (backend routes `/html` and `/test-event` still exist, owner-only, unused by the UI). Kept: Bot & Channel Connection, Check Connection, Campaign Visitors (breakdown), Funnel, CAPI delivery counts, "Recent Meta (CAPI) results".
   Definitions: *Visitors* = unique visitors (page views shown under it). *Total Clicks* = every tracked JOIN NOW tap. *JOIN NOW Clicks* = people who tapped. *Join Requests* = rows in `join_events` (real `chat_join_request`, saved before Meta is called). *Clicked but Left* = tapped, no Join Request, and the last tap is older than the window (default 60 min = 30 min invite-link life + 30 min grace; `JOIN_ATTRIBUTION_WINDOW_MIN`). A request that arrives later is never "left". Taps still inside the window are "pending", shown separately. *Left Rate* = left / (joined + left).
7. **Bot assignment.** See below.
8. Schema (additive, automatic at start): `projects.page_name`, table `project_logos`; optional index change via env flag. Nothing dropped by default.
9. Removed the theme (accent/background) card from the form: the four designs are fixed to match your recording. Stored theme values are untouched.

## Bot assignment: root cause (from the code, NOT confirmed against your live DB)
Two separate database rules exist: **one bot = one page** (`ux_projects_bot`, global, correct) and **one page per (owner, channel)** (`ux_projects_owner_channel`). When the second rule fired, the code answered "This bot or channel is already used in another project." under the *bot token* field, so a brand-new bot looked blocked. A new bot for a channel you already use hits exactly that. Now: a reused bot is refused with a message that says so (naming your own page, never someone else's); a channel you already use is reported as a **channel** problem on the Channel ID field. Real duplicate protection is unchanged. If you want several pages on one channel with different bots, set `ALLOW_MULTI_PAGE_PER_CHANNEL=1` (drops only that index; the bot rule stays). Check your data: `SELECT public_id, owner_telegram_id, bot_id, bot_username, channel_id FROM projects;`.

## Tests actually run
- `node tests/run.js`: **41/41** (real code; mocked Telegram/Meta, in-memory store, test-only `secure` stub): renderer parity x4, logo safety, analytics formulas, three bot identities across users, channel/bot conflict messages, logo upload/limits/ownership/rate limit, edit + Pixel/token checks, list isolation, no token in responses.
- `tests/browser/e2e.py`: **67/67** in headless Chromium (mobile viewport) against the real route code + real dashboard JS: Services -> Landing Pages -> 4 cards -> previews + Back -> Buy Now -> validation -> logo checks/preview -> create -> analytics -> Check Connection -> list -> search -> Edit -> published page vs preview -> attribution payloads (campaign/ad set/ad/UTM/fbclid, same session on JOIN NOW, Telegram redirect, unresolved macros discarded, preview sends nothing) -> refresh persistence -> pause/delete. Screenshots in `evidence/`.
## NOT tested (needs your environment)
Real PostgreSQL (new SQL: clicked-but-left CTE, overview query, migration, `project_logos`), real Telegram, real Meta CAPI/Pixel, your real `index.html`/`secure.js`, real Telegram WebApp, server restart on Railway, multi-user load. The earlier R1-R3 test files were not provided, so the join/CAPI regression suite was not re-run (that code is byte-identical to the original). Analytics numbers in browser tests are fixed test data.
## Security: done / remaining
Done: owner check on every new route (404 for others), logo magic-byte validation, 1 MB cap, upload rate limit, nosniff/CSP on logos, HTML-escaping, URL allow-list for images, tokens encrypted and never returned/logged, parameterised SQL. Not done / risks: no CSRF token (auth is Telegram initData header, not cookies), webhook/rate-limit code from before unchanged, no virus scan or image re-encoding of logos, `/health` etc. unchanged. Not "unhackable"; get a review before big ad spend.

---
# Merge notes (this build)
Merged onto the real repo (`index.html`, `secure.js`, `landing.html` present). See PROGRESS.md. Changes beyond v4: index.html "YOUR SERVICES · YOUR LANDING PAGES" button;
projects-ui.js no longer adds a 5th nav tab; `scripts/staging-verify.js` + `npm run staging:verify`.

---
# Design & UX pass
See DESIGN_CHANGES.md. Presentation only (index.html, projects-ui.js); no backend changes.

---
# Design v2 + admin-set /start message
See DESIGN_CHANGES.md and BOT_START_MESSAGE.md.
