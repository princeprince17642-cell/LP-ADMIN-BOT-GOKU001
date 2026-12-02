'use strict';
// Pure helpers for the payment system (no database, no Express). Everything here is unit-tested with mocks.
const crypto = require('crypto');

const SUPPORT_URL = 'https://t.me/iamgoku007';
const METHODS = ['upi', 'usdt_bep20'];
const BSC_CHAIN_ID = 56;
// keccak256("Transfer(address,address,uint256)")
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

class PayError extends Error {
    constructor(status, message) { super(message); this.status = status; this.isPayError = true; }
}

// ---------- Amounts (integers only: no floating point money) ----------
// INR -> integer paise. Accepts "500", "500.5", "500.50". Returns null if invalid.
function parseInr(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (!/^\d{1,9}(\.\d{1,2})?$/.test(s)) return null;
    const [w, f = ''] = s.split('.');
    const paise = Number(w) * 100 + Number((f + '00').slice(0, 2));
    return Number.isSafeInteger(paise) && paise > 0 ? paise : null;
}
function paiseToStr(p) {
    const n = Math.abs(Number(p));
    return (p < 0 ? '-' : '') + Math.floor(n / 100) + '.' + String(n % 100).padStart(2, '0');
}
// Rate "INR per 1 USDT", up to 4 decimals -> integer scaled by 10^4. Returns null if invalid.
function parseRate(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    if (!/^\d{1,6}(\.\d{1,4})?$/.test(s)) return null;
    const [w, f = ''] = s.split('.');
    const scaled = Number(w) * 10000 + Number((f + '0000').slice(0, 4));
    return scaled > 0 ? scaled : null;
}
// USDT amount in micro-USDT (BigInt, 6 decimals), rounded UP to the next cent, plus a 4-decimal tag (1..99 => 0.0001..0.0099)
// that makes the exact amount unique among open deposits (see PAYMENTS.md).
function usdtMicroFor(paise, rateScaled, tag) {
    const micro = (BigInt(paise) * 100000000n + BigInt(rateScaled) - 1n) / BigInt(rateScaled); // ceil(paise*1e8/rate)
    const cent = 10000n;
    const rounded = ((micro + cent - 1n) / cent) * cent;
    return rounded + BigInt(tag) * 100n;
}
function microToStr(micro) {                       // 6-dp string, e.g. "12.340700"
    const m = BigInt(micro);
    const w = m / 1000000n, f = m % 1000000n;
    return w.toString() + '.' + f.toString().padStart(6, '0');
}
function microToDisplay(micro) {                   // 4-dp for users, e.g. "12.3407"
    return microToStr(micro).slice(0, -2);
}
function strToMicro(s) {
    const m = /^(\d+)(?:\.(\d{1,6}))?$/.exec(String(s));
    if (!m) return null;
    return BigInt(m[1]) * 1000000n + BigInt(((m[2] || '') + '000000').slice(0, 6));
}

// ---------- Configuration (environment variables only; nothing is invented or defaulted for credentials) ----------
const UPI_ID_RE = /^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$/;
const ADDR_RE = /^0x[a-fA-F0-9]{40}$/;

function intEnv(v, dflt, min, max) {
    const n = Number(v);
    return Number.isInteger(n) && n >= min && n <= max ? n : dflt;
}

function loadConfig(env) {
    env = env || process.env;
    const s = (k) => String(env[k] || '').trim();
    const qr = s('UPI_QR_IMAGE_URL');
    const tolRaw = s('USDT_AMOUNT_TOLERANCE');
    return {
        upiId: s('UPI_ID'),
        upiPayeeName: s('UPI_PAYEE_NAME'),
        upiQrUrl: /^https:\/\/\S+$/i.test(qr) ? qr : '',
        upiQrInvalid: !!qr && !/^https:\/\/\S+$/i.test(qr),
        wallet: s('USDT_BEP20_WALLET_ADDRESS'),
        tokenContract: s('USDT_BEP20_TOKEN_CONTRACT'),
        explorerKey: s('BLOCKCHAIN_EXPLORER_API_KEY'),
        explorerUrl: s('BLOCKCHAIN_EXPLORER_API_URL') || 'https://api.etherscan.io/v2/api',
        chainId: BSC_CHAIN_ID,
        rateScaled: parseRate(s('USDT_INR_RATE')),
        decimals: intEnv(s('USDT_BEP20_DECIMALS'), 18, 6, 18),
        minConfirmations: intEnv(s('BEP20_MIN_CONFIRMATIONS'), 15, 1, 500),
        toleranceMicro: strToMicro(tolRaw || '0') === null ? 0n : strToMicro(tolRaw || '0'),
        minInr: intEnv(s('DEPOSIT_MIN_INR'), 10, 1, 10000000),
        maxInr: intEnv(s('DEPOSIT_MAX_INR'), 100000, 1, 10000000),
        proofMaxBytes: intEnv(s('PAYMENT_PROOF_MAX_BYTES'), 3 * 1024 * 1024, 10240, 5 * 1024 * 1024),
        maxPendingPerUser: 5
    };
}

