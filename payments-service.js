'use strict';
// Payment business logic. All persistence goes through a "repo" (payments-repo-pg.js in production,
// an in-memory twin in tests). Balance changes happen ONLY inside settleCompleted().
const core = require('./payments-core');
const { PayError } = core;

const OPEN = ['pending', 'verifying'];
const STATUS_FILTER = { pending: ['pending'], verifying: ['verifying'], approved: ['completed'], rejected: ['failed'] };
const MAX_AUTO_ATTEMPTS = 180;             // ~3 hours of once-a-minute re-checks, then it waits for an admin

function createPaymentsService(deps) {
    const { repo, ensureUser } = deps;
    const getCfg = deps.getConfig || (() => core.loadConfig(process.env));
    const notifyRaw = deps.notify || (async () => {});
    const adminId = String(deps.adminId || '');
    const fetchFn = deps.fetchFn;
    const log = deps.log || (() => {});
    const verify = deps.verifyBep20 || core.verifyBep20;

    const notify = async (chatId, text) => {          // notifications must never break a payment flow
        try { await notifyRaw(chatId, text); } catch (e) { log('notify_failed', { chat: String(chatId) }); }
    };
    const inr = (v) => '\u20B9' + core.paiseToStr(Math.round(Number(v) * 100));

    // ---------- views ----------
    function userView(dep, cfg) {
        const av = dep.auto_verification || {};
        const view = {
            id: String(dep.id), reference: dep.reference || '', method: dep.method || 'legacy',
            amount: Number(dep.amount), status: dep.status,
            expectedUsdt: dep.expected_usdt ? core.microToDisplay(core.strToMicro(dep.expected_usdt)) : null,
            refValue: dep.ref_value || '', createdAt: dep.created_at, submittedAt: dep.submitted_at || null, verifiedAt: dep.verified_at || null,
            rejectReason: dep.status === 'failed' ? (dep.reject_reason || '') : '',
            payAmount: dep.pay_amount ? Number(dep.pay_amount) : null,
            expiresAt: dep.expires_at || null, serverNow: new Date().toISOString(),
            confirmations: av.confirmations || 0,
            userStatus: core.userStatus(dep, cfg)
        };
        if (OPEN.includes(dep.status) && cfg) {
            const pub = core.publicConfig(cfg).methods[dep.method];
            if (dep.method === 'upi' && pub && pub.enabled) {
                const payPaise = Math.round(Number(dep.pay_amount || dep.amount) * 100);
                const link = core.upiLink(cfg, payPaise, dep.reference);
                view.instructions = { upiId: pub.upiId, payeeName: pub.payeeName, qrImage: pub.qrUrl || '', amount: core.paiseToStr(payPaise), youGet: core.paiseToStr(Math.round(Number(dep.amount) * 100)), reference: dep.reference, link: link, qrPayload: link };
            } else if (dep.method === 'usdt_bep20' && pub && pub.enabled) {
                view.instructions = { wallet: pub.wallet, tokenContract: pub.tokenContract, network: pub.network, usdtAmount: view.expectedUsdt, youGet: core.paiseToStr(Math.round(Number(dep.amount) * 100)), reference: dep.reference, minConfirmations: pub.minConfirmations, auto: !!pub.auto, qrPayload: pub.wallet };
            }
        }
        return view;
    }
    function adminView(dep, user, proofCount) {
        const av = dep.auto_verification || {};
        return {
            id: String(dep.id), reference: dep.reference || '', telegramId: String(dep.telegram_id),
            user: { username: (user && user.username) || '', firstName: (user && user.first_name) || '', balance: user ? Number(user.balance) : null },
            method: dep.method || 'legacy', amount: Number(dep.amount), payAmount: dep.pay_amount ? Number(dep.pay_amount) : null, expiresAt: dep.expires_at || null,
            expectedUsdt: dep.expected_usdt ? core.microToDisplay(core.strToMicro(dep.expected_usdt)) : null,
            receivedAmount: dep.received_amount === null || dep.received_amount === undefined ? null : String(dep.received_amount),
            refValue: dep.ref_value || '', status: dep.status,
            displayStatus: { pending: 'Pending', verifying: 'Verifying', completed: 'Approved', failed: 'Rejected' }[dep.status] || dep.status,
            createdAt: dep.created_at, submittedAt: dep.submitted_at || null, verifiedAt: dep.verified_at || null,
            reviewedBy: dep.reviewed_by ? String(dep.reviewed_by) : null, reviewNote: dep.review_note || '', rejectReason: dep.reject_reason || '',
            autoVerification: dep.method === 'usdt_bep20' ? { verdict: av.verdict || null, detail: av.detail || '', confirmations: av.confirmations || 0, receivedUsdt: av.receivedMicro ? core.microToStr(BigInt(av.receivedMicro)) : null, from: av.from || '', checkedAt: av.checkedAt || null, attempts: av.attempts || 0 } : null,
            proofCount: proofCount || 0
        };
    }

    // ---------- the ONLY place that credits a balance ----------
    // Safe to call many times / concurrently: the deposit row is locked, only pending|verifying rows can pass,
    // and the DB has a unique index on transactions(deposit_id) as a second line of defence.
    async function settleCompleted(id, o) {
        let out;
        try {
            out = await repo.tx(async (t) => {
                const dep = await t.lockDeposit(id);
                if (!dep) throw new PayError(404, 'Deposit not found.');
                if (!OPEN.includes(dep.status)) return { changed: false, dep };
                if (!dep.ref_value && !o.refValue && !o.allowNoRef) throw new PayError(409, 'The user has not submitted a payment reference yet.');
                const received = o.receivedAmount !== undefined && o.receivedAmount !== null ? o.receivedAmount : Number(dep.amount).toFixed(6);
                const done = await t.finalizeCompleted(id, { received_amount: received, reviewed_by: o.actorId || null, review_note: o.note || '', ref_value: o.refValue || null });
                const balance = await t.addBalance(dep.telegram_id, dep.amount);
                await t.insertCreditTransaction({ telegram_id: dep.telegram_id, amount: dep.amount, balance_after: balance, note: 'Deposit ' + dep.reference + (dep.method === 'usdt_bep20' ? ' (USDT BEP20)' : ' (UPI)'), deposit_id: dep.id });
                await t.insertAudit({ actor_id: o.actorId || 0, action: o.actorId ? 'deposit_approved' : 'deposit_auto_approved', deposit_id: dep.id, details: { amount: String(dep.amount), method: dep.method, ref: dep.ref_value || o.refValue || null, note: o.note || '', approved_without_reference: !!(o.allowNoRef && !dep.ref_value && !o.refValue) }, ip: o.ip || null });
                return { changed: true, dep: done, balance };
            });
        } catch (e) {
            if (e && e.code === 'ALREADY_CREDITED') return { changed: false, dep: await repo.getDeposit(id) };
            throw e;
        }
        if (out.changed) await notify(out.dep.telegram_id, 'Deposit approved: ' + inr(out.dep.amount) + ' was added to your wallet. Reference: ' + out.dep.reference);
        return out;
    }

    async function settleRejected(id, o) {
        const out = await repo.tx(async (t) => {
            const dep = await t.lockDeposit(id);
            if (!dep) throw new PayError(404, 'Deposit not found.');
            if (!OPEN.includes(dep.status)) return { changed: false, dep };
            const done = await t.finalizeFailed(id, { reject_reason: o.reason, reviewed_by: o.actorId || null, review_note: o.note || '' });
            await t.insertAudit({ actor_id: o.actorId || 0, action: o.actorId ? 'deposit_rejected' : 'deposit_auto_rejected', deposit_id: dep.id, details: { reason: o.reason, method: dep.method, ref: dep.ref_value || null }, ip: o.ip || null });
            return { changed: true, dep: done };
        });
        if (out.changed) await notify(out.dep.telegram_id, 'Deposit rejected: ' + inr(out.dep.amount) + ' (' + out.dep.reference + '). Reason: ' + o.reason + '. Need help? Tap CONTACT SUPPORT in the app.');
        return out;
    }

    // ---------- user flow ----------
    async function createDeposit(tgUser, body) {
        body = body || {};
        const cfg = getCfg();
        const method = String(body.method || '');
        if (!core.METHODS.includes(method)) throw new PayError(400, 'Please choose a payment method.');
        if (!core.configStatus(cfg)[method].ready) throw new PayError(503, 'This payment method is not available right now. Please try another or contact support.');
        let paise;
        if (method === 'usdt_bep20' && body.usdtAmount !== undefined && body.usdtAmount !== '') {      // user typed an amount in USDT
            const cents = core.parseUsdt(body.usdtAmount);
            if (!cents) throw new PayError(400, 'Please enter a valid USDT amount.');
            paise = core.usdtCentsToPaise(cents, cfg.rateScaled);
        } else paise = core.parseInr(body.amount);
        if (!paise) throw new PayError(400, 'Please enter a valid amount.');
        if (paise < cfg.minInr * 100) throw new PayError(400, 'Minimum deposit is ' + inr(cfg.minInr) + '.');
        if (paise > cfg.maxInr * 100) throw new PayError(400, 'Maximum deposit is ' + inr(cfg.maxInr) + '.');
        await ensureUser(tgUser);
        if ((await repo.countPending(tgUser.id)) >= cfg.maxPendingPerUser) throw new PayError(429, 'You have too many unfinished deposits. Please finish or wait for them to expire.');

        const expiresAt = new Date(Date.now() + (method === 'upi' ? cfg.upiWindowMin : cfg.usdtWindowMin) * 60000).toISOString();
        for (let attempt = 0; attempt < 40; attempt++) {
            const tag = 1 + Math.floor(Math.random() * 99);
            const row = { telegram_id: tgUser.id, method, amount: core.paiseToStr(paise), reference: core.newDepositReference(), expected_usdt: null, pay_amount: null, expires_at: expiresAt };
            if (method === 'usdt_bep20') row.expected_usdt = core.microToStr(core.usdtMicroFor(paise, cfg.rateScaled, tag));      // exact USDT amount, unique per open deposit
            else row.pay_amount = core.paiseToStr(core.upiPayPaise(paise, tag));                                                  // exact INR amount incl. unique paise
            try { return userView(await repo.insertDeposit(row), cfg); }
            catch (e) { if (e && ['UNIQUE_EXPECTED_AMOUNT', 'UNIQUE_PAY_AMOUNT', 'UNIQUE_REFERENCE'].includes(e.code)) continue; throw e; }
        }
        throw new PayError(503, 'Could not reserve a payment amount. Please try again in a moment.');
    }

    async function ownDeposit(tgUser, id) {
        const dep = await repo.getDeposit(id);
        if (!dep || String(dep.telegram_id) !== String(tgUser.id)) throw new PayError(404, 'Deposit not found.');   // same answer for "not yours"
        return dep;
    }

    async function submitReference(tgUser, id, raw) {
        const cfg = getCfg();
        const dep = await ownDeposit(tgUser, id);
        if (dep.status !== 'pending' || dep.ref_value) throw new PayError(409, 'A payment reference was already submitted for this deposit.');
        if (dep.expires_at && Date.now() > new Date(dep.expires_at).getTime() + cfg.graceMs) throw new PayError(409, 'The payment window for this deposit has ended. If you already paid, tap CONTACT SUPPORT and share your payment details. Otherwise start a new deposit.');
        const isUsdt = dep.method === 'usdt_bep20';
        const ref = isUsdt ? core.normalizeTxid(raw) : core.normalizeUtr(raw);
        if (!ref) throw new PayError(400, isUsdt ? 'Enter a valid transaction hash (0x followed by 64 characters).' : 'Enter a valid UTR / transaction ID (12 to 22 letters or digits).');
        if (dep.method === null || !core.METHODS.includes(dep.method)) throw new PayError(409, 'This deposit cannot be updated.');

        let claimed;
        try { claimed = await repo.claimReference(dep.id, tgUser.id, ref); }
        catch (e) {
            if (e && e.code === 'DUPLICATE_REF') {
                await repo.insertAudit({ actor_id: tgUser.id, action: 'duplicate_reference_blocked', deposit_id: dep.id, details: { method: dep.method, ref }, ip: null }).catch(() => {});
                throw new PayError(409, 'This ' + (isUsdt ? 'transaction hash' : 'UTR') + ' has already been used for another deposit.');
            }
            throw e;
        }
        if (!claimed) throw new PayError(409, 'This deposit can no longer be updated.');

        const autoUsdt = isUsdt && !!core.configStatus(cfg).usdt_bep20.auto;
        await notify(tgUser.id, 'Deposit submitted: ' + inr(claimed.amount) + ' (' + claimed.reference + '). ' + (autoUsdt ? 'We are verifying it on the blockchain.' : 'An admin will verify it shortly. Please wait a few minutes.'));
        if (isUsdt && !autoUsdt && adminId) await notify(adminId, 'New USDT BEP20 deposit to verify: ' + core.microToDisplay(core.strToMicro(claimed.expected_usdt)) + ' USDT (credit ' + inr(claimed.amount) + '), TXID ' + ref + ', ref ' + claimed.reference + ', user ' + claimed.telegram_id + '. Open the app > Account > Manage Deposits.');
        if (!isUsdt && adminId) await notify(adminId, 'New UPI deposit to verify: pay amount ' + inr(claimed.pay_amount || claimed.amount) + ' (credit ' + inr(claimed.amount) + '), UTR ' + ref + ', ref ' + claimed.reference + ', user ' + claimed.telegram_id + '.');
        if (autoUsdt) {
            const r = await verifyAndAct(claimed.id, { actorId: null });
            return userView(r.dep, cfg);
        }
        return userView(claimed, cfg);
    }

    async function addProof(tgUser, id, buf, mime) {
        const cfg = getCfg();
        const dep = await ownDeposit(tgUser, id);
        if (!OPEN.includes(dep.status)) throw new PayError(409, 'This deposit is already closed.');
        const v = core.validateProof(buf, mime, cfg.proofMaxBytes);
        if (!v.ok) throw new PayError(400, v.error);
        const sha = require('crypto').createHash('sha256').update(buf).digest('hex');
        const count = await repo.tx(async (t) => {
            const locked = await t.lockDeposit(dep.id);
            if (!locked || !OPEN.includes(locked.status)) throw new PayError(409, 'This deposit is already closed.');
            if ((await t.countProofs(dep.id)) >= 3) throw new PayError(409, 'You can upload up to 3 screenshots per deposit.');
            await t.insertProof({ deposit_id: dep.id, telegram_id: tgUser.id, mime: v.mime, size_bytes: buf.length, sha256: sha, data: buf });
            return (await t.countProofs(dep.id));
        });
        return { proofCount: count };
    }

    async function listUser(tgUser) {
        const cfg = getCfg();
        const rows = await repo.listUserDeposits(tgUser.id, 100);
        return rows.map((r) => userView(r, cfg));
    }
    async function getUserDeposit(tgUser, id) {
        return userView(await ownDeposit(tgUser, id), getCfg());
    }

    // ---------- BEP20 automatic verification ----------
    async function verifyAndAct(id, o) {
        o = o || {};
        const cfg = getCfg();
        let dep = await repo.getDeposit(id);
        if (!dep) throw new PayError(404, 'Deposit not found.');
        if (dep.method !== 'usdt_bep20' || dep.status !== 'verifying' || !dep.ref_value) return { verdict: null, changed: false, dep };
        if (!core.configStatus(cfg).usdt_bep20.ready) return { verdict: 'error', changed: false, dep };
        if (!core.configStatus(cfg).usdt_bep20.auto) return { verdict: 'manual', detail: 'Manual approval mode (no blockchain explorer key configured).', changed: false, dep };

        const res = await verify({ cfg, txid: dep.ref_value, expectedMicro: core.strToMicro(dep.expected_usdt), depositCreatedAtSec: Math.floor(new Date(dep.created_at).getTime() / 1000), windowEndSec: dep.expires_at ? Math.floor(new Date(dep.expires_at).getTime() / 1000) : undefined, fetchFn });
        const prev = dep.auto_verification || {};
        await repo.saveVerification(dep.id, { verdict: res.verdict, detail: res.detail || '', confirmations: res.confirmations || 0, receivedMicro: res.receivedMicro || null, from: res.from || '', checkedAt: new Date().toISOString(), attempts: (prev.attempts || 0) + 1 });

        let changed = false;
        if (res.verdict === 'ok') {
            const s = await settleCompleted(dep.id, { actorId: o.actorId || null, receivedAmount: core.microToStr(BigInt(res.receivedMicro)), note: o.actorId ? 'Approved by admin after on-chain verification' : 'Verified on-chain', ip: o.ip });
            changed = s.changed;
        } else if (core.AUTO_REJECT[res.verdict]) {
            const s = await settleRejected(dep.id, { actorId: null, reason: core.AUTO_REJECT[res.verdict], note: res.detail || '' });
            changed = s.changed;
        }
        dep = await repo.getDeposit(dep.id);
        return { verdict: res.verdict, detail: res.detail, changed, dep };
    }

    async function recheck(tgUser, id) {
        const dep = await ownDeposit(tgUser, id);
        const r = await verifyAndAct(dep.id, {});
        return userView(r.dep, getCfg());
    }

    // ---------- admin ----------
    async function adminList(q) {
        const status = String(q.status || '').toLowerCase();
        const statuses = STATUS_FILTER[status] || null;
        const limit = Math.min(Math.max(parseInt(q.limit, 10) || 30, 1), 100);
        const offset = Math.max(parseInt(q.offset, 10) || 0, 0);
        const search = String(q.q || '').trim().slice(0, 100);
        const { rows, total } = await repo.adminList({ statuses, search, limit, offset });
        return { total, deposits: rows.map((r) => adminView(r.dep, r.user, r.proof_count)) };
    }
    async function adminDetail(id) {
        const dep = await repo.getDeposit(id);
        if (!dep) throw new PayError(404, 'Deposit not found.');
        const [user, proofs, audit] = await Promise.all([repo.getUser(dep.telegram_id), repo.listProofs(dep.id), repo.listAudit(dep.id)]);
        const reuse = [];
        for (const p of proofs) reuse.push(await repo.countProofReuse(p.sha256, dep.id));
        return {
            deposit: adminView(dep, user, proofs.length),
            proofs: proofs.map((p, i) => ({ id: String(p.id), mime: p.mime, size: p.size_bytes, createdAt: p.created_at, sameImageUsedOnOtherDeposits: reuse[i] })),
            audit: audit.map((a) => ({ action: a.action, actorId: String(a.actor_id), details: a.details, createdAt: a.created_at }))
        };
    }
    async function adminProof(id, proofId) {
        const p = await repo.getProof(id, proofId);
        if (!p) throw new PayError(404, 'File not found.');
        return p;
    }
    async function adminApprove(actorId, id, body, ip) {
        body = body || {};
        const dep = await repo.getDeposit(id);
        if (!dep) throw new PayError(404, 'Deposit not found.');
        if (dep.status === 'completed') throw new PayError(409, 'This deposit was already approved.');
        if (dep.status === 'failed') throw new PayError(409, 'This deposit was already rejected.');
        if (!OPEN.includes(dep.status)) throw new PayError(409, 'This deposit cannot be approved.');
        if (!core.METHODS.includes(dep.method)) throw new PayError(409, 'This deposit cannot be approved here.');
        const isUsdt = dep.method === 'usdt_bep20';
        const note = String(body.note || '').slice(0, 300);

        // "verifying" = the user already submitted a UTR / TXID.
        if (dep.status === 'verifying' && dep.ref_value) {
            if (isUsdt && core.configStatus(getCfg()).usdt_bep20.auto) {
                const r = await verifyAndAct(dep.id, { actorId, ip });
                if (r.dep.status === 'completed') return { deposit: adminView(r.dep, null, 0), changed: r.changed };
                if (r.dep.status === 'failed') throw new PayError(409, 'Verification failed: ' + (r.dep.reject_reason || 'rejected') + '. The deposit was rejected automatically.');
                // The blockchain check itself is unavailable (explorer/node error, bad key, unsupported plan): the admin may confirm on BscScan and force it.
                if (r.verdict === 'error' && body.force === true) {
                    const s2 = await settleCompleted(dep.id, { actorId, receivedAmount: null, note: ('Approved by admin without on-chain check (checker unavailable). ' + note).trim(), ip });
                    return { deposit: adminView(s2.dep, null, 0), changed: s2.changed };
                }
                throw new PayError(409, 'Cannot approve yet: ' + (r.detail || r.verdict || 'verification is not complete') + '.' + (r.verdict === 'error' ? ' The blockchain checker is not working. If you verified the payment on BscScan yourself, use FORCE APPROVE.' : ''));
            }
        }

        // Manual approval (UPI UTR, USDT TXID without an explorer key, or a deposit the user has not submitted a reference for yet).
        let received = null;
        if (dep.method === 'upi' && body.receivedAmount !== undefined && body.receivedAmount !== '') {
            const p = core.parseInr(body.receivedAmount);
            if (p === null || p !== Math.round(Number(dep.pay_amount || dep.amount) * 100)) throw new PayError(400, 'Received amount does not match the exact pay amount (' + inr(dep.pay_amount || dep.amount) + '). Reject this deposit and ask the user to pay the exact amount.');
            received = Number(dep.amount).toFixed(6);
        }
        // A reference typed by the admin (needed when the user never submitted one). It is validated and must be unique,
        // so the same UTR / TXID can never be used to credit two deposits.
        let refValue = null;
        const typed = body.reference === undefined || body.reference === null ? '' : String(body.reference).trim();
        if (!dep.ref_value && typed) {
            refValue = isUsdt ? core.normalizeTxid(typed) : core.normalizeUtr(typed);
            if (!refValue) throw new PayError(400, isUsdt ? 'Enter a valid transaction hash (0x followed by 64 characters), or leave it empty.' : 'Enter a valid UTR (12 to 22 letters or digits), or leave it empty.');
        }
        try {
            const s = await settleCompleted(dep.id, { actorId, receivedAmount: received, note, ip, refValue, allowNoRef: true });
            return { deposit: adminView(s.dep, null, 0), changed: s.changed };
        } catch (e) {
            if (e && e.code === 'DUPLICATE_REF') {
                await repo.insertAudit({ actor_id: actorId, action: 'duplicate_reference_blocked', deposit_id: dep.id, details: { method: dep.method, ref: refValue }, ip: ip || null }).catch(() => {});
                throw new PayError(409, 'This ' + (isUsdt ? 'transaction hash' : 'UTR') + ' has already been used for another deposit. It cannot be used again.');
            }
            throw e;
        }
    }
    async function adminReject(actorId, id, body, ip) {
        const reason = String((body && body.reason) || '').trim();
        if (reason.length < 3 || reason.length > 300) throw new PayError(400, 'Please enter a rejection reason (3 to 300 characters).');
        const dep = await repo.getDeposit(id);
        if (!dep) throw new PayError(404, 'Deposit not found.');
        if (dep.status === 'completed') throw new PayError(409, 'An approved deposit cannot be rejected.');
        if (dep.status === 'failed') throw new PayError(409, 'This deposit was already rejected.');
        const s = await settleRejected(dep.id, { actorId, reason, note: String((body && body.note) || '').slice(0, 300), ip });
        return { deposit: adminView(s.dep, null, 0), changed: s.changed };
    }
    async function adminReverify(actorId, id, ip) {
        const dep = await repo.getDeposit(id);
        if (!dep) throw new PayError(404, 'Deposit not found.');
        if (dep.method !== 'usdt_bep20' || dep.status !== 'verifying') throw new PayError(409, 'Only USDT deposits under verification can be re-checked.');
        await repo.insertAudit({ actor_id: actorId, action: 'deposit_reverify', deposit_id: dep.id, details: {}, ip: ip || null });
        const r = await verifyAndAct(dep.id, { actorId: null });
        return { verdict: r.verdict, detail: r.detail || '', deposit: adminView(r.dep, null, 0) };
    }
    // Gateway webhook (gateway-agnostic). Authenticated ONLY by the HMAC signature; the amount must equal the exact pay amount.
    async function handleUpiWebhook(rawBody, sigHeader, ip) {
        const cfg = getCfg();
        const res = (status, body) => ({ status, body });
        if (!cfg.webhookSecret) return res(503, { ok: false, error: 'Webhook is not configured.' });
        if (!core.verifyWebhookSignature(cfg.webhookSecret, rawBody, sigHeader)) {
            await repo.insertAudit({ actor_id: 0, action: 'webhook_bad_signature', deposit_id: null, details: {}, ip: ip || null }).catch(() => {});
            return res(401, { ok: false, error: 'Invalid signature.' });
        }
        let p; try { p = JSON.parse(rawBody.toString('utf8')); } catch (e) { return res(400, { ok: false, error: 'Invalid JSON.' }); }
        if (!p || !(p.event === 'payment.success' || String(p.status || '').toUpperCase() === 'SUCCESS')) return res(200, { ok: true, ignored: true });
        const ref = String(p.reference || '').toUpperCase();
        const payId = String(p.utr || p.payment_id || '').trim();
        const paise = core.parseInr(p.amount);
        if (!/^DEP-[0-9A-F]{10}$/.test(ref) || !/^[A-Za-z0-9_-]{6,64}$/.test(payId) || !paise) return res(400, { ok: false, error: 'Invalid payload.' });
        const dep = await repo.getDepositByReference(ref);
        if (!dep || dep.method !== 'upi') return res(404, { ok: false, error: 'Unknown reference.' });
        if (dep.status === 'completed') return res(200, { ok: true, duplicate: true });
        const expected = Math.round(Number(dep.pay_amount || dep.amount) * 100);
        if (paise !== expected) {
            await repo.insertAudit({ actor_id: 0, action: 'webhook_amount_mismatch', deposit_id: dep.id, details: { got: core.paiseToStr(paise), expected: core.paiseToStr(expected) }, ip: ip || null }).catch(() => {});
            return res(422, { ok: false, error: 'Amount mismatch.' });
        }
        if (!OPEN.includes(dep.status)) {
            await repo.insertAudit({ actor_id: 0, action: 'webhook_for_closed_deposit', deposit_id: dep.id, details: { status: dep.status, paymentId: payId }, ip: ip || null }).catch(() => {});
            return res(202, { ok: true, flagged: true });          // genuine payment for a closed deposit: needs a human, never auto-credited
        }
        try {
            const r = await settleCompleted(dep.id, { actorId: null, refValue: payId, receivedAmount: (paise / 100).toFixed(6), note: 'Confirmed by payment gateway webhook', ip });
            return res(200, { ok: true, credited: r.changed });
        } catch (e) {
            if (e && e.code === 'DUPLICATE_REF') { await repo.insertAudit({ actor_id: 0, action: 'webhook_duplicate_payment_id', deposit_id: dep.id, details: { paymentId: payId }, ip: ip || null }).catch(() => {}); return res(409, { ok: false, error: 'Payment id already used.' }); }
            throw e;
        }
    }
    async function adminSummary() {
        const s = await repo.summary(); const c = { pending: 0, verifying: 0, approved: 0, rejected: 0 };
        s.counts.forEach((r) => { const k = { pending: 'pending', verifying: 'verifying', completed: 'approved', failed: 'rejected' }[r.status]; if (k) c[k] = Number(r.c); });
        return { counts: c, credited24h: Number(s.credited24h), credited24hCount: s.credited24hCount };
    }
    async function logUnauthorized(actorId, path, ip) {
        try { await repo.insertAudit({ actor_id: actorId || 0, action: 'unauthorized_attempt', deposit_id: null, details: { path: String(path).slice(0, 200) }, ip: ip || null }); } catch (e) { /* best effort */ }
    }
    function configWarnings() {
        const st = core.configStatus(getCfg());
        return { upi: st.upi, usdt_bep20: st.usdt_bep20, warnings: st.warnings, gateway: core.configStatus(getCfg()).webhook.ready ? 'webhook receiver enabled (needs a gateway that sends our reference)' : 'manual verification (no UPI gateway configured)' };
    }

    // ---------- background job: re-check BEP20 deposits that are waiting, expire stale unpaid ones ----------
    async function tick() {
        let checked = 0;
        const rows = core.configStatus(getCfg()).usdt_bep20.auto ? await repo.listVerifyingBep20(25, MAX_AUTO_ATTEMPTS) : [];
        for (const d of rows) { try { await verifyAndAct(d.id, {}); checked++; } catch (e) { log('worker_error', { id: String(d.id) }); } }
        const stale = await repo.expireStale(Math.floor(getCfg().graceMs / 1000));
        return { checked, expired: stale };
    }

    return { createDeposit, submitReference, addProof, listUser, getUserDeposit, recheck, verifyAndAct, settleCompleted, settleRejected,
        adminList, adminDetail, adminProof, adminApprove, adminReject, adminReverify, adminSummary, handleUpiWebhook, logUnauthorized, configWarnings, tick, publicConfig: () => core.publicConfig(getCfg()) };
}

module.exports = { createPaymentsService, OPEN };
