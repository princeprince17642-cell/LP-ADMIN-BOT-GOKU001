'use strict';
// Monthly maintenance for landing pages. Every page has its OWN expiry, auto-renew switch and payment history.
//
// Money safety:
//  * A charge happens in ONE database transaction: page row locked, then user row locked.
//  * One charge per page per billing cycle, enforced by UNIQUE maintenance_payments.idem_key.
//  * A manual renewal must name the expiry date the user saw; a repeated or stale request charges nothing.
//  * The balance can never go negative and there are no partial charges.
// Expiry is computed from maint_expires_at when a page is read, so it never depends on a job having run.

const FEE = 1000;                 // INR per period
const PERIOD_DAYS = 30;
const REMIND_DAYS = 3;
const AUTO_LEAD_MIN = 10;         // auto-renew charges up to 10 minutes BEFORE expiry, so the page never blinks offline
const AUTO_CATCHUP_DAYS = 3;      // after downtime, still auto-renew pages that expired at most this long ago
const MAX_SEND_ATTEMPTS = 8;

const cycleOf = (date) => String(new Date(date).getTime());
const isExpired = (p, now) => !!(p && p.maint_expires_at) && new Date(p.maint_expires_at).getTime() <= (now || Date.now());

function info(p) {
    return {
        status: isExpired(p) ? 'expired' : 'active',
        startedAt: p.maint_started_at || null,
        expiresAt: p.maint_expires_at ? new Date(p.maint_expires_at).toISOString() : null,
        autoRenew: !!p.auto_renew,
        fee: FEE,
        periodDays: PERIOD_DAYS
    };
}

