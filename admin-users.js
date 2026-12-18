'use strict';
// SUPER ADMIN: user management + full control over every user's landing page.
//
// Security model (strict, backend-enforced):
//  * Every route here is mounted behind  auth (valid Telegram initData)  +  adminOnly (the EXISTING ADMIN_TELEGRAM_ID check
//    from server.js). The handler re-checks the admin id again (defence in depth). No second admin system exists.
//  * Nothing secret is ever returned: bot tokens, CAPI tokens and webhook secrets stay in the database (encrypted / hashed).
//  * Admin edits update the ORIGINAL row (UPDATE ... WHERE public_id = $1). No copy of a page is ever created.
//  * Ids from the URL are validated (16 hex for a page, digits for a Telegram id) before they reach SQL, and every value is a bound parameter.
//  * Every admin change is written to admin_user_audit_log (who, what, which page / user, which fields; never token values).

const integ = require('./integrations');
const { UserError } = integ;
const { renderProjectPage, TEMPLATE_KEYS } = require('./landing-page');
const adminCenter = require('./admin-center');
const earn = require('./earn');

const RE_PAGE = /^[a-f0-9]{16}$/;
const RE_TGID = /^\d{1,18}$/;

const USER_SORTS = {
    newest: 'u.created_at DESC, u.telegram_id DESC',
    oldest: 'u.created_at ASC, u.telegram_id ASC',
    recent: 'u.updated_at DESC, u.telegram_id DESC',
    pages: 'pages_total DESC, u.created_at DESC',
    balance: 'u.balance DESC, u.created_at DESC',
    name: 'LOWER(u.first_name) ASC, u.telegram_id ASC'
};
const USER_FILTERS = {
    all: '',
    with_pages: 'EXISTS (SELECT 1 FROM projects p WHERE p.owner_telegram_id = u.telegram_id)',
    no_pages: 'NOT EXISTS (SELECT 1 FROM projects p WHERE p.owner_telegram_id = u.telegram_id)',
    active_pages: "EXISTS (SELECT 1 FROM projects p WHERE p.owner_telegram_id = u.telegram_id AND p.status = 'active')",
    paused_pages: "EXISTS (SELECT 1 FROM projects p WHERE p.owner_telegram_id = u.telegram_id AND p.status = 'paused')"
};
const PAGE_SORTS = {
    newest: 'p.created_at DESC, p.id DESC',
    updated: 'p.updated_at DESC, p.id DESC',
    name: "LOWER(COALESCE(NULLIF(p.page_name, ''), p.channel_name)) ASC, p.id ASC",
    joins: 'joins DESC, p.created_at DESC'
};
const PAGE_STATUSES = ['active', 'paused', 'draft'];

// ---------------- small helpers ----------------

function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}
function likeTerm(v) {
    // escapes LIKE wildcards so a search for "50%" or "a_b" is literal; always used together with ESCAPE '\'
    return '%' + String(v).toLowerCase().replace(/[\\%_]/g, (m) => '\\' + m) + '%';
}
function cleanQuery(v, max) {
    return String(Array.isArray(v) ? v[0] : (v == null ? '' : v)).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max || 60);
}
function intIn(v, def, min, max) {
    const n = parseInt(v, 10);
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def;
}
function asJson(v) {
    if (v && typeof v === 'object') return v;
    try { return JSON.parse(v); } catch (e) { return {}; }
}
function num(v) { return Number(v || 0); }
const own = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);   // "constructor" / "__proto__" are not valid sort or filter names
function iso(v) { return v ? new Date(v).toISOString() : null; }
const orderCode = (id) => 'GDX-' + String(id).padStart(6, '0');

// ---------------- Database layer (all SQL for the admin area lives here) ----------------

