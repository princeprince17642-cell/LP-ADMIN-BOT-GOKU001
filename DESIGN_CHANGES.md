# Design & UX pass — what actually changed

**Scope rule followed:** presentation only. No route, API, database, tracking, Telegram or Meta code was touched.
Verified byte-identical to before: `server.js`, `integrations.js`, `secure.js`, `landing.html`, `projects.js`, `project-schema.js`, `landing-page.js`, `landing-templates.js`.
Files changed: `index.html` (stylesheet replaced + label text), `projects-ui.js` (stylesheet replaced + label text + 3 inline colours).

**Public landing pages (the 4 templates people see from Meta ads) were deliberately NOT restyled** — they are the live ad destinations and must keep the designs you approved.

## Design system (replaces ~390 lines of ad-hoc CSS in index.html and ~85 lines in projects-ui.js)
| Area | Before | After |
|---|---|---|
| Colour | 5+ accent colours, blue/violet/pink/yellow/green gradients per component | One accent (blue) + semantic green/amber/red/violet for status only; neutral dark surfaces |
| Effects | Neon glows, text-shadows, gradient text, conic avatar ring, radial blobs | Flat surfaces, 1px borders, one soft shadow for popups only |
| Radius | 12–26px mixed | 8 / 12 / 16px scale (pills only for chips) |
| Type | 800/900 weights, heavy letter-spaced ALL CAPS on buttons & labels | 500/600/700, sentence case labels, tabular numerals for money & counts |
| Buttons | Gold, indigo, green, pink gradients side by side | Primary (accent), secondary, ghost, danger — consistent heights (44/48px; 36–40px small) |
| Stats | Rainbow-coloured values | Neutral values, accent only where meaningful |
| Icons tiles | Gradient squares in 6 colours | One neutral tile style |
| Nav (mobile) | Floating glowing pill | Docked bar, thin active indicator, safe-area aware |
| Nav (desktop ≥1100px) | Phone column only | Left sidebar + centred 860px content |
| Tablet (≥768px) | Stretched phone layout | 2-column featured cards, 3-column stats, 4-up template grid in overlay |
| States | Glow on hover/active | Hover (pointer devices only), focus-visible ring, `:active` press, disabled |
| Motion | 350ms slide + bounce | 220ms fade/4px rise, reduced-motion respected |
| Contrast | Several dim greys | Body/secondary/muted text all ≥ AA; white-on-accent 5.3:1 |

Also: removed the wave emoji and the fake traffic-light dots from the preview frame; template thumbnails in the overlay now centre correctly at any width (previously left-aligned, leaving empty space on wide screens); stacked the Preview / Buy now buttons on narrow template cards so labels no longer wrap; `.gp-btn` used an invalid `font:` shorthand (silently ignored) — fixed.

## Screens covered
Home, Landing Page (gallery, live preview, selected-design bar), full-screen preview, Orders (list, filters, detail, timeline, admin actions), Account (profile, balance, deposit, deposit history, transactions, gift code, customer care, statistics, admin panels, Beginner guide / Refund policy / About), Your Services, Your Landing Pages, Choose a design, Create/Edit form, Template preview, Page analytics, Orders (overlay), toasts, empty/loading/error states.
*Referrals, Logs and Integrations screens do not exist in this codebase* (integration settings live inside the create/edit form and page analytics, both restyled).

## Verification (all run on this build)
- `node tests/run.js` — 41/41 (mocked Telegram/Meta, in-memory store)
- `tests/browser/e2e.py` — 67/67 (Chromium, mocked backend) — 1 assertion made case-insensitive because labels are no longer ALL CAPS
- `tests/browser/real-index-e2e.py` — 18/18 on the real index.html
- `tests/browser/layout-audit.py` — 12 screens × 6 viewports (320, 360, 390, 768, 1024, 1366): no horizontal overflow, no JS errors
- Before/after screenshots: `evidence/design/` (mobile, tablet, desktop)
NOT verified: real device rendering inside the Telegram app (webview font and safe-area differences), real PostgreSQL/Telegram/Meta (unchanged by this pass).
