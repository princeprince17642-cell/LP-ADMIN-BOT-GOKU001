'use strict';
// PostgreSQL persistence for payments. Migrations are ADDITIVE and safe to run on every start:
// no DROP, no DELETE, no UPDATE of existing rows, existing balances/transactions/deposits are untouched.

async function migrate(pool, log) {
    const run = (sql) => pool.query(sql);
    // --- deposits: new nullable columns (old rows keep working; method NULL = legacy deposit) ---
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS method          TEXT`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS expected_usdt   NUMERIC(18,6)`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS received_amount NUMERIC(18,6)`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS ref_value       TEXT`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS submitted_at    TIMESTAMPTZ`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS verified_at     TIMESTAMPTZ`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS reviewed_by     BIGINT`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS review_note     TEXT`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS reject_reason   TEXT`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS auto_verification JSONB`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS pay_amount      NUMERIC(12,2)`);
    await run(`ALTER TABLE deposits ADD COLUMN IF NOT EXISTS expires_at      TIMESTAMPTZ`);
    await run(`ALTER TABLE transactions ADD COLUMN IF NOT EXISTS deposit_id  BIGINT`);

    await run(`CREATE TABLE IF NOT EXISTS deposit_proofs (
        id          BIGSERIAL PRIMARY KEY,
        deposit_id  BIGINT NOT NULL REFERENCES deposits(id),
        telegram_id BIGINT NOT NULL,
        mime        TEXT NOT NULL,
        size_bytes  INTEGER NOT NULL CHECK (size_bytes > 0),
        sha256      TEXT NOT NULL,
        data        BYTEA NOT NULL,
        created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);
    await run(`CREATE TABLE IF NOT EXISTS admin_audit_log (
        id         BIGSERIAL PRIMARY KEY,
        actor_id   BIGINT NOT NULL,
        action     TEXT NOT NULL,
        deposit_id BIGINT,
        details    JSONB NOT NULL DEFAULT '{}'::jsonb,
        ip         TEXT,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )`);

    // --- constraints that make double credits / reused references impossible at the database level ---
    // 1) a deposit can be credited at most once
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_txn_deposit_credit ON transactions (deposit_id) WHERE deposit_id IS NOT NULL AND type = 'deposit'`);
    // 2) one UTR / TXID can be attached to only one live or approved deposit (rejected ones release it)
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_deposits_ref_active ON deposits (method, ref_value) WHERE ref_value IS NOT NULL AND status IN ('pending','verifying','completed')`);
    // 3) the exact USDT amount is unique among open deposits (stops claiming someone else's transfer)
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_deposits_open_usdt_amount ON deposits (expected_usdt) WHERE method = 'usdt_bep20' AND status IN ('pending','verifying')`);
    // 3b) the exact UPI pay amount (requested + unique paise) is unique among open UPI deposits
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_deposits_open_upi_pay_amount ON deposits (pay_amount) WHERE method = 'upi' AND status IN ('pending','verifying')`);
    // 4) deposit reference unique (guarded: legacy data might contain duplicates, in which case we only log)
    try { await run(`CREATE UNIQUE INDEX IF NOT EXISTS uq_deposits_reference ON deposits (reference) WHERE reference IS NOT NULL`); }
    catch (e) { (log || console.error)('uq_deposits_reference not created (existing duplicate references): ' + e.message); }

    await run(`CREATE INDEX IF NOT EXISTS idx_deposits_status ON deposits (status, created_at DESC)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_deposits_ref ON deposits (ref_value)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_proofs_deposit ON deposit_proofs (deposit_id)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_proofs_sha ON deposit_proofs (sha256)`);
    await run(`CREATE INDEX IF NOT EXISTS idx_audit_deposit ON admin_audit_log (deposit_id, created_at DESC)`);
}

const DEP_COLS = `id, telegram_id, amount, status, reference, created_at, method, expected_usdt, received_amount, ref_value,
                  submitted_at, verified_at, reviewed_by, review_note, reject_reason, auto_verification, pay_amount, expires_at`;

function uniqueTarget(e) {
    if (!e || e.code !== '23505') return null;
    const c = String(e.constraint || '');
    if (/ref_active/.test(c)) return 'DUPLICATE_REF';
    if (/open_usdt_amount/.test(c)) return 'UNIQUE_EXPECTED_AMOUNT';
    if (/open_upi_pay_amount/.test(c)) return 'UNIQUE_PAY_AMOUNT';
    if (/deposits_reference/.test(c)) return 'UNIQUE_REFERENCE';
    if (/txn_deposit_credit/.test(c)) return 'ALREADY_CREDITED';
    return null;
}
function mapErr(e) { const code = uniqueTarget(e); if (code) { const x = new Error(code); x.code = code; return x; } return e; }