// Which methods can be used right now, and which environment variables (names only) are missing/invalid.
function configStatus(cfg) {
    const upiMissing = [];
    if (!cfg.upiId) upiMissing.push('UPI_ID'); else if (!UPI_ID_RE.test(cfg.upiId)) upiMissing.push('UPI_ID (invalid format)');
    const usdtMissing = [];
    if (!cfg.wallet) usdtMissing.push('USDT_BEP20_WALLET_ADDRESS'); else if (!ADDR_RE.test(cfg.wallet)) usdtMissing.push('USDT_BEP20_WALLET_ADDRESS (invalid)');
    if (!cfg.tokenContract) usdtMissing.push('USDT_BEP20_TOKEN_CONTRACT'); else if (!ADDR_RE.test(cfg.tokenContract)) usdtMissing.push('USDT_BEP20_TOKEN_CONTRACT (invalid)');
    if (!cfg.explorerKey) usdtMissing.push('BLOCKCHAIN_EXPLORER_API_KEY');
    if (!cfg.rateScaled) usdtMissing.push('USDT_INR_RATE');
    const warnings = [];
    if (!cfg.upiQrUrl) warnings.push(cfg.upiQrInvalid ? 'UPI_QR_IMAGE_URL must be an https:// URL. Users will see the UPI ID without a QR code.' : 'UPI_QR_IMAGE_URL is not set. Users will see the UPI ID without a QR code.');
    if (cfg.minInr > cfg.maxInr) warnings.push('DEPOSIT_MIN_INR is larger than DEPOSIT_MAX_INR.');
    return {
        upi: { ready: upiMissing.length === 0, missing: upiMissing },
        usdt_bep20: { ready: usdtMissing.length === 0, missing: usdtMissing },
        warnings
    };
}

// Safe for users: never contains the explorer key or any secret.
function publicConfig(cfg) {
    const st = configStatus(cfg);
    return {
        supportUrl: SUPPORT_URL,
        minInr: cfg.minInr, maxInr: cfg.maxInr,
        methods: {
            upi: st.upi.ready ? { enabled: true, upiId: cfg.upiId, payeeName: cfg.upiPayeeName, qrUrl: cfg.upiQrUrl } : { enabled: false },
            usdt_bep20: st.usdt_bep20.ready ? {
                enabled: true, wallet: cfg.wallet, tokenContract: cfg.tokenContract,
                network: 'BNB Smart Chain (BEP20)', rate: String(cfg.rateScaled / 10000),
                minConfirmations: cfg.minConfirmations
            } : { enabled: false }
        }
    };
}

// ---------- References ----------
function normalizeUtr(v) {
    const s = String(v === undefined || v === null ? '' : v).trim().toUpperCase().replace(/[\s-]+/g, '');
    return /^[A-Z0-9]{12,22}$/.test(s) ? s : null;
}
function normalizeTxid(v) {
    const s = String(v === undefined || v === null ? '' : v).trim();
    return /^0x[a-fA-F0-9]{64}$/.test(s) ? s.toLowerCase() : null;
}
function newDepositReference() {
    return 'DEP-' + crypto.randomBytes(5).toString('hex').toUpperCase();
}
function upiLink(cfg, amountPaise, reference) {
    const q = [`pa=${encodeURIComponent(cfg.upiId)}`];
    if (cfg.upiPayeeName) q.push(`pn=${encodeURIComponent(cfg.upiPayeeName)}`);
    q.push(`am=${paiseToStr(amountPaise)}`, 'cu=INR', `tn=${encodeURIComponent(reference)}`);
    return 'upi://pay?' + q.join('&');
}

// ---------- Uploads ----------
function sniffImage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
    if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
    if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}