// Additive only. The column defaults give every EXISTING page a free 30 days from the first start of this version;
// no past payment is invented and no wallet is touched.
async function initSchema(pool) {
    await pool.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS maint_started_at TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
    await pool.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS maint_expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '${PERIOD_DAYS} days')`);
    await pool.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT FALSE`);
    await pool.query(`ALTER TABLE projects ADD COLUMN IF NOT EXISTS maint_auto_failed_for TIMESTAMPTZ`);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_projects_maint ON projects (maint_expires_at)`);
    await pool.query(`
        CREATE TABLE IF NOT EXISTS maintenance_payments (
            id             BIGSERIAL PRIMARY KEY,
            project_id     BIGINT REFERENCES projects(id) ON DELETE SET NULL,
            telegram_id    BIGINT NOT NULL REFERENCES users(telegram_id),
            amount         NUMERIC(12,2) NOT NULL CHECK (amount > 0),
            kind           TEXT NOT NULL CHECK (kind IN ('manual', 'auto')),
            idem_key       TEXT NOT NULL UNIQUE,
            period_start   TIMESTAMPTZ NOT NULL,
            period_end     TIMESTAMPTZ NOT NULL,
            transaction_id BIGINT,
            created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
    `);
    await pool.query(`CREATE INDEX IF NOT EXISTS idx_maint_payments_project ON maintenance_payments (project_id, created_at DESC)`);
    // Telegram messages waiting to be sent. UNIQUE (page, kind, cycle) = never the same message twice, even after a restart.
    await pool.query(`
        CREATE TABLE IF NOT EXISTS maintenance_notices (
            id              BIGSERIAL PRIMARY KEY,
            project_id      BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
            kind            TEXT NOT NULL CHECK (kind IN ('reminder', 'renewed', 'auto_failed')),
            cycle           TEXT NOT NULL,
            attempts        INTEGER NOT NULL DEFAULT 0,
            next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            done_at         TIMESTAMPTZ,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (project_id, kind, cycle)
        )
    `);
}

function createStore(getPool) {
    const q = (text, params) => getPool().query(text, params);
    const addNotice = (db, projectId, kind, cycle) => db.query(
        `INSERT INTO maintenance_notices (project_id, kind, cycle) VALUES ($1, $2, $3) ON CONFLICT (project_id, kind, cycle) DO NOTHING`,
        [projectId, kind, cycle]);

    return {
        // o: { projectId, ownerId (manual only), expectedCycle (manual only), kind: 'manual' | 'auto' }
        async renew(o) {
            const db = await getPool().connect();
            const stop = async (result) => { await db.query('ROLLBACK'); return result; };
            try {
                await db.query('BEGIN');
                const pr = await db.query(
                    `SELECT id, owner_telegram_id, channel_name, page_name, auto_renew, maint_expires_at,
                            (maint_auto_failed_for IS NOT DISTINCT FROM maint_expires_at) AS auto_failed,
                            (maint_expires_at <= NOW() + INTERVAL '${AUTO_LEAD_MIN} minutes'
                             AND maint_expires_at > NOW() - INTERVAL '${AUTO_CATCHUP_DAYS} days') AS auto_due
                     FROM projects WHERE id = $1 FOR UPDATE`, [o.projectId]);
                const p = pr.rows[0];
                if (!p || (o.kind === 'manual' && String(p.owner_telegram_id) !== String(o.ownerId))) return await stop({ status: 'not_found' });
                const cycle = cycleOf(p.maint_expires_at);
                if (o.kind === 'manual' && o.expectedCycle !== cycle) return await stop({ status: 'already', expiresAt: p.maint_expires_at });
                if (o.kind === 'auto' && !(p.auto_renew && p.auto_due && !p.auto_failed)) return await stop({ status: 'not_due' });

                const u = await db.query(`SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE`, [p.owner_telegram_id]);
                const balance = u.rows.length ? Number(u.rows[0].balance) : 0;
                if (balance < FEE) {
                    if (o.kind !== 'auto') return await stop({ status: 'insufficient', balance });
                    await db.query(`UPDATE projects SET maint_auto_failed_for = maint_expires_at WHERE id = $1`, [p.id]);
                    await addNotice(db, p.id, 'auto_failed', cycle);
                    await db.query('COMMIT');
                    return { status: 'insufficient', balance };
                }
                const key = 'maint:' + p.id + ':' + cycle;
                const pay = await db.query(
                    `INSERT INTO maintenance_payments (project_id, telegram_id, amount, kind, idem_key, period_start, period_end)
                     SELECT id, owner_telegram_id, $2::numeric, $3::text, $4::text, GREATEST(maint_expires_at, NOW()), GREATEST(maint_expires_at, NOW()) + INTERVAL '${PERIOD_DAYS} days'
                     FROM projects WHERE id = $1
                     ON CONFLICT (idem_key) DO NOTHING RETURNING id, period_end`, [p.id, FEE, o.kind, key]);
                if (!pay.rows.length) return await stop({ status: 'already', expiresAt: p.maint_expires_at });
                const upd = await db.query(
                    `UPDATE users SET balance = balance - $1, updated_at = NOW() WHERE telegram_id = $2 AND balance >= $1 RETURNING balance`,
                    [FEE, p.owner_telegram_id]);
                if (!upd.rows.length) return await stop({ status: 'insufficient', balance });
                const tx = await db.query(
                    `INSERT INTO transactions (telegram_id, type, amount, status, balance_after, note)
                     VALUES ($1, 'purchase', $2, 'completed', $3, $4) RETURNING id`,
                    [p.owner_telegram_id, FEE, upd.rows[0].balance,
                        'Monthly maintenance (' + (o.kind === 'auto' ? 'auto' : 'manual') + '): ' + (p.page_name || p.channel_name)]);
                await db.query(`UPDATE maintenance_payments SET transaction_id = $2 WHERE id = $1`, [pay.rows[0].id, tx.rows[0].id]);
                await db.query(`UPDATE projects SET maint_expires_at = $2, maint_auto_failed_for = NULL WHERE id = $1`, [p.id, pay.rows[0].period_end]);
                // the new cycle is the key of this notice, so each successful renewal is announced exactly once
                await addNotice(db, p.id, 'renewed', cycleOf(pay.rows[0].period_end));
                await db.query('COMMIT');
                return { status: 'renewed', expiresAt: pay.rows[0].period_end, balance: Number(upd.rows[0].balance) };
            } catch (e) {
                try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ }
                throw e;
            } finally { db.release(); }
        },

        // Turning auto-renew ON for an already expired page must not charge by surprise: that cycle stays manual.
        async setAutoRenew(publicId, ownerId, enabled) {
            const r = await q(
                `UPDATE projects SET auto_renew = $3,
                        maint_auto_failed_for = CASE WHEN $3 AND maint_expires_at <= NOW() THEN maint_expires_at
                                                     WHEN $3 THEN NULL ELSE maint_auto_failed_for END
                 WHERE public_id = $1 AND owner_telegram_id = $2 RETURNING *`, [publicId, ownerId, !!enabled]);
            return r.rows[0] || null;
        },

        async history(projectId) {
            const r = await q(`SELECT amount, kind, period_start, period_end, created_at FROM maintenance_payments
                               WHERE project_id = $1 ORDER BY created_at DESC, id DESC LIMIT 24`, [projectId]);
            return r.rows;
        },

        async dueAutoRenewals() {
            const r = await q(
                `SELECT id FROM projects WHERE auto_renew
                   AND maint_expires_at <= NOW() + INTERVAL '${AUTO_LEAD_MIN} minutes'
                   AND maint_expires_at > NOW() - INTERVAL '${AUTO_CATCHUP_DAYS} days'
                   AND maint_auto_failed_for IS DISTINCT FROM maint_expires_at
                 ORDER BY maint_expires_at LIMIT 200`);
            return r.rows.map((x) => x.id);
        },

        async queueReminders() {
            await q(`INSERT INTO maintenance_notices (project_id, kind, cycle)
                     SELECT id, 'reminder', (FLOOR(EXTRACT(EPOCH FROM maint_expires_at) * 1000))::BIGINT::TEXT FROM projects
                     WHERE maint_expires_at > NOW() AND maint_expires_at <= NOW() + INTERVAL '${REMIND_DAYS} days'
                     ON CONFLICT (project_id, kind, cycle) DO NOTHING`);
        },

        // Leases unsent notices so two server instances never send the same one.
        async claimNotices() {
            const r = await q(
                `UPDATE maintenance_notices SET next_attempt_at = NOW() + INTERVAL '5 minutes', attempts = attempts + 1
                 WHERE id IN (SELECT id FROM maintenance_notices WHERE done_at IS NULL AND next_attempt_at <= NOW()
                              ORDER BY id LIMIT 25 FOR UPDATE SKIP LOCKED)
                 RETURNING *`);
            const out = [];
            for (const n of r.rows) {
                const p = await q(`SELECT owner_telegram_id, channel_name, page_name, auto_renew, maint_expires_at FROM projects WHERE id = $1`, [n.project_id]);
                out.push({ notice: n, page: p.rows[0] || null });
            }
            return out;
        },
        async finishNotice(id) { await q(`UPDATE maintenance_notices SET done_at = NOW() WHERE id = $1`, [id]); }
    };
}

function message(kind, page, timeZone) {
    const name = page.page_name || page.channel_name;
    const date = new Date(page.maint_expires_at).toLocaleString('en-IN', { timeZone: timeZone || 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const fee = '\u20B9' + FEE.toLocaleString('en-IN');
    if (kind === 'renewed') {
        return '\u2705 MAINTENANCE RENEWED\n\nLanding Page: ' + name + '\nPaid: ' + fee + '\nActive until: ' + date + '\n\n- GDX STORE';
    }
    if (kind === 'auto_failed') {
        return '\u274C AUTO-RENEWAL FAILED\n\nYour wallet balance is below ' + fee + ', so nothing was deducted.\n\nLanding Page: ' + name +
            '\nMaintenance: PAYMENT DUE\nExpiry Date: ' + date + '\n\nAdd funds, then open GDX STORE > Your Landing Pages and tap RENEW MAINTENANCE.\n\n- GDX STORE';
    }
    const ms = new Date(page.maint_expires_at).getTime() - Date.now();
    const days = Math.max(1, Math.ceil(ms / 86400000));
    return '\u26A0\uFE0F MAINTENANCE EXPIRY REMINDER\n\nYour landing page maintenance period is going to expire in ' + days + (days === 1 ? ' day.' : ' days.') +
        '\n\nLanding Page: ' + name + '\n\nMaintenance Fee: ' + fee + '\n\nExpiry Date: ' + date + '\n\n' +
        (page.auto_renew
            ? 'Auto-Renewal is ON. Keep at least ' + fee + ' in your wallet.'
            : 'Please renew your maintenance plan before the expiry date to keep your landing page active.\n\nYou can renew manually or enable Auto-Renewal.') +
        '\n\n- GDX STORE';
}

// One scheduler pass. Safe to run any number of times, on any number of instances.
function createScheduler({ store, notify, timeZone, isReady, log }) {
    let running = false;
    const note = log || (() => {});
    return async function tick() {
        if (running || (isReady && !isReady())) return;
        running = true;
        const step = async (name, fn) => { try { await fn(); } catch (e) { note('maintenance_error', { step: name, message: String(e && e.message).slice(0, 200) }); } };
        try {
            await step('auto', async () => {
                for (const id of await store.dueAutoRenewals()) {
                    await step('auto:' + id, async () => {
                        const r = await store.renew({ projectId: id, kind: 'auto' });
                        note('maintenance_auto', { project: String(id), result: r.status });
                    });
                }
            });
            await step('reminders', () => store.queueReminders());
            await step('notices', async () => {
                if (!notify) return;
                for (const { notice, page } of await store.claimNotices()) {
                    await step('notice:' + notice.id, async () => {
                        // a reminder that was renewed in the meantime, or has already passed, is dropped
                        const stale = !page || (notice.kind === 'reminder' && (Math.abs(new Date(page.maint_expires_at).getTime() - Number(notice.cycle)) > 1 || isExpired(page)));   // 1 ms tolerance: rounding between SQL and JS
                        if (stale) return store.finishNotice(notice.id);
                        const r = await notify(String(page.owner_telegram_id), message(notice.kind, page, timeZone));
                        // 400 / 403 = the user never started or blocked the bot: retrying cannot help
                        if ((r && r.ok) || (r && (r.error_code === 400 || r.error_code === 403)) || notice.attempts >= MAX_SEND_ATTEMPTS) await store.finishNotice(notice.id);
                    });
                }
            });
        } finally { running = false; }
    };
}

// Owner-only routes.
function register({ app, auth, handle, needReady, store, owned, UserError, getBalance }) {
    app.get('/api/projects/:id/maintenance', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const rows = await store.history(p.id);
        res.json({ ok: true, maintenance: info(p), balance: await getBalance(req.tgUser.id),
            history: rows.map((h) => ({ amount: Number(h.amount), kind: h.kind, periodStart: h.period_start, periodEnd: h.period_end, paidAt: h.created_at })) });
    }));
    app.post('/api/projects/:id/maintenance/renew', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const seen = Date.parse(String((req.body && req.body.expiresAt) || ''));
        if (!seen) throw new UserError('Please reload the page and try again.', null, 400);
        const r = await store.renew({ projectId: p.id, ownerId: req.tgUser.id, expectedCycle: String(seen), kind: 'manual' });
        if (r.status === 'not_found') throw new UserError('Project not found.', null, 404);
        if (r.status === 'already') throw new UserError('This page was already renewed. You were not charged again.', null, 409, 'already_renewed');
        if (r.status === 'insufficient') {
            throw new UserError('Not enough balance. Renewal costs \u20B9' + FEE + ' and your wallet has \u20B9' + r.balance.toFixed(2) + '. Add funds and try again.', null, 402, 'insufficient_balance');
        }
        res.json({ ok: true, expiresAt: r.expiresAt, balance: r.balance });
    }));
    app.post('/api/projects/:id/maintenance/auto-renew', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        if (typeof (req.body && req.body.enabled) !== 'boolean') throw new UserError('Choose enable or disable.', null, 400);
        const row = await store.setAutoRenew(p.public_id, req.tgUser.id, req.body.enabled);
        if (!row) throw new UserError('Project not found.', null, 404);
        res.json({ ok: true, maintenance: info(row) });
    }));
}

module.exports = { FEE, PERIOD_DAYS, REMIND_DAYS, info, isExpired, cycleOf, message, initSchema, createStore, createScheduler, register };
