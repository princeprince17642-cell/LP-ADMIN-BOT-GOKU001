'use strict';
// GDX STORE - Resell & Earn (referral commissions + withdrawals).
//
// FINANCIAL SEPARATION (mandatory rules, enforced here AND in the database):
//   * Deposit wallet  = users.balance + transactions + deposits.  NOT withdrawable.  This file NEVER reads or writes any of them.
//   * Earnings        = referral_balances + referral_commissions + referral_adjustments + referral_withdrawals (+ append-only referral_audit).
//   * The ONLY source a withdrawal can draw from is referral_balances (earned + adjustments - reserved - withdrawn).
//     The database refuses a negative result (CHECK), so even a bug or a hand-made request cannot overdraw earnings,
//     and there is no code path and no column that links a withdrawal to the deposit wallet.
//   * Commission is created ONLY by confirmCommission(), after the landing page purchase is paid AND the bot was connected
//     (the same moment the existing flow considers the purchase final). Entering a code alone never creates money.
//
// Concurrency: every money movement runs in ONE transaction and first locks the user's referral_balances row (SELECT ... FOR UPDATE).
// Duplicates: UNIQUE(order_id) on referral_orders and referral_commissions (one code, one commission per purchase),
//             UNIQUE(user_id, idempotency_key) on referral_withdrawals (double taps / retries).
//
// All amounts are whole rupees. All SQL here is deliberately portable (no :: casts, no NOW()) so the SAME statements are exercised
// against a real SQL engine in tests/earn.test.js.

const crypto = require('crypto');
const { UserError } = require('./integrations');

const DISCOUNT = 200;           // buyer discount (INR) on an eligible landing page purchase
const COMMISSION = 200;         // referrer commission (INR) per verified purchase
const MIN_WITHDRAWAL = 500;     // INR
const MAX_WITHDRAWAL = 1000000;
const METHODS = ['upi', 'usdt_bep20', 'usdt_trc20'];
const METHOD_LABEL = { upi: 'UPI', usdt_bep20: 'USDT (BEP20)', usdt_trc20: 'USDT (TRC20)' };
const RE_UPI = /^[a-zA-Z0-9._-]{2,64}@[a-zA-Z][a-zA-Z0-9]{1,31}$/;
const RE_BEP20 = /^0x[a-fA-F0-9]{40}$/;
const RE_TRC20 = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
const RE_KEY = /^[A-Za-z0-9_-]{8,64}$/;
const RE_ID = /^\d{1,18}$/;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const QR_MAX = 300 * 1024;

// ------------------------------------------------------------------ schema (PostgreSQL). Additive: new tables only.
const SCHEMA = [
    `CREATE TABLE IF NOT EXISTS referral_codes (
        user_id        BIGINT PRIMARY KEY REFERENCES users(telegram_id),
        code           TEXT NOT NULL UNIQUE,
        is_blocked     BOOLEAN NOT NULL DEFAULT FALSE,
        blocked_reason TEXT NOT NULL DEFAULT '',
        blocked_at     TIMESTAMPTZ,
        created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // One row per referred purchase = the referral attribution saved against the ORDER. UNIQUE(order_id) = at most one code per purchase.
    `CREATE TABLE IF NOT EXISTS referral_orders (
        id           BIGSERIAL PRIMARY KEY,
        order_id     BIGINT NOT NULL UNIQUE REFERENCES orders(id),
        buyer_id     BIGINT NOT NULL REFERENCES users(telegram_id),
        referrer_id  BIGINT NOT NULL REFERENCES users(telegram_id),
        code         TEXT NOT NULL,
        list_price   NUMERIC(12,2) NOT NULL,
        discount     NUMERIC(12,2) NOT NULL,
        paid_amount  NUMERIC(12,2) NOT NULL,
        commission   NUMERIC(12,2) NOT NULL,
        status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','held','confirmed','cancelled','reversed')),
        hold_reason  TEXT NOT NULL DEFAULT '',
        created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        confirmed_at TIMESTAMPTZ,
        cancelled_at TIMESTAMPTZ,
        reversed_at  TIMESTAMPTZ,
        CHECK (buyer_id <> referrer_id),
        CHECK (discount >= 0 AND commission >= 0 AND paid_amount >= 0 AND list_price - discount = paid_amount)
    )`,
    // LEDGER 2: Resell & Earn commissions
    `CREATE TABLE IF NOT EXISTS referral_commissions (
        id                BIGSERIAL PRIMARY KEY,
        referrer_id       BIGINT NOT NULL REFERENCES users(telegram_id),
        buyer_id          BIGINT NOT NULL REFERENCES users(telegram_id),
        order_id          BIGINT NOT NULL UNIQUE REFERENCES orders(id),
        referral_order_id BIGINT NOT NULL UNIQUE REFERENCES referral_orders(id),
        amount            NUMERIC(12,2) NOT NULL CHECK (amount > 0),
        status            TEXT NOT NULL DEFAULT 'credited' CHECK (status IN ('credited','reversed')),
        reversal_reason   TEXT NOT NULL DEFAULT '',
        created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        reversed_at       TIMESTAMPTZ
    )`,
    // LEDGER 3: Referral earnings adjustments (reversals and manual corrections, signed)
    `CREATE TABLE IF NOT EXISTS referral_adjustments (
        id            BIGSERIAL PRIMARY KEY,
        user_id       BIGINT NOT NULL REFERENCES users(telegram_id),
        amount        NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
        kind          TEXT NOT NULL CHECK (kind IN ('reversal','manual')),
        commission_id BIGINT REFERENCES referral_commissions(id),
        reason        TEXT NOT NULL CHECK (length(reason) >= 3),
        admin_id      BIGINT NOT NULL,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    // Running totals, kept in step with the ledgers inside the same transaction (verified by integrity()).
    // The CHECK is the database-level guarantee: available earnings can never go below zero.
    `CREATE TABLE IF NOT EXISTS referral_balances (
        user_id         BIGINT PRIMARY KEY REFERENCES users(telegram_id),
        earned_total    NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (earned_total >= 0),
        adjusted_total  NUMERIC(12,2) NOT NULL DEFAULT 0,
        reserved        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (reserved >= 0),
        withdrawn_total NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (withdrawn_total >= 0),
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        CHECK (earned_total + adjusted_total - reserved - withdrawn_total >= 0)
    )`,
    // LEDGER 4: Withdrawal transactions. Minimum and whole-rupee rules are also enforced by the database.
    `CREATE TABLE IF NOT EXISTS referral_withdrawals (
        id              BIGSERIAL PRIMARY KEY,
        user_id         BIGINT NOT NULL REFERENCES users(telegram_id),
        amount          NUMERIC(12,2) NOT NULL CHECK (amount >= 500 AND amount = CAST(amount AS INTEGER)),
        method          TEXT NOT NULL CHECK (method IN ('upi','usdt_bep20','usdt_trc20')),
        destination     TEXT NOT NULL,
        has_qr          BOOLEAN NOT NULL DEFAULT FALSE,
        qr_image        BYTEA,
        qr_mime         TEXT NOT NULL DEFAULT '',
        status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','paid','rejected')),
        idempotency_key TEXT NOT NULL,
        reject_reason   TEXT NOT NULL DEFAULT '',
        payment_ref     TEXT NOT NULL DEFAULT '',
        reviewed_by     BIGINT,
        created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        approved_at     TIMESTAMPTZ,
        paid_at         TIMESTAMPTZ,
        rejected_at     TIMESTAMPTZ,
        UNIQUE (user_id, idempotency_key)
    )`,
    // Audit history (append-only, see triggers below)
    `CREATE TABLE IF NOT EXISTS referral_audit (
        id         BIGSERIAL PRIMARY KEY,
        actor_id   BIGINT,
        actor_role TEXT NOT NULL,
        action     TEXT NOT NULL,
        entity     TEXT NOT NULL DEFAULT '',
        entity_id  TEXT NOT NULL DEFAULT '',
        details    TEXT NOT NULL DEFAULT '{}',
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`,
    `CREATE INDEX IF NOT EXISTS idx_ref_orders_referrer ON referral_orders (referrer_id, status)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_orders_buyer ON referral_orders (buyer_id)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_orders_status ON referral_orders (status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_comm_referrer ON referral_commissions (referrer_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_adj_user ON referral_adjustments (user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_wd_status ON referral_withdrawals (status, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_wd_user ON referral_withdrawals (user_id, created_at)`,
    `CREATE INDEX IF NOT EXISTS idx_ref_audit_created ON referral_audit (created_at)`
];
// Append-only audit trail (PostgreSQL). Created with CREATE OR REPLACE so re-running is safe.
const PG_TRIGGERS = [
    `CREATE OR REPLACE FUNCTION referral_audit_immutable() RETURNS trigger AS $$ BEGIN RAISE EXCEPTION 'referral_audit is append-only'; END; $$ LANGUAGE plpgsql`,
    `DROP TRIGGER IF EXISTS trg_referral_audit_immutable ON referral_audit`,
    `CREATE TRIGGER trg_referral_audit_immutable BEFORE UPDATE OR DELETE ON referral_audit FOR EACH ROW EXECUTE FUNCTION referral_audit_immutable()`
];
// The same schema for the SQLite test engine, derived mechanically from the PostgreSQL text so the two cannot drift apart.
function sqliteSchema() {
    const conv = (s) => s
        .replace(/BIGSERIAL PRIMARY KEY/g, 'INTEGER PRIMARY KEY AUTOINCREMENT')
        .replace(/TIMESTAMPTZ/g, 'TEXT').replace(/NUMERIC\(12,2\)/g, 'NUMERIC').replace(/\bBIGINT\b/g, 'INTEGER')
        .replace(/\bBOOLEAN\b/g, 'INTEGER').replace(/DEFAULT FALSE/g, 'DEFAULT 0').replace(/DEFAULT NOW\(\)/g, 'DEFAULT CURRENT_TIMESTAMP').replace(/\bBYTEA\b/g, 'BLOB');
    return SCHEMA.map(conv).concat([
        `CREATE TRIGGER IF NOT EXISTS trg_ra_upd BEFORE UPDATE ON referral_audit BEGIN SELECT RAISE(ABORT, 'referral_audit is append-only'); END`,
        `CREATE TRIGGER IF NOT EXISTS trg_ra_del BEFORE DELETE ON referral_audit BEGIN SELECT RAISE(ABORT, 'referral_audit is append-only'); END`
    ]);
}

async function initSchema(pool) {
    for (const s of SCHEMA) await pool.query(s);
    try { for (const s of PG_TRIGGERS) await pool.query(s); }
    catch (e) { console.error('Referral audit trigger setup failed (audit rows are still written):', e && e.message); }
}

// ------------------------------------------------------------------ helpers
const num = (v) => Number(v || 0);
const money = (v) => Math.round(num(v) * 100) / 100;
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);
function intIn(v, def, min, max) { const n = parseInt(v, 10); return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : def; }
function cleanText(v, max) { return String(Array.isArray(v) ? v[0] : (v == null ? '' : v)).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max || 200); }
function likeTerm(v) { return '%' + String(v).toLowerCase().replace(/[\\%_]/g, (m) => '\\' + m) + '%'; }
function normalizeCode(v) { return String(v == null ? '' : v).toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^GDX/, ''); }
function displayCode(c) { return 'GDX-' + c; }
function genCode() { const b = crypto.randomBytes(8); let s = ''; for (let i = 0; i < 8; i++) s += CODE_ALPHABET[b[i] % CODE_ALPHABET.length]; return s; }
function sniffImage(buf) {
    if (!buf || buf.length < 12) return '';
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
    return '';
}
const available = (b) => money(num(b.earned_total) + num(b.adjusted_total) - num(b.reserved) - num(b.withdrawn_total));