// Returns { ok, mime } or { ok:false, error }. The stored/served type is always the one detected from the bytes.
function validateProof(buf, declaredMime, maxBytes) {
    if (!Buffer.isBuffer(buf) || buf.length === 0) return { ok: false, error: 'No file received.' };
    if (buf.length > maxBytes) return { ok: false, error: 'File is too large (max ' + Math.floor(maxBytes / 1024 / 1024 * 10) / 10 + ' MB).' };
    const mime = sniffImage(buf);
    if (!mime) return { ok: false, error: 'Only JPG, PNG or WebP images are allowed.' };
    if (String(declaredMime || '').split(';')[0].trim().toLowerCase() !== mime) return { ok: false, error: 'File type does not match its content.' };
    const head = buf.toString('latin1').toLowerCase();
    if (/<script|<\?php|<html|javascript:/.test(head)) return { ok: false, error: 'This file was rejected for security reasons.' };
    return { ok: true, mime };
}

// ---------- User-facing status ----------
// Stored statuses stay compatible with the existing app: pending / verifying / completed / failed.
function userStatus(dep, cfg) {
    const av = dep.auto_verification || {};
    const amt = '\u20B9' + paiseToStr(Math.round(Number(dep.amount) * 100));
    if (dep.status === 'completed') return { code: 'approved', label: 'Successful', message: amt + ' has been added to your wallet.' };
    if (dep.status === 'failed') {
        return { code: 'rejected', label: 'Rejected', message: (dep.reject_reason ? 'Reason: ' + dep.reject_reason + '. ' : '') + 'If you already paid, tap CONTACT SUPPORT and share your deposit ID. Otherwise start a new deposit.' };
    }
    if (dep.status === 'verifying') {
        if (dep.method === 'usdt_bep20') {
            if (av.verdict === 'pending_confirmations') return { code: 'verifying', label: 'Under Verification', message: 'Waiting for network confirmations (' + (av.confirmations || 0) + '/' + (cfg ? cfg.minConfirmations : 15) + '). This updates automatically; no action needed.' };
            if (av.verdict === 'not_found') return { code: 'verifying', label: 'Under Verification', message: 'We cannot see this transaction on BNB Smart Chain yet. We will keep checking. If it stays like this, confirm the hash and network.' };
            return { code: 'verifying', label: 'Under Verification', message: 'We are checking your payment on the blockchain. No action needed.' };
        }
        return { code: 'verifying', label: 'Under Verification', message: 'Your UTR was submitted. An admin will verify it against the bank record. You will get a Telegram message.' };
    }
    if (dep.method === 'usdt_bep20') return { code: 'pending', label: 'Pending', message: 'Send exactly ' + microToDisplay(strToMicro(dep.expected_usdt)) + ' USDT (BEP20) to the address shown, then submit the transaction hash.' };
    return { code: 'pending', label: 'Pending', message: 'Pay exactly ' + amt + ' by UPI using the reference shown, then submit your UTR (12 digit transaction ID).' };
}