async function initAdminSchema(pool) {
    // The ONLY schema change of the Super Admin feature: one new, additive audit table. No existing table is touched.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS admin_user_audit_log (
            id                 BIGSERIAL PRIMARY KEY,
            actor_id           BIGINT NOT NULL,
            action             TEXT NOT NULL,
            target_user_id     BIGINT,
            project_public_id  TEXT,
            details            JSONB NOT NULL DEFAULT '{}'::jsonb,
            ip                 TEXT NOT NULL DEFAULT '',
            created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_user_audit_target ON admin_user_audit_log (target_user_id, id DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_admin_user_audit_page ON admin_user_audit_log (project_public_id, id DESC)`);
}

// Real per-page counters (same definitions as the owner's "Your Landing Pages": views, tracked JOIN NOW clicks, unique visitors, Join Requests).
const PAGE_STATS_SQL = `
    (SELECT COUNT(*) FROM track_events e WHERE e.project_id = p.id AND e.kind = 'view') AS views,
    (SELECT COUNT(*) FROM track_events e WHERE e.project_id = p.id AND e.kind = 'click') AS clicks,
    (SELECT COUNT(DISTINCT e.visitor_id) FROM track_events e WHERE e.project_id = p.id) AS visitors,
    (SELECT COUNT(*) FROM join_events j WHERE j.project_id = p.id) AS joins,
    (SELECT MAX(j.created_at) FROM join_events j WHERE j.project_id = p.id) AS last_join`;

function createAdminStore(getPool) {
    const q = (text, params) => getPool().query(text, params);
    const one = async (text, params) => { const r = await q(text, params); return r.rows[0] || null; };

    return {
        async overview() {
            return one(`SELECT (SELECT COUNT(*) FROM users) AS users,
                               (SELECT COUNT(*) FROM projects) AS pages,
                               (SELECT COUNT(*) FROM projects WHERE status = 'active') AS active_pages,
                               (SELECT COUNT(*) FROM projects WHERE status = 'paused') AS paused_pages,
                               (SELECT COUNT(DISTINCT owner_telegram_id) FROM projects) AS owners`);
        },

        async listUsers(o) {
            const where = [], params = [];
            if (o.q) {
                params.push(likeTerm(o.q.replace(/^@/, '')));
                const i = params.length;
                where.push(`(CAST(u.telegram_id AS TEXT) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.username) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.first_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.last_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.first_name || ' ' || u.last_name) LIKE $${i} ESCAPE '\\'
                          OR EXISTS (SELECT 1 FROM projects sp WHERE sp.owner_telegram_id = u.telegram_id
                                     AND (sp.public_id LIKE $${i} ESCAPE '\\' OR LOWER(sp.page_name) LIKE $${i} ESCAPE '\\' OR LOWER(sp.channel_name) LIKE $${i} ESCAPE '\\')))`);
            }
            if (own(USER_FILTERS, o.filter) && USER_FILTERS[o.filter]) where.push(USER_FILTERS[o.filter]);
            const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
            const total = Number((await one(`SELECT COUNT(*) AS c FROM users u ${w}`, params)).c);
            const lp = params.slice();
            lp.push(o.limit); const li = lp.length;
            lp.push(o.offset); const oi = lp.length;
            const rows = (await q(
                `SELECT u.telegram_id, u.first_name, u.last_name, u.username, u.balance, u.total_bonus, u.created_at, u.updated_at,
                        (SELECT COUNT(*) FROM projects p WHERE p.owner_telegram_id = u.telegram_id) AS pages_total,
                        (SELECT COUNT(*) FROM projects p WHERE p.owner_telegram_id = u.telegram_id AND p.status = 'active') AS pages_active,
                        (SELECT COUNT(*) FROM orders od WHERE od.telegram_id = u.telegram_id) AS orders_count,
                        (SELECT COUNT(*) FROM join_events j JOIN projects p ON p.id = j.project_id WHERE p.owner_telegram_id = u.telegram_id) AS join_requests
                 FROM users u ${w} ORDER BY ${own(USER_SORTS, o.sort) ? USER_SORTS[o.sort] : USER_SORTS.newest} LIMIT $${li} OFFSET $${oi}`, lp)).rows;
            return { total, rows };
        },

        getUser: (id) => one(`SELECT telegram_id, first_name, last_name, username, balance, total_bonus, created_at, updated_at FROM users WHERE telegram_id = $1`, [id]),

        async pagesOfOwner(ownerId) {
            return (await q(`SELECT p.*, ${PAGE_STATS_SQL} FROM projects p WHERE p.owner_telegram_id = $1 ORDER BY p.created_at DESC, p.id DESC`, [ownerId])).rows;
        },

        async listPages(o) {
            const where = [], params = [];
            if (o.q) {
                params.push(likeTerm(o.q.replace(/^@/, '')));
                const i = params.length;
                where.push(`(p.public_id LIKE $${i} ESCAPE '\\'
                          OR CAST(p.owner_telegram_id AS TEXT) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.username) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.first_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(u.last_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(p.page_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(p.channel_name) LIKE $${i} ESCAPE '\\'
                          OR LOWER(p.channel_title) LIKE $${i} ESCAPE '\\'
                          OR LOWER(p.bot_username) LIKE $${i} ESCAPE '\\')`);
            }
            if (typeof o.status === 'string' && PAGE_STATUSES.includes(o.status)) { params.push(o.status); where.push(`p.status = $${params.length}`); }
            if (typeof o.template === 'string' && TEMPLATE_KEYS.includes(o.template)) { params.push(o.template); where.push(`p.template_key = $${params.length}`); }
            if (typeof o.owner === 'string' && RE_TGID.test(o.owner)) { params.push(o.owner); where.push(`p.owner_telegram_id = $${params.length}`); }
            const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
            const total = Number((await one(`SELECT COUNT(*) AS c FROM projects p JOIN users u ON u.telegram_id = p.owner_telegram_id ${w}`, params)).c);
            const lp = params.slice();
            lp.push(o.limit); const li = lp.length;
            lp.push(o.offset); const oi = lp.length;
            const rows = (await q(
                `SELECT p.*, u.username AS owner_username, u.first_name AS owner_first_name, u.last_name AS owner_last_name, ${PAGE_STATS_SQL}
                 FROM projects p JOIN users u ON u.telegram_id = p.owner_telegram_id ${w}
                 ORDER BY ${own(PAGE_SORTS, o.sort) ? PAGE_SORTS[o.sort] : PAGE_SORTS.newest} LIMIT $${li} OFFSET $${oi}`, lp)).rows;
            return { total, rows };
        },

        // Whole-account numbers for one user. Everything is filtered by this owner's projects.
        async userTotals(ownerId) {
            const t = await one(
                `SELECT (SELECT COUNT(*) FROM track_events e JOIN projects p ON p.id = e.project_id WHERE p.owner_telegram_id = $1 AND e.kind = 'view') AS views,
                        (SELECT COUNT(*) FROM track_events e JOIN projects p ON p.id = e.project_id WHERE p.owner_telegram_id = $1 AND e.kind = 'click') AS clicks,
                        (SELECT COUNT(DISTINCT e.visitor_id) FROM track_events e JOIN projects p ON p.id = e.project_id WHERE p.owner_telegram_id = $1) AS visitors,
                        (SELECT COUNT(*) FROM join_events j JOIN projects p ON p.id = j.project_id WHERE p.owner_telegram_id = $1) AS joins,
                        (SELECT COUNT(*) FROM join_events j JOIN projects p ON p.id = j.project_id WHERE p.owner_telegram_id = $1 AND j.status = 'sent') AS capi_sent,
                        (SELECT COUNT(*) FROM join_events j JOIN projects p ON p.id = j.project_id WHERE p.owner_telegram_id = $1 AND j.status = 'failed') AS capi_failed`, [ownerId]);
            return t;
        },
        async userCampaigns(ownerId) {
            return (await q(
                `SELECT COALESCE(NULLIF(j.attribution->>'campaign_id', ''), '') AS campaign_id,
                        COALESCE(MAX(NULLIF(j.attribution->>'campaign_name', '')), '') AS campaign_name,
                        COUNT(*) AS joins
                 FROM join_events j JOIN projects p ON p.id = j.project_id
                 WHERE p.owner_telegram_id = $1 GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 10`, [ownerId])).rows;
        },
        async userTransactions(ownerId) {
            return (await q(`SELECT id, type, amount, status, balance_after, note, created_at FROM transactions WHERE telegram_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50`, [ownerId])).rows;
        },
        async userDeposits(ownerId) {
            try {
                return (await q(`SELECT id, amount, status, reference, method, created_at FROM deposits WHERE telegram_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50`, [ownerId])).rows;
            } catch (e) {       // "method" only exists after the payments migration ran
                return (await q(`SELECT id, amount, status, reference, created_at FROM deposits WHERE telegram_id = $1 ORDER BY created_at DESC, id DESC LIMIT 50`, [ownerId])).rows;
            }
        },
        async userActivity(ownerId) {
            return (await q(
                `SELECT h.kind, h.detail, h.created_at, p.public_id, p.channel_name, p.page_name
                 FROM project_history h JOIN projects p ON p.id = h.project_id
                 WHERE p.owner_telegram_id = $1 ORDER BY h.created_at DESC, h.id DESC LIMIT 50`, [ownerId])).rows;
        },
        async adminActionsFor(ownerId) {
            return (await q(`SELECT actor_id, action, project_public_id, details, created_at FROM admin_user_audit_log WHERE target_user_id = $1 ORDER BY id DESC LIMIT 30`, [ownerId])).rows;
        },
        async adminActionsForPage(publicId) {
            return (await q(`SELECT actor_id, action, project_public_id, details, created_at FROM admin_user_audit_log WHERE project_public_id = $1 ORDER BY id DESC LIMIT 30`, [publicId])).rows;
        },
        async audit(e) {
            await q(`INSERT INTO admin_user_audit_log (actor_id, action, target_user_id, project_public_id, details, ip) VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
                [e.actorId, e.action, e.targetUserId || null, e.publicId || null, JSON.stringify(e.details || {}), e.ip || '']);
        }
    };
}