// ------------------------------------------------------------------ withdrawal input validation (pure, no database)
function parseWithdrawal(body) {
    const b = body || {};
    const key = String(b.idempotencyKey || '');
    if (!RE_KEY.test(key)) throw new UserError('Please reload the page and try again (missing request id).', 'idempotencyKey', 400);
    const rawAmt = typeof b.amount === 'number' ? String(b.amount) : String(b.amount == null ? '' : b.amount).trim();
    if (!/^\d{1,7}$/.test(rawAmt)) throw new UserError('Enter a whole-rupee amount, for example 500.', 'amount', 400);
    const amount = Number(rawAmt);
    if (amount < MIN_WITHDRAWAL) throw new UserError('The minimum withdrawal is \u20B9' + MIN_WITHDRAWAL + '.', 'amount', 400, 'below_minimum');
    if (amount > MAX_WITHDRAWAL) throw new UserError('That amount is too large.', 'amount', 400);
    const method = String(b.method || '');
    if (!METHODS.includes(method)) throw new UserError('Choose UPI, USDT (BEP20) or USDT (TRC20).', 'method', 400);
    let destination = cleanText(b.destination, 120).replace(/\s+/g, '');
    let qr = null, qrMime = '';
    if (method === 'upi') {
        if (b.qrImage) {
            const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(b.qrImage).slice(0, QR_MAX * 2));
            if (!m) throw new UserError('The QR image must be a PNG, JPG or WebP.', 'qrImage', 400);
            qr = Buffer.from(m[2], 'base64');
            if (!qr.length || qr.length > QR_MAX) throw new UserError('The QR image must be smaller than 300 KB.', 'qrImage', 400);
            qrMime = sniffImage(qr);
            if (!qrMime) throw new UserError('This does not look like a valid image.', 'qrImage', 400);
        }
        if (destination) { if (!RE_UPI.test(destination)) throw new UserError('Enter a valid UPI ID, for example name@bank.', 'destination', 400); }
        else if (qr) destination = 'QR code';
        else throw new UserError('Enter your UPI ID or upload your UPI QR code.', 'destination', 400);
    } else if (method === 'usdt_bep20') {
        if (!RE_BEP20.test(destination)) throw new UserError('Enter a valid BEP20 address (starts with 0x, 42 characters).', 'destination', 400);
    } else if (!RE_TRC20.test(destination)) {
        throw new UserError('Enter a valid TRC20 address (starts with T, 34 characters).', 'destination', 400);
    }
    return { key, amount, method, destination, qr, qrMime };
}

