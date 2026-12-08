/* earn.js - GDX STORE "Resell & Earn" (referral commission) module.

   STRICT SEPARATION RULES (enforced here, in SQL, not only in the UI):
   - Earn money lives ONLY in earn_* tables. It never touches users.balance / transactions / deposits.
   - Deposit money lives ONLY in users.balance + deposits + transactions. Nothing in this file reads or writes them,
     except reading orders (to know when a purchase was completed) and users (to check a user exists).
   - Withdrawable balance = verified commissions + adjustments - pending/approved withdrawals. Nothing else.
   - The withdraw API takes no "source" or "balance" field. Whatever extra fields a client sends are ignored.
   - Every money change is one SQL transaction. Withdrawals for one user are serialised with a row lock on earn_accounts;
     duplicate submits are absorbed by a unique (user_id, idempotency_key); commissions are unique per order. */
'use strict';

const MIN_WITHDRAWAL = 500;
const REFERRAL_AMOUNT = 200;               // FIXED: buyer discount = referrer commission = Rs 200 per eligible purchase (never a percentage)
const MAX_SAME_PAIR_PER_DAY = 3;           // suspicious-pattern guard: same buyer + same code, per rolling 24 h
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const sha = (b) => require('crypto').createHash('sha256').update(b).digest();
function isTronAddress(a) {                // TRC20 = Tron base58check address (version byte 0x41 + checksum)
    if (!/^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(a)) return false;
    let n = 0n; for (const ch of a) n = n * 58n + BigInt(B58.indexOf(ch));
    const hex = n.toString(16).padStart(50, '0');
    if (hex.length !== 50) return false;
    const buf = Buffer.from(hex, 'hex');
    return buf[0] === 0x41 && sha(sha(buf.subarray(0, 21))).subarray(0, 4).equals(buf.subarray(21));
}
const METHODS = {
    upi:        { label: 'UPI',          network: null,    test: (v) => /^[A-Za-z0-9._-]{2,64}@[A-Za-z][A-Za-z0-9.-]{1,63}$/.test(v) },
    usdt_bep20: { label: 'USDT (BEP20)', network: 'BEP20', test: (v) => /^0x[a-fA-F0-9]{40}$/.test(v) },
    usdt_trc20: { label: 'USDT (TRC20)', network: 'TRC20', test: isTronAddress }
};
const r2 = (n) => Math.round(Number(n) * 100) / 100;

// Referral code <-> telegram id. Not a secret; a code only links one purchase to a referrer, it never creates money by itself.
const codeFor = (id) => 'GDX' + Number(id).toString(36).toUpperCase();
function idFromCode(code) {
    const m = /^GDX([0-9A-Z]{1,12})$/.exec(String(code || '').trim().toUpperCase());
    if (!m) return null;
    const n = parseInt(m[1], 36);
    return Number.isSafeInteger(n) && n > 0 && codeFor(n) === 'GDX' + m[1] ? n : null;
}
class ReferralError extends Error { constructor(message, status) { super(message); this.referral = true; this.status = status || 400; } }

