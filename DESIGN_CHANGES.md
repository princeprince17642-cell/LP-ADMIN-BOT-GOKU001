# Design pass v2 — glow / glass style (matches your reference screenshots)

**What went wrong before:** the first pass flattened everything and renamed labels. That is reverted: all original labels/buttons are back exactly as they were (`index.html` and `projects-ui.js` start from your originals; the only functional edit is the YOUR SERVICES · YOUR LANDING PAGES entry button and no 5th nav tab).

**What this pass does (look & motion only — no layout/behaviour/label changes):** a polish layer appended to each stylesheet.
- **Glass cards** everywhere (home, landing, orders, account, overlay): soft gradient glass surface, 1px violet border, inner highlight, deeper shadows; consistent 20px radius.
- **Violet→blue gradient buttons with glow** (gold kept for Buy now / Deposit / New landing page), glowing selected states, glowing focus rings on inputs.
- **Richer background:** layered violet/blue radial glows; frosted header and floating glass nav with a spring-animated glowing active pill.
- **Smoothness:** one easing curve, 220–280ms transitions on every interactive element, hover lift (pointer devices only), press feedback, screen enter animation, gentle staggered list reveal, reduced-motion respected.
- **Analytics bars / progress** now glow; big numbers get a soft gradient.
- **Responsive:** tablet = 2-column cards / wider grids; desktop ≥1100px = glass sidebar nav + centred content; overlay template grid 2→4 columns with thumbnails centred; narrow cards stack Preview/Buy Now so labels never wrap.
- Fixed `.gp-btn` invalid `font:` shorthand (browsers ignored it).

**Not touched:** public landing-page templates (live ad destinations), all backend/tracking code except the new /start feature (see BOT_START_MESSAGE.md).

**Verification run on this build:** unit 49/49 (incl. 8 new /start tests) · browser e2e 67/67 · real index.html 18/18 · layout audit 12 screens × 6 widths (320–1366px) no overflow/JS errors. Screenshots: `evidence/design/` (before = your original, after = this build, plus your two reference images).
Not verified: rendering inside the real Telegram app on phones; live Telegram/Meta/PostgreSQL.
