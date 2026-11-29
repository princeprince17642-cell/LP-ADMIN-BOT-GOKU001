# Deploy / rollback
1. **Back up first** (Railway > PostgreSQL > Backups, or `pg_dump "$DATABASE_URL" > backup.sql`). Keep your own `index.html`, `secure.js`, `landing.html`, `project-theme.js`, `logo.png`.
2. Copy these files over the repo: `landing-templates.js landing-page.js projects.js projects-ui.js project-schema.js` (+ `tests/`). `server.js`, `integrations.js` are unchanged. Deploy to a **staging** service/DB first.
3. Variables (names only): existing ones unchanged. Optional: `JOIN_ATTRIBUTION_WINDOW_MIN` (default 60), `ALLOW_MULTI_PAGE_PER_CHANNEL=1`, `ANALYTICS_TIMEZONE`.
4. On start the migration adds `projects.page_name` and `project_logos` (additive). Verify: open Your Landing Pages, open one page's analytics, upload a logo, open `/p/<id>`.
5. **Rollback:** redeploy the previous commit (files in `_original_backup/`). New column/table are ignored by old code; no data is lost. To undo the channel-index flag, unset it and restart (the index is recreated; it fails harmlessly with a log line if duplicates exist).