// ------------------------------------------------------------------ store
function createStore(getPool) {
    const q = (text, params) => getPool().query(text, params);
    const one = async (text, params, db) => { const r = await (db || getPool()).query(text, params); return r.rows[0] || null; };
    async function tx(fn) {
        const db = await getPool().connect();
        try {
            await db.query('BEGIN');
            const out = await fn(db);
            await db.query('COMMIT');
            return out;
        } catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* already closed */ } throw e; }
        finally { db.release(); }
    }
    async function audit(db, actorId, role, action, entity, entityId, details) {
        await db.query(`INSERT INTO referral_audit (actor_id, actor_role, action, entity, entity_id, details) VALUES ($1, $2, $3, $4, $5, $6)`,
            [actorId == null ? null : actorId, role, action, entity || '', entityId == null ? '' : String(entityId), JSON.stringify(details || {})]);
    }
    // Lock (and create when missing) the user's earnings row. Every money movement starts here.
    async function lockBalance(db, userId) {
        await db.query(`INSERT INTO referral_balances (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [userId]);
        return one(`SELECT * FROM referral_balances WHERE user_id = $1 FOR UPDATE`, [userId], db);
    }

    const store = {
        tx, audit,

        // ---- referral codes
        async ensureCode(userId) {
            const ex = await one(`SELECT code FROM referral_codes WHERE user_id = $1`, [userId]);
            if (ex) return ex.code;
            for (let i = 0; i < 10; i++) {
                await q(`INSERT INTO referral_codes (user_id, code) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [userId, genCode()]);
                const row = await one(`SELECT code FROM referral_codes WHERE user_id = $1`, [userId]);
                if (row) return row.code;           // ours, or the one a concurrent request created: either way it is unique
            }
            throw new Error('Could not create a referral code');
        },
        // every existing user gets a code (runs once at startup; users registered later get theirs on first login)
        async backfillCodes() {
            let made = 0;
            for (;;) {
                const rows = (await q(`SELECT u.telegram_id FROM users u WHERE NOT EXISTS (SELECT 1 FROM referral_codes c WHERE c.user_id = u.telegram_id) LIMIT 500`, [])).rows;
                if (!rows.length) return made;
                for (const r of rows) { await this.ensureCode(r.telegram_id); made++; }
            }
        },
        // Validates a code typed by a BUYER. Never creates money. Re-checked inside the purchase transaction.
        async validateCode(buyerId, raw) {
            const code = normalizeCode(raw);
            if (code.length !== 8) throw new UserError('This referral code is not valid.', 'referralCode', 400, 'bad_referral_code');
            const row = await one(`SELECT user_id, code, is_blocked FROM referral_codes WHERE code = $1`, [code]);
            if (!row) throw new UserError('This referral code is not valid.', 'referralCode', 400, 'bad_referral_code');
            if (String(row.user_id) === String(buyerId)) throw new UserError('You cannot use your own referral code.', 'referralCode', 400, 'own_referral_code');
            if (row.is_blocked === true || Number(row.is_blocked) === 1) throw new UserError('This referral code is not active.', 'referralCode', 400, 'blocked_referral_code');
            return { code: row.code, referrerId: String(row.user_id), discount: DISCOUNT, commission: COMMISSION };
        },

        // ---- purchase integration (called INSIDE the landing page purchase transaction, with that transaction's client)
        // Saves the attribution against the ORDER. Creates NO money.
        async recordReferralOrder(db, o) {
            const c = await one(`SELECT user_id, is_blocked FROM referral_codes WHERE code = $1 AND user_id = $2`, [o.code, o.referrerId], db);
            if (!c || c.is_blocked === true || Number(c.is_blocked) === 1 || String(c.user_id) === String(o.buyerId)) return { ok: false };
            const ins = await db.query(
                `INSERT INTO referral_orders (order_id, buyer_id, referrer_id, code, list_price, discount, paid_amount, commission, status)
                 VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'pending') RETURNING id`,
                [o.orderId, o.buyerId, o.referrerId, o.code, o.listPrice, o.discount, o.paidAmount, o.commission]);
            await audit(db, o.buyerId, 'user', 'referral_order_recorded', 'referral_order', ins.rows[0].id, { orderId: String(o.orderId), code: o.code, discount: o.discount });
            return { ok: true, id: ins.rows[0].id };
        },
        // The purchase was refunded / the bot could not be connected: the attribution is cancelled. No commission ever existed.
        async cancelReferralOrder(db, orderId, why) {
            const r = await db.query(`UPDATE referral_orders SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE order_id = $1 AND status IN ('pending','held') RETURNING id`, [orderId]);
            if (r.rows.length) await audit(db, null, 'system', 'referral_order_cancelled', 'referral_order', r.rows[0].id, { orderId: String(orderId), why: why || 'purchase not completed' });
        },

        // Credits the commission once the purchase is confirmed. Idempotent: running it twice credits once.
        async confirmCommission(orderId, opts) {
            const force = !!(opts && opts.force);
            return tx(async (db) => {
                const ro = await one(`SELECT * FROM referral_orders WHERE order_id = $1 FOR UPDATE`, [orderId], db);
                if (!ro) return { status: 'none' };
                if (ro.status === 'confirmed' || ro.status === 'reversed') return { status: ro.status, duplicate: true };
                if (ro.status === 'cancelled') return { status: 'cancelled' };
                const ord = await one(`SELECT status, refunded_at FROM orders WHERE id = $1`, [orderId], db);
                if (!ord || ord.status !== 'completed' || ord.refunded_at) {
                    await db.query(`UPDATE referral_orders SET status = 'cancelled', cancelled_at = CURRENT_TIMESTAMP WHERE id = $1`, [ro.id]);
                    await audit(db, null, 'system', 'referral_order_cancelled', 'referral_order', ro.id, { why: 'order not completed' });
                    return { status: 'cancelled' };
                }
                const code = await one(`SELECT is_blocked FROM referral_codes WHERE user_id = $1`, [ro.referrer_id], db);
                if (!force && code && (code.is_blocked === true || Number(code.is_blocked) === 1)) {
                    if (ro.status !== 'held') { await db.query(`UPDATE referral_orders SET status = 'held', hold_reason = 'Referral code blocked' WHERE id = $1`, [ro.id]); await audit(db, null, 'system', 'referral_order_held', 'referral_order', ro.id, {}); }
                    return { status: 'held' };
                }
                await lockBalance(db, ro.referrer_id);
                const c = await db.query(
                    `INSERT INTO referral_commissions (referrer_id, buyer_id, order_id, referral_order_id, amount) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
                    [ro.referrer_id, ro.buyer_id, orderId, ro.id, ro.commission]);
                await db.query(`UPDATE referral_balances SET earned_total = earned_total + $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [ro.commission, ro.referrer_id]);
                await db.query(`UPDATE referral_orders SET status = 'confirmed', confirmed_at = CURRENT_TIMESTAMP, hold_reason = '' WHERE id = $1`, [ro.id]);
                await audit(db, null, 'system', 'commission_credited', 'commission', c.rows[0].id, { orderId: String(orderId), referrerId: String(ro.referrer_id), amount: num(ro.commission) });
                return { status: 'confirmed', commissionId: String(c.rows[0].id), amount: num(ro.commission) };
            });
        },
        // Safety net for a crash between "paid" and "bot connected": settles old pending attributions from the real state of the order/page.
        async reconcilePending(olderThanMs) {
            const cutoff = new Date(Date.now() - (olderThanMs === undefined ? 120000 : olderThanMs)).toISOString();
            const rows = (await q(
                `SELECT ro.order_id, ro.id, o.status AS order_status, o.refunded_at, p.id AS project_id, p.webhook_set_at
                 FROM referral_orders ro JOIN orders o ON o.id = ro.order_id LEFT JOIN projects p ON p.id = o.project_id
                 WHERE ro.status = 'pending' AND ro.created_at < $1 LIMIT 200`, [cutoff])).rows;
            const out = { confirmed: 0, cancelled: 0, waiting: 0 };
            for (const r of rows) {
                if (r.order_status === 'completed' && !r.refunded_at && r.project_id && r.webhook_set_at) { const res = await this.confirmCommission(r.order_id); if (res.status === 'confirmed') out.confirmed++; }
                else if (r.order_status !== 'completed' || r.refunded_at || !r.project_id) { await tx(async (db) => this.cancelReferralOrder(db, r.order_id, 'reconcile: purchase not completed')); out.cancelled++; }
                else out.waiting++;
            }
            return out;
        },

        // ---- user view (Earn section). Nothing here touches the deposit wallet.
        async summary(userId) {
            const code = await this.ensureCode(userId);
            const b = (await one(`SELECT * FROM referral_balances WHERE user_id = $1`, [userId])) || {};
            const st = await one(
                `SELECT COUNT(*) FILTER (WHERE status IN ('confirmed','reversed')) AS purchases,
                        COUNT(*) FILTER (WHERE status = 'confirmed') AS confirmed,
                        COUNT(*) FILTER (WHERE status IN ('pending','held')) AS pending,
                        COUNT(*) FILTER (WHERE status = 'reversed') AS reversed,
                        COALESCE(SUM(commission) FILTER (WHERE status IN ('pending','held')), 0) AS pending_amount,
                        COUNT(DISTINCT buyer_id) AS buyers
                 FROM referral_orders WHERE referrer_id = $1`, [userId]);
            const blocked = await one(`SELECT is_blocked FROM referral_codes WHERE user_id = $1`, [userId]);
            const av = available(b);
            return {
                code: displayCode(code), rawCode: code, blocked: !!(blocked && (blocked.is_blocked === true || Number(blocked.is_blocked) === 1)),
                totalEarnings: money(num(b.earned_total) + num(b.adjusted_total)), available: av, reserved: money(b.reserved), withdrawn: money(b.withdrawn_total),
                pendingAmount: money(st.pending_amount), pendingCount: num(st.pending),
                stats: { purchases: num(st.purchases), confirmed: num(st.confirmed), reversed: num(st.reversed), buyers: num(st.buyers) },
                minWithdrawal: MIN_WITHDRAWAL, commissionPerSale: COMMISSION, buyerDiscount: DISCOUNT, canWithdraw: av >= MIN_WITHDRAWAL, methods: METHODS.map((m) => ({ key: m, label: METHOD_LABEL[m] }))
            };
        },
        async history(userId, limit, offset) {
            const total = num((await one(`SELECT (SELECT COUNT(*) FROM referral_commissions WHERE referrer_id = $1) + (SELECT COUNT(*) FROM referral_adjustments WHERE user_id = $1) AS c`, [userId])).c);
            const rows = (await q(
                `SELECT kind, id, amount, detail, created_at FROM (
                    SELECT 'commission' AS kind, m.id AS id, m.amount AS amount, m.status AS detail, m.created_at AS created_at FROM referral_commissions m WHERE m.referrer_id = $1
                    UNION ALL
                    SELECT 'adjustment' AS kind, a.id AS id, a.amount AS amount, a.reason AS detail, a.created_at AS created_at FROM referral_adjustments a WHERE a.user_id = $1
                 ) h ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`, [userId, limit, offset])).rows;
            return { total, rows };
        },
        async withdrawals(userId, limit, offset) {
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_withdrawals WHERE user_id = $1`, [userId])).c);
            const rows = (await q(
                `SELECT id, amount, method, destination, has_qr, status, reject_reason, payment_ref, created_at, approved_at, paid_at, rejected_at
                 FROM referral_withdrawals WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2 OFFSET $3`, [userId, limit, offset])).rows;
            return { total, rows };
        },
        async recentReferrals(userId, limit) {
            return (await q(
                `SELECT ro.id, ro.status, ro.commission, ro.created_at, ro.buyer_id FROM referral_orders ro WHERE ro.referrer_id = $1 ORDER BY ro.created_at DESC, ro.id DESC LIMIT $2`, [userId, limit])).rows;
        },

        // ---- withdrawal: reserves ONLY from referral_balances
        async requestWithdrawal(userId, input) {
            return tx(async (db) => {
                const bal = await lockBalance(db, userId);
                const dup = await one(`SELECT * FROM referral_withdrawals WHERE user_id = $1 AND idempotency_key = $2`, [userId, input.key], db);
                if (dup) return { withdrawal: dup, duplicate: true, available: available(bal) };
                const code = await one(`SELECT is_blocked FROM referral_codes WHERE user_id = $1`, [userId], db);
                if (code && (code.is_blocked === true || Number(code.is_blocked) === 1)) throw new UserError('Withdrawals are on hold for this account. Please contact support.', null, 403, 'account_on_hold');
                const av = available(bal);
                if (input.amount > av) {
                    throw new UserError('Only Resell & Earn earnings can be withdrawn. Your available earnings are \u20B9' + av.toFixed(2) + '. Deposited wallet money cannot be withdrawn.', 'amount', 409, 'insufficient_earnings');
                }
                const ins = await db.query(
                    `INSERT INTO referral_withdrawals (user_id, amount, method, destination, has_qr, qr_image, qr_mime, idempotency_key)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
                    [userId, input.amount, input.method, input.destination, input.qr ? 1 : 0, input.qr || null, input.qrMime || '', input.key]);
                await db.query(`UPDATE referral_balances SET reserved = reserved + $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [input.amount, userId]);
                await audit(db, userId, 'user', 'withdrawal_requested', 'withdrawal', ins.rows[0].id, { amount: input.amount, method: input.method });
                return { withdrawal: ins.rows[0], duplicate: false, available: money(av - input.amount) };
            });
        },
        // admin actions on a withdrawal. Locks the withdrawal row, then the balance row (always in this order).
        async withdrawalAction(id, action, adminId, body) {
            return tx(async (db) => {
                const w = await one(`SELECT * FROM referral_withdrawals WHERE id = $1 FOR UPDATE`, [id], db);
                if (!w) throw new UserError('Withdrawal not found.', null, 404);
                const amount = num(w.amount);
                if (action === 'approve') {
                    if (w.status !== 'pending') throw new UserError('Only a pending request can be approved (this one is ' + w.status + ').', null, 409);
                    await db.query(`UPDATE referral_withdrawals SET status = 'approved', approved_at = CURRENT_TIMESTAMP, reviewed_by = $1 WHERE id = $2`, [adminId, id]);
                } else if (action === 'pay') {
                    if (w.status !== 'approved') throw new UserError('Approve the request first. Only an approved request can be marked paid (this one is ' + w.status + ').', null, 409);
                    const ref = cleanText(body && body.paymentRef, 120);
                    if (ref.length < 4) throw new UserError('Enter the payment reference (UTR or transaction hash) so the payout can be traced.', 'paymentRef', 400);
                    await lockBalance(db, w.user_id);
                    await db.query(`UPDATE referral_balances SET reserved = reserved - $1, withdrawn_total = withdrawn_total + $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [amount, w.user_id]);
                    await db.query(`UPDATE referral_withdrawals SET status = 'paid', paid_at = CURRENT_TIMESTAMP, payment_ref = $1, reviewed_by = $2 WHERE id = $3`, [ref, adminId, id]);
                } else if (action === 'reject') {
                    if (w.status !== 'pending' && w.status !== 'approved') throw new UserError('This request is already ' + w.status + '.', null, 409);
                    const reason = cleanText(body && body.reason, 300);
                    if (reason.length < 3) throw new UserError('A rejection reason is required (at least 3 characters). The user will see it.', 'reason', 400);
                    await lockBalance(db, w.user_id);
                    await db.query(`UPDATE referral_balances SET reserved = reserved - $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [amount, w.user_id]);
                    await db.query(`UPDATE referral_withdrawals SET status = 'rejected', rejected_at = CURRENT_TIMESTAMP, reject_reason = $1, reviewed_by = $2 WHERE id = $3`, [reason, adminId, id]);
                } else throw new UserError('Unknown action.', null, 400);
                await audit(db, adminId, 'admin', 'withdrawal_' + action, 'withdrawal', id, { amount, user: String(w.user_id), reason: action === 'reject' ? cleanText(body && body.reason, 300) : undefined, ref: action === 'pay' ? cleanText(body && body.paymentRef, 120) : undefined });
                return one(`SELECT * FROM referral_withdrawals WHERE id = $1`, [id], db);
            });
        },

        // ---- admin: commissions, adjustments, codes
        async reverseCommission(id, adminId, reasonRaw) {
            const reason = cleanText(reasonRaw, 300);
            if (reason.length < 3) throw new UserError('A reason is required (at least 3 characters).', 'reason', 400);
            return tx(async (db) => {
                const c = await one(`SELECT * FROM referral_commissions WHERE id = $1 FOR UPDATE`, [id], db);
                if (!c) throw new UserError('Commission not found.', null, 404);
                if (c.status !== 'credited') throw new UserError('This commission was already reversed.', null, 409);
                const bal = await lockBalance(db, c.referrer_id);
                const amount = num(c.amount);
                if (available(bal) < amount) {
                    throw new UserError('The user has only \u20B9' + available(bal).toFixed(2) + ' available (the rest is reserved in a withdrawal or already paid out). Reject the pending withdrawal first, or record a manual adjustment.', null, 409, 'earnings_already_used');
                }
                await db.query(`UPDATE referral_commissions SET status = 'reversed', reversal_reason = $1, reversed_at = CURRENT_TIMESTAMP WHERE id = $2`, [reason, id]);
                await db.query(`INSERT INTO referral_adjustments (user_id, amount, kind, commission_id, reason, admin_id) VALUES ($1, $2, 'reversal', $3, $4, $5)`, [c.referrer_id, -amount, id, reason, adminId]);
                await db.query(`UPDATE referral_balances SET adjusted_total = adjusted_total - $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [amount, c.referrer_id]);
                await db.query(`UPDATE referral_orders SET status = 'reversed', reversed_at = CURRENT_TIMESTAMP WHERE id = $1`, [c.referral_order_id]);
                await audit(db, adminId, 'admin', 'commission_reversed', 'commission', id, { amount, reason, user: String(c.referrer_id) });
                return { id: String(id), amount };
            });
        },
        async manualAdjustment(userId, amount, adminId, reasonRaw) {
            const reason = cleanText(reasonRaw, 300);
            if (reason.length < 3) throw new UserError('A reason is required (at least 3 characters).', 'reason', 400);
            if (!Number.isInteger(amount) || amount === 0 || Math.abs(amount) > 1000000) throw new UserError('Enter a whole-rupee amount other than 0.', 'amount', 400);
            return tx(async (db) => {
                const u = await one(`SELECT telegram_id FROM users WHERE telegram_id = $1`, [userId], db);
                if (!u) throw new UserError('User not found.', null, 404);
                const bal = await lockBalance(db, userId);
                if (amount < 0 && available(bal) < -amount) throw new UserError('The user has only \u20B9' + available(bal).toFixed(2) + ' available earnings.', 'amount', 409, 'earnings_already_used');
                const ins = await db.query(`INSERT INTO referral_adjustments (user_id, amount, kind, reason, admin_id) VALUES ($1, $2, 'manual', $3, $4) RETURNING id`, [userId, amount, reason, adminId]);
                await db.query(`UPDATE referral_balances SET adjusted_total = adjusted_total + $1, updated_at = CURRENT_TIMESTAMP WHERE user_id = $2`, [amount, userId]);
                await audit(db, adminId, 'admin', 'earnings_adjusted', 'adjustment', ins.rows[0].id, { amount, reason, user: String(userId) });
                return { id: String(ins.rows[0].id) };
            });
        },
        async setBlocked(userId, blocked, adminId, reasonRaw) {
            const reason = cleanText(reasonRaw, 300);
            if (blocked && reason.length < 3) throw new UserError('A reason is required to block a code.', 'reason', 400);
            return tx(async (db) => {
                await this.ensureCode(userId);
                await db.query(`UPDATE referral_codes SET is_blocked = $1, blocked_reason = $2, blocked_at = CASE WHEN $3 = 1 THEN CURRENT_TIMESTAMP ELSE NULL END WHERE user_id = $4`, [blocked ? 1 : 0, blocked ? reason : '', blocked ? 1 : 0, userId]);
                await audit(db, adminId, 'admin', blocked ? 'code_blocked' : 'code_unblocked', 'referral_code', userId, { reason });
                return { blocked };
            });
        },
        async releaseOrCancelOrder(id, action, adminId) {
            const ro = await one(`SELECT order_id, status FROM referral_orders WHERE id = $1`, [id]);
            if (!ro) throw new UserError('Referral purchase not found.', null, 404);
            if (action === 'release') {
                if (ro.status !== 'held' && ro.status !== 'pending') throw new UserError('Only a pending or held purchase can be released.', null, 409);
                const r = await this.confirmCommission(ro.order_id, { force: true });
                await tx(async (db) => audit(db, adminId, 'admin', 'referral_order_released', 'referral_order', id, { result: r.status }));
                return r;
            }
            if (ro.status !== 'held' && ro.status !== 'pending') throw new UserError('Only a pending or held purchase can be cancelled.', null, 409);
            await tx(async (db) => { await this.cancelReferralOrder(db, ro.order_id, 'cancelled by admin'); await audit(db, adminId, 'admin', 'referral_order_cancelled_by_admin', 'referral_order', id, {}); });
            return { status: 'cancelled' };
        },

        // ---- admin reporting (read only; every figure is aggregated from the ledgers)
        async overview(range) {
            const w = [], p = [];
            if (range && range.from) { p.push(range.from); w.push(`ro.created_at >= $${p.length}`); }
            if (range && range.to) { p.push(range.to); w.push(`ro.created_at < $${p.length}`); }
            const where = w.length ? ' AND ' + w.join(' AND ') : '';
            const t = await one(
                `SELECT COUNT(*) FILTER (WHERE ro.status IN ('confirmed','reversed')) AS purchases,
                        COALESCE(SUM(ro.list_price) FILTER (WHERE ro.status IN ('confirmed','reversed')), 0) AS gross,
                        COALESCE(SUM(ro.paid_amount) FILTER (WHERE ro.status IN ('confirmed','reversed')), 0) AS revenue,
                        COALESCE(SUM(ro.discount) FILTER (WHERE ro.status IN ('confirmed','reversed')), 0) AS discounts,
                        COALESCE(SUM(ro.commission) FILTER (WHERE ro.status = 'confirmed'), 0) AS commissions,
                        COUNT(*) FILTER (WHERE ro.status IN ('pending','held')) AS open_purchases,
                        COUNT(*) FILTER (WHERE ro.status = 'held') AS held,
                        COUNT(*) FILTER (WHERE ro.status = 'cancelled') AS cancelled,
                        COUNT(*) FILTER (WHERE ro.status = 'reversed') AS reversed
                 FROM referral_orders ro WHERE 1 = 1${where}`, p);
            const wd = await one(
                `SELECT COUNT(*) FILTER (WHERE status = 'pending') AS pending_n, COALESCE(SUM(amount) FILTER (WHERE status = 'pending'), 0) AS pending_amt,
                        COUNT(*) FILTER (WHERE status = 'approved') AS approved_n, COALESCE(SUM(amount) FILTER (WHERE status = 'approved'), 0) AS approved_amt,
                        COUNT(*) FILTER (WHERE status = 'paid') AS paid_n, COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0) AS paid_amt,
                        COUNT(*) FILTER (WHERE status = 'rejected') AS rejected_n
                 FROM referral_withdrawals`, []);
            const bal = await one(`SELECT COALESCE(SUM(earned_total + adjusted_total - reserved - withdrawn_total), 0) AS owed, COUNT(*) FILTER (WHERE earned_total > 0) AS affiliates FROM referral_balances`, []);
            const codes = await one(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE is_blocked) AS blocked FROM referral_codes`, []);
            const revenue = money(t.revenue), commissions = money(t.commissions);
            return {
                codes: { total: num(codes.total), blocked: num(codes.blocked) }, affiliates: num(bal.affiliates),
                purchases: { completed: num(t.purchases), open: num(t.open_purchases), held: num(t.held), cancelled: num(t.cancelled), reversed: num(t.reversed) },
                money: { grossListValue: money(t.gross), revenue, discounts: money(t.discounts), commissions, netContribution: money(revenue - commissions) },
                withdrawals: { pendingCount: num(wd.pending_n), pendingAmount: money(wd.pending_amt), approvedCount: num(wd.approved_n), approvedAmount: money(wd.approved_amt), paidCount: num(wd.paid_n), paidAmount: money(wd.paid_amt), rejectedCount: num(wd.rejected_n) },
                owedToAffiliates: money(bal.owed)
            };
        },
        async affiliates(o) {
            const w = [], p = [];
            if (o.q) { p.push(likeTerm(o.q)); const i = p.length; w.push(`(LOWER(c.code) LIKE $${i} ESCAPE '\\' OR LOWER(u.username) LIKE $${i} ESCAPE '\\' OR LOWER(u.first_name) LIKE $${i} ESCAPE '\\' OR CAST(c.user_id AS TEXT) LIKE $${i} ESCAPE '\\')`); }
            if (o.activeOnly) w.push(`EXISTS (SELECT 1 FROM referral_orders x WHERE x.referrer_id = c.user_id)`);
            if (o.blockedOnly) w.push(`c.is_blocked`);
            const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
            const SORTS = { commissions: 'commissions DESC', revenue: 'revenue DESC', purchases: 'purchases DESC', newest: 'c.created_at DESC' };
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_codes c JOIN users u ON u.telegram_id = c.user_id ${W}`, p)).c);
            const lp = p.concat([o.limit, o.offset]);
            const rows = (await q(
                `SELECT c.user_id, c.code, c.is_blocked, c.created_at, u.first_name, u.last_name, u.username,
                        (SELECT COUNT(*) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS purchases,
                        (SELECT COALESCE(SUM(x.paid_amount), 0) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS revenue,
                        (SELECT COALESCE(SUM(x.discount), 0) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS discounts,
                        (SELECT COALESCE(SUM(m.amount), 0) FROM referral_commissions m WHERE m.referrer_id = c.user_id AND m.status = 'credited') AS commissions,
                        COALESCE(b.earned_total, 0) AS earned_total, COALESCE(b.adjusted_total, 0) AS adjusted_total, COALESCE(b.reserved, 0) AS reserved, COALESCE(b.withdrawn_total, 0) AS withdrawn_total
                 FROM referral_codes c JOIN users u ON u.telegram_id = c.user_id LEFT JOIN referral_balances b ON b.user_id = c.user_id ${W}
                 ORDER BY ${SORTS[o.sort] || SORTS.commissions}, c.user_id LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, lp)).rows;
            return { total, rows };
        },
        async affiliateDetail(userId) {
            const u = await one(`SELECT telegram_id, first_name, last_name, username FROM users WHERE telegram_id = $1`, [userId]);
            if (!u) return null;
            const list = await this.affiliates({ q: '', limit: 1, offset: 0, sort: 'newest' }).catch(() => null);   // keeps one code path for numbers
            const row = (await q(
                `SELECT c.user_id, c.code, c.is_blocked, c.blocked_reason, c.created_at,
                        (SELECT COUNT(*) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS purchases,
                        (SELECT COALESCE(SUM(x.paid_amount), 0) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS revenue,
                        (SELECT COALESCE(SUM(x.discount), 0) FROM referral_orders x WHERE x.referrer_id = c.user_id AND x.status IN ('confirmed','reversed')) AS discounts,
                        (SELECT COALESCE(SUM(m.amount), 0) FROM referral_commissions m WHERE m.referrer_id = c.user_id AND m.status = 'credited') AS commissions,
                        COALESCE(b.earned_total, 0) AS earned_total, COALESCE(b.adjusted_total, 0) AS adjusted_total, COALESCE(b.reserved, 0) AS reserved, COALESCE(b.withdrawn_total, 0) AS withdrawn_total
                 FROM referral_codes c LEFT JOIN referral_balances b ON b.user_id = c.user_id WHERE c.user_id = $1`, [userId])).rows[0] || null;
            void list;
            const orders = (await q(
                `SELECT ro.id, ro.order_id, ro.buyer_id, ro.status, ro.list_price, ro.discount, ro.paid_amount, ro.commission, ro.created_at, ro.confirmed_at, bu.first_name AS buyer_name, bu.username AS buyer_username
                 FROM referral_orders ro LEFT JOIN users bu ON bu.telegram_id = ro.buyer_id WHERE ro.referrer_id = $1 ORDER BY ro.created_at DESC, ro.id DESC LIMIT 100`, [userId])).rows;
            const commissions = (await q(`SELECT id, order_id, amount, status, reversal_reason, created_at, reversed_at FROM referral_commissions WHERE referrer_id = $1 ORDER BY id DESC LIMIT 100`, [userId])).rows;
            const adjustments = (await q(`SELECT id, amount, kind, reason, admin_id, created_at FROM referral_adjustments WHERE user_id = $1 ORDER BY id DESC LIMIT 100`, [userId])).rows;
            const wds = (await q(`SELECT id, amount, method, destination, status, created_at FROM referral_withdrawals WHERE user_id = $1 ORDER BY id DESC LIMIT 100`, [userId])).rows;
            // the buyer side of the same person (a user can also have used somebody else's code)
            const used = (await q(`SELECT ro.id, ro.order_id, ro.code, ro.discount, ro.paid_amount, ro.status, ro.created_at FROM referral_orders ro WHERE ro.buyer_id = $1 ORDER BY ro.id DESC LIMIT 50`, [userId])).rows;
            return { user: u, row, orders, commissions, adjustments, withdrawals: wds, usedCodes: used };
        },
        async purchases(o) {
            const w = [], p = [];
            if (o.status && ['pending', 'held', 'confirmed', 'cancelled', 'reversed'].includes(o.status)) { p.push(o.status); w.push(`ro.status = $${p.length}`); }
            if (o.q) { p.push(likeTerm(o.q)); const i = p.length; w.push(`(LOWER(ro.code) LIKE $${i} ESCAPE '\\' OR CAST(ro.buyer_id AS TEXT) LIKE $${i} ESCAPE '\\' OR CAST(ro.referrer_id AS TEXT) LIKE $${i} ESCAPE '\\' OR CAST(ro.order_id AS TEXT) LIKE $${i} ESCAPE '\\')`); }
            const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_orders ro ${W}`, p)).c);
            const rows = (await q(
                `SELECT ro.*, bu.first_name AS buyer_name, bu.username AS buyer_username, ru.first_name AS referrer_name, ru.username AS referrer_username
                 FROM referral_orders ro LEFT JOIN users bu ON bu.telegram_id = ro.buyer_id LEFT JOIN users ru ON ru.telegram_id = ro.referrer_id ${W}
                 ORDER BY ro.created_at DESC, ro.id DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, p.concat([o.limit, o.offset]))).rows;
            return { total, rows };
        },
        async commissions(o) {
            const w = [], p = [];
            if (o.status === 'credited' || o.status === 'reversed') { p.push(o.status); w.push(`m.status = $${p.length}`); }
            if (o.q) { p.push(likeTerm(o.q)); const i = p.length; w.push(`(CAST(m.referrer_id AS TEXT) LIKE $${i} ESCAPE '\\' OR CAST(m.buyer_id AS TEXT) LIKE $${i} ESCAPE '\\' OR CAST(m.order_id AS TEXT) LIKE $${i} ESCAPE '\\')`); }
            const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_commissions m ${W}`, p)).c);
            const rows = (await q(
                `SELECT m.*, ru.first_name AS referrer_name, ru.username AS referrer_username FROM referral_commissions m LEFT JOIN users ru ON ru.telegram_id = m.referrer_id ${W}
                 ORDER BY m.id DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, p.concat([o.limit, o.offset]))).rows;
            return { total, rows };
        },
        async adminWithdrawals(o) {
            const w = [], p = [];
            if (['pending', 'approved', 'paid', 'rejected'].includes(o.status)) { p.push(o.status); w.push(`w.status = $${p.length}`); }
            if (o.q) { p.push(likeTerm(o.q)); const i = p.length; w.push(`(CAST(w.user_id AS TEXT) LIKE $${i} ESCAPE '\\' OR LOWER(w.destination) LIKE $${i} ESCAPE '\\' OR LOWER(u.username) LIKE $${i} ESCAPE '\\')`); }
            const W = w.length ? 'WHERE ' + w.join(' AND ') : '';
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_withdrawals w JOIN users u ON u.telegram_id = w.user_id ${W}`, p)).c);
            const rows = (await q(
                `SELECT w.id, w.user_id, w.amount, w.method, w.destination, w.has_qr, w.status, w.reject_reason, w.payment_ref, w.created_at, w.approved_at, w.paid_at, w.rejected_at, w.reviewed_by, u.first_name, u.username
                 FROM referral_withdrawals w JOIN users u ON u.telegram_id = w.user_id ${W} ORDER BY w.created_at DESC, w.id DESC LIMIT $${p.length + 1} OFFSET $${p.length + 2}`, p.concat([o.limit, o.offset]))).rows;
            return { total, rows };
        },
        async adminWithdrawal(id) {
            const w = await one(`SELECT w.id, w.user_id, w.amount, w.method, w.destination, w.has_qr, w.qr_mime, w.status, w.reject_reason, w.payment_ref, w.reviewed_by, w.created_at, w.approved_at, w.paid_at, w.rejected_at, u.first_name, u.username FROM referral_withdrawals w JOIN users u ON u.telegram_id = w.user_id WHERE w.id = $1`, [id]);
            if (!w) return null;
            const bal = (await one(`SELECT * FROM referral_balances WHERE user_id = $1`, [w.user_id])) || {};
            const sameDest = w.has_qr ? [] : (await q(`SELECT DISTINCT user_id FROM referral_withdrawals WHERE destination = $1 AND user_id <> $2 LIMIT 10`, [w.destination, w.user_id])).rows;
            const history = (await q(`SELECT id, amount, status, created_at FROM referral_withdrawals WHERE user_id = $1 AND id <> $2 ORDER BY id DESC LIMIT 10`, [w.user_id, id])).rows;
            return { w, balance: bal, sharedWith: sameDest.map((r) => String(r.user_id)), history };
        },
        async qrOf(id) { return one(`SELECT qr_image, qr_mime FROM referral_withdrawals WHERE id = $1 AND has_qr`, [id]); },
        async fraud() {
            const out = [];
            const shared = (await q(`SELECT destination, COUNT(DISTINCT user_id) AS users FROM referral_withdrawals WHERE destination <> 'QR code' GROUP BY destination HAVING COUNT(DISTINCT user_id) > 1 LIMIT 50`, [])).rows;
            for (const s of shared) {
                const us = (await q(`SELECT DISTINCT user_id FROM referral_withdrawals WHERE destination = $1`, [s.destination])).rows.map((r) => String(r.user_id));
                const linked = num((await one(`SELECT COUNT(*) AS c FROM referral_orders WHERE (referrer_id IN (${us.map((x, i) => '$' + (i + 1)).join(',')}) AND buyer_id IN (${us.map((x, i) => '$' + (us.length + i + 1)).join(',')}))`, us.concat(us))).c);
                out.push({ type: 'shared_payout', severity: linked ? 'high' : 'medium', userIds: us, detail: 'Same payout destination used by ' + us.length + ' accounts' + (linked ? ', and they referred each other' : '') + ': ' + s.destination });
            }
            const repeat = (await q(`SELECT referrer_id, buyer_id, COUNT(*) AS n FROM referral_orders WHERE status IN ('pending','held','confirmed','reversed') GROUP BY referrer_id, buyer_id HAVING COUNT(*) >= 3 ORDER BY n DESC LIMIT 50`, [])).rows;
            repeat.forEach((r) => out.push({ type: 'repeat_buyer', severity: 'medium', userIds: [String(r.referrer_id), String(r.buyer_id)], detail: 'Buyer ' + r.buyer_id + ' used the code of ' + r.referrer_id + ' for ' + r.n + ' purchases' }));
            const mutual = (await q(`SELECT DISTINCT a.referrer_id AS x, a.buyer_id AS y FROM referral_orders a JOIN referral_orders b ON a.referrer_id = b.buyer_id AND a.buyer_id = b.referrer_id WHERE a.referrer_id < a.buyer_id LIMIT 50`, [])).rows;
            mutual.forEach((r) => out.push({ type: 'mutual_referrals', severity: 'medium', userIds: [String(r.x), String(r.y)], detail: 'Accounts ' + r.x + ' and ' + r.y + ' used each other\u2019s codes' }));
            const bad = (await q(`SELECT user_id, COUNT(*) FILTER (WHERE status = 'rejected') AS rejected FROM referral_withdrawals GROUP BY user_id HAVING COUNT(*) FILTER (WHERE status = 'rejected') >= 2 LIMIT 50`, [])).rows;
            bad.forEach((r) => out.push({ type: 'rejected_withdrawals', severity: 'low', userIds: [String(r.user_id)], detail: r.rejected + ' rejected withdrawal requests' }));
            const rev = (await q(`SELECT referrer_id, COUNT(*) AS n FROM referral_commissions WHERE status = 'reversed' GROUP BY referrer_id LIMIT 50`, [])).rows;
            rev.forEach((r) => out.push({ type: 'reversed_commissions', severity: 'low', userIds: [String(r.referrer_id)], detail: r.n + ' reversed commission(s)' }));
            const held = (await q(`SELECT id, referrer_id, buyer_id FROM referral_orders WHERE status = 'held' LIMIT 50`, [])).rows;
            held.forEach((r) => out.push({ type: 'held_purchase', severity: 'medium', userIds: [String(r.referrer_id), String(r.buyer_id)], detail: 'Referral purchase #' + r.id + ' is held (code blocked) and waiting for a decision' }));
            return out;
        },
        async auditLog(limit, offset) {
            const total = num((await one(`SELECT COUNT(*) AS c FROM referral_audit`, [])).c);
            const rows = (await q(`SELECT id, actor_id, actor_role, action, entity, entity_id, details, created_at FROM referral_audit ORDER BY id DESC LIMIT $1 OFFSET $2`, [limit, offset])).rows;
            return { total, rows };
        },
        // Recomputes every balance from the ledgers and reports any difference. Also proves the separation: nothing in the ledgers refers to the wallet.
        async integrity() {
            const rows = (await q(
                `SELECT b.user_id, b.earned_total, b.adjusted_total, b.reserved, b.withdrawn_total,
                        (SELECT COALESCE(SUM(m.amount), 0) FROM referral_commissions m WHERE m.referrer_id = b.user_id) AS l_earned,
                        (SELECT COALESCE(SUM(a.amount), 0) FROM referral_adjustments a WHERE a.user_id = b.user_id) AS l_adjusted,
                        (SELECT COALESCE(SUM(w.amount), 0) FROM referral_withdrawals w WHERE w.user_id = b.user_id AND w.status IN ('pending','approved')) AS l_reserved,
                        (SELECT COALESCE(SUM(w.amount), 0) FROM referral_withdrawals w WHERE w.user_id = b.user_id AND w.status = 'paid') AS l_withdrawn
                 FROM referral_balances b`, [])).rows;
            const bad = rows.filter((r) => money(r.earned_total) !== money(r.l_earned) || money(r.adjusted_total) !== money(r.l_adjusted) || money(r.reserved) !== money(r.l_reserved) || money(r.withdrawn_total) !== money(r.l_withdrawn));
            return { checked: rows.length, mismatches: bad.map((r) => ({ userId: String(r.user_id), stored: { earned: money(r.earned_total), adjusted: money(r.adjusted_total), reserved: money(r.reserved), withdrawn: money(r.withdrawn_total) }, ledger: { earned: money(r.l_earned), adjusted: money(r.l_adjusted), reserved: money(r.l_reserved), withdrawn: money(r.l_withdrawn) } })) };
        }
    };
    return store;
}