async function migrate(pool) {
    await pool.query(`
        CREATE TABLE IF NOT EXISTS earn_accounts (
            user_id    BIGINT PRIMARY KEY REFERENCES users(telegram_id),
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        -- One referral per ORDER (primary key = order). A user may use the same code on many different orders.
        CREATE TABLE IF NOT EXISTS order_referrals (
            order_id          BIGINT PRIMARY KEY REFERENCES orders(id),
            buyer_id          BIGINT NOT NULL REFERENCES users(telegram_id),
            referrer_id       BIGINT NOT NULL REFERENCES users(telegram_id),
            code              TEXT NOT NULL,
            discount          NUMERIC(12,2) NOT NULL CHECK (discount > 0),
            commission_amount NUMERIC(12,2) NOT NULL CHECK (commission_amount > 0),
            created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CHECK (buyer_id <> referrer_id)
        );
        CREATE INDEX IF NOT EXISTS idx_order_ref_referrer ON order_referrals (referrer_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_order_ref_pair ON order_referrals (buyer_id, referrer_id, created_at DESC);
        -- Ledger 2: Resell & Earn commissions. One commission per order, ever.
        CREATE TABLE IF NOT EXISTS earn_commissions (
            id            BIGSERIAL PRIMARY KEY,
            referrer_id   BIGINT NOT NULL REFERENCES users(telegram_id),
            referee_id    BIGINT NOT NULL REFERENCES users(telegram_id),
            order_id      BIGINT NOT NULL UNIQUE REFERENCES orders(id),
            order_amount  NUMERIC(12,2) NOT NULL CHECK (order_amount > 0),
            amount        NUMERIC(12,2) NOT NULL CHECK (amount > 0),
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE INDEX IF NOT EXISTS idx_earn_comm_referrer ON earn_commissions (referrer_id, created_at DESC);
        -- Ledger 3: referral earnings adjustments. Signed amount. Rows are never changed or deleted.
        CREATE TABLE IF NOT EXISTS earn_adjustments (
            id            BIGSERIAL PRIMARY KEY,
            user_id       BIGINT NOT NULL REFERENCES users(telegram_id),
            amount        NUMERIC(12,2) NOT NULL CHECK (amount <> 0),
            kind          TEXT NOT NULL,
            commission_id BIGINT REFERENCES earn_commissions(id),
            reason        TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
            admin_id      BIGINT NOT NULL,
            created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
        CREATE UNIQUE INDEX IF NOT EXISTS uq_earn_reversal_once ON earn_adjustments (commission_id) WHERE kind = 'reversal';
        -- Ledger 4: withdrawal transactions (funds are reserved while pending, final when approved).
        CREATE TABLE IF NOT EXISTS earn_withdrawals (
            id              BIGSERIAL PRIMARY KEY,
            user_id         BIGINT NOT NULL REFERENCES users(telegram_id),
            amount          NUMERIC(12,2) NOT NULL CHECK (amount >= 500),
            method          TEXT NOT NULL,
            destination     TEXT NOT NULL,
            status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
            reject_reason   TEXT,
            idempotency_key TEXT NOT NULL,
            reviewed_by     BIGINT,
            reviewed_at     TIMESTAMPTZ,
            created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            UNIQUE (user_id, idempotency_key),
            CHECK (status <> 'rejected' OR length(btrim(COALESCE(reject_reason, ''))) >= 3)
        );
        CREATE INDEX IF NOT EXISTS idx_earn_wd_user ON earn_withdrawals (user_id, created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_earn_wd_status ON earn_withdrawals (status, created_at);
        -- Reversal records: what happened to a commission that was taken back, and any amount that was ALREADY paid out.
        CREATE TABLE IF NOT EXISTS earn_reversals (
            id               BIGSERIAL PRIMARY KEY,
            commission_id    BIGINT NOT NULL UNIQUE REFERENCES earn_commissions(id),
            user_id          BIGINT NOT NULL REFERENCES users(telegram_id),
            amount           NUMERIC(12,2) NOT NULL CHECK (amount > 0),
            covered_amount   NUMERIC(12,2) NOT NULL CHECK (covered_amount >= 0),
            uncovered_amount NUMERIC(12,2) NOT NULL CHECK (uncovered_amount >= 0),
            source           TEXT NOT NULL CHECK (source IN ('refund','admin')),
            reason           TEXT NOT NULL CHECK (length(btrim(reason)) >= 3),
            admin_id         BIGINT NOT NULL DEFAULT 0,
            status           TEXT NOT NULL CHECK (status IN ('applied','liability_open','liability_resolved')),
            resolution       TEXT CHECK (resolution IN ('offset','recovered_manually','waived')),
            resolution_note  TEXT,
            resolved_by      BIGINT,
            resolved_at      TIMESTAMPTZ,
            context          JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
            CHECK (covered_amount + uncovered_amount = amount)
        );
        CREATE INDEX IF NOT EXISTS idx_earn_rev_user ON earn_reversals (user_id, status);
        CREATE TABLE IF NOT EXISTS earn_audit (
            id         BIGSERIAL PRIMARY KEY,
            actor_id   BIGINT,
            action     TEXT NOT NULL,
            detail     JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        );
    `);
    // Upgrade a database created by the first version of this module (percentage commission, BEP20 only).
    await pool.query(`
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'earn_commissions' AND column_name = 'rate_percent') THEN
                ALTER TABLE earn_commissions ALTER COLUMN rate_percent DROP NOT NULL;
            END IF;
        END $$;
        ALTER TABLE earn_adjustments DROP CONSTRAINT IF EXISTS earn_adjustments_kind_check;
        ALTER TABLE earn_adjustments ADD CONSTRAINT earn_adjustments_kind_check CHECK (kind IN ('reversal','liability_offset'));
        ALTER TABLE earn_withdrawals DROP CONSTRAINT IF EXISTS earn_withdrawals_method_check;
        ALTER TABLE earn_withdrawals ADD CONSTRAINT earn_withdrawals_method_check CHECK (method IN ('upi','usdt_bep20','usdt_trc20'));
    `);
    // Ledger rows are append-only: nothing already credited or paid can be silently edited or deleted.
    await pool.query(`
        CREATE OR REPLACE FUNCTION earn_block_change() RETURNS trigger AS $f$
        BEGIN RAISE EXCEPTION 'earn ledger rows cannot be changed or deleted (%)', TG_TABLE_NAME; END $f$ LANGUAGE plpgsql;
        CREATE OR REPLACE FUNCTION earn_wd_guard() RETURNS trigger AS $f$
        BEGIN
            IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'withdrawal rows cannot be deleted'; END IF;
            IF OLD.status <> 'pending' THEN RAISE EXCEPTION 'a reviewed withdrawal cannot be changed'; END IF;
            IF NEW.amount <> OLD.amount OR NEW.user_id <> OLD.user_id OR NEW.method <> OLD.method OR NEW.destination <> OLD.destination OR NEW.idempotency_key <> OLD.idempotency_key
                THEN RAISE EXCEPTION 'withdrawal details cannot be changed'; END IF;
            RETURN NEW;
        END $f$ LANGUAGE plpgsql;
        CREATE OR REPLACE FUNCTION earn_rev_guard() RETURNS trigger AS $f$
        BEGIN
            IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'reversal records cannot be deleted'; END IF;
            IF OLD.status <> 'liability_open' THEN RAISE EXCEPTION 'a resolved reversal record cannot be changed'; END IF;
            IF NEW.amount <> OLD.amount OR NEW.covered_amount <> OLD.covered_amount OR NEW.uncovered_amount <> OLD.uncovered_amount
               OR NEW.commission_id <> OLD.commission_id OR NEW.user_id <> OLD.user_id OR NEW.reason <> OLD.reason
                THEN RAISE EXCEPTION 'reversal amounts cannot be changed'; END IF;
            RETURN NEW;
        END $f$ LANGUAGE plpgsql;
        DROP TRIGGER IF EXISTS trg_earn_comm_fixed ON earn_commissions;
        CREATE TRIGGER trg_earn_comm_fixed BEFORE UPDATE OR DELETE ON earn_commissions FOR EACH ROW EXECUTE FUNCTION earn_block_change();
        DROP TRIGGER IF EXISTS trg_earn_adj_fixed ON earn_adjustments;
        CREATE TRIGGER trg_earn_adj_fixed BEFORE UPDATE OR DELETE ON earn_adjustments FOR EACH ROW EXECUTE FUNCTION earn_block_change();
        DROP TRIGGER IF EXISTS trg_earn_audit_fixed ON earn_audit;
        CREATE TRIGGER trg_earn_audit_fixed BEFORE UPDATE OR DELETE ON earn_audit FOR EACH ROW EXECUTE FUNCTION earn_block_change();
        DROP TRIGGER IF EXISTS trg_order_ref_fixed ON order_referrals;
        CREATE TRIGGER trg_order_ref_fixed BEFORE UPDATE OR DELETE ON order_referrals FOR EACH ROW EXECUTE FUNCTION earn_block_change();
        DROP TRIGGER IF EXISTS trg_earn_wd_guard ON earn_withdrawals;
        CREATE TRIGGER trg_earn_wd_guard BEFORE UPDATE OR DELETE ON earn_withdrawals FOR EACH ROW EXECUTE FUNCTION earn_wd_guard();
        DROP TRIGGER IF EXISTS trg_earn_rev_guard ON earn_reversals;
        CREATE TRIGGER trg_earn_rev_guard BEFORE UPDATE OR DELETE ON earn_reversals FOR EACH ROW EXECUTE FUNCTION earn_rev_guard();
    `);
}

