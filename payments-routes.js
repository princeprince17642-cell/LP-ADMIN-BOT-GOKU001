'use strict';
const express = require('express');
const core = require('./payments-core');

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

function registerPaymentRoutes(app, o) {
    const { service, requireTelegramAuth, isAdminId, isReady, log } = o;
    const maxBody = o.maxProofBytes || 3 * 1024 * 1024;

    // tiny in-memory limiter: max N calls per user per minute per bucket
    const hits = new Map();
    const limited = (bucket, uid, max) => {
        const key = bucket + ':' + uid, now = Date.now();
        const recent = (hits.get(key) || []).filter((t) => now - t < 60000);
        if (recent.length >= max) { hits.set(key, recent); return true; }
        recent.push(now); hits.set(key, recent); return false;
    };
    const limit = (bucket, max) => (req, res, next) =>
        limited(bucket, req.tgUser.id, max) ? res.status(429).json({ ok: false, error: 'Too many attempts. Please wait a minute and try again.' }) : next();

    const ready = (req, res, next) => (isReady() ? next() : res.status(503).json({ ok: false, error: 'Payments are temporarily unavailable.' }));

    // never leak internals: PayError messages are written for users, everything else is generic
    const wrap = (fn) => async (req, res) => {
        try { await fn(req, res); }
        catch (e) {
            if (e && e.isPayError) return res.status(e.status).json({ ok: false, error: e.message });
            log('payments_error', { path: req.path, message: e && e.message });
            res.status(500).json({ ok: false, error: 'Something went wrong. Please try again.' });
        }
    };
    const depId = (req) => {
        const n = Number(req.params.id);
        if (!Number.isSafeInteger(n) || n <= 0) throw new core.PayError(404, 'Deposit not found.');
        return n;
    };
    const ip = (req) => String(req.ip || '').slice(0, 64);

    // Admin guard: authentication is Telegram initData (already validated) + ADMIN_TELEGRAM_ID. Failed attempts are audited.
    const adminOnly = async (req, res, next) => {
        if (isAdminId(req.tgUser.id)) return next();
        await service.logUnauthorized(req.tgUser.id, req.originalUrl, ip(req));
        res.status(403).json({ ok: false, error: 'Forbidden' });
    };

    // ----- user -----
    app.get('/api/payments/config', requireTelegramAuth, (req, res) => res.json({ ok: true, config: service.publicConfig() }));

    app.post('/api/payments/deposits', requireTelegramAuth, ready, limit('create', 6), wrap(async (req, res) => {
        res.json({ ok: true, deposit: await service.createDeposit(req.tgUser, req.body || {}) });
    }));
    app.get('/api/payments/deposits', requireTelegramAuth, ready, wrap(async (req, res) => {
        res.json({ ok: true, deposits: await service.listUser(req.tgUser) });
    }));
    app.get('/api/payments/deposits/:id', requireTelegramAuth, ready, wrap(async (req, res) => {
        res.json({ ok: true, deposit: await service.getUserDeposit(req.tgUser, depId(req)) });
    }));
    app.post('/api/payments/deposits/:id/submit', requireTelegramAuth, ready, limit('submit', 8), wrap(async (req, res) => {
        res.json({ ok: true, deposit: await service.submitReference(req.tgUser, depId(req), req.body && req.body.reference) });
    }));
    app.post('/api/payments/deposits/:id/recheck', requireTelegramAuth, ready, limit('recheck', 6), wrap(async (req, res) => {
        res.json({ ok: true, deposit: await service.recheck(req.tgUser, depId(req)) });
    }));

    // Screenshot upload: raw image bytes in the request body (no multipart parser needed). Validated by content, not by name.
    const rawParser = express.raw({ type: IMAGE_TYPES, limit: maxBody });
    app.post('/api/payments/deposits/:id/proof', requireTelegramAuth, ready, limit('proof', 6),
        (req, res, next) => rawParser(req, res, (err) => {
            if (!err) return next();
            const tooBig = err.type === 'entity.too.large';
            res.status(tooBig ? 413 : 400).json({ ok: false, error: tooBig ? 'File is too large.' : 'Invalid upload.' });
        }),
        wrap(async (req, res) => {
            if (!Buffer.isBuffer(req.body)) throw new core.PayError(415, 'Only JPG, PNG or WebP images are allowed.');
            const out = await service.addProof(req.tgUser, depId(req), req.body, req.get('Content-Type'));
            res.json({ ok: true, proofCount: out.proofCount });
        }));

    // ----- gateway webhook: no Telegram login; authenticated by HMAC signature over the raw body -----
    app.post('/api/payments/webhook/upi', ready, async (req, res) => {
        try {
            const raw = Buffer.isBuffer(req.rawBody) ? req.rawBody : null;
            if (!raw) return res.status(400).json({ ok: false, error: 'Send the body as application/json.' });
            const out = await service.handleUpiWebhook(raw, req.get('X-Signature'), ip(req));
            res.status(out.status).json(out.body);
        } catch (e) { log('webhook_error', { message: e && e.message }); res.status(500).json({ ok: false, error: 'Server error.' }); }
    });

    // ----- admin -----
    app.get('/api/admin/payments/config-status', requireTelegramAuth, adminOnly, (req, res) => res.json({ ok: true, status: service.configWarnings() }));
    app.get('/api/admin/payments/summary', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json({ ok: true, summary: await service.adminSummary() });
    }));
    app.get('/api/admin/payments', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json(Object.assign({ ok: true }, await service.adminList(req.query || {})));
    }));
    app.get('/api/admin/payments/:id', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json(Object.assign({ ok: true }, await service.adminDetail(depId(req))));
    }));
    app.get('/api/admin/payments/:id/proofs/:pid', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        const pid = Number(req.params.pid);
        if (!Number.isSafeInteger(pid) || pid <= 0) throw new core.PayError(404, 'File not found.');
        const p = await service.adminProof(depId(req), pid);
        if (!IMAGE_TYPES.includes(p.mime)) throw new core.PayError(404, 'File not found.');
        res.set({ 'Content-Type': p.mime, 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, no-store' });
        res.send(p.data);
    }));
    app.post('/api/admin/payments/:id/approve', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json(Object.assign({ ok: true }, await service.adminApprove(req.tgUser.id, depId(req), req.body || {}, ip(req))));
    }));
    app.post('/api/admin/payments/:id/reject', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json(Object.assign({ ok: true }, await service.adminReject(req.tgUser.id, depId(req), req.body || {}, ip(req))));
    }));
    app.post('/api/admin/payments/:id/reverify', requireTelegramAuth, adminOnly, ready, wrap(async (req, res) => {
        res.json(Object.assign({ ok: true }, await service.adminReverify(req.tgUser.id, depId(req), ip(req))));
    }));

    // ----- background re-check of BEP20 deposits waiting for confirmations -----
    let running = false;
    const timer = setInterval(async () => {
        if (running || !isReady()) return;
        running = true;
        try { await service.tick(); } catch (e) { log('payments_tick_error', { message: e && e.message }); }
        running = false;
    }, 30000);
    if (timer.unref) timer.unref();
    return { stop: () => clearInterval(timer) };
}

module.exports = { registerPaymentRoutes };