// ------------------------------------------------------------------ views
const flag = (v) => v === true || Number(v) === 1;
const iso = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v.toISOString();
    const s = String(v);
    return new Date(/[TZ]/.test(s) ? s : s.replace(' ', 'T') + 'Z').toISOString();      // SQLite test engine stores "YYYY-MM-DD HH:MM:SS" (UTC)
};
function maskBuyer(id) { const s = String(id); return 'Buyer \u2022\u2022' + s.slice(-3); }
const wdView = (w, admin) => {
    const o = {
        id: String(w.id), amount: money(w.amount), method: w.method, methodLabel: METHOD_LABEL[w.method] || w.method, destination: w.destination, hasQr: flag(w.has_qr),
        status: w.status, rejectReason: w.reject_reason || '', paymentRef: w.payment_ref || '', createdAt: iso(w.created_at), approvedAt: iso(w.approved_at), paidAt: iso(w.paid_at), rejectedAt: iso(w.rejected_at)
    };
    if (admin) { o.userId = String(w.user_id); o.userName = w.first_name || ''; o.username = w.username || ''; o.reviewedBy = w.reviewed_by ? String(w.reviewed_by) : null; }
    return o;
};

// ------------------------------------------------------------------ routes: user (Earn section). d = { app, auth, handle, needReady, log }
function registerUser(d, store) {
    const app = d.app;
    const hits = new Map();
    function throttle(userId) {
        const now = Date.now(), arr = (hits.get(userId) || []).filter((t) => now - t < 600000);
        if (arr.length >= 20) throw new UserError('Too many attempts. Please wait a few minutes.', 'referralCode', 429);
        arr.push(now); hits.set(userId, arr);
    }
    const no = (res) => res.set('Cache-Control', 'no-store');

    app.get('/api/earn/summary', d.auth, d.handle(async (req, res) => {
        d.needReady(); no(res);
        const s = await store.summary(req.tgUser.id);
        const rec = await store.recentReferrals(req.tgUser.id, 8);
        res.json({ ok: true, summary: s, recent: rec.map((r) => ({ id: String(r.id), status: r.status, commission: money(r.commission), buyer: maskBuyer(r.buyer_id), createdAt: iso(r.created_at) })) });
    }));
    app.get('/api/earn/history', d.auth, d.handle(async (req, res) => {
        d.needReady(); no(res);
        const limit = intIn(req.query.limit, 20, 1, 50), page = intIn(req.query.page, 1, 1, 10000);
        const r = await store.history(req.tgUser.id, limit, (page - 1) * limit);
        res.json({ ok: true, total: r.total, page, limit, items: r.rows.map((x) => ({ kind: x.kind, id: String(x.id), amount: money(x.amount), detail: x.detail, createdAt: iso(x.created_at) })) });
    }));
    app.get('/api/earn/withdrawals', d.auth, d.handle(async (req, res) => {
        d.needReady(); no(res);
        const limit = intIn(req.query.limit, 20, 1, 50), page = intIn(req.query.page, 1, 1, 10000);
        const r = await store.withdrawals(req.tgUser.id, limit, (page - 1) * limit);
        res.json({ ok: true, total: r.total, page, limit, items: r.rows.map((x) => wdView(x, false)) });
    }));
    // The body is read for exactly four things: amount, method, destination (+ optional QR), idempotency key.
    // There is no field that can name a balance, a wallet, a user or a source: the source is always the caller's own earnings row.
    app.post('/api/earn/withdrawals', d.auth, d.handle(async (req, res) => {
        d.needReady(); no(res);
        const input = parseWithdrawal(req.body);
        const r = await store.requestWithdrawal(req.tgUser.id, input);
        d.log('earn_withdrawal_requested', { user: String(req.tgUser.id), id: String(r.withdrawal.id), duplicate: r.duplicate });
        res.status(r.duplicate ? 200 : 201).json({ ok: true, duplicate: r.duplicate, withdrawal: wdView(r.withdrawal, false), available: r.available });
    }));
    // Buyer side: check a code BEFORE paying. Creates nothing.
    app.post('/api/earn/validate-code', d.auth, d.handle(async (req, res) => {
        d.needReady(); no(res);
        throttle(String(req.tgUser.id));
        const v = await store.validateCode(req.tgUser.id, req.body && req.body.code);
        res.json({ ok: true, valid: true, code: displayCode(v.code), discount: v.discount, listPrice: d.listPrice, finalPrice: d.listPrice - v.discount });
    }));
    return {};
}