// ---------- referral at purchase time ----------
// Validates a referral code for ONE purchase by this buyer. Returns null when no code was given.
// Rules: not your own code; referrer must exist; no reciprocal swapping (A used B's code, now B uses A's); per-buyer-per-code daily cap.
async function resolveReferral(db, buyerId, rawCode) {
    const code = String(rawCode || '').trim().toUpperCase();
    if (!code) return null;
    const referrerId = idFromCode(code);
    if (!referrerId) throw new ReferralError('That referral code is not valid.', 400);
    if (referrerId === Number(buyerId)) throw new ReferralError('You cannot use your own referral code.', 400);
    const ex = await db.query(`SELECT 1 FROM users WHERE telegram_id = $1`, [referrerId]);
    if (!ex.rows.length) throw new ReferralError('That referral code is not valid.', 404);
    const swap = await db.query(`SELECT 1 FROM order_referrals WHERE buyer_id = $1 AND referrer_id = $2 LIMIT 1`, [referrerId, buyerId]);
    if (swap.rows.length) throw new ReferralError('This referral code cannot be used on your account.', 409);
    const burst = await db.query(`SELECT COUNT(*)::int AS n FROM order_referrals WHERE buyer_id = $1 AND referrer_id = $2 AND created_at > NOW() - INTERVAL '24 hours'`, [buyerId, referrerId]);
    if (burst.rows[0].n >= MAX_SAME_PAIR_PER_DAY) throw new ReferralError('This code was used too many times today on your account. Please try again tomorrow.', 429);
    return { code, referrerId, discount: REFERRAL_AMOUNT, commission: REFERRAL_AMOUNT };
}
// Inside the purchase transaction, right after the order row exists. order_id is the primary key => one referral per order.
async function recordOrderReferral(db, orderId, buyerId, referral) {
    if (!referral) return;
    await db.query(
        `INSERT INTO order_referrals (order_id, buyer_id, referrer_id, code, discount, commission_amount) VALUES ($1,$2,$3,$4,$5,$6)`,
        [orderId, buyerId, referral.referrerId, referral.code, referral.discount, referral.commission]);
}

