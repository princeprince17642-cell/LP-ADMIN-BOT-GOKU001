'use strict';
// GDX STORE ADMIN - central admin API: dashboard statistics, gift-code management, audited balance adjustments.
//
// Security model (same as admin-users.js, which mounts this file):
//   * every route = valid Telegram login (d.auth) -> existing ADMIN_TELEGRAM_ID check (d.adminOnly) -> handler re-checks the id -> never cached
//   * all SQL values are bound parameters; ids from the URL are validated before they reach SQL
//   * nothing secret is ever returned
//   * every balance change runs in ONE database transaction (row lock, no negative balance) and is written to
//     transactions (type, amount, admin_id, reason, balance_after, created_at) AND to admin_user_audit_log.
//
// Additive schema only: two nullable columns on transactions (admin_id, reason). No table is dropped, rewritten or emptied.

const integ = require('./integrations');
const { UserError } = integ;
const arange = require('./analytics-range');

const RE_TGID = /^\d{1,18}$/;
const RE_ID = /^\d{1,18}$/;
const MAX_ADJUST = 1000000;

const num = (v) => Number(v || 0);
const money = (v) => Math.round(num(v) * 100) / 100;
const own = (obj, key) => typeof key === 'string' && Object.prototype.hasOwnProperty.call(obj, key);
function intIn(v, def, min, max) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; }
function cleanQuery(v, max) { return String(Array.isArray(v) ? v[0] : (v == null ? '' : v)).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max || 60); }
function likeTerm(v) { return '%' + String(v).toLowerCase().replace(/[\\%_]/g, (m) => '\\' + m) + '%'; }

async function initCenterSchema(pool) {
    await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS admin_id BIGINT`);
    await pool.query(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS reason TEXT`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_transactions_created ON transactions (created_at DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_deposits_created ON deposits (created_at DESC)`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_gift_redemptions_code ON gift_code_redemptions (gift_code_id, created_at DESC)`);
}

// ---- parsing of the signed amount used by the balance form ----
// direction 'add' | 'deduct' + positive amount (two decimals max). Returns { delta, abs, type }.
function parseAdjustment(body) {
    const b = body || {};
    const direction = b.direction === 'deduct' ? 'deduct' : (b.direction === 'add' ? 'add' : '');
    if (!direction) throw new UserError('Choose whether to add or deduct funds.', 'direction');
    const raw = typeof b.amount === 'number' ? String(b.amount) : String(b.amount == null ? '' : b.amount).trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(raw)) throw new UserError('Enter an amount greater than 0 with at most 2 decimals.', 'amount');
    const abs = Math.round(Number(raw) * 100) / 100;
    if (!(abs > 0) || abs > MAX_ADJUST) throw new UserError('Amount must be between 0.01 and ' + MAX_ADJUST + '.', 'amount');
    const reason = String(b.reason == null ? '' : b.reason).replace(/[\u0000-\u001f\u007f]/g, ' ').trim();
    if (reason.length < 3) throw new UserError('Write a reason (at least 3 characters). It is saved in the history.', 'reason');
    if (reason.length > 200) throw new UserError('The reason can be up to 200 characters.', 'reason');
    return { delta: direction === 'add' ? abs : -abs, abs, direction, reason, type: direction === 'add' ? 'admin_credit' : 'admin_debit' };
}