// ------------------------------------------------------------------ routes: Super Admin. d additionally has adminOnly, isAdminId, clientIp
function registerAdmin(d, store) {
    const app = d.app;
    const guard = (fn) => [d.auth, d.adminOnly, d.handle(async (req, res) => {
        if (!req.tgUser || !d.isAdminId(req.tgUser.id)) throw new UserError('Forbidden', null, 403);
        res.set('Cache-Control', 'no-store');
        await fn(req, res);
    })];
    const idOf = (req, k) => { const v = String(req.params[k || 'id'] || ''); if (!RE_ID.test(v)) throw new UserError('Not found.', null, 404); return v; };
    const paging = (req) => { const limit = intIn(req.query.limit, 25, 1, 100), page = intIn(req.query.page, 1, 1, 100000); return { limit, page, offset: (page - 1) * limit }; };
    const dayOk = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));

    app.get('/api/admin/earn/overview', ...guard(async (req, res) => {
        d.needReady();
        const range = {};
        if (dayOk(req.query.from)) range.from = req.query.from;
        if (dayOk(req.query.to)) range.to = req.query.to + ' 23:59:59';
        res.json({ ok: true, overview: await store.overview(range), minWithdrawal: MIN_WITHDRAWAL, discount: DISCOUNT, commission: COMMISSION });
    }));
    app.get('/api/admin/earn/affiliates', ...guard(async (req, res) => {
        d.needReady(); const pg = paging(req);
        const r = await store.affiliates({ q: cleanText(req.query.q, 40), activeOnly: req.query.active === '1', blockedOnly: req.query.blocked === '1', sort: own({ commissions: 1, revenue: 1, purchases: 1, newest: 1 }, req.query.sort) ? req.query.sort : 'commissions', limit: pg.limit, offset: pg.offset });
        res.json({ ok: true, total: r.total, page: pg.page, limit: pg.limit, affiliates: r.rows.map((x) => ({
            userId: String(x.user_id), name: x.first_name || '', username: x.username || '', code: displayCode(x.code), blocked: flag(x.is_blocked),
            purchases: num(x.purchases), revenue: money(x.revenue), discounts: money(x.discounts), commissions: money(x.commissions), netContribution: money(num(x.revenue) - num(x.commissions)),
            available: available(x), reserved: money(x.reserved), withdrawn: money(x.withdrawn_total)
        })) });
    }));
    app.get('/api/admin/earn/affiliates/:userId', ...guard(async (req, res) => {
        d.needReady();
        const det = await store.affiliateDetail(idOf(req, 'userId'));
        if (!det) throw new UserError('User not found.', null, 404);
        const r = det.row || {};
        res.json({ ok: true,
            user: { userId: String(det.user.telegram_id), name: [det.user.first_name, det.user.last_name].filter(Boolean).join(' '), username: det.user.username || '' },
            code: r.code ? displayCode(r.code) : '', blocked: flag(r.is_blocked), blockedReason: r.blocked_reason || '',
            performance: { purchases: num(r.purchases), revenue: money(r.revenue), discounts: money(r.discounts), commissions: money(r.commissions), netContribution: money(num(r.revenue) - num(r.commissions)) },
            balances: { totalEarnings: money(num(r.earned_total) + num(r.adjusted_total)), available: available(r), reserved: money(r.reserved), withdrawn: money(r.withdrawn_total) },
            purchases: det.orders.map((o) => ({ id: String(o.id), orderId: String(o.order_id), buyerId: String(o.buyer_id), buyerName: o.buyer_name || '', buyerUsername: o.buyer_username || '', status: o.status, listPrice: money(o.list_price), discount: money(o.discount), paid: money(o.paid_amount), commission: money(o.commission), createdAt: iso(o.created_at) })),
            commissions: det.commissions.map((c) => ({ id: String(c.id), orderId: String(c.order_id), amount: money(c.amount), status: c.status, reversalReason: c.reversal_reason || '', createdAt: iso(c.created_at) })),
            adjustments: det.adjustments.map((a) => ({ id: String(a.id), amount: money(a.amount), kind: a.kind, reason: a.reason, adminId: String(a.admin_id), createdAt: iso(a.created_at) })),
            withdrawals: det.withdrawals.map((w) => wdView(w, false)),
            usedCodes: det.usedCodes.map((u) => ({ id: String(u.id), orderId: String(u.order_id), code: displayCode(u.code), discount: money(u.discount), paid: money(u.paid_amount), status: u.status, createdAt: iso(u.created_at) }))
        });
    }));
    app.get('/api/admin/earn/purchases', ...guard(async (req, res) => {
        d.needReady(); const pg = paging(req);
        const r = await store.purchases({ status: cleanText(req.query.status, 20), q: cleanText(req.query.q, 40), limit: pg.limit, offset: pg.offset });
        res.json({ ok: true, total: r.total, page: pg.page, limit: pg.limit, purchases: r.rows.map((o) => ({
            id: String(o.id), orderId: String(o.order_id), code: displayCode(o.code), status: o.status, holdReason: o.hold_reason || '', listPrice: money(o.list_price), discount: money(o.discount), paid: money(o.paid_amount), commission: money(o.commission),
            buyer: { id: String(o.buyer_id), name: o.buyer_name || '', username: o.buyer_username || '' }, referrer: { id: String(o.referrer_id), name: o.referrer_name || '', username: o.referrer_username || '' }, createdAt: iso(o.created_at), confirmedAt: iso(o.confirmed_at) })) });
    }));
    app.get('/api/admin/earn/commissions', ...guard(async (req, res) => {
        d.needReady(); const pg = paging(req);
        const r = await store.commissions({ status: cleanText(req.query.status, 20), q: cleanText(req.query.q, 40), limit: pg.limit, offset: pg.offset });
        res.json({ ok: true, total: r.total, page: pg.page, limit: pg.limit, commissions: r.rows.map((c) => ({ id: String(c.id), orderId: String(c.order_id), referrerId: String(c.referrer_id), referrerName: c.referrer_name || '', referrerUsername: c.referrer_username || '', buyerId: String(c.buyer_id), amount: money(c.amount), status: c.status, reversalReason: c.reversal_reason || '', createdAt: iso(c.created_at), reversedAt: iso(c.reversed_at) })) });
    }));
    app.post('/api/admin/earn/commissions/:id/reverse', ...guard(async (req, res) => {
        d.needReady();
        const r = await store.reverseCommission(idOf(req), String(req.tgUser.id), req.body && req.body.reason);
        res.json({ ok: true, reversed: r });
    }));
    app.post('/api/admin/earn/purchases/:id/:action', ...guard(async (req, res) => {
        d.needReady();
        const action = req.params.action;
        if (action !== 'release' && action !== 'cancel') throw new UserError('Not found.', null, 404);
        res.json({ ok: true, result: await store.releaseOrCancelOrder(idOf(req), action, String(req.tgUser.id)) });
    }));
    app.post('/api/admin/earn/reconcile', ...guard(async (req, res) => { d.needReady(); res.json({ ok: true, result: await store.reconcilePending(0) }); }));
    app.post('/api/admin/earn/adjustments', ...guard(async (req, res) => {
        d.needReady();
        const b = req.body || {};
        const uid = String(b.userId || '');
        if (!RE_ID.test(uid)) throw new UserError('Enter a valid Telegram ID.', 'userId', 400);
        const raw = String(b.amount == null ? '' : b.amount).trim();
        if (!/^-?\d{1,7}$/.test(raw)) throw new UserError('Enter a whole-rupee amount (negative to deduct).', 'amount', 400);
        res.json({ ok: true, adjustment: await store.manualAdjustment(uid, Number(raw), String(req.tgUser.id), b.reason) });
    }));
    app.post('/api/admin/earn/affiliates/:userId/block', ...guard(async (req, res) => {
        d.needReady();
        const b = req.body || {};
        if (typeof b.blocked !== 'boolean') throw new UserError('blocked must be true or false.', 'blocked', 400);
        res.json({ ok: true, result: await store.setBlocked(idOf(req, 'userId'), b.blocked, String(req.tgUser.id), b.reason) });
    }));

    app.get('/api/admin/earn/withdrawals', ...guard(async (req, res) => {
        d.needReady(); const pg = paging(req);
        const r = await store.adminWithdrawals({ status: cleanText(req.query.status, 20), q: cleanText(req.query.q, 40), limit: pg.limit, offset: pg.offset });
        res.json({ ok: true, total: r.total, page: pg.page, limit: pg.limit, withdrawals: r.rows.map((w) => wdView(w, true)) });
    }));
    app.get('/api/admin/earn/withdrawals/:id', ...guard(async (req, res) => {
        d.needReady();
        const x = await store.adminWithdrawal(idOf(req));
        if (!x) throw new UserError('Withdrawal not found.', null, 404);
        res.json({ ok: true, withdrawal: wdView(x.w, true), userBalances: { totalEarnings: money(num(x.balance.earned_total) + num(x.balance.adjusted_total)), available: available(x.balance), reserved: money(x.balance.reserved), withdrawn: money(x.balance.withdrawn_total) },
            sharedDestinationWith: x.sharedWith, otherRequests: x.history.map((h) => ({ id: String(h.id), amount: money(h.amount), status: h.status, createdAt: iso(h.created_at) })) });
    }));
    app.get('/api/admin/earn/withdrawals/:id/qr', ...guard(async (req, res) => {
        d.needReady();
        const q = await store.qrOf(idOf(req));
        if (!q || !q.qr_image) throw new UserError('No QR image.', null, 404);
        res.set('Content-Type', q.qr_mime || 'image/png'); res.set('X-Content-Type-Options', 'nosniff');
        res.send(Buffer.isBuffer(q.qr_image) ? q.qr_image : Buffer.from(q.qr_image));
    }));
    app.post('/api/admin/earn/withdrawals/:id/:action', ...guard(async (req, res) => {
        d.needReady();
        const action = req.params.action;
        if (!['approve', 'pay', 'reject'].includes(action)) throw new UserError('Not found.', null, 404);
        const w = await store.withdrawalAction(idOf(req), action, String(req.tgUser.id), req.body || {});
        d.log('earn_withdrawal_' + action, { id: String(w.id), admin: String(req.tgUser.id) });
        res.json({ ok: true, withdrawal: wdView(w, false) });
    }));
    app.get('/api/admin/earn/fraud', ...guard(async (req, res) => { d.needReady(); res.json({ ok: true, signals: await store.fraud() }); }));
    app.get('/api/admin/earn/audit', ...guard(async (req, res) => {
        d.needReady(); const pg = paging(req);
        const r = await store.auditLog(pg.limit, pg.offset);
        res.json({ ok: true, total: r.total, page: pg.page, limit: pg.limit, entries: r.rows.map((a) => ({ id: String(a.id), actorId: a.actor_id == null ? null : String(a.actor_id), role: a.actor_role, action: a.action, entity: a.entity, entityId: a.entity_id, details: (() => { try { return JSON.parse(a.details); } catch (e) { return {}; } })(), createdAt: iso(a.created_at) })) });
    }));
    app.get('/api/admin/earn/integrity', ...guard(async (req, res) => { d.needReady(); res.json({ ok: true, integrity: await store.integrity() }); }));
}

module.exports = { DISCOUNT, COMMISSION, MIN_WITHDRAWAL, METHODS, SCHEMA, sqliteSchema, initSchema, createStore, registerUser, registerAdmin, parseWithdrawal, normalizeCode, displayCode, available };