// Balance of ONE user, computed only from the earn ledgers.
async function balanceOf(db, userId) {
    const q = await db.query(
        `SELECT
            (SELECT COALESCE(SUM(amount),0) FROM earn_commissions WHERE referrer_id = $1) AS commissions,
            (SELECT COALESCE(SUM(amount),0) FROM earn_adjustments WHERE user_id = $1)     AS adjustments,
            (SELECT COALESCE(SUM(amount),0) FROM earn_withdrawals WHERE user_id = $1 AND status = 'pending')  AS reserved,
            (SELECT COALESCE(SUM(amount),0) FROM earn_withdrawals WHERE user_id = $1 AND status = 'approved') AS withdrawn`,
        [userId]
    );
    const x = q.rows[0];
    const total = r2(Number(x.commissions) + Number(x.adjustments));
    const reserved = r2(x.reserved), withdrawn = r2(x.withdrawn);
    return { total, reserved, withdrawn, available: r2(total - reserved - withdrawn) };
}

// Credits the fixed Rs 200 commission for a referred order that is completed, not refunded, and verified. Idempotent (unique order_id).
async function creditCommissionForOrder(db, orderId) {
    const o = await db.query(`SELECT id, telegram_id, amount, status, refunded_at FROM orders WHERE id = $1 FOR UPDATE`, [orderId]);
    if (!o.rows.length || o.rows[0].status !== 'completed' || o.rows[0].refunded_at) return { credited: false, reason: 'order_not_eligible' };
    const ref = await db.query(`SELECT referrer_id, buyer_id, commission_amount FROM order_referrals WHERE order_id = $1`, [orderId]);
    if (!ref.rows.length) return { credited: false, reason: 'no_referral' };
    const ins = await db.query(
        `INSERT INTO earn_commissions (referrer_id, referee_id, order_id, order_amount, amount) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (order_id) DO NOTHING RETURNING id`,
        [ref.rows[0].referrer_id, ref.rows[0].buyer_id, orderId, o.rows[0].amount, ref.rows[0].commission_amount]);
    if (!ins.rows.length) return { credited: false, reason: 'already_credited' };
    return { credited: true, commissionId: ins.rows[0].id, referrerId: String(ref.rows[0].referrer_id), amount: Number(ref.rows[0].commission_amount) };
}
async function creditCommissionTx(pool, orderId) {
    const db = await pool.connect();
    try { await db.query('BEGIN'); const r = await creditCommissionForOrder(db, orderId); await db.query('COMMIT'); return r; }
    catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
    finally { db.release(); }
}
// Safety net: referred orders that are completed and verified but have no commission yet (e.g. the server restarted mid-purchase).
async function creditDueCommissions(pool) {
    const r = await pool.query(
        `SELECT r.order_id FROM order_referrals r JOIN orders o ON o.id = r.order_id
         WHERE o.status = 'completed' AND o.refunded_at IS NULL AND o.created_at < NOW() - INTERVAL '3 minutes'
           AND NOT EXISTS (SELECT 1 FROM earn_commissions c WHERE c.order_id = r.order_id) LIMIT 100`);
    let n = 0;
    for (const row of r.rows) { const x = await creditCommissionTx(pool, row.order_id); if (x.credited) n++; }
    return n;
}