function makeRepo(db) {
    const q = (sql, p) => db.query(sql, p);
    return {
        async insertDeposit(r) {
            try {
                const x = await q(`INSERT INTO deposits (telegram_id, amount, status, reference, method, expected_usdt, pay_amount, expires_at)
                                   VALUES ($1, $2, 'pending', $3, $4, $5, $6, $7) RETURNING ${DEP_COLS}`, [r.telegram_id, r.amount, r.reference, r.method, r.expected_usdt, r.pay_amount || null, r.expires_at || null]);
                return x.rows[0];
            } catch (e) { throw mapErr(e); }
        },
        async countPending(tg) { return Number((await q(`SELECT COUNT(*) AS c FROM deposits WHERE telegram_id = $1 AND status = 'pending' AND method IS NOT NULL`, [tg])).rows[0].c); },
        async getDeposit(id) { return (await q(`SELECT ${DEP_COLS} FROM deposits WHERE id = $1`, [id])).rows[0] || null; },
        async getDepositByReference(ref) { return (await q(`SELECT ${DEP_COLS} FROM deposits WHERE reference = $1`, [ref])).rows[0] || null; },
        async lockDeposit(id) { return (await q(`SELECT ${DEP_COLS} FROM deposits WHERE id = $1 FOR UPDATE`, [id])).rows[0] || null; },
        async claimReference(id, tg, ref) {
            try {
                const x = await q(`UPDATE deposits SET ref_value = $3, status = 'verifying', submitted_at = NOW(), updated_at = NOW()
                                   WHERE id = $1 AND telegram_id = $2 AND status = 'pending' AND ref_value IS NULL RETURNING ${DEP_COLS}`, [id, tg, ref]);
                return x.rows[0] || null;
            } catch (e) { throw mapErr(e); }
        },
        async saveVerification(id, json) { await q(`UPDATE deposits SET auto_verification = $2::jsonb, updated_at = NOW() WHERE id = $1`, [id, JSON.stringify(json)]); },
        async finalizeCompleted(id, o) {
            try {
                return (await q(`UPDATE deposits SET status = 'completed', received_amount = $2, reviewed_by = $3, review_note = $4, ref_value = COALESCE(ref_value, $5), verified_at = NOW(), updated_at = NOW()
                                 WHERE id = $1 AND status IN ('pending','verifying') RETURNING ${DEP_COLS}`, [id, o.received_amount, o.reviewed_by, o.review_note, o.ref_value || null])).rows[0];
            } catch (e) { throw mapErr(e); }
        },
        async finalizeFailed(id, o) {
            return (await q(`UPDATE deposits SET status = 'failed', reject_reason = $2, reviewed_by = $3, review_note = $4, verified_at = NOW(), updated_at = NOW()
                             WHERE id = $1 AND status IN ('pending','verifying') RETURNING ${DEP_COLS}`, [id, o.reject_reason, o.reviewed_by, o.review_note])).rows[0];
        },
        async addBalance(tg, amount) {
            return (await q(`UPDATE users SET balance = balance + $1, updated_at = NOW() WHERE telegram_id = $2 RETURNING balance`, [amount, tg])).rows[0].balance;
        },
        async insertCreditTransaction(t) {
            try {
                await q(`INSERT INTO transactions (telegram_id, type, amount, status, balance_after, note, deposit_id) VALUES ($1, 'deposit', $2, 'completed', $3, $4, $5)`,
                    [t.telegram_id, t.amount, t.balance_after, t.note, t.deposit_id]);
            } catch (e) { throw mapErr(e); }
        },
        async insertAudit(a) {
            await q(`INSERT INTO admin_audit_log (actor_id, action, deposit_id, details, ip) VALUES ($1, $2, $3, $4::jsonb, $5)`,
                [a.actor_id, a.action, a.deposit_id || null, JSON.stringify(a.details || {}), a.ip || null]);
        },
        async listUserDeposits(tg, limit) {
            return (await q(`SELECT ${DEP_COLS} FROM deposits WHERE telegram_id = $1 ORDER BY created_at DESC, id DESC LIMIT $2`, [tg, limit])).rows;
        },
        async getUser(tg) { return (await q(`SELECT telegram_id, username, first_name, balance FROM users WHERE telegram_id = $1`, [tg])).rows[0] || null; },
        async adminList({ statuses, search, limit, offset }) {
            const where = [`d.method IS NOT NULL`]; const p = [];
            if (statuses) { p.push(statuses); where.push(`d.status = ANY($${p.length}::text[])`); }
            if (search) {
                const s = search.trim();
                const ors = [];
                p.push(s.toLowerCase()); ors.push(`LOWER(d.ref_value) = $${p.length}`);
                p.push(s.toUpperCase()); ors.push(`d.reference = $${p.length}`);
                if (/^\d{1,18}$/.test(s)) { p.push(s); ors.push(`d.telegram_id = $${p.length}::bigint`); p.push(s); ors.push(`d.id = $${p.length}::bigint`); }
                p.push(s.toUpperCase()); ors.push(`UPPER(d.ref_value) = $${p.length}`);
                where.push('(' + ors.join(' OR ') + ')');
            }
            const w = where.join(' AND ');
            const total = Number((await q(`SELECT COUNT(*) AS c FROM deposits d WHERE ${w}`, p)).rows[0].c);
            const lim = p.length;
            const rows = (await q(`SELECT ${DEP_COLS.split(',').map((c) => 'd.' + c.trim()).join(', ')},
                                          u.username AS u_username, u.first_name AS u_first_name, u.balance AS u_balance,
                                          (SELECT COUNT(*) FROM deposit_proofs pr WHERE pr.deposit_id = d.id) AS proof_count
                                   FROM deposits d LEFT JOIN users u ON u.telegram_id = d.telegram_id
                                   WHERE ${w} ORDER BY d.created_at DESC, d.id DESC LIMIT $${lim + 1} OFFSET $${lim + 2}`, p.concat([limit, offset]))).rows;
            return { total, rows: rows.map((r) => ({ dep: r, user: { username: r.u_username, first_name: r.u_first_name, balance: r.u_balance }, proof_count: Number(r.proof_count) })) };
        },
        async insertProof(p) {
            await q(`INSERT INTO deposit_proofs (deposit_id, telegram_id, mime, size_bytes, sha256, data) VALUES ($1, $2, $3, $4, $5, $6)`,
                [p.deposit_id, p.telegram_id, p.mime, p.size_bytes, p.sha256, p.data]);
        },
        async countProofs(depId) { return Number((await q(`SELECT COUNT(*) AS c FROM deposit_proofs WHERE deposit_id = $1`, [depId])).rows[0].c); },
        async listProofs(depId) { return (await q(`SELECT id, mime, size_bytes, sha256, created_at FROM deposit_proofs WHERE deposit_id = $1 ORDER BY id`, [depId])).rows; },
        async getProof(depId, proofId) { return (await q(`SELECT id, mime, data FROM deposit_proofs WHERE deposit_id = $1 AND id = $2`, [depId, proofId])).rows[0] || null; },
        async countProofReuse(sha, depId) { return Number((await q(`SELECT COUNT(*) AS c FROM deposit_proofs WHERE sha256 = $1 AND deposit_id <> $2`, [sha, depId])).rows[0].c); },
        async listAudit(depId) { return (await q(`SELECT actor_id, action, details, created_at FROM admin_audit_log WHERE deposit_id = $1 ORDER BY id`, [depId])).rows; },
        async listVerifyingBep20(limit, maxAttempts) {
            return (await q(`SELECT id FROM deposits
                             WHERE method = 'usdt_bep20' AND status = 'verifying' AND ref_value IS NOT NULL
                               AND COALESCE((auto_verification->>'attempts')::int, 0) < $2
                               AND (auto_verification->>'checkedAt' IS NULL OR (auto_verification->>'checkedAt')::timestamptz < NOW() - INTERVAL '20 seconds')
                             ORDER BY submitted_at LIMIT $1`, [limit, maxAttempts])).rows;
        },
        // Deposits whose payment window (+ grace) ended without any reference are closed. They never touched a balance.
        async expireStale(graceSecs) {
            const x = await q(`UPDATE deposits SET status = 'failed', reject_reason = 'Expired: the payment window ended without a payment reference', verified_at = NOW(), updated_at = NOW()
                               WHERE method IS NOT NULL AND status = 'pending' AND ref_value IS NULL
                                 AND COALESCE(expires_at, created_at + INTERVAL '24 hours') + make_interval(secs => $1::int) < NOW() RETURNING id`, [Math.floor(Number(graceSecs))]);
            for (const r of x.rows) await q(`INSERT INTO admin_audit_log (actor_id, action, deposit_id, details) VALUES (0, 'deposit_expired', $1, '{}'::jsonb)`, [r.id]);
            return x.rowCount;
        },
        async summary() {
            const counts = (await q(`SELECT status, COUNT(*) AS c FROM deposits WHERE method IS NOT NULL GROUP BY status`, [])).rows;
            const today = (await q(`SELECT COALESCE(SUM(amount), 0) AS total, COUNT(*) AS c FROM deposits WHERE method IS NOT NULL AND status = 'completed' AND verified_at > NOW() - INTERVAL '24 hours'`, [])).rows[0];
            return { counts, credited24h: today.total, credited24hCount: Number(today.c) };
        }
    };
}

function createPgRepo(pool) {
    const repo = makeRepo(pool);
    repo.tx = async (fn) => {
        const c = await pool.connect();
        try {
            await c.query('BEGIN');
            const out = await fn(makeRepo(c));
            await c.query('COMMIT');
            return out;
        } catch (e) {
            try { await c.query('ROLLBACK'); } catch (x) { /* ignore */ }
            throw e;
        } finally { c.release(); }
    };
    return repo;
}

module.exports = { migrate, createPgRepo };