// ---------------- Routes ----------------

// d = { app, auth, adminOnly, isAdminId, store (landing-page store), getPool, serialize, pageUrl, preparePatch, validate, rawLogo,
//       sniffImage, logoMaxBytes, analyticsTz, mapHistory, needReady, handle, clientIp, log }
function register(d) {
    const app = d.app;
    const admin = createAdminStore(d.getPool);
    const store = d.store;

    // Every admin route: valid Telegram login -> existing admin check -> handler (which checks AGAIN) -> never cached.
    const guard = (fn, middleware) => [
        d.auth,
        d.adminOnly,
        ...(middleware || []),          // e.g. the raw-body parser: it only ever runs AFTER the admin check
        d.handle(async (req, res) => {
            if (!req.tgUser || !d.isAdminId(req.tgUser.id)) throw new UserError('Forbidden', null, 403);
            res.set('Cache-Control', 'no-store');
            await fn(req, res);
        })
    ];

    async function audit(req, action, extra) {
        try {
            await admin.audit({ actorId: req.tgUser.id, action, targetUserId: extra && extra.targetUserId, publicId: extra && extra.publicId, details: extra && extra.details, ip: d.clientIp(req) });
        } catch (e) { d.log('admin_audit_failed', { action, message: String((e && e.message) || e).slice(0, 200) }); }
    }

    // Resolves ANY user's page by its public id (admin only). 404 for malformed / unknown ids.
    async function pageOf(req) {
        const id = String(req.params.id || '');
        const p = RE_PAGE.test(id) ? await store.getByPublicId(id) : null;
        if (!p) throw new UserError('Landing page not found.', null, 404);
        return p;
    }
    function userIdOf(req) {
        const id = String(req.params.telegramId || '');
        if (!RE_TGID.test(id)) throw new UserError('User not found.', null, 404);
        return id;
    }
    const fullName = (u) => [u.first_name, u.last_name].filter(Boolean).join(' ');
    function ownerView(u) {
        if (!u) return null;
        return { telegramId: String(u.telegram_id), firstName: u.first_name || '', lastName: u.last_name || '', username: u.username || '', fullName: fullName(u) };
    }
    function pageView(r) {
        const o = d.serialize(r);
        o.owner = {
            telegramId: String(r.owner_telegram_id), username: r.owner_username !== undefined ? (r.owner_username || '') : undefined,
            fullName: r.owner_first_name !== undefined ? [r.owner_first_name, r.owner_last_name].filter(Boolean).join(' ') : undefined
        };
        o.stats = { views: num(r.views), clicks: num(r.clicks), visitors: num(r.visitors), joins: num(r.joins), lastJoinAt: iso(r.last_join) };
        o.botId = String(r.bot_id);
        o.validatedAt = r.validated_at || null;
        o.webhookSetAt = r.webhook_set_at || null;
        return o;
    }
    // What a page would look like with the draft values applied; nothing is written.
    function withDraft(row, patch) {
        const m = Object.assign({}, row);
        const map = { templateKey: 'template_key', channelName: 'channel_name', buttonText: 'button_text', imageUrl: 'image_url', headline: 'headline', pageName: 'page_name', turnstileEnabled: 'turnstile_enabled', channelUrl: 'channel_url' };
        Object.keys(map).forEach((k) => { if (patch[k] !== undefined) m[map[k]] = patch[k]; });
        return m;
    }
    const renderOpts = (extra) => Object.assign({ apiBase: '', turnstileSiteKey: '', preview: true }, extra);

    // ----- overview -----
    app.get('/api/admin/overview', ...guard(async (req, res) => {
        d.needReady();
        const o = await admin.overview();
        res.json({ ok: true, overview: { users: num(o.users), pages: num(o.pages), activePages: num(o.active_pages), pausedPages: num(o.paused_pages), owners: num(o.owners) } });
    }));

    // ----- users -----
    app.get('/api/admin/users', ...guard(async (req, res) => {
        d.needReady();
        const limit = intIn(req.query.limit, 30, 1, 100), page = intIn(req.query.page, 1, 1, 100000);
        const sort = own(USER_SORTS, req.query.sort) ? req.query.sort : 'newest';
        const filter = own(USER_FILTERS, req.query.filter) ? req.query.filter : 'all';
        const r = await admin.listUsers({ q: cleanQuery(req.query.q), sort, filter, limit, offset: (page - 1) * limit });
        res.json({
            ok: true, total: r.total, page, limit, sort, filter,
            users: r.rows.map((u) => Object.assign(ownerView(u), {
                balance: num(u.balance), totalBonus: num(u.total_bonus), registeredAt: u.created_at, lastSeenAt: u.updated_at,
                pagesTotal: num(u.pages_total), pagesActive: num(u.pages_active), ordersCount: num(u.orders_count), joinRequests: num(u.join_requests)
            }))
        });
    }));

    app.get('/api/admin/users/:telegramId', ...guard(async (req, res) => {
        d.needReady();
        const id = userIdOf(req);
        const u = await admin.getUser(id);
        if (!u) throw new UserError('User not found.', null, 404);
        const [pages, totals, campaigns, orders, tx, deposits, activity, actions] = await Promise.all([
            admin.pagesOfOwner(id), admin.userTotals(id), admin.userCampaigns(id), store.listOrders(id),
            admin.userTransactions(id), admin.userDeposits(id), admin.userActivity(id), admin.adminActionsFor(id)
        ]);
        const active = pages.filter((p) => p.status === 'active').length, paused = pages.filter((p) => p.status === 'paused').length;
        // The database has no ban / suspension field, so no "banned" status is invented: this is derived from the user's real pages.
        const accountStatus = !pages.length ? 'no_pages' : (active ? 'has_active_pages' : 'all_pages_paused');
        const t = totals || {};
        res.json({
            ok: true,
            user: Object.assign(ownerView(u), {
                registeredAt: u.created_at, lastSeenAt: u.updated_at, balance: num(u.balance), totalBonus: num(u.total_bonus), accountStatus,
                telegramLink: u.username ? 'https://t.me/' + u.username : null
            }),
            pages: pages.map(pageView),
            totals: {
                pages: pages.length, activePages: active, pausedPages: paused, views: num(t.views), clicks: num(t.clicks), visitors: num(t.visitors),
                joinRequests: num(t.joins), capiSent: num(t.capi_sent), capiFailed: num(t.capi_failed),
                conversionRate: num(t.visitors) > 0 ? Math.round((num(t.joins) / num(t.visitors)) * 10000) / 100 : null
            },
            campaigns: campaigns.map((c) => ({ campaignId: c.campaign_id, campaignName: c.campaign_name, joinRequests: num(c.joins) })),
            orders: orders.map((o) => ({ id: String(o.id), code: orderCode(o.id), service: o.service_name, amount: num(o.amount), status: o.status, note: o.note || '', createdAt: o.created_at, landingPageId: o.project_public_id || null })),
            transactions: tx.map((x) => ({ id: String(x.id), type: x.type, amount: num(x.amount), status: x.status, balanceAfter: x.balance_after === null ? null : num(x.balance_after), note: x.note || '', createdAt: x.created_at })),
            deposits: deposits.map((x) => ({ id: String(x.id), amount: num(x.amount), status: x.status, reference: x.reference || '', method: x.method || '', createdAt: x.created_at })),
            activity: activity.map((a) => ({ kind: a.kind, at: a.created_at, landingPageId: a.public_id, page: a.page_name || a.channel_name, detail: asJson(a.detail) })),
            adminActions: actions.map((a) => ({ action: a.action, by: String(a.actor_id), landingPageId: a.project_public_id || null, details: asJson(a.details), at: a.created_at }))
        });
    }));

    // ----- landing pages (platform-wide) -----
    app.get('/api/admin/landing-pages', ...guard(async (req, res) => {
        d.needReady();
        const limit = intIn(req.query.limit, 30, 1, 100), page = intIn(req.query.page, 1, 1, 100000);
        const sort = own(PAGE_SORTS, req.query.sort) ? req.query.sort : 'newest';
        const status = typeof req.query.status === 'string' && PAGE_STATUSES.includes(req.query.status) ? req.query.status : '';
        const template = typeof req.query.template === 'string' && TEMPLATE_KEYS.includes(req.query.template) ? req.query.template : '';
        const owner = RE_TGID.test(String(req.query.owner || '')) ? String(req.query.owner) : '';
        const r = await admin.listPages({ q: cleanQuery(req.query.q), sort, status, template, owner, limit, offset: (page - 1) * limit });
        res.json({ ok: true, total: r.total, page, limit, sort, pages: r.rows.map(pageView) });
    }));

    app.get('/api/admin/landing-pages/:id', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        const owner = await admin.getUser(p.owner_telegram_id);
        const [stats, analytics, history, actions] = await Promise.all([
            store.getStats(p.id, 30), store.getAnalytics(p.id, d.analyticsTz), store.getHistory(p.id, 50), admin.adminActionsForPage(p.public_id)
        ]);
        const row = Object.assign({}, p, owner ? { owner_username: owner.username, owner_first_name: owner.first_name, owner_last_name: owner.last_name } : {});
        const view = pageView(row);
        view.owner = Object.assign(ownerView(owner) || { telegramId: String(p.owner_telegram_id) }, { telegramId: String(p.owner_telegram_id) });
        res.json({
            ok: true, project: view, stats, analytics, history: d.mapHistory(history),
            adminActions: actions.map((a) => ({ action: a.action, by: String(a.actor_id), details: asJson(a.details), at: a.created_at }))
        });
    }));

    // ----- FULL configuration of ANY page, including the saved Bot Token, Channel ID, Pixel, CAPI token and Test Event Code.
    // Super Admin only (guard = Telegram login + ADMIN_TELEGRAM_ID). Never cached, never logged, and every reveal is written to the audit log
    // (who, which page, which owner; never the token values themselves).
    app.get('/api/admin/landing-pages/:id/credentials', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        await audit(req, 'credentials_viewed', { targetUserId: p.owner_telegram_id, publicId: p.public_id });
        res.json({ ok: true, credentials: d.credentialsView(p), ownerTelegramId: String(p.owner_telegram_id) });
    }));

    // ----- preview (never tracked, works for paused pages too) -----
    app.get('/api/admin/landing-pages/:id/preview', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        res.json({ ok: true, html: renderProjectPage(p, renderOpts()) });
    }));
    // Preview of UNSAVED changes: same validation as saving, nothing is written.
    app.post('/api/admin/landing-pages/:id/preview', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        const patch = d.validate(req.body);
        res.json({ ok: true, html: renderProjectPage(withDraft(p, patch), renderOpts()) });
    }));

    // ----- edit: updates the ORIGINAL record, then re-reads it from the database to prove what the public URL will show -----
    app.patch('/api/admin/landing-pages/:id', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        const prepared = await d.preparePatch(p, req.body);
        const patch = prepared.patch;
        const updated = await d.saveWithConnection(p, prepared, (pt) => store.updateByPublicId(p.public_id, pt));
        if (!updated) throw new UserError('Landing page not found.', null, 404);
        const fields = d.changedFields(prepared);
        await store.addHistory(p.id, 'updated', { fields, by: 'admin' });
        await audit(req, 'landing_page_updated', { targetUserId: p.owner_telegram_id, publicId: p.public_id, details: { fields } });

        // Verification straight from PostgreSQL (a fresh read, not the UPDATE's return value) + the exact HTML the public route renders.
        const fresh = await store.getByPublicId(p.public_id);
        const colOf = { templateKey: 'template_key', channelName: 'channel_name', channelUrl: 'channel_url', buttonText: 'button_text', imageUrl: 'image_url', pageName: 'page_name', status: 'status', testEventCode: 'test_event_code', pixelId: 'pixel_id', turnstileEnabled: 'turnstile_enabled', headline: 'headline', channelId: 'channel_id', botId: 'bot_id', botUsername: 'bot_username' };
        const same = (x, y) => (typeof y === 'boolean' ? !!x === y : String(x) === String(y));
        const persisted = !!fresh && Object.keys(patch).every((k) => !colOf[k] || same(fresh[colOf[k]], patch[k]));
        const html = fresh ? renderProjectPage(fresh, renderOpts()) : '';
        res.json({
            ok: true, project: pageView(fresh || updated),
            verification: {
                sameRecord: !!fresh && fresh.id === p.id && fresh.public_id === p.public_id && String(fresh.owner_telegram_id) === String(p.owner_telegram_id),
                persisted, publiclyVisible: !!fresh && fresh.status === 'active' && !require('./maintenance').isExpired(fresh), publicUrl: d.pageUrl(fresh || p),
                renderedChannelName: !!fresh && html.includes(esc(fresh.channel_name)), renderedButton: !!fresh && html.includes(esc(fresh.button_text)),
                renderedTemplate: !!fresh && html.includes('class="t-' + fresh.template_key)
            },
            pixelVerified: prepared.pixel ? prepared.pixel.verified : undefined, warning: prepared.pixel && prepared.pixel.warning ? prepared.pixel.warning : undefined
        });
    }));

    // ----- logo (same checks as the owner's upload: real file type, 1 MB) -----
    app.post('/api/admin/landing-pages/:id/logo', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        const buf = req.body;
        if (!Buffer.isBuffer(buf) || !buf.length) throw new UserError('Choose an image file (PNG, JPG or WebP).', 'logo');
        if (buf.length > d.logoMaxBytes) throw new UserError('The logo is too large. Maximum size is 1 MB.', 'logo', 413);
        const mime = d.sniffImage(buf);
        if (!mime) throw new UserError('This file is not a PNG, JPG or WebP image.', 'logo');
        await store.saveLogo(p.id, mime, buf);
        const row = await store.updateByPublicId(p.public_id, { imageUrl: `/p/${p.public_id}/logo?v=${Date.now()}` });
        await store.addHistory(p.id, 'updated', { fields: ['logo'], by: 'admin' });
        await audit(req, 'landing_page_logo_changed', { targetUserId: p.owner_telegram_id, publicId: p.public_id, details: { bytes: buf.length, mime } });
        res.json({ ok: true, project: pageView(row) });
    }, [d.rawLogo]));
    app.delete('/api/admin/landing-pages/:id/logo', ...guard(async (req, res) => {
        d.needReady();
        const p = await pageOf(req);
        await store.deleteLogo(p.id);
        const row = await store.updateByPublicId(p.public_id, { imageUrl: '' });
        await store.addHistory(p.id, 'updated', { fields: ['logo_removed'], by: 'admin' });
        await audit(req, 'landing_page_logo_removed', { targetUserId: p.owner_telegram_id, publicId: p.public_id });
        res.json({ ok: true, project: pageView(row) });
    }));

    // ----- GDX STORE ADMIN central dashboard (stats, gift codes, balance changes) -----
    adminCenter.register(Object.assign({}, d, { audit, leftWindowMin: d.leftWindowMin, analyticsTz: d.analyticsTz }));
    // ----- Resell & Earn: affiliates, referral purchases, commissions, withdrawals, fraud, audit (Super Admin only) -----
    earn.registerAdmin(Object.assign({}, d, { log: d.log }), earn.createStore(d.getPool));

    return { admin };
}

module.exports = { register, initAdminSchema, createAdminStore, likeTerm, USER_SORTS, PAGE_SORTS };