// Takes one commission back. Never makes the balance negative and never deletes anything:
//  - the part still sitting in the user's AVAILABLE earnings is reversed by an adjustment row;
//  - any part that was already withdrawn (or is reserved in a pending request) becomes an OPEN LIABILITY for admin review,
//    which pauses that user's withdrawals. Deposit balances are never touched.
async function reverseCommission(db, commissionId, opts) {
    const c = await db.query(`SELECT id, referrer_id, amount FROM earn_commissions WHERE id = $1`, [commissionId]);
    if (!c.rows.length) return { reversed: false, reason: 'not_found' };
    const com = c.rows[0], uid = com.referrer_id;
    await db.query(`INSERT INTO earn_accounts (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [uid]);
    await db.query(`SELECT 1 FROM earn_accounts WHERE user_id = $1 FOR UPDATE`, [uid]);
    const done = await db.query(`SELECT 1 FROM earn_reversals WHERE commission_id = $1`, [commissionId]);
    if (done.rows.length) return { reversed: false, reason: 'already_reversed' };
    const bal = await balanceOf(db, uid);
    const amount = r2(com.amount);
    const covered = r2(Math.max(0, Math.min(amount, bal.available)));
    const uncovered = r2(amount - covered);
    const adminId = Number(opts.adminId) || 0;
    if (covered > 0) {
        await db.query(`INSERT INTO earn_adjustments (user_id, amount, kind, commission_id, reason, admin_id) VALUES ($1,$2,'reversal',$3,$4,$5)`, [uid, -covered, commissionId, opts.reason, adminId]);
    }
    const rev = await db.query(
        `INSERT INTO earn_reversals (commission_id, user_id, amount, covered_amount, uncovered_amount, source, reason, admin_id, status, context)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING id`,
        [commissionId, uid, amount, covered, uncovered, opts.source, opts.reason, adminId, uncovered > 0 ? 'liability_open' : 'applied',
         JSON.stringify({ totalBefore: bal.total, reserved: bal.reserved, withdrawn: bal.withdrawn, availableBefore: bal.available })]);
    await db.query(`INSERT INTO earn_audit (actor_id, action, detail) VALUES ($1,'commission_reverse',$2)`, [adminId, JSON.stringify({ commissionId, covered, uncovered, source: opts.source, reason: opts.reason })]);
    return { reversed: true, reversalId: rev.rows[0].id, covered, uncovered, liability: uncovered > 0, userId: String(uid) };
}
// Called INSIDE the transaction that refunds a purchase.
async function reverseCommissionForOrder(db, orderId, reason) {
    const c = await db.query(`SELECT id FROM earn_commissions WHERE order_id = $1`, [orderId]);
    if (!c.rows.length) return { reversed: false, reason: 'no_commission' };
    return reverseCommission(db, c.rows[0].id, { source: 'refund', reason: reason || 'Purchase was refunded', adminId: 0 });
}
async function openLiability(db, userId) {
    const r = await db.query(`SELECT COALESCE(SUM(uncovered_amount),0) AS amt, COUNT(*)::int AS n FROM earn_reversals WHERE user_id = $1 AND status = 'liability_open'`, [userId]);
    return { amount: r2(r.rows[0].amt), count: r.rows[0].n };
}

function registerEarnRoutes(app, deps) {
    const { pool, requireTelegramAuth, requireAdmin, ensureUser, isReady, notify } = deps;
    const env = deps.env || process.env;
    const ready = (req, res, next) => (isReady() ? next() : res.status(503).json({ ok: false, error: 'Earn is temporarily unavailable' }));
    const parseId = (v) => { const n = Number(v); return Number.isSafeInteger(n) && n > 0 ? n : null; };
    const wrap = (fn) => (req, res) => fn(req, res).catch((e) => {
        if (e && e.referral) return res.status(e.status || 400).json({ ok: false, error: e.message });
        console.error('Earn error:', e.message); res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
    });
    const tell = (id, text) => { try { if (notify) Promise.resolve(notify(id, text)).catch(() => {}); } catch (e) { /* best effort */ } };

    const hits = new Map();   // tiny per-user limiter for money-moving / code-probing calls
    const limited = (key, uid, max) => { const k = key + ':' + uid; const now = Date.now(); const a = (hits.get(k) || []).filter((t) => now - t < 60000); a.push(now); hits.set(k, a); return a.length > max; };

    const money = (r) => ({ id: String(r.id), amount: Number(r.amount), method: r.method, methodLabel: (METHODS[r.method] || {}).label || r.method,
        network: (METHODS[r.method] || {}).network || null, destination: r.destination, status: r.status, rejectReason: r.reject_reason || '', createdAt: r.created_at, reviewedAt: r.reviewed_at });

    app.get('/api/earn/summary', requireTelegramAuth, ready, wrap(async (req, res) => {
        const uid = req.tgUser.id;
        await ensureUser(pool, req.tgUser);
        const bal = await balanceOf(pool, uid);
        const refs = await pool.query(
            `SELECT COUNT(*)::int AS purchases, COUNT(DISTINCT r.buyer_id)::int AS buyers,
                    COUNT(*) FILTER (WHERE EXISTS (SELECT 1 FROM earn_commissions c WHERE c.order_id = r.order_id))::int AS credited
             FROM order_referrals r WHERE r.referrer_id = $1`, [uid]);
        // Pending = referred purchases that are paid but whose commission is not credited yet (verification still running). Not withdrawable.
        const pend = await pool.query(
            `SELECT COUNT(*)::int AS n, COALESCE(SUM(r.commission_amount),0) AS amt FROM order_referrals r JOIN orders o ON o.id = r.order_id
             WHERE r.referrer_id = $1 AND o.status = 'completed' AND o.refunded_at IS NULL AND NOT EXISTS (SELECT 1 FROM earn_commissions c WHERE c.order_id = r.order_id)`, [uid]);
        const lia = await openLiability(pool, uid);
        res.json({ ok: true, earn: {
            referralCode: codeFor(uid), buyerDiscount: REFERRAL_AMOUNT, commissionAmount: REFERRAL_AMOUNT, minWithdrawal: MIN_WITHDRAWAL,
            totalEarnings: bal.total, availableEarnings: bal.available, reservedEarnings: bal.reserved,
            totalWithdrawn: bal.withdrawn, pendingCommissions: r2(pend.rows[0].amt),
            withdrawalsPaused: lia.count > 0,
            canWithdraw: bal.available >= MIN_WITHDRAWAL && lia.count === 0,
            referrals: { purchases: refs.rows[0].purchases, buyers: refs.rows[0].buyers, credited: refs.rows[0].credited },
            methods: Object.keys(METHODS).map((k) => ({ key: k, label: METHODS[k].label, network: METHODS[k].network }))
        } });
    }));

    app.get('/api/earn/history', requireTelegramAuth, ready, wrap(async (req, res) => {
        const uid = req.tgUser.id;
        const c = await pool.query(`SELECT id, amount, created_at FROM earn_commissions WHERE referrer_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, [uid]);
        const a = await pool.query(`SELECT id, amount, created_at FROM earn_adjustments WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, [uid]);
        const items = c.rows.map((r) => ({ type: 'commission', id: 'c' + r.id, amount: Number(r.amount), note: 'Verified referred purchase', createdAt: r.created_at }))
            .concat(a.rows.map((r) => ({ type: 'adjustment', id: 'a' + r.id, amount: Number(r.amount), note: 'Refund / review adjustment', createdAt: r.created_at })))
            .sort((x, y) => new Date(y.createdAt) - new Date(x.createdAt)).slice(0, 100);
        res.json({ ok: true, items });
    }));

    app.get('/api/earn/withdrawals', requireTelegramAuth, ready, wrap(async (req, res) => {
        const r = await pool.query(`SELECT * FROM earn_withdrawals WHERE user_id = $1 ORDER BY created_at DESC, id DESC LIMIT 100`, [req.tgUser.id]);
        res.json({ ok: true, withdrawals: r.rows.map(money) });
    }));

    // Preview for the purchase form. The real check + the real discount are applied again, server-side, inside the payment transaction.
    app.post('/api/earn/validate-code', requireTelegramAuth, ready, wrap(async (req, res) => {
        if (limited('code', req.tgUser.id, 20)) return res.status(429).json({ ok: false, error: 'Too many attempts. Please wait a minute.' });
        await ensureUser(pool, req.tgUser);
        const ref = await resolveReferral(pool, req.tgUser.id, req.body && req.body.code);
        if (!ref) return res.status(400).json({ ok: false, error: 'Enter a referral code.' });
        res.json({ ok: true, discount: ref.discount });
    }));

    // Withdrawal request. ONLY the earn ledgers are consulted. No body field can choose another balance.
    app.post('/api/earn/withdraw', requireTelegramAuth, ready, wrap(async (req, res) => {
        const uid = req.tgUser.id;
        if (limited('wd', uid, Number(env.EARN_WITHDRAW_RATE_PER_MIN) || 6)) return res.status(429).json({ ok: false, error: 'Too many requests. Please wait a minute.' });
        const b = req.body || {};
        const amount = Number(b.amount);
        const method = String(b.method || '');
        const destination = String(b.destination || '').trim();
        const key = String(b.idempotencyKey || req.get('Idempotency-Key') || '').trim();
        if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) return res.status(400).json({ ok: false, error: 'Missing request key. Please reload and try again.' });
        if (!isFinite(amount) || amount !== r2(amount)) return res.status(400).json({ ok: false, error: 'Enter a valid amount.' });
        if (amount < MIN_WITHDRAWAL) return res.status(400).json({ ok: false, error: 'Minimum withdrawal is \u20B9' + MIN_WITHDRAWAL + '.' });
        if (!METHODS[method]) return res.status(400).json({ ok: false, error: 'Choose UPI, USDT (BEP20) or USDT (TRC20).' });
        if (!METHODS[method].test(destination)) return res.status(400).json({ ok: false, error: method === 'upi' ? 'Enter a valid UPI ID.' : 'Enter a valid ' + METHODS[method].network + ' wallet address' + (method === 'usdt_bep20' ? ' (0x...).' : ' (starts with T).') });

        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            await ensureUser(db, req.tgUser);
            await db.query(`INSERT INTO earn_accounts (user_id) VALUES ($1) ON CONFLICT DO NOTHING`, [uid]);
            await db.query(`SELECT 1 FROM earn_accounts WHERE user_id = $1 FOR UPDATE`, [uid]);   // serialises this user's withdrawals
            const dup = await db.query(`SELECT * FROM earn_withdrawals WHERE user_id = $1 AND idempotency_key = $2`, [uid, key]);
            if (dup.rows.length) { await db.query('ROLLBACK'); return res.json({ ok: true, duplicate: true, withdrawal: money(dup.rows[0]) }); }
            const lia = await openLiability(db, uid);
            if (lia.count > 0) { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, code: 'liability_open', error: 'Withdrawals are paused while an earlier commission is under review. Please contact support.' }); }
            const bal = await balanceOf(db, uid);
            if (amount > bal.available) { await db.query('ROLLBACK'); return res.status(402).json({ ok: false, error: 'Amount is more than your available Resell & Earn earnings.' }); }
            const ins = await db.query(
                `INSERT INTO earn_withdrawals (user_id, amount, method, destination, idempotency_key) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
                [uid, amount, method, destination, key]);
            await db.query(`INSERT INTO earn_audit (actor_id, action, detail) VALUES ($1, 'withdraw_request', $2)`, [uid, JSON.stringify({ id: ins.rows[0].id, amount, method })]);
            await db.query('COMMIT');
            if (deps.adminId) tell(deps.adminId, 'New Resell & Earn withdrawal request: \u20B9' + amount + ' via ' + METHODS[method].label + ' (user ' + uid + '). Review it in the Earn tab.');
            res.json({ ok: true, withdrawal: money(ins.rows[0]) });
        } catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
        finally { db.release(); }
    }));

    // ---------- Admin (existing ADMIN_TELEGRAM_ID check). Admin only records decisions; payouts are made by hand. ----------
    app.get('/api/admin/earn/withdrawals', requireTelegramAuth, requireAdmin, ready, wrap(async (req, res) => {
        const st = ['pending', 'approved', 'rejected'].includes(req.query.status) ? req.query.status : 'pending';
        const r = await pool.query(
            `SELECT w.*, u.first_name, u.username,
                    (SELECT COALESCE(SUM(uncovered_amount),0) FROM earn_reversals v WHERE v.user_id = w.user_id AND v.status = 'liability_open') AS open_liability
             FROM earn_withdrawals w JOIN users u ON u.telegram_id = w.user_id WHERE w.status = $1 ORDER BY w.created_at ASC LIMIT 100`, [st]);
        res.json({ ok: true, withdrawals: r.rows.map((x) => Object.assign(money(x), { userId: String(x.user_id), name: x.first_name, username: x.username, openLiability: Number(x.open_liability) })) });
    }));

    const review = (approve) => wrap(async (req, res) => {
        const id = parseId(req.params.id);
        if (!id) return res.status(400).json({ ok: false, error: 'Invalid id.' });
        const reason = String((req.body && req.body.reason) || '').trim().slice(0, 300);
        if (!approve && reason.length < 3) return res.status(400).json({ ok: false, error: 'A rejection reason is required.' });
        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const cur = await db.query(`SELECT user_id FROM earn_withdrawals WHERE id = $1`, [id]);
            if (!cur.rows.length) { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, error: 'Request not found or already reviewed.' }); }
            if (approve) {
                await db.query(`SELECT 1 FROM earn_accounts WHERE user_id = $1 FOR UPDATE`, [cur.rows[0].user_id]);
                const lia = await openLiability(db, cur.rows[0].user_id);
                if (lia.count > 0) { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, code: 'liability_open', error: 'This user has an open commission review (\u20B9' + lia.amount + '). Resolve it or reject this request first.' }); }
            }
            // Only a still-pending row can be reviewed; the status guard makes approve/reject race-safe and one-shot.
            const u = await db.query(
                `UPDATE earn_withdrawals SET status = $2, reject_reason = $3, reviewed_by = $4, reviewed_at = NOW()
                 WHERE id = $1 AND status = 'pending' RETURNING *`,
                [id, approve ? 'approved' : 'rejected', approve ? null : reason, req.tgUser.id]);
            if (!u.rows.length) { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, error: 'Request not found or already reviewed.' }); }
            await db.query(`INSERT INTO earn_audit (actor_id, action, detail) VALUES ($1, $2, $3)`, [req.tgUser.id, approve ? 'withdraw_approve' : 'withdraw_reject', JSON.stringify({ id, reason })]);
            await db.query('COMMIT');
            const w = u.rows[0];
            tell(w.user_id, approve ? 'Your Resell & Earn withdrawal of \u20B9' + Number(w.amount) + ' was approved.' : 'Your Resell & Earn withdrawal of \u20B9' + Number(w.amount) + ' was rejected: ' + reason + '. The amount is back in your available earnings.');
            res.json({ ok: true, withdrawal: money(w) });
        } catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
        finally { db.release(); }
    });
    app.post('/api/admin/earn/withdrawals/:id/approve', requireTelegramAuth, requireAdmin, ready, review(true));
    app.post('/api/admin/earn/withdrawals/:id/reject', requireTelegramAuth, requireAdmin, ready, review(false));

    // Manual reversal of one commission (fraud / duplicate). Same safe logic as an automatic refund reversal.
    app.post('/api/admin/earn/commissions/:id/reverse', requireTelegramAuth, requireAdmin, ready, wrap(async (req, res) => {
        const id = parseId(req.params.id);
        const reason = String((req.body && req.body.reason) || '').trim().slice(0, 300);
        if (!id || reason.length < 3) return res.status(400).json({ ok: false, error: 'Commission id and a reason are required.' });
        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const r = await reverseCommission(db, id, { source: 'admin', reason, adminId: req.tgUser.id });
            if (!r.reversed) { await db.query('ROLLBACK'); return r.reason === 'not_found' ? res.status(404).json({ ok: false, error: 'Commission not found.' }) : res.status(409).json({ ok: false, error: 'This commission was already reversed.' }); }
            await db.query('COMMIT');
            res.json({ ok: true, covered: r.covered, uncovered: r.uncovered, liability: r.liability });
        } catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
        finally { db.release(); }
    }));

    // Open (or resolved) commission reviews: a refunded commission that was already withdrawn.
    app.get('/api/admin/earn/liabilities', requireTelegramAuth, requireAdmin, ready, wrap(async (req, res) => {
        const st = req.query.status === 'resolved' ? 'liability_resolved' : 'liability_open';
        const r = await pool.query(
            `SELECT v.*, u.first_name, u.username, c.order_id FROM earn_reversals v JOIN users u ON u.telegram_id = v.user_id JOIN earn_commissions c ON c.id = v.commission_id
             WHERE v.status = $1 ORDER BY v.created_at ASC LIMIT 100`, [st]);
        res.json({ ok: true, liabilities: r.rows.map((x) => ({ id: String(x.id), userId: String(x.user_id), name: x.first_name, username: x.username, commissionId: String(x.commission_id), orderId: String(x.order_id),
            commissionAmount: Number(x.amount), reversedFromEarnings: Number(x.covered_amount), alreadyPaidOut: Number(x.uncovered_amount), source: x.source, reason: x.reason, status: x.status,
            resolution: x.resolution, resolutionNote: x.resolution_note, context: x.context, createdAt: x.created_at, resolvedAt: x.resolved_at })) });
    }));

    // Manual review decision. offset = deduct from the user's available EARNINGS; recovered_manually / waived = admin's recorded decision.
    // Nothing here ever touches a deposit/wallet balance.
    app.post('/api/admin/earn/liabilities/:id/resolve', requireTelegramAuth, requireAdmin, ready, wrap(async (req, res) => {
        const id = parseId(req.params.id);
        const action = String((req.body && req.body.action) || '');
        const note = String((req.body && req.body.note) || '').trim().slice(0, 300);
        if (!id || !['offset', 'recovered_manually', 'waived'].includes(action)) return res.status(400).json({ ok: false, error: 'Choose offset, recovered_manually or waived.' });
        if (note.length < 3) return res.status(400).json({ ok: false, error: 'A note is required.' });
        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const v = await db.query(`SELECT * FROM earn_reversals WHERE id = $1`, [id]);
            if (!v.rows.length || v.rows[0].status !== 'liability_open') { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, error: 'Review not found or already resolved.' }); }
            const rev = v.rows[0];
            await db.query(`SELECT 1 FROM earn_accounts WHERE user_id = $1 FOR UPDATE`, [rev.user_id]);
            if (action === 'offset') {
                const bal = await balanceOf(db, rev.user_id);
                if (bal.available < Number(rev.uncovered_amount)) { await db.query('ROLLBACK'); return res.status(409).json({ ok: false, error: 'Available earnings (\u20B9' + bal.available + ') are not enough to offset \u20B9' + Number(rev.uncovered_amount) + '.' }); }
                await db.query(`INSERT INTO earn_adjustments (user_id, amount, kind, commission_id, reason, admin_id) VALUES ($1,$2,'liability_offset',NULL,$3,$4)`, [rev.user_id, -Number(rev.uncovered_amount), 'Offset of reviewed commission #' + rev.commission_id + ': ' + note, req.tgUser.id]);
            }
            await db.query(`UPDATE earn_reversals SET status = 'liability_resolved', resolution = $2, resolution_note = $3, resolved_by = $4, resolved_at = NOW() WHERE id = $1 AND status = 'liability_open'`, [id, action, note, req.tgUser.id]);
            await db.query(`INSERT INTO earn_audit (actor_id, action, detail) VALUES ($1,'liability_resolve',$2)`, [req.tgUser.id, JSON.stringify({ id, action, note, amount: Number(rev.uncovered_amount) })]);
            await db.query('COMMIT');
            res.json({ ok: true });
        } catch (e) { try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ } throw e; }
        finally { db.release(); }
    }));

    // Full picture of one user's Resell & Earn ledgers for manual review.
    app.get('/api/admin/earn/users/:id', requireTelegramAuth, requireAdmin, ready, wrap(async (req, res) => {
        const uid = parseId(req.params.id);
        if (!uid) return res.status(400).json({ ok: false, error: 'Invalid user id.' });
        const bal = await balanceOf(pool, uid);
        const q = (sql) => pool.query(sql, [uid]).then((r) => r.rows);
        const [comm, adj, wds, revs, audit] = await Promise.all([
            q(`SELECT id, order_id, referee_id, order_amount, amount, created_at FROM earn_commissions WHERE referrer_id = $1 ORDER BY id DESC LIMIT 200`),
            q(`SELECT id, amount, kind, commission_id, reason, admin_id, created_at FROM earn_adjustments WHERE user_id = $1 ORDER BY id DESC LIMIT 200`),
            q(`SELECT * FROM earn_withdrawals WHERE user_id = $1 ORDER BY id DESC LIMIT 200`),
            q(`SELECT * FROM earn_reversals WHERE user_id = $1 ORDER BY id DESC LIMIT 200`),
            q(`SELECT action, detail, created_at FROM earn_audit WHERE actor_id = $1 OR (detail->>'userId') = $1::text ORDER BY id DESC LIMIT 50`)]);
        res.json({ ok: true, balance: bal, liability: await openLiability(pool, uid), commissions: comm, adjustments: adj, withdrawals: wds.map(money), reversals: revs, audit });
    }));
}

module.exports = { MIN_WITHDRAWAL, REFERRAL_AMOUNT, METHODS, ReferralError, codeFor, idFromCode, isTronAddress, migrate, balanceOf, resolveReferral, recordOrderReferral,
    creditCommissionForOrder, creditCommissionTx, creditDueCommissions, reverseCommission, reverseCommissionForOrder, openLiability, registerEarnRoutes };