function createCenterStore(getPool) {
    const q = (text, params) => getPool().query(text, params);
    const one = async (text, params) => { const r = await q(text, params); return r.rows[0] || null; };
    // base columns only: "method" / "verified_at" exist only after the payments migration, to_jsonb() reads them if present and gives NULL if not
    const DEP_TIME = `COALESCE((to_jsonb(d)->>'verified_at')::timestamptz, d.created_at)`;

    return {
        async userCounts(range, tz) {
            return one(
                `SELECT (SELECT COUNT(*) FROM users) AS total,
                        (SELECT COUNT(*) FROM users u WHERE u.updated_at >= (($2::date)::timestamp AT TIME ZONE $1::text)
                                                        AND u.updated_at <  ((($3::date) + 1)::timestamp AT TIME ZONE $1::text)) AS active,
                        (SELECT COUNT(*) FROM users u WHERE u.created_at >= (($2::date)::timestamp AT TIME ZONE $1::text)
                                                        AND u.created_at <  ((($3::date) + 1)::timestamp AT TIME ZONE $1::text)) AS joined`,
                [tz, range.from, range.to]);
        },
        async pageCounts() {
            return one(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'active') AS active, COUNT(*) FILTER (WHERE status = 'paused') AS paused FROM projects`, []);
        },
        // Deposits that really credited a wallet (status completed) vs waiting. Legacy rows without a payment method that never completed are ignored.
        async depositTotals(tz) {
            return one(
                `SELECT COALESCE(SUM(d.amount) FILTER (WHERE d.status = 'completed'), 0) AS total_amount,
                        COUNT(*) FILTER (WHERE d.status = 'completed') AS total_count,
                        COALESCE(SUM(d.amount) FILTER (WHERE d.status IN ('pending','verifying') AND to_jsonb(d)->>'method' IS NOT NULL), 0) AS pending_amount,
                        COUNT(*) FILTER (WHERE d.status IN ('pending','verifying') AND to_jsonb(d)->>'method' IS NOT NULL) AS pending_count,
                        COUNT(*) FILTER (WHERE d.status = 'failed' AND to_jsonb(d)->>'method' IS NOT NULL) AS rejected_count,
                        COALESCE(SUM(d.amount) FILTER (WHERE d.status = 'completed' AND ${DEP_TIME} >= (date_trunc('day', NOW() AT TIME ZONE $1::text) AT TIME ZONE $1::text)), 0) AS today_amount,
                        COUNT(*) FILTER (WHERE d.status = 'completed' AND ${DEP_TIME} >= (date_trunc('day', NOW() AT TIME ZONE $1::text) AT TIME ZONE $1::text)) AS today_count
                 FROM deposits d`, [tz]);
        },
        async depositSeries(range, tz) {
            return (await q(
                `WITH days AS (SELECT d::date AS day FROM generate_series($2::date, $3::date, INTERVAL '1 day') d),
                      dep AS (SELECT (${DEP_TIME} AT TIME ZONE $1::text)::date AS day, SUM(d.amount) AS amount, COUNT(*) AS c
                              FROM deposits d
                              WHERE d.status = 'completed'
                                AND ${DEP_TIME} >= (($2::date)::timestamp AT TIME ZONE $1::text)
                                AND ${DEP_TIME} <  ((($3::date) + 1)::timestamp AT TIME ZONE $1::text)
                              GROUP BY 1)
                 SELECT to_char(days.day, 'YYYY-MM-DD') AS day, COALESCE(dep.amount, 0) AS amount, COALESCE(dep.c, 0) AS c
                 FROM days LEFT JOIN dep ON dep.day = days.day ORDER BY days.day`, [tz, range.from, range.to])).rows;
        },
        async giftStats(range, tz) {
            return one(
                `SELECT (SELECT COUNT(*) FROM gift_codes) AS codes,
                        (SELECT COUNT(*) FROM gift_codes WHERE is_active AND used_count < max_uses AND (expires_at IS NULL OR expires_at > NOW())) AS usable,
                        (SELECT COUNT(*) FROM gift_codes WHERE NOT is_active) AS inactive,
                        (SELECT COUNT(*) FROM gift_codes WHERE used_count = 0) AS unused,
                        (SELECT COALESCE(SUM(used_count), 0) FROM gift_codes) AS redemptions,
                        (SELECT COALESCE(SUM(amount), 0) FROM gift_code_redemptions) AS redeemed_value,
                        (SELECT COUNT(*) FROM gift_code_redemptions r WHERE r.created_at >= (($2::date)::timestamp AT TIME ZONE $1::text)
                                                                         AND r.created_at <  ((($3::date) + 1)::timestamp AT TIME ZONE $1::text)) AS range_redemptions,
                        (SELECT COALESCE(SUM(amount), 0) FROM gift_code_redemptions r WHERE r.created_at >= (($2::date)::timestamp AT TIME ZONE $1::text)
                                                                         AND r.created_at <  ((($3::date) + 1)::timestamp AT TIME ZONE $1::text)) AS range_value`,
                [tz, range.from, range.to]);
        },

        // ---- gift codes ----
        async listGiftCodes(o) {
            const where = [], params = [];
            if (o.q) { params.push(likeTerm(o.q)); where.push(`LOWER(g.code) LIKE $${params.length} ESCAPE '\\'`); }
            if (o.status === 'active') where.push(`g.is_active AND g.used_count < g.max_uses AND (g.expires_at IS NULL OR g.expires_at > NOW())`);
            else if (o.status === 'inactive') where.push(`NOT g.is_active`);
            else if (o.status === 'redeemed') where.push(`g.used_count >= g.max_uses`);
            else if (o.status === 'unused') where.push(`g.used_count = 0`);
            else if (o.status === 'expired') where.push(`g.expires_at IS NOT NULL AND g.expires_at <= NOW()`);
            const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
            const total = Number((await one(`SELECT COUNT(*) AS c FROM gift_codes g ${w}`, params)).c);
            const lp = params.concat([o.limit, o.offset]);
            const rows = (await q(
                `SELECT g.id, g.code, g.amount, g.max_uses, g.used_count, g.is_active, g.expires_at, g.created_at,
                        (SELECT MAX(r.created_at) FROM gift_code_redemptions r WHERE r.gift_code_id = g.id) AS last_redeemed_at
                 FROM gift_codes g ${w} ORDER BY g.created_at DESC, g.id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`, lp)).rows;
            return { total, rows };
        },
        getGiftCode: (id) => one(`SELECT id, code, amount, max_uses, used_count, is_active, expires_at, created_at FROM gift_codes WHERE id = $1`, [id]),
        async giftRedemptions(id) {
            return (await q(
                `SELECT r.telegram_id, r.amount, r.created_at, u.username, u.first_name, u.last_name
                 FROM gift_code_redemptions r LEFT JOIN users u ON u.telegram_id = r.telegram_id
                 WHERE r.gift_code_id = $1 ORDER BY r.created_at DESC, r.id DESC LIMIT 200`, [id])).rows;
        },
        async updateGiftCode(id, patch) {
            const sets = [], vals = [id];
            const add = (col, v, cast) => { vals.push(v); sets.push(`${col} = $${vals.length}${cast || ''}`); };
            if (patch.isActive !== undefined) add('is_active', patch.isActive);
            if (patch.maxUses !== undefined) add('max_uses', patch.maxUses);
            if (patch.amount !== undefined) add('amount', patch.amount);
            if (patch.expiresAt !== undefined) add('expires_at', patch.expiresAt, '::timestamptz');
            if (!sets.length) return this.getGiftCode(id);
            return one(`UPDATE gift_codes SET ${sets.join(', ')} WHERE id = $1 RETURNING id, code, amount, max_uses, used_count, is_active, expires_at, created_at`, vals);
        },

        // ---- balance ----
        // ONE transaction: lock the user row, refuse a negative result, update the balance, write the ledger row WITH the admin id and reason.
        async adjustBalance(o) {
            const db = await getPool().connect();
            try {
                await db.query('BEGIN');
                const cur = await db.query(`SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE`, [o.userId]);
                if (!cur.rows.length) { await db.query('ROLLBACK'); throw new UserError('User not found.', null, 404); }
                const before = money(cur.rows[0].balance);
                const after = Math.round((before + o.delta) * 100) / 100;
                if (after < 0) {
                    await db.query('ROLLBACK');
                    throw new UserError('This user only has \u20B9' + before.toFixed(2) + '. A balance cannot go below zero.', 'amount', 409, 'insufficient_balance');
                }
                // updated_at is deliberately NOT touched: it is the user's "last seen" time, and an admin action is not user activity.
                await db.query(`UPDATE users SET balance = $2 WHERE telegram_id = $1`, [o.userId, after]);
                const tx = await db.query(
                    `INSERT INTO transactions (telegram_id, type, amount, status, balance_after, note, admin_id, reason)
                     VALUES ($1, $2, $3, 'completed', $4, $5, $6, $7) RETURNING id, created_at`,
                    [o.userId, o.type, o.abs, after, `Admin ${o.adminId}: ${o.reason}`, o.adminId, o.reason]);
                await db.query(
                    `INSERT INTO admin_user_audit_log (actor_id, action, target_user_id, details, ip) VALUES ($1, $2, $3, $4::jsonb, $5)`,
                    [o.adminId, o.type === 'admin_credit' ? 'balance_added' : 'balance_deducted', o.userId,
                        JSON.stringify({ amount: o.abs, before, after, reason: o.reason, transactionId: String(tx.rows[0].id) }), o.ip || '']);
                await db.query('COMMIT');
                return { before, after, transactionId: String(tx.rows[0].id), createdAt: tx.rows[0].created_at };
            } catch (e) {
                try { await db.query('ROLLBACK'); } catch (x) { /* already rolled back */ }
                throw e;
            } finally { db.release(); }
        },
        async ledger(userId, limit, offset) {
            const total = Number((await one(`SELECT COUNT(*) AS c FROM transactions WHERE telegram_id = $1`, [userId])).c);
            const rows = (await q(
                `SELECT id, type, amount, status, balance_after, note, admin_id, reason, created_at
                 FROM transactions WHERE telegram_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`, [userId, limit, offset])).rows;
            return { total, rows };
        },
        userExists: async (id) => !!(await one(`SELECT 1 AS x FROM users WHERE telegram_id = $1`, [id]))
    };
}

// d = { app, auth, adminOnly, isAdminId, store (landing-page store), getPool, handle, needReady, clientIp, log, analyticsTz, leftWindowMin, audit }
function register(d) {
    const app = d.app;
    const cs = createCenterStore(d.getPool);
    const TZ = d.analyticsTz || 'UTC';

    const guard = (fn) => [
        d.auth,
        d.adminOnly,
        d.handle(async (req, res) => {
            if (!req.tgUser || !d.isAdminId(req.tgUser.id)) throw new UserError('Forbidden', null, 403);
            res.set('Cache-Control', 'no-store');
            await fn(req, res);
        })
    ];
    function rangeOf(req) {
        try { return arange.resolveRange(req.query, TZ); }
        catch (e) { if (e && e.isRangeError) throw new UserError(e.message, 'range', 400); throw e; }
    }
    function userIdOf(req) {
        const id = String(req.params.telegramId || '');
        if (!RE_TGID.test(id)) throw new UserError('User not found.', null, 404);
        return id;
    }
    const giftIdOf = (req) => { const id = String(req.params.id || ''); if (!RE_ID.test(id)) throw new UserError('Gift code not found.', null, 404); return id; };
    const giftView = (g) => {
        const used = num(g.used_count), max = num(g.max_uses);
        const expired = !!g.expires_at && new Date(g.expires_at) <= new Date();
        const state = !g.is_active ? 'inactive' : expired ? 'expired' : used >= max ? 'redeemed' : used > 0 ? 'partly_used' : 'unused';
        return {
            id: String(g.id), code: g.code, amount: money(g.amount), maxUses: max, usedCount: used, remaining: Math.max(max - used, 0), isActive: !!g.is_active,
            expiresAt: g.expires_at || null, createdAt: g.created_at, lastRedeemedAt: g.last_redeemed_at || null, state
        };
    };

    // ----- dashboard -----
    app.get('/api/admin/dashboard', ...guard(async (req, res) => {
        d.needReady();
        const range = rangeOf(req);
        const last30 = arange.resolveRange({ range: '30d' }, TZ);
        const platform = arange.SCOPE_PLATFORM();
        const [users, pages, traffic, dep, depSeries, gift, traffic30, depSeries30] = await Promise.all([
            cs.userCounts(range, TZ), cs.pageCounts(), d.store.getRangeAnalytics(platform, range, TZ), cs.depositTotals(TZ),
            cs.depositSeries(range, TZ), cs.giftStats(range, TZ),
            range.key === '30d' ? Promise.resolve(null) : d.store.getRangeAnalytics(platform, last30, TZ),
            range.key === '30d' ? Promise.resolve(null) : cs.depositSeries(last30, TZ)
        ]);
        const t30 = traffic30 || traffic, d30 = depSeries30 || depSeries;
        // today / last 7 days / last 30 days are always the REAL trailing windows, whatever range is selected above
        const tail = (arr, n, f) => arr.slice(-n).reduce((a, r) => a + f(r), 0);
        const periods = ['today', 'last7', 'last30'].map((k) => {
            const n = k === 'today' ? 1 : k === 'last7' ? 7 : 30;
            return {
                key: k,
                clicks: tail(t30.series, n, (r) => r.clicks), joinRequests: tail(t30.series, n, (r) => r.joinRequests),
                clickedButLeft: tail(t30.series, n, (r) => r.clickedButLeft),
                depositsAmount: money(tail(d30, n, (r) => num(r.amount))), depositsCount: tail(d30, n, (r) => num(r.c))
            };
        });
        res.json({
            ok: true, timezone: TZ, leftWindowMinutes: d.leftWindowMin, range: traffic.range,
            users: { total: num(users.total), activeInRange: num(users.active), newInRange: num(users.joined) },
            pages: { total: num(pages.total), active: num(pages.active), paused: num(pages.paused) },
            traffic: traffic.totals,
            series: traffic.series.map((r, i) => Object.assign({}, r, { depositsAmount: money(depSeries[i] && depSeries[i].amount), depositsCount: num(depSeries[i] && depSeries[i].c) })),
            deposits: {
                todayAmount: money(dep.today_amount), todayCount: num(dep.today_count), totalAmount: money(dep.total_amount), totalCount: num(dep.total_count),
                pendingAmount: money(dep.pending_amount), pendingCount: num(dep.pending_count), rejectedCount: num(dep.rejected_count),
                rangeAmount: money(depSeries.reduce((a, r) => a + num(r.amount), 0)), rangeCount: depSeries.reduce((a, r) => a + num(r.c), 0)
            },
            gift: {
                codes: num(gift.codes), usable: num(gift.usable), inactive: num(gift.inactive), unused: num(gift.unused), redemptions: num(gift.redemptions),
                redeemedValue: money(gift.redeemed_value), rangeRedemptions: num(gift.range_redemptions), rangeValue: money(gift.range_value)
            },
            periods
        });
    }));

    // ----- gift codes -----
    app.get('/api/admin/gift-codes', ...guard(async (req, res) => {
        d.needReady();
        const limit = intIn(req.query.limit, 30, 1, 100), page = intIn(req.query.page, 1, 1, 100000);
        const status = ['active', 'inactive', 'redeemed', 'unused', 'expired'].includes(req.query.status) ? req.query.status : '';
        const r = await cs.listGiftCodes({ q: cleanQuery(req.query.q, 40), status, limit, offset: (page - 1) * limit });
        res.json({ ok: true, total: r.total, page, limit, codes: r.rows.map(giftView) });
    }));
    app.get('/api/admin/gift-codes/:id', ...guard(async (req, res) => {
        d.needReady();
        const id = giftIdOf(req);
        const g = await cs.getGiftCode(id);
        if (!g) throw new UserError('Gift code not found.', null, 404);
        const reds = await cs.giftRedemptions(id);
        res.json({
            ok: true, code: giftView(g),
            redemptions: reds.map((r) => ({
                telegramId: String(r.telegram_id), username: r.username || '', name: [r.first_name, r.last_name].filter(Boolean).join(' '),
                amount: money(r.amount), at: r.created_at
            }))
        });
    }));
    app.patch('/api/admin/gift-codes/:id', ...guard(async (req, res) => {
        d.needReady();
        const id = giftIdOf(req);
        const g = await cs.getGiftCode(id);
        if (!g) throw new UserError('Gift code not found.', null, 404);
        const b = req.body || {}, patch = {};
        if (b.isActive !== undefined) { if (typeof b.isActive !== 'boolean') throw new UserError('Active must be true or false.', 'isActive'); patch.isActive = b.isActive; }
        if (b.maxUses !== undefined) {
            const n = parseInt(b.maxUses, 10);
            if (!Number.isInteger(n) || n < 1 || n > 100000) throw new UserError('Max uses must be between 1 and 100000.', 'maxUses');
            if (n < num(g.used_count)) throw new UserError('Max uses cannot be below the ' + num(g.used_count) + ' times this code was already redeemed.', 'maxUses', 409);
            patch.maxUses = n;
        }
        if (b.amount !== undefined) {
            if (num(g.used_count) > 0) throw new UserError('The amount cannot be changed after the code was redeemed (it would make the history wrong). Deactivate it and create a new code.', 'amount', 409);
            const raw = String(b.amount).trim();
            if (!/^\d{1,6}(\.\d{1,2})?$/.test(raw) || !(Number(raw) > 0) || Number(raw) > 100000) throw new UserError('Amount must be between 0.01 and 100000.', 'amount');
            patch.amount = Math.round(Number(raw) * 100) / 100;
        }
        if (b.expiresAt !== undefined) {
            if (b.expiresAt === null || b.expiresAt === '') patch.expiresAt = null;
            else {
                const t = new Date(b.expiresAt);
                if (isNaN(t.getTime())) throw new UserError('Expiry date is not valid.', 'expiresAt');
                patch.expiresAt = t.toISOString();
            }
        }
        const row = await cs.updateGiftCode(id, patch);
        try {
            await d.audit(req, 'gift_code_updated', { details: { code: g.code, changed: Object.keys(patch) } });
        } catch (e) { /* audit failure never blocks */ }
        res.json({ ok: true, code: giftView(row) });
    }));

    // ----- balance + ledger -----
    app.post('/api/admin/users/:telegramId/balance', ...guard(async (req, res) => {
        d.needReady();
        const id = userIdOf(req);
        const adj = parseAdjustment(req.body);
        const r = await cs.adjustBalance({ userId: id, adminId: String(req.tgUser.id), delta: adj.delta, abs: adj.abs, type: adj.type, reason: adj.reason, ip: d.clientIp(req) });
        d.log('admin_balance_adjusted', { target: id, type: adj.type, amount: adj.abs, tx: r.transactionId });
        res.json({ ok: true, balanceBefore: r.before, balanceAfter: r.after, transactionId: r.transactionId, createdAt: r.createdAt, type: adj.type, amount: adj.abs });
    }));
    app.get('/api/admin/users/:telegramId/ledger', ...guard(async (req, res) => {
        d.needReady();
        const id = userIdOf(req);
        const limit = intIn(req.query.limit, 30, 1, 100), page = intIn(req.query.page, 1, 1, 100000);
        if (!(await cs.userExists(id))) throw new UserError('User not found.', null, 404);
        const r = await cs.ledger(id, limit, (page - 1) * limit);
        res.json({
            ok: true, total: r.total, page, limit,
            transactions: r.rows.map((x) => ({
                id: String(x.id), type: x.type, amount: money(x.amount), status: x.status, balanceAfter: x.balance_after === null ? null : money(x.balance_after),
                note: x.note || '', adminId: x.admin_id ? String(x.admin_id) : null, reason: x.reason || '', createdAt: x.created_at
            }))
        });
    }));

    return { center: cs };
}

module.exports = { register, initCenterSchema, createCenterStore, parseAdjustment };