// ---------- BEP20 verification (BscScan / Etherscan API V2, chainid=56) ----------
// Returns { verdict, ... } where verdict is one of:
//   ok | overpaid | underpaid | pending_confirmations | not_found | failed_tx | wrong_token | wrong_wallet | no_transfer | too_old | error
async function verifyBep20(opts) {
    const { cfg, txid, expectedMicro, depositCreatedAtSec } = opts;
    const fetchFn = opts.fetchFn || fetch;
    const result = (verdict, extra) => Object.assign({ verdict, confirmations: 0, receivedMicro: null }, extra || {});

    async function call(params) {
        const url = new URL(cfg.explorerUrl);
        Object.entries(Object.assign({ chainid: String(cfg.chainId), apikey: cfg.explorerKey }, params)).forEach(([k, v]) => url.searchParams.set(k, v));
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 10000);
        try {
            const r = await fetchFn(url.toString(), { signal: ctrl.signal });
            if (!r.ok) throw new Error('http ' + r.status);
            return await r.json();
        } finally { clearTimeout(timer); }
    }
    const isApiError = (j) => !j || (j.status === '0' && typeof j.result === 'string') || (j.error && !j.result);

    try {
        const rec = await call({ module: 'proxy', action: 'eth_getTransactionReceipt', txhash: txid });
        if (isApiError(rec)) return result('error', { detail: 'Block explorer returned an error.' });
        const r = rec.result;
        if (!r) return result('not_found', { detail: 'Transaction not found on BNB Smart Chain.' });
        if (typeof r !== 'object') return result('error', { detail: 'Unexpected explorer response.' });
        if (String(r.status).toLowerCase() !== '0x1') return result('failed_tx', { detail: 'The transaction failed on-chain.' });

        const token = cfg.tokenContract.toLowerCase();
        const wallet = cfg.wallet.toLowerCase();
        let toWallet = 0n, otherTokenToWallet = false, tokenToOthers = false, from = '';
        for (const log of (Array.isArray(r.logs) ? r.logs : [])) {
            if (!log || log.removed === true || !Array.isArray(log.topics) || log.topics.length !== 3) continue;
            if (String(log.topics[0]).toLowerCase() !== TRANSFER_TOPIC) continue;
            const to = '0x' + String(log.topics[2]).slice(-40).toLowerCase();
            const logToken = String(log.address || '').toLowerCase();
            if (logToken === token) {
                if (to === wallet) {
                    toWallet += BigInt(/^0x[0-9a-fA-F]*$/.test(log.data || '') && log.data.length > 2 ? log.data : '0x0');
                    from = '0x' + String(log.topics[1]).slice(-40).toLowerCase();
                } else tokenToOthers = true;
            } else if (to === wallet) otherTokenToWallet = true;
        }
        if (toWallet === 0n) {
            if (otherTokenToWallet) return result('wrong_token', { detail: 'Payment was made in a different token, not the official USDT contract.' });
            if (tokenToOthers) return result('wrong_wallet', { detail: 'USDT was sent to a different wallet address.' });
            return result('no_transfer', { detail: 'No USDT (BEP20) transfer to our wallet was found in this transaction.' });
        }

        const scale = 10n ** BigInt(cfg.decimals - 6);
        const receivedMicro = toWallet / scale;
        const base = { receivedMicro: receivedMicro.toString(), from };

        const blk = await call({ module: 'proxy', action: 'eth_blockNumber' });
        if (isApiError(blk) || !/^0x[0-9a-fA-F]+$/.test(String(blk.result))) return result('error', Object.assign({ detail: 'Could not read the latest block.' }, base));
        const txBlock = BigInt(r.blockNumber);
        const confirmations = Number(BigInt(blk.result) - txBlock + 1n);
        const out = (verdict, detail) => Object.assign(result(verdict, { detail, confirmations }), base);

        const exp = BigInt(expectedMicro);
        const tol = BigInt(cfg.toleranceMicro || 0n);
        if (receivedMicro < exp - tol) return out('underpaid', 'Received ' + microToStr(receivedMicro) + ' USDT but expected ' + microToStr(exp) + ' USDT.');

        if (depositCreatedAtSec) {
            const b = await call({ module: 'proxy', action: 'eth_getBlockByNumber', tag: '0x' + txBlock.toString(16), boolean: 'false' });
            if (isApiError(b) || !b.result || !/^0x[0-9a-fA-F]+$/.test(String(b.result.timestamp))) return out('error', 'Could not read the block time.');
            if (Number(BigInt(b.result.timestamp)) < depositCreatedAtSec - 120) return out('too_old', 'This transaction was made before the deposit was created.');
        }
        if (receivedMicro > exp + tol) return out('overpaid', 'Received ' + microToStr(receivedMicro) + ' USDT but expected ' + microToStr(exp) + ' USDT.');
        if (confirmations < cfg.minConfirmations) return out('pending_confirmations', 'Waiting for confirmations.');
        return out('ok', 'Verified on-chain.');
    } catch (e) {
        return result('error', { detail: 'Could not reach the block explorer.' });   // never include URLs/keys
    }
}

// Verdicts that are final and safe to reject automatically; everything else is retried or left for an admin.
const AUTO_REJECT = {
    failed_tx: 'The blockchain transaction failed',
    wrong_token: 'Payment was not made in the official USDT (BEP20) token',
    wrong_wallet: 'Payment was sent to a different wallet address',
    no_transfer: 'No USDT (BEP20) transfer to our wallet was found in this transaction',
    underpaid: 'The amount received was less than the exact amount required',
    overpaid: 'The amount received was more than the exact amount required (contact support if you overpaid)',
    too_old: 'This transaction was made before the deposit was created'
};

module.exports = {
    SUPPORT_URL, METHODS, BSC_CHAIN_ID, TRANSFER_TOPIC, PayError, AUTO_REJECT,
    parseInr, paiseToStr, parseRate, usdtMicroFor, microToStr, microToDisplay, strToMicro,
    loadConfig, configStatus, publicConfig,
    normalizeUtr, normalizeTxid, newDepositReference, upiLink,
    sniffImage, validateProof, userStatus, verifyBep20
};
