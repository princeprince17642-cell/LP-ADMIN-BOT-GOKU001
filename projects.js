'use strict';
// "Landing Page + Tracking Generator": routes, visitor filtering, attribution and Meta CAPI.
//
// Strict rules implemented here:
//  * Subscribe is sent ONLY for a Join Request that arrives through a unique invite link created by
//    OUR landing page. Any other join request (external/manual link, search...) is never sent to Meta.
//  * One bot = one project. Each project uses its OWN bot token, Pixel and channel (entered by the owner).
//  * Tokens are AES-256-GCM encrypted at rest and are never logged or returned to the browser.
//  * A user can only read/change their own projects.

const path = require('path');
const secure = require('./secure');
const integ = require('./integrations');
const { renderProjectPage, TEMPLATE_KEYS, BG_KEYS } = require('./landing-page');
const { initProjectSchema } = require('./project-schema');
const adminUsers = require('./admin-users');
const adminCenter = require('./admin-center');
const earn = require('./earn');
const arange = require('./analytics-range');
const maintenance = require('./maintenance');
const crypto = require('crypto');

const { UserError, ATTR_KEYS } = integ;
const { sha256 } = secure;

// ---------------- Settings ----------------
const LINK_TTL_MIN = 30;           // invite links expire after 30 minutes
// A JOIN NOW click only counts as "clicked but left" after this many minutes with no Join Request (link lifetime + 30 min grace
// for a slow Telegram webhook). Clicks younger than this are "still pending", never "left". Override: JOIN_ATTRIBUTION_WINDOW_MIN.
const LEFT_WINDOW_MIN = Math.max(LINK_TTL_MIN + 1, Math.min(1440, parseInt(process.env.JOIN_ATTRIBUTION_WINDOW_MIN, 10) || (LINK_TTL_MIN + 30)));
const MULTI_PAGE_PER_CHANNEL = process.env.ALLOW_MULTI_PAGE_PER_CHANNEL !== '0';
// Webhook secret for a bot that serves several pages: derived from the bot token, so it survives deleting any one page.
const sharedSecret = (botToken) => crypto.createHmac('sha256', botToken).update('gdx-shared-webhook').digest('hex');
const LOGO_MAX_BYTES = 1024 * 1024;   // uploaded channel logo: 1 MB, PNG / JPEG / WebP only
const MAX_PROJECTS_PER_USER = 20;
const LANDING_PAGE_PRICE = 1499;   // INR, fixed. Charged from the wallet inside the same database transaction that creates the page.
const MIN_VISIT_AGE_MS = 1000;     // a real person needs at least ~1s on the page
const LIMIT_LINKS_PER_IP = 20;     // invite links per IP per 10 minutes
const LIMIT_VISITS_PER_IP = 150;   // page views per IP per 10 minutes
const RATE_WINDOW_MIN = 10;
// Meta CAPI retry policy: the Join Request is already saved; delivery is retried with growing delays.
const RETRY_DELAYS_MIN = [1, 5, 15, 60, 360, 720, 1440];   // wait before attempt #2, #3, ...
const MAX_CAPI_ATTEMPTS = 8;
const MAX_EVENT_AGE_SEC = 6 * 24 * 3600;                   // Meta rejects events older than 7 days
const RETRY_POLL_MS = 60 * 1000;
const ANALYTICS_TZ = /^[A-Za-z0-9_\/+-]{1,40}$/.test(process.env.ANALYTICS_TIMEZONE || '') ? process.env.ANALYTICS_TIMEZONE : 'Asia/Kolkata';   // "Today" = the Indian calendar day

const RE = {
    publicId: /^[a-f0-9]{16}$/,
    sid: /^[A-Za-z0-9_-]{16,64}$/,
    fbclid: /^[A-Za-z0-9_-]{10,300}$/,
    fbc: /^fb\.[0-2]\.\d{10,13}\.[A-Za-z0-9_-]{10,300}$/,
    fbp: /^fb\.[0-2]\.\d{10,13}\.\d{5,25}$/,
    numId: /^\d{5,25}$/,
    pixelId: /^\d{8,20}$/,
    capiToken: /^[A-Za-z0-9_-]{20,600}$/,
    botToken: /^\d{6,12}:[A-Za-z0-9_-]{30,50}$/,
    channelId: /^-100\d{6,14}$/,
    testCode: /^[A-Za-z0-9_-]{3,40}$/,
    hex: /^#[0-9a-fA-F]{6}$/
};

const BOT_UA = /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|meta-externalagent|headless|phantomjs|selenium|puppeteer|playwright|lighthouse|pagespeed|python-requests|python-urllib|aiohttp|httpx|curl\/|wget|libwww|java\/|okhttp\/\d|go-http-client|node-fetch|axios|undici|scrapy|httpclient|postman|insomnia|telegrambot|whatsapp|twitterbot|linkedinbot|discordbot|preview/i;

// ---------------- Small helpers ----------------

function clean(v, max) {
    return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max || 200);
}
function logJson(evt, data) {
    console.log(JSON.stringify(Object.assign({ evt, t: new Date().toISOString() }, data || {})));
}
function scrubError(e) {
    return String((e && e.message) || e || '').replace(/\d{6,12}:[A-Za-z0-9_-]{30,50}/g, '[bot-token]').slice(0, 300);
}
function isBotUa(ua) {
    return !ua || BOT_UA.test(ua);
}
function clientIp(req) {
    const real = clean(req.headers['x-real-ip'], 64);
    if (real) return real;
    const xff = clean(String(req.headers['x-forwarded-for'] || '').split(',')[0], 64);
    return xff || clean(req.socket && req.socket.remoteAddress, 64);
}
function httpUrl(v) {
    const s = clean(v, 1000);
    return /^https?:\/\/\S+$/i.test(s) ? s : '';
}

// Attribution that travels from the first visit -> Join click -> invite link -> Join Request.
function normalizeAttribution(b) {
    b = b || {};
    const out = { sid: clean(b.sid, 64), fbclid: '', fbc: '', fbp: '', sourceUrl: httpUrl(b.url), referrer: httpUrl(b.ref) };
    const fbc = clean(b.fbc, 400);
    const fbclid = clean(b.fbclid, 300);
    const fbp = clean(b.fbp, 100);
    if (RE.fbc.test(fbc)) out.fbc = fbc;
    if (RE.fbp.test(fbp)) out.fbp = fbp;
    if (RE.fbclid.test(fbclid)) out.fbclid = fbclid;
    if (!out.fbclid && out.fbc) out.fbclid = out.fbc.split('.').slice(3).join('.');
    if (!out.fbc && out.fbclid) out.fbc = 'fb.1.' + Date.now() + '.' + out.fbclid;
    ['campaign_id', 'adset_id', 'ad_id'].forEach(k => {
        const v = clean(b[k], 40);
        out[k] = RE.numId.test(v) ? v : '';
    });
    ['campaign_name', 'adset_name', 'ad_name'].forEach(k => {
        const v = clean(b[k], 200);
        out[k] = /^\{\{.*\}\}$/.test(v) ? '' : v;      // ignore an unresolved Meta placeholder
    });
    ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'].forEach(k => { out[k] = noMacro(clean(b[k], 200)); });
    ['campaign_name', 'adset_name', 'ad_name'].forEach(k => { out[k] = noMacro(out[k]); });
    out.sourceType = classifySource(out);
    return out;
}

// An unresolved Meta macro such as {{campaign.id}} means the link was NOT opened from a real ad: never store it.
function isAdTraffic(at) { return !!(at && (at.fbclid || at.fbc || at.campaign_id || at.adset_id || at.ad_id)); }
function noMacro(v) { return /\{\{|\}\}|%7B%7B|%7D%7D/i.test(v) ? '' : v; }

// How the visitor arrived. Never invented: 'direct' only when nothing says otherwise.
function classifySource(a) {
    if (a.fbclid || a.fbc || a.campaign_id || a.adset_id || a.ad_id) return 'meta_ad';
    if (a.utm_source || a.utm_medium || a.utm_campaign) return 'utm_campaign';
    if (a.referrer) {
        let host = '';
        try { host = new URL(a.referrer).hostname.toLowerCase(); } catch (e) { /* ignore */ }
        if (/(^|\.)(google|bing|yahoo|duckduckgo|yandex|baidu)\./.test(host)) return 'organic';
        return host ? 'referral' : 'direct';
    }
    return 'direct';
}

function snapshotAttribution(v) {
    const s = { fbclid: v.fbclid || '', fbc: v.fbc || '', fbp: v.fbp || '', source_url: v.source_url || '', source_type: v.source_type || '' };
    ATTR_KEYS.forEach(k => { s[k] = v[k] || ''; });
    return s;
}

// ---------------- Tracking URL ----------------
// Default ad parameters. Values like {{campaign.id}} are Meta dynamic macros: Meta replaces them per ad,
// so they must stay un-encoded. fbclid is appended by Meta automatically (only included if explicitly supplied).
const TRACK_DEFAULTS = [
    ['campaign_id', '{{campaign.id}}'], ['campaign_name', '{{campaign.name}}'],
    ['adset_id', '{{adset.id}}'], ['adset_name', '{{adset.name}}'],
    ['ad_id', '{{ad.id}}'], ['ad_name', '{{ad.name}}'],
    ['utm_source', '{{site_source_name}}'], ['utm_medium', '{{placement}}'], ['utm_campaign', '{{campaign.name}}'],
    ['utm_content', '{{ad.name}}'], ['utm_term', '{{adset.name}}']
];
const MACRO = /^\{\{[a-z_.]{3,30}\}\}$/;
const PARAM_KEY = /^[A-Za-z0-9_.-]{1,40}$/;

// Builds "<page url>?landing_page_id=..&campaign_id=..". No duplicate keys, existing/custom params are kept,
// caller values (extra) override the defaults.
function buildTrackingUrl(baseUrl, landingPageId, extra) {
    const u = new URL(baseUrl);
    const params = new Map();
    u.searchParams.forEach((v, k) => { if (!params.has(k)) params.set(k, v); });
    params.set('landing_page_id', landingPageId);
    TRACK_DEFAULTS.forEach(([k, v]) => { if (!params.has(k)) params.set(k, v); });
    Object.keys(extra || {}).forEach(k => {
        if (!PARAM_KEY.test(k) || k === 'landing_page_id') return;
        const v = clean(Array.isArray(extra[k]) ? extra[k][0] : extra[k], 200);
        if (v) params.set(k, v);
    });
    const qs = [...params.entries()].map(([k, v]) => encodeURIComponent(k) + '=' + (MACRO.test(v) ? v : encodeURIComponent(v))).join('&');
    return u.origin + u.pathname + '?' + qs;
}

// ---------------- Input validation ----------------

function bad(field, message) { throw new UserError(message, field); }

// Real file type from the first bytes. SVG and everything else is refused on purpose (scripts inside SVG = XSS).
function sniffImage(buf) {
    if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
    if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
    return null;
}

function validateProjectInput(body, partial, findTemplate) {
    const b = body || {};
    const out = {};
    const has = (k) => b[k] !== undefined;
    const need = (k) => !partial || has(k);

    if (need('templateKey')) {
        const t = clean(b.templateKey, 40);
        if (!TEMPLATE_KEYS.includes(t) || (findTemplate && !findTemplate(t))) bad('templateKey', 'Please choose one of the available designs.');
        out.templateKey = t;
    }
    if (!partial) {
        const pixel = clean(b.pixelId, 30);
        if (!RE.pixelId.test(pixel)) bad('pixelId', 'Pixel ID must be 8 to 20 digits (copy it from Meta Events Manager).');
        out.pixelId = pixel;
        const capi = clean(b.capiToken, 700);
        if (!RE.capiToken.test(capi)) bad('capiToken', 'The CAPI access token looks incomplete. Paste the full token from Events Manager.');
        out.capiToken = capi;
        const bot = clean(b.botToken, 100);
        if (!RE.botToken.test(bot)) bad('botToken', 'The bot token looks wrong. It should look like 123456789:ABC... (copy it from @BotFather).');
        out.botToken = bot;
        const ch = clean(b.channelId, 30);
        if (!RE.channelId.test(ch)) bad('channelId', 'Channel ID must start with -100 followed by digits.');
        out.channelId = ch;
    }
    if (partial && has('botToken') && clean(b.botToken, 100)) {      // blank = keep the saved bot (changing it is re-verified + the webhook is moved)
        const v = clean(b.botToken, 100);
        if (!RE.botToken.test(v)) bad('botToken', 'The bot token looks wrong. It should look like 123456789:ABC... (copy it from @BotFather).');
        out.botToken = v;
    }
    if (partial && has('channelId') && clean(b.channelId, 30)) {
        const v = clean(b.channelId, 30);
        if (!RE.channelId.test(v)) bad('channelId', 'Channel ID must start with -100 followed by digits.');
        out.channelId = v;
    }
    if (need('channelName')) {
        const v = clean(b.channelName, 80);
        if (v.length < 2 || v.length > 60) bad('channelName', 'Channel name must be 2 to 60 characters.');
        out.channelName = v;
    }
    if (has('pageName') || !partial) {      // internal landing-page name (shown in "Your Landing Pages"); falls back to the channel name
        const v = clean(b.pageName, 80);
        if (v.length > 60) bad('pageName', 'Landing page name can be up to 60 characters.');
        out.pageName = v;
    }
    if (partial && has('pixelId')) {
        const v = clean(b.pixelId, 30);
        if (!RE.pixelId.test(v)) bad('pixelId', 'Pixel ID must be 8 to 20 digits (copy it from Meta Events Manager).');
        out.pixelId = v;
    }
    if (partial && has('capiToken') && clean(b.capiToken, 700)) {      // blank = keep the saved token
        const v = clean(b.capiToken, 700);
        if (!RE.capiToken.test(v)) bad('capiToken', 'The CAPI access token looks incomplete. Paste the full token from Events Manager.');
        out.capiToken = v;
    }
    if (need('channelUrl')) {      // optional Telegram channel link; stored as https://t.me/...
        let v = clean(b.channelUrl, 200);
        if (v) {
            if (/^@[A-Za-z0-9_]{4,32}$/.test(v)) v = 'https://t.me/' + v.slice(1);
            v = v.replace(/^http:\/\//i, 'https://').replace(/^(t|telegram)\.me\//i, 'https://$1.me/');
            if (!/^https:\/\/(t|telegram)\.me\/[A-Za-z0-9_+\/-]{3,100}$/i.test(v)) bad('channelUrl', 'Channel URL must look like https://t.me/yourchannel');
        }
        out.channelUrl = v;
    }
    if (need('headline')) {
        const v = clean(b.headline, 200);        // no longer shown on the page; optional
        if (v.length > 120) bad('headline', 'Headline can be up to 120 characters.');
        out.headline = v;
    }
    if (need('buttonText')) {
        const v = clean(b.buttonText, 60) || 'JOIN NOW';
        if (v.length < 2 || v.length > 30) bad('buttonText', 'Button text must be 2 to 30 characters.');
        out.buttonText = v;
    }
    if (has('imageUrl')) {
        const v = clean(b.imageUrl, 600);
        if (v) {
            let ok = false;
            try { ok = new URL(v).protocol === 'https:' && v.length <= 500; } catch (e) { ok = false; }
            if (!ok) bad('imageUrl', 'Image URL must be a full https:// link (max 500 characters).');
        }
        out.imageUrl = v;
    } else if (!partial) { out.imageUrl = ''; }

    if (has('testEventCode')) {
        const v = clean(b.testEventCode, 60);
        if (v && !RE.testCode.test(v)) bad('testEventCode', 'Test Event Code looks wrong. Copy it from the Test Events tab (example: TEST12345).');
        out.testEventCode = v;
    } else if (!partial) { out.testEventCode = ''; }

    if (has('description') || has('guidePoints') || has('subtitle') || !partial) {
        const content = {};
        const desc = clean(b.description, 600);
        if (desc.length > 400) bad('description', 'Description can be up to 400 characters.');
        if (desc) content.description = desc;
        const sub = clean(b.subtitle, 300);
        if (sub.length > 200) bad('subtitle', 'Subtitle can be up to 200 characters.');
        if (sub) content.subtitle = sub;
        let points = b.guidePoints;
        if (typeof points === 'string') points = points.split('\n');
        if (Array.isArray(points)) {
            points = points.map(x => clean(x, 200)).filter(Boolean);
            if (points.length > 5) bad('guidePoints', 'Use at most 5 guide points.');
            if (points.some(x => x.length > 120)) bad('guidePoints', 'Each guide point can be up to 120 characters.');
            if (points.length) content.guidePoints = points;
        }
        out.content = content;
    }

    if (has('theme') || !partial) {
        const t = b.theme || {};
        const theme = {};
        const accent = clean(t.accent, 10);
        if (accent) { if (!RE.hex.test(accent)) bad('theme', 'Accent color must look like #FFAA00.'); theme.accent = accent; }
        const bg = clean(t.bg, 20) || 'template';
        if (!BG_KEYS.includes(bg)) bad('theme', 'Unknown background style.');
        theme.bg = bg;
        out.theme = theme;
    }

    if (has('requireFbclid') || !partial) out.requireFbclid = false;      // ad-origin gate removed: a page always opens, ad params only feed attribution
    if (has('turnstileEnabled') || !partial) out.turnstileEnabled = !!b.turnstileEnabled;
    if (partial && has('status')) {
        if (!['active', 'paused'].includes(b.status)) bad('status', 'Status must be active or paused.');
        out.status = b.status;
    }
    return out;
}

// ---------------- Postgres data layer ----------------
// All SQL lives here, so the route logic above/below can be tested without a database.

const BREAKDOWN_DIMS = {
    campaign: ['campaign_id', 'campaign_name'], adset: ['adset_id', 'adset_name'], ad: ['ad_id', 'ad_name'],
    utm_source: ['utm_source'], utm_medium: ['utm_medium'], utm_campaign: ['utm_campaign'], utm_content: ['utm_content'],
    source_type: ['source_type']
};
// Safe percentage: null (shown as "-") when the denominator is zero. Never an estimate.
function mapHistory(rows) {
    return (rows || []).map(r => ({ type: r.type, at: r.occurred_at, campaignName: r.campaign_name || '', campaignId: r.campaign_id || '', utmSource: r.utm_source || '', sourceType: r.source_type || '', capiStatus: r.capi_status || undefined }));
}
function pct(num, den) { return den > 0 ? Math.round((num / den) * 10000) / 100 : null; }

const STAT_FIELDS = ['page_views', 'join_clicks', 'link_requests', 'links_issued', 'join_requests',
    'capi_success', 'capi_failed', 'blocked', 'unattributed_join_requests'];

// Pure function: turns the raw SQL rows into the analytics object. All formulas live here (unit-tested).
function shapeAnalytics(raw) {
    const n = (x) => Number(x || 0);
    const { tz, ev, jr, other, breakdownRows, recent } = raw;
    // `clk` = per-visitor click outcome (see getAnalytics). Older callers that still pass `drop` keep working.
    const clk = raw.clk || { clickers: ev.join_clicks, today_clickers: 0, joined: 0, left_n: raw.drop ? raw.drop.total : 0, pending: 0 };
    const breakdowns = {};
    Object.keys(breakdownRows).forEach(key => {
        const { a, b } = breakdownRows[key];
        const map = new Map();
        const row = (k) => { if (!map.has(k)) map.set(k, { key: k, name: '', visits: 0, clicks: 0, visitors: 0, joinRequests: 0 }); return map.get(k); };
        a.forEach(r => { const o = row(r.k); o.name = o.name || r.name; o.visits = n(r.visits); o.clicks = n(r.clicks); o.visitors = n(r.visitors); });
        b.forEach(r => { const o = row(r.k); o.name = o.name || r.name; o.joinRequests = n(r.joins); });
        breakdowns[key] = [...map.values()]
            .map(o => Object.assign(o, { unattributed: o.key === '', conversionRate: pct(o.joinRequests, o.visitors) }))
            .sort((x, y) => (y.joinRequests - x.joinRequests) || (y.visits - x.visits)).slice(0, 50);
    });
    const eligible = n(clk.joined) + n(clk.left_n);     // clickers whose outcome is final: joined, or the window ran out
    const totals = {
        pageViews: n(ev.page_views), uniqueVisitors: n(ev.unique_visitors),
        totalClicks: n(ev.join_clicks),            // every tracked JOIN NOW tap
        joinClicks: n(clk.clickers),               // people who tapped JOIN NOW (repeat taps count once)
        joinRequests: n(jr.join_requests),
        clickedButLeft: n(clk.left_n), clickedPending: n(clk.pending), eligibleClicks: eligible,
        clicksWithoutJoinRequest: n(clk.left_n) + n(clk.pending)     // kept for older clients
    };
    const today = {
        pageViews: n(ev.today_page_views), uniqueVisitors: n(ev.today_unique_visitors),
        totalClicks: n(ev.today_join_clicks), joinClicks: n(clk.today_clickers), joinRequests: n(jr.today_join_requests)
    };
    return {
        timezone: tz, since: 'Counted from the day tracking events were enabled; older traffic only exists in the 30-day counters.',
        leftWindowMinutes: LEFT_WINDOW_MIN,
        totals, today,
        confirmedMembers: null,      // Not independently verifiable: the webhook only receives join REQUESTS, not approvals.
        otherJoinRequests: n(other.n),
        rates: {
            conversionRate: pct(totals.joinRequests, totals.uniqueVisitors),
            joinRequestRate: pct(totals.joinRequests, totals.joinClicks),
            leftRate: pct(totals.clickedButLeft, eligible)
        },
        rateDefinitions: {
            conversionRate: 'Actual Telegram Join Requests / Visitors x 100',
            joinRequestRate: 'Actual Telegram Join Requests / JOIN NOW Clicks x 100',
            leftRate: 'Clicked but Left / Eligible JOIN NOW Clicks x 100 (eligible = clickers who joined, or whose ' + LEFT_WINDOW_MIN + '-minute window has ended)',
            clickedButLeft: 'People who pressed JOIN NOW but sent no Join Request within ' + LEFT_WINDOW_MIN + ' minutes. Someone whose request arrives later is never counted as left.'
        },
        funnel: [
            { key: 'visits', label: 'Landing Page Visits', value: totals.pageViews },
            { key: 'clicks', label: 'JOIN NOW Clicks', value: totals.totalClicks },
            { key: 'telegram_opened', label: 'Telegram Opened', value: null, note: 'Not measurable: the browser cannot tell whether Telegram opened.' },
            { key: 'join_requests', label: 'Actual Telegram Join Requests', value: totals.joinRequests },
            { key: 'confirmed', label: 'Confirmed Channel Members', value: null, note: 'Unavailable: not independently verifiable with join-request webhooks.' }
        ],
        capi: { sent: n(jr.capi_sent), failed: n(jr.capi_failed), pendingRetry: n(jr.capi_pending_retry), pending: n(jr.capi_pending), skipped: n(jr.capi_skipped) },
        breakdowns,
        recent: (recent || []).map(r => ({ type: r.type, at: r.occurred_at, campaignName: r.campaign_name || '', campaignId: r.campaign_id || '', utmSource: r.utm_source || '', sourceType: r.source_type || '', capiStatus: r.capi_status || undefined }))
    };
}

// Shared INSERT so the same statement runs either on the pool or inside a transaction client.
function insertProjectRow(exec, p) {
    return exec.query(
        `INSERT INTO projects (public_id, owner_telegram_id, status, template_key, theme, content, channel_name, headline,
                button_text, image_url, pixel_id, capi_token_enc, test_event_code, bot_token_enc, bot_id, bot_username,
                channel_id, channel_title, webhook_secret_hash, require_fbclid, turnstile_enabled, channel_url, page_name, auto_renew, create_key, validated_at)
             VALUES ($1,$2,'active',$3,$4::jsonb,$5::jsonb,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,NOW())
             RETURNING *`,
        [p.publicId, p.ownerId, p.templateKey, JSON.stringify(p.theme), JSON.stringify(p.content), p.channelName, p.headline,
             p.buttonText, p.imageUrl, p.pixelId, p.capiTokenEnc, p.testEventCode, p.botTokenEnc, p.botId, p.botUsername,
             p.channelId, p.channelTitle, p.webhookSecretHash, p.requireFbclid, p.turnstileEnabled, p.channelUrl || '', p.pageName || '', !!p.autoRenew, p.createKey || null]).then(r => r.rows[0] || null);
}

// Columns a PATCH may change (shared by the owner route and the admin route). Tokens are only ever written already-encrypted (capiTokenEnc).
const PATCH_COLUMNS = { templateKey: 'template_key', channelName: 'channel_name', channelUrl: 'channel_url', headline: 'headline', buttonText: 'button_text',
    imageUrl: 'image_url', testEventCode: 'test_event_code', requireFbclid: 'require_fbclid',
    turnstileEnabled: 'turnstile_enabled', status: 'status', theme: 'theme', content: 'content',
    pageName: 'page_name', pixelId: 'pixel_id', capiTokenEnc: 'capi_token_enc',
    // connection columns: only ever written by saveWithConnection() after the bot/channel were re-verified with Telegram
    botTokenEnc: 'bot_token_enc', botId: 'bot_id', botUsername: 'bot_username', channelId: 'channel_id', channelTitle: 'channel_title',
    webhookSecretHash: 'webhook_secret_hash' };

function createPgStore(getPool) {
    const earnDb = earn.createStore(getPool);      // Resell & Earn helpers that run INSIDE the purchase transaction (attribution only; no money moves here)
    const q = (text, params) => getPool().query(text, params);
    const one = async (text, params) => { const r = await q(text, params); return r.rows[0] || null; };

    return {
        async listOwned(ownerId) {
            const r = await q(
                `SELECT p.*, COALESCE((SELECT SUM(join_requests) FROM project_stats_daily s WHERE s.project_id = p.id), 0) AS total_joins
                 FROM projects p WHERE p.owner_telegram_id = $1 ORDER BY p.created_at DESC`, [ownerId]);
            return r.rows;
        },
        async pageCounts(ownerId) {
            const r = await one(`SELECT COUNT(*) AS total, COUNT(*) FILTER (WHERE status = 'active' AND maint_expires_at > NOW()) AS active FROM projects WHERE owner_telegram_id = $1`, [ownerId]);
            return { total: Number(r.total), active: Number(r.active) };
        },
        getOwned: (publicId, ownerId) => one(`SELECT * FROM projects WHERE public_id = $1 AND owner_telegram_id = $2`, [publicId, ownerId]),
        getByPublicId: (publicId) => one(`SELECT * FROM projects WHERE public_id = $1`, [publicId]),
        getById: (id) => one(`SELECT * FROM projects WHERE id = $1`, [id]),
        async addHistory(projectId, kind, detail) {
            try { await q(`INSERT INTO project_history (project_id, kind, detail) VALUES ($1, $2, $3::jsonb)`, [projectId, kind, JSON.stringify(detail || {})]); }
            catch (e) { /* history must never break the main flow */ }
        },
        // One timeline of REAL recorded events: page views, JOIN NOW clicks, Join Requests, Meta delivery, created/updated, order.
        async getHistory(projectId, limit) {
            const r = await q(
                `(SELECT CASE e.kind WHEN 'view' THEN 'page_view' ELSE 'join_click' END AS type, e.created_at AS occurred_at,
                         v.campaign_name, v.campaign_id, v.utm_source, v.source_type, NULL::text AS capi_status
                  FROM track_events e JOIN visitors v ON v.id = e.visitor_id WHERE e.project_id = $1 ORDER BY e.created_at DESC LIMIT $2)
                 UNION ALL
                 (SELECT 'join_request', j.created_at, COALESCE(j.attribution->>'campaign_name',''), COALESCE(j.attribution->>'campaign_id',''),
                         COALESCE(j.attribution->>'utm_source',''), COALESCE(j.attribution->>'source_type',''), j.status
                  FROM join_events j WHERE j.project_id = $1 ORDER BY j.created_at DESC LIMIT $2)
                 UNION ALL
                 (SELECT h.kind, h.created_at, '', '', '', '', NULL::text FROM project_history h WHERE h.project_id = $1 ORDER BY h.created_at DESC LIMIT $2)
                 ORDER BY occurred_at DESC LIMIT $2`, [projectId, limit]);
            return r.rows;
        },
        // Orders of one user (never mixes users). Landing-page orders carry their page.
        async listOrders(ownerId) {
            const r = await q(
                `SELECT o.id, o.service_name, o.amount, o.status, o.note, o.created_at, o.updated_at, p.public_id AS project_public_id, p.channel_name
                 FROM orders o LEFT JOIN projects p ON p.id = o.project_id AND p.owner_telegram_id = o.telegram_id
                 WHERE o.telegram_id = $1 ORDER BY o.created_at DESC, o.id DESC LIMIT 300`, [ownerId]);
            return r.rows;
        },
        async getOrder(orderId, ownerId) {
            return one(
                `SELECT o.id, o.service_name, o.amount, o.status, o.note, o.created_at, o.updated_at, p.public_id AS project_public_id
                 FROM orders o LEFT JOIN projects p ON p.id = o.project_id AND p.owner_telegram_id = o.telegram_id
                 WHERE o.id = $1 AND o.telegram_id = $2`, [orderId, ownerId]);
        },
        // The order is created for a REAL landing-page creation only (never back-filled for old pages). Idempotent per page.
        async insertLandingOrder(ownerId, projectId, serviceName) {
            return one(
                `INSERT INTO orders (telegram_id, service_name, amount, status, note, project_id)
                 VALUES ($1, $2, 0, 'completed', 'Landing page created', $3)
                 ON CONFLICT (project_id) WHERE project_id IS NOT NULL DO NOTHING RETURNING id`, [ownerId, serviceName, projectId]);
        },
        async recordEvent(projectId, visitorId, kind) {
            await q(`INSERT INTO track_events (project_id, visitor_id, kind) VALUES ($1, $2, $3)`, [projectId, visitorId, kind]);
        },
        async countOwned(ownerId) {
            const r = await one(`SELECT COUNT(*) AS c FROM projects WHERE owner_telegram_id = $1`, [ownerId]);
            return Number(r.c);
        },
        // Who holds this bot right now? null = free. (Used for an accurate message: your own page vs. someone else's.)
        async botHolder(botId) {
            return one(`SELECT public_id, owner_telegram_id, channel_name, page_name FROM projects WHERE bot_id = $1`, [botId]);
        },
        async botTaken(botId) { return !!(await this.botHolder(botId)); },
        async listByBot(botId) { return (await q(`SELECT * FROM projects WHERE bot_id = $1 ORDER BY id`, [botId])).rows; },
        findProjectByBotLink: (botId, channelId, hash) => one(
            `SELECT p.* FROM invite_links l JOIN projects p ON p.id = l.project_id
             WHERE p.bot_id = $1 AND p.channel_id = $2 AND l.link_hash = $3 LIMIT 1`, [botId, channelId, hash]),
        // every page of one bot keeps the same (latest verified) token
        async syncBotToken(botId, ownerId, tokenEnc) {
            await q(`UPDATE projects SET bot_token_enc = $3 WHERE bot_id = $1 AND owner_telegram_id = $2`, [botId, ownerId, tokenEnc]);
        },
        async channelHolder(ownerId, channelId) {
            return one(`SELECT public_id, bot_username, channel_name, page_name FROM projects WHERE owner_telegram_id = $1 AND channel_id = $2`, [ownerId, channelId]);
        },
        async saveLogo(projectId, mime, data) {
            await q(`INSERT INTO project_logos (project_id, mime, data, size, updated_at) VALUES ($1,$2,$3,$4,NOW())
                     ON CONFLICT (project_id) DO UPDATE SET mime = EXCLUDED.mime, data = EXCLUDED.data, size = EXCLUDED.size, updated_at = NOW()`,
                [projectId, mime, data, data.length]);
        },
        async getLogoByPublicId(publicId) {
            return one(`SELECT l.mime, l.data FROM project_logos l JOIN projects p ON p.id = l.project_id WHERE p.public_id = $1`, [publicId]);
        },
        async deleteLogo(projectId) { await q(`DELETE FROM project_logos WHERE project_id = $1`, [projectId]); },
        insertProject: (p) => insertProjectRow({ query: q }, p),
        async getBalance(ownerId) {
            const r = await one(`SELECT balance FROM users WHERE telegram_id = $1`, [ownerId]);
            return r ? Number(r.balance) : 0;
        },
        // Creates the page AND charges the wallet in ONE transaction. The user row is locked, so two parallel requests can never
        // both spend the same money. If anything fails, nothing is charged and nothing is created.
        async createPaidProject(p, price, serviceName, referral) {
            const db = await getPool().connect();
            try {
                await db.query('BEGIN');
                const u = await db.query(`SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE`, [p.ownerId]);
                const bal = u.rows.length ? Number(u.rows[0].balance) : 0;
                if (bal < price) { await db.query('ROLLBACK'); return { insufficient: true, balance: bal }; }
                const row = await insertProjectRow(db, p);
                const upd = await db.query(`UPDATE users SET balance = balance - $1, updated_at = NOW() WHERE telegram_id = $2 AND balance >= $1 RETURNING balance`, [price, p.ownerId]);
                if (!upd.rows.length) { await db.query('ROLLBACK'); return { insufficient: true, balance: bal }; }
                const ord = await db.query(
                    `INSERT INTO orders (telegram_id, service_name, amount, status, note, project_id)
                     VALUES ($1, $2, $3, 'completed', 'Landing page created', $4) RETURNING id`, [p.ownerId, serviceName, price, row.id]);
                const orderId = ord.rows[0].id;
                if (referral) {
                    // The buyer already paid the DISCOUNTED price above. Here the referral is saved against THIS order (status pending, no money created).
                    const rr = await earnDb.recordReferralOrder(db, { orderId, buyerId: p.ownerId, referrerId: referral.referrerId, code: referral.code,
                        listPrice: LANDING_PAGE_PRICE, discount: earn.DISCOUNT, paidAmount: price, commission: earn.COMMISSION });
                    if (!rr.ok) { await db.query('ROLLBACK'); return { referralInvalid: true }; }
                }
                await db.query(
                    `INSERT INTO transactions (telegram_id, type, amount, status, balance_after, note, order_id)
                     VALUES ($1, 'purchase', $2, 'completed', $3, $4, $5)`,
                    [p.ownerId, price, upd.rows[0].balance, 'Order GDX-' + String(orderId).padStart(6, '0') + ': ' + serviceName, orderId]);
                await db.query('COMMIT');
                return { row, orderId, balance: Number(upd.rows[0].balance) };
            } catch (e) {
                try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ }
                throw e;
            } finally { db.release(); }
        },
        // Compensation when the bot webhook could not be connected after the page was paid for: remove the page, give the money back (once).
        async refundPaidProject(projectRowId, orderId, ownerId, price, serviceName, hadReferral) {
            const db = await getPool().connect();
            try {
                await db.query('BEGIN');
                await db.query(`SELECT balance FROM users WHERE telegram_id = $1 FOR UPDATE`, [ownerId]);
                const o = await db.query(`UPDATE orders SET status = 'refunded', refunded_at = NOW(), updated_at = NOW(), note = 'Refunded: bot could not be connected'
                                          WHERE id = $1 AND telegram_id = $2 AND refunded_at IS NULL AND status = 'completed' RETURNING id`, [orderId, ownerId]);
                if (o.rows.length) {
                    const upd = await db.query(`UPDATE users SET balance = balance + $1, updated_at = NOW() WHERE telegram_id = $2 RETURNING balance`, [price, ownerId]);
                    await db.query(`INSERT INTO transactions (telegram_id, type, amount, status, balance_after, note, order_id)
                                    VALUES ($1, 'refund', $2, 'completed', $3, $4, $5)`,
                        [ownerId, price, upd.rows[0].balance, 'Refund for order GDX-' + String(orderId).padStart(6, '0'), orderId]);
                }
                if (hadReferral) await earnDb.cancelReferralOrder(db, orderId, 'bot could not be connected; purchase refunded');
                await db.query(`DELETE FROM projects WHERE id = $1`, [projectRowId]);
                await db.query('COMMIT');
            } catch (e) {
                try { await db.query('ROLLBACK'); } catch (x) { /* ignore */ }
                throw e;
            } finally { db.release(); }
        },
        async markWebhook(id) { await q(`UPDATE projects SET webhook_set_at = NOW() WHERE id = $1`, [id]); },
        async deleteById(id) { await q(`DELETE FROM projects WHERE id = $1`, [id]); },
        async updateOwned(publicId, ownerId, patch) {
            const map = PATCH_COLUMNS;
            const sets = []; const vals = [publicId, ownerId];
            Object.keys(patch).forEach(k => {
                if (!map[k]) return;
                vals.push(k === 'theme' || k === 'content' ? JSON.stringify(patch[k]) : patch[k]);
                sets.push(`${map[k]} = $${vals.length}${k === 'theme' || k === 'content' ? '::jsonb' : ''}`);
            });
            if (!sets.length) return this.getOwned(publicId, ownerId);
            return one(`UPDATE projects SET ${sets.join(', ')}, updated_at = NOW() WHERE public_id = $1 AND owner_telegram_id = $2 RETURNING *`, vals);
        },
        // ADMIN ONLY (called exclusively from admin-users.js behind the admin check): updates the SAME row by its public id, whoever owns it.
        // It never inserts a copy: the WHERE clause targets the existing record, so the original public URL shows the change.
        async updateByPublicId(publicId, patch) {
            const map = PATCH_COLUMNS;
            const sets = []; const vals = [publicId];
            Object.keys(patch).forEach(k => {
                if (!map[k]) return;
                vals.push(k === 'theme' || k === 'content' ? JSON.stringify(patch[k]) : patch[k]);
                sets.push(`${map[k]} = $${vals.length}${k === 'theme' || k === 'content' ? '::jsonb' : ''}`);
            });
            if (!sets.length) return this.getByPublicId(publicId);
            return one(`UPDATE projects SET ${sets.join(', ')}, updated_at = NOW() WHERE public_id = $1 RETURNING *`, vals);
        },
        async deleteOwned(publicId, ownerId) {
            const r = await q(`DELETE FROM projects WHERE public_id = $1 AND owner_telegram_id = $2`, [publicId, ownerId]);
            return r.rowCount > 0;
        },

        async bump(projectId, field, n) {
            if (!STAT_FIELDS.includes(field)) return;
            await q(`INSERT INTO project_stats_daily (project_id, day, ${field}) VALUES ($1, CURRENT_DATE, $2)
                     ON CONFLICT (project_id, day) DO UPDATE SET ${field} = project_stats_daily.${field} + EXCLUDED.${field}`,
                [projectId, n || 1]);
        },
        async blocked(projectId, reason) {
            await q(`INSERT INTO blocked_daily (project_id, day, reason, count) VALUES ($1, CURRENT_DATE, $2, 1)
                     ON CONFLICT (project_id, day, reason) DO UPDATE SET count = blocked_daily.count + 1`, [projectId, reason]);
            await this.bump(projectId, 'blocked', 1);
        },

        // First-touch: existing non-empty values are never overwritten.
        upsertVisitor: (projectId, v) => one(
            `INSERT INTO visitors (project_id, session_id, fbc, fbp, fbclid, source_url, referrer, ip, user_agent,
                campaign_id, adset_id, ad_id, utm_source, utm_medium, utm_campaign, utm_content, utm_term,
                campaign_name, adset_name, ad_name, source_type)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
             ON CONFLICT (project_id, session_id) DO UPDATE SET
                fbc = CASE WHEN visitors.fbc = '' THEN EXCLUDED.fbc ELSE visitors.fbc END,
                fbp = CASE WHEN visitors.fbp = '' THEN EXCLUDED.fbp ELSE visitors.fbp END,
                fbclid = CASE WHEN visitors.fbclid = '' THEN EXCLUDED.fbclid ELSE visitors.fbclid END,
                source_url = CASE WHEN visitors.source_url = '' THEN EXCLUDED.source_url ELSE visitors.source_url END,
                referrer = CASE WHEN visitors.referrer = '' THEN EXCLUDED.referrer ELSE visitors.referrer END,
                ip = CASE WHEN visitors.ip = '' THEN EXCLUDED.ip ELSE visitors.ip END,
                user_agent = CASE WHEN visitors.user_agent = '' THEN EXCLUDED.user_agent ELSE visitors.user_agent END,
                campaign_id = CASE WHEN visitors.campaign_id = '' THEN EXCLUDED.campaign_id ELSE visitors.campaign_id END,
                adset_id = CASE WHEN visitors.adset_id = '' THEN EXCLUDED.adset_id ELSE visitors.adset_id END,
                ad_id = CASE WHEN visitors.ad_id = '' THEN EXCLUDED.ad_id ELSE visitors.ad_id END,
                utm_source = CASE WHEN visitors.utm_source = '' THEN EXCLUDED.utm_source ELSE visitors.utm_source END,
                utm_medium = CASE WHEN visitors.utm_medium = '' THEN EXCLUDED.utm_medium ELSE visitors.utm_medium END,
                utm_campaign = CASE WHEN visitors.utm_campaign = '' THEN EXCLUDED.utm_campaign ELSE visitors.utm_campaign END,
                utm_content = CASE WHEN visitors.utm_content = '' THEN EXCLUDED.utm_content ELSE visitors.utm_content END,
                utm_term = CASE WHEN visitors.utm_term = '' THEN EXCLUDED.utm_term ELSE visitors.utm_term END,
                campaign_name = CASE WHEN visitors.campaign_name = '' THEN EXCLUDED.campaign_name ELSE visitors.campaign_name END,
                adset_name = CASE WHEN visitors.adset_name = '' THEN EXCLUDED.adset_name ELSE visitors.adset_name END,
                ad_name = CASE WHEN visitors.ad_name = '' THEN EXCLUDED.ad_name ELSE visitors.ad_name END,
                source_type = CASE WHEN visitors.source_type IN ('', 'direct') THEN EXCLUDED.source_type ELSE visitors.source_type END,
                last_seen_at = NOW()
             RETURNING id, created_at, (xmax = 0) AS inserted`,
            [projectId, v.sid, v.fbc, v.fbp, v.fbclid, v.sourceUrl, v.referrer, v.ip, v.ua,
             v.campaign_id, v.adset_id, v.ad_id, v.utm_source, v.utm_medium, v.utm_campaign, v.utm_content, v.utm_term,
             v.campaign_name, v.adset_name, v.ad_name, v.sourceType || 'direct']),
        getVisitorById: (id) => one(`SELECT * FROM visitors WHERE id = $1`, [id]),
        getVisitorBySession: (projectId, sid) => one(`SELECT fbclid, fbc FROM visitors WHERE project_id = $1 AND session_id = $2`, [projectId, sid]),
        async countVisitorsByIp(projectId, ip, minutes) {
            if (!ip) return 0;
            const r = await one(`SELECT COUNT(*) AS c FROM visitors WHERE project_id = $1 AND ip = $2 AND created_at > NOW() - ($3::int * INTERVAL '1 minute')`, [projectId, ip, minutes]);
            return Number(r.c);
        },
        async countLinksByIp(projectId, ip, minutes) {
            if (!ip) return 0;
            const r = await one(`SELECT COUNT(*) AS c FROM invite_links l JOIN visitors v ON v.id = l.visitor_id
                                 WHERE l.project_id = $1 AND v.ip = $2 AND l.created_at > NOW() - ($3::int * INTERVAL '1 minute')`, [projectId, ip, minutes]);
            return Number(r.c);
        },

        getLinkByVisitor: (visitorId) => one(`SELECT * FROM invite_links WHERE visitor_id = $1`, [visitorId]),
        insertLink: (l) => one(
            `INSERT INTO invite_links (project_id, visitor_id, link, link_hash, expires_at) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
            [l.projectId, l.visitorId, l.link, l.linkHash, l.expiresAt]),
        findLinkByHash: (projectId, hash) => one(`SELECT * FROM invite_links WHERE project_id = $1 AND link_hash = $2`, [projectId, hash]),
        async markLinkUsed(id) { await q(`UPDATE invite_links SET used_at = COALESCE(used_at, NOW()) WHERE id = $1`, [id]); },

        // A request that did NOT come through our links: kept once per user, never sent to Meta. Returns null for a repeat.
        recordUnmatched: (u) => one(
            `INSERT INTO join_unmatched (project_id, chat_id, telegram_user_id, link_name, event_time) VALUES ($1,$2,$3,$4,$5)
             ON CONFLICT (project_id, chat_id, telegram_user_id) DO NOTHING RETURNING id`,
            [u.projectId, u.chatId, u.telegramUserId, u.linkName, u.eventTime]),

        // Returns the new row, or null when this user already has a join event in this channel (dedupe).
        insertJoinEvent: (j) => one(
            `INSERT INTO join_events (project_id, telegram_user_id, chat_id, invite_link_id, visitor_id, event_id, attribution, source_url, visitor_session, event_time, next_retry_at)
             VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10, NOW() + INTERVAL '3 minutes')
             ON CONFLICT (project_id, chat_id, telegram_user_id) DO NOTHING RETURNING *`,
            [j.projectId, j.telegramUserId, j.chatId, j.inviteLinkId, j.visitorId, j.eventId, JSON.stringify(j.attribution), j.sourceUrl, j.visitorSession, j.eventTime]),
        // r.state: 'sent' | 'pending_retry' | 'failed'. attempts accumulate across retries.
        async finishJoinEvent(id, r) {
            await q(`UPDATE join_events SET status = $2, attempts = attempts + $3, capi_http_status = $4, capi_events_received = $5,
                        capi_fbtrace_id = $6, capi_error = $7, sent_at = CASE WHEN $2 = 'sent' THEN NOW() ELSE NULL END,
                        next_retry_at = $8 WHERE id = $1`,
                [id, r.state, r.attempts, r.httpStatus, r.eventsReceived, r.fbtraceId, r.error, r.nextRetryAt || null]);
        },
        // Atomically leases rows that still need a Meta delivery (other workers skip them for 5 minutes).
        async claimRetryJoins(limit) {
            const r = await q(
                `UPDATE join_events SET next_retry_at = NOW() + INTERVAL '5 minutes'
                 WHERE id IN (SELECT id FROM join_events
                              WHERE (status = 'pending_retry' AND next_retry_at <= NOW())
                                 OR (status = 'pending' AND COALESCE(next_retry_at, created_at + INTERVAL '3 minutes') <= NOW())
                              ORDER BY id LIMIT $1 FOR UPDATE SKIP LOCKED)
                 RETURNING *`, [limit]);
            return r.rows;
        },
        async logCapi(l) {
            await q(`INSERT INTO capi_log (project_id, kind, event_id, ok, http_status, events_received, fbtrace_id, error_message)
                     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
                [l.projectId, l.kind, l.eventId || '', l.ok, l.httpStatus, l.eventsReceived, l.fbtraceId || '', l.error || '']);
        },

        // Per-landing-page analytics. EVERY query is filtered by project_id (callers resolve it through owner checks).
        async getAnalytics(projectId, tz) {
            const D = `(date_trunc('day', NOW() AT TIME ZONE $2::text) AT TIME ZONE $2::text)`;
            const evP = one(
                `SELECT COUNT(*) FILTER (WHERE kind = 'view') AS page_views,
                        COUNT(DISTINCT visitor_id) AS unique_visitors,
                        COUNT(*) FILTER (WHERE kind = 'click') AS join_clicks,
                        COUNT(*) FILTER (WHERE kind = 'view' AND created_at >= ${D}) AS today_page_views,
                        COUNT(DISTINCT visitor_id) FILTER (WHERE created_at >= ${D}) AS today_unique_visitors,
                        COUNT(*) FILTER (WHERE kind = 'click' AND created_at >= ${D}) AS today_join_clicks
                 FROM track_events WHERE project_id = $1`, [projectId, tz]);
            const jrP = one(
                `SELECT COUNT(*) AS join_requests,
                        COUNT(*) FILTER (WHERE created_at >= ${D}) AS today_join_requests,
                        COUNT(*) FILTER (WHERE status = 'sent') AS capi_sent,
                        COUNT(*) FILTER (WHERE status = 'failed') AS capi_failed,
                        COUNT(*) FILTER (WHERE status = 'pending_retry') AS capi_pending_retry,
                        COUNT(*) FILTER (WHERE status = 'pending') AS capi_pending,
                        COUNT(*) FILTER (WHERE status = 'skipped') AS capi_skipped
                 FROM join_events WHERE project_id = $1`, [projectId, tz]);
            // One row per visitor who pressed JOIN NOW (3 clicks by one person = 1). A visitor is
            //   joined  = has a Join Request matched to them (at ANY time: a late request is never "left"),
            //   left    = no Join Request and the last click is older than the attribution window,
            //   pending = no Join Request yet but still inside the window (could still arrive).
            const clkP = one(
                `WITH c AS (SELECT visitor_id, MAX(created_at) AS last_click FROM track_events
                            WHERE project_id = $1 AND kind = 'click' GROUP BY visitor_id),
                      s AS (SELECT c.visitor_id, c.last_click,
                                   EXISTS (SELECT 1 FROM join_events j WHERE j.project_id = $1 AND j.visitor_id = c.visitor_id) AS joined
                            FROM c)
                 SELECT COUNT(*) AS clickers,
                        COUNT(*) FILTER (WHERE last_click >= ${D}) AS today_clickers,
                        COUNT(*) FILTER (WHERE joined) AS joined,
                        COUNT(*) FILTER (WHERE NOT joined AND last_click < NOW() - ($3::int * INTERVAL '1 minute')) AS left_n,
                        COUNT(*) FILTER (WHERE NOT joined AND last_click >= NOW() - ($3::int * INTERVAL '1 minute')) AS pending
                 FROM s`, [projectId, tz, LEFT_WINDOW_MIN]);
            const otherP = one(`SELECT COALESCE(SUM(unattributed_join_requests),0) AS n FROM project_stats_daily WHERE project_id = $1`, [projectId]);

            // The 8 campaign breakdowns (2 queries each) used to run one after another (~16 round trips). They are independent: run them together.
            const breakdownRows = {};
            const bdP = Promise.all(Object.keys(BREAKDOWN_DIMS).map(async (key) => {
                const [idc, namec] = BREAKDOWN_DIMS[key];     // column names come from a fixed whitelist, never from the request
                const kExpr = namec ? `COALESCE(NULLIF(v.${idc},''), NULLIF(v.${namec},''), '')` : `COALESCE(NULLIF(v.${idc},''), '')`;
                const nExpr = namec ? `COALESCE(MAX(NULLIF(v.${namec},'')), '')` : `''`;
                const jKey = namec
                    ? `COALESCE(NULLIF(j.attribution->>'${idc}',''), NULLIF(j.attribution->>'${namec}',''), '')`
                    : `COALESCE(NULLIF(j.attribution->>'${idc}',''), '')`;
                const jn = namec ? `COALESCE(MAX(NULLIF(j.attribution->>'${namec}','')), '')` : `''`;
                const [a, b] = await Promise.all([
                    q(`SELECT ${kExpr} AS k, ${nExpr} AS name,
                              COUNT(*) FILTER (WHERE e.kind = 'view') AS visits,
                              COUNT(*) FILTER (WHERE e.kind = 'click') AS clicks,
                              COUNT(DISTINCT e.visitor_id) AS visitors
                       FROM track_events e JOIN visitors v ON v.id = e.visitor_id
                       WHERE e.project_id = $1 GROUP BY 1`, [projectId]),
                    q(`SELECT ${jKey} AS k, ${jn} AS name, COUNT(*) AS joins FROM join_events j WHERE j.project_id = $1 GROUP BY 1`, [projectId])
                ]);
                breakdownRows[key] = { a: a.rows, b: b.rows };
            }));
            // everything is awaited in ONE place: a failure in any query can never leave another promise rejecting unhandled
            const [ev, jr, clk, other, recent] = await Promise.all([evP, jrP, clkP, otherP, this.getHistory(projectId, 25), bdP]);
            return shapeAnalytics({ tz, ev, jr, clk, other, breakdownRows, recent });
        },

        // Date-range analytics (cards + daily series). Scope is always resolved by the caller: one project, one owner, or (admin) the platform.
        getRangeAnalytics(scope, range, tz) { return arange.loadRange(q, scope, range, tz, LEFT_WINDOW_MIN); },

        // Account-level overview for "Your Landing Pages". Everything is scoped to ONE owner.
        async getOverview(ownerId, tz, days) {
            const D = `(date_trunc('day', NOW() AT TIME ZONE $2::text) AT TIME ZONE $2::text)`;
            const pages = (await q(
                `SELECT p.public_id,
                        (SELECT COUNT(*) FROM join_events j WHERE j.project_id = p.id) AS joins,
                        (SELECT COUNT(*) FROM join_events j WHERE j.project_id = p.id AND j.created_at >= ${D}) AS joins_today,
                        (SELECT COUNT(*) FROM track_events e WHERE e.project_id = p.id AND e.kind = 'click') AS clicks,
                        (SELECT COUNT(DISTINCT e.visitor_id) FROM track_events e WHERE e.project_id = p.id) AS visitors,
                        (SELECT MAX(j.created_at) FROM join_events j WHERE j.project_id = p.id) AS last_join
                 FROM projects p WHERE p.owner_telegram_id = $1`, [ownerId, tz])).rows;
            const series = (await q(
                `SELECT to_char(d::date, 'YYYY-MM-DD') AS day, COUNT(j.id) AS joins
                 FROM generate_series(((NOW() AT TIME ZONE $2::text)::date - ($3::int - 1))::timestamp, (NOW() AT TIME ZONE $2::text)::date::timestamp, INTERVAL '1 day') d
                 LEFT JOIN join_events j ON (j.created_at AT TIME ZONE $2::text)::date = d::date
                      AND j.project_id IN (SELECT id FROM projects WHERE owner_telegram_id = $1)
                 GROUP BY d ORDER BY d`, [ownerId, tz, days])).rows;
            return { pages, series };
        },

        async getStats(projectId, days) {
            const totals = await one(
                `SELECT COALESCE(SUM(page_views),0) AS page_views, COALESCE(SUM(join_clicks),0) AS join_clicks,
                        COALESCE(SUM(link_requests),0) AS link_requests, COALESCE(SUM(links_issued),0) AS links_issued,
                        COALESCE(SUM(join_requests),0) AS join_requests, COALESCE(SUM(capi_success),0) AS capi_success,
                        COALESCE(SUM(capi_failed),0) AS capi_failed, COALESCE(SUM(blocked),0) AS blocked,
                        COALESCE(SUM(unattributed_join_requests),0) AS unattributed_join_requests
                 FROM project_stats_daily WHERE project_id = $1 AND day >= CURRENT_DATE - ($2::int - 1)`, [projectId, days]);
            const blocked = (await q(
                `SELECT reason, SUM(count) AS count FROM blocked_daily WHERE project_id = $1 AND day >= CURRENT_DATE - ($2::int - 1)
                 GROUP BY reason ORDER BY SUM(count) DESC`, [projectId, days])).rows;
            const attribution = (await q(
                `SELECT COALESCE(NULLIF(attribution->>'campaign_id',''),'(unknown)') AS campaign_id,
                        COALESCE(attribution->>'campaign_name','') AS campaign_name,
                        COALESCE(NULLIF(attribution->>'adset_id',''),'(unknown)') AS adset_id,
                        COALESCE(attribution->>'adset_name','') AS adset_name,
                        COALESCE(NULLIF(attribution->>'ad_id',''),'(unknown)') AS ad_id,
                        COALESCE(attribution->>'ad_name','') AS ad_name,
                        COUNT(*) AS joins, COUNT(*) FILTER (WHERE status = 'sent') AS sent
                 FROM join_events WHERE project_id = $1 GROUP BY 1,2,3,4,5,6 ORDER BY COUNT(*) DESC LIMIT 20`, [projectId])).rows;
            const recentCapi = (await q(
                `SELECT kind, event_id, ok, http_status, events_received, fbtrace_id, error_message, created_at
                 FROM capi_log WHERE project_id = $1 ORDER BY created_at DESC LIMIT 8`, [projectId])).rows;
            const num = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Number(v)]));
            return {
                totals: num(totals),
                blocked: blocked.map(b => ({ reason: b.reason, count: Number(b.count) })),
                attribution: attribution.map(a => ({ campaignId: a.campaign_id, campaignName: a.campaign_name, adsetId: a.adset_id, adsetName: a.adset_name, adId: a.ad_id, adName: a.ad_name, joins: Number(a.joins), sent: Number(a.sent) })),
                recentCapi: recentCapi.map(c => ({ kind: c.kind, eventId: c.event_id, ok: c.ok, httpStatus: c.http_status, eventsReceived: c.events_received, fbtraceId: c.fbtrace_id, error: c.error_message, createdAt: c.created_at }))
            };
        }
    };
}

// ---------------- Routes ----------------

function mount(app, ctx) {
    const store = ctx.store;
    const baseUrl = ctx.baseUrl;
    const pending = new Set();
    const verifyHits = new Map();
    const retryDelays = ctx.retryDelays || [0, 1500, 4000];
    const turnstile = ctx.turnstile || { siteKey: process.env.TURNSTILE_SITE_KEY || '', secret: process.env.TURNSTILE_SECRET || '' };
    const turnstileReady = !!(turnstile.siteKey && turnstile.secret);

    const auth = ctx.requireTelegramAuth;
    const track = (p) => { pending.add(p); p.finally(() => pending.delete(p)); return p; };

    function sendError(res, e) {
        if (res.headersSent) return;
        if (e && e.isUserError) {
            return res.status(e.status || 400).json({ ok: false, error: e.message, field: e.field || undefined, code: e.code || undefined });
        }
        logJson('error', { message: scrubError(e) });
        res.status(500).json({ ok: false, error: 'Something went wrong on our side. Please try again.' });
    }
    const handle = (fn) => async (req, res) => { try { await fn(req, res); } catch (e) { sendError(res, e); } };
    // Resell & Earn: its own store, its own tables, its own routes under /api/earn. It never reads or writes the deposit wallet.
    const earnStore = ctx.getPool ? earn.createStore(ctx.getPool) : null;

    function needReady() {
        if (!ctx.isDbReady()) throw new UserError('This feature is starting up. Please try again in a moment.', null, 503);
        if (!secure.isEncryptionReady()) throw new UserError('Project tokens cannot be stored yet. The server owner must set TOKEN_ENCRYPTION_KEY.', null, 503);
    }

    const cors = (req, res, next) => {
        res.set('Access-Control-Allow-Origin', '*');
        res.set('Access-Control-Allow-Methods', 'POST, OPTIONS');
        res.set('Access-Control-Allow-Headers', 'Content-Type');
        res.set('Access-Control-Max-Age', '86400');
        if (req.method === 'OPTIONS') return res.status(204).end();
        next();
    };

    // Landing page links use PUBLIC_BASE_URL (your own domain later); API + webhooks stay on baseUrl.
    const pageBase = String(ctx.pageBaseUrl || baseUrl).replace(/\/+$/, '');
    const pageUrl = (p) => `${pageBase}/p/${p.public_id}`;

    function serialize(p) {
        return {
            id: p.public_id,
            status: p.status,
            templateKey: p.template_key,
            channelName: p.channel_name,
            pageName: p.page_name || '',
            displayName: p.page_name || p.channel_name,
            headline: p.headline,
            buttonText: p.button_text,
            imageUrl: p.image_url,
            hasUploadedLogo: /^\/p\/[a-f0-9]{16}\/logo/.test(String(p.image_url || '')),
            content: p.content || {},
            theme: p.theme || {},
            pixelId: p.pixel_id,
            hasCapiToken: !!p.capi_token_enc,   // the token itself is never returned
            hasBotToken: !!p.bot_token_enc,
            testEventCode: p.test_event_code,
            botUsername: p.bot_username,
            channelId: String(p.channel_id),
            channelTitle: p.channel_title,
            channelUrl: p.channel_url || '',
            requireFbclid: !!p.require_fbclid,
            turnstileEnabled: !!p.turnstile_enabled,
            pageUrl: pageUrl(p),
            link: buildTrackingUrl(pageUrl(p), p.public_id),     // THE one shareable / ad-ready URL
            landingPageId: p.public_id,
            directUrl: pageUrl(p),
            previewUrl: pageUrl(p) + '?preview=1',      // opens the page with ALL tracking switched off
            trackingUrl: buildTrackingUrl(pageUrl(p), p.public_id),
            joinRequests: p.total_joins !== undefined ? Number(p.total_joins) : undefined,
            webhookConnected: !!p.webhook_set_at,
            maintenance: maintenance.info(p),
            createdAt: p.created_at,
            updatedAt: p.updated_at
        };
    }

    async function owned(req) {
        const id = String(req.params.id || '');
        const p = RE.publicId.test(id) ? await store.getOwned(id, req.tgUser.id) : null;
        if (!p) throw new UserError('Project not found.', null, 404);
        return p;
    }

    async function publicProject(publicId) {
        const p = RE.publicId.test(String(publicId)) ? await store.getByPublicId(String(publicId)) : null;
        if (!p || p.status !== 'active') throw new UserError('This page is not available.', null, 404);
        if (maintenance.isExpired(p)) throw new UserError('This page is not available: maintenance is due.', null, 402, 'maintenance_expired');
        return p;
    }

    // ----- health + UI file -----
    app.get('/health', (req, res) => res.json({ ok: true, db: !!ctx.isDbReady(), time: new Date().toISOString() }));
    app.get('/projects-ui.js', (req, res) => {
        if (ctx.sendStatic) return ctx.sendStatic(req, res, 'projects-ui.js', 'application/javascript; charset=utf-8');
        res.set('Cache-Control', 'no-cache');
        res.type('application/javascript');
        res.sendFile(path.join(__dirname, 'projects-ui.js'));
    });

    // ----- public landing page -----
    app.get('/p/:publicId', handle(async (req, res) => {
        let p = null;
        if (ctx.isDbReady() && RE.publicId.test(String(req.params.publicId))) p = await store.getByPublicId(req.params.publicId);
        if (!p || p.status !== 'active') {
            return res.status(404).type('html').send('<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font-family:system-ui;background:#0b0f19;color:#cbd5e1;display:grid;place-items:center;min-height:100vh;text-align:center"><div><h2>Page not available</h2><p>This page does not exist or is paused.</p></div>');
        }
        if (maintenance.isExpired(p)) {
            res.set('Cache-Control', 'no-store');
            return res.status(402).type('html').send('<!DOCTYPE html><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><body style="font-family:system-ui;background:#0b0f19;color:#cbd5e1;display:grid;place-items:center;min-height:100vh;text-align:center"><div><h2>Page temporarily unavailable</h2><p>Maintenance for this page has expired. The page owner can renew it to bring it back.</p></div>');
        }
        res.set('Cache-Control', 'no-cache');
        res.set('X-Content-Type-Options', 'nosniff');
        res.type('html').send(renderProjectPage(p, { apiBase: '', turnstileSiteKey: turnstileReady ? turnstile.siteKey : '', preview: req.query.preview === '1' }));
    }));

    // ----- tracking: page view (saves the FIRST-touch attribution) -----
    app.options('/api/track/:publicId/view', cors);
    app.post('/api/track/:publicId/view', cors, handle(async (req, res) => {
        needReady();
        const project = await publicProject(req.params.publicId);
        const ua = clean(req.headers['user-agent'], 400);
        if (isBotUa(ua) || (req.body && req.body.webdriver === true)) return res.status(204).end();
        const a = normalizeAttribution(req.body);
        if (!RE.sid.test(a.sid)) return res.status(400).json({ ok: false, error: 'Bad session.' });
        const ip = clientIp(req);
        if (await store.countVisitorsByIp(project.id, ip, RATE_WINDOW_MIN) >= LIMIT_VISITS_PER_IP) return res.status(204).end();
        const vis = await store.upsertVisitor(project.id, Object.assign({}, a, { ip, ua }));
        await store.recordEvent(project.id, vis.id, 'view');
        await store.bump(project.id, 'page_views');
        res.json({ ok: true });
    }));

    // ----- Join click: filter -> unique invite link (creates_join_request) -----
    async function checkTurnstile(token, ip) {
        if (!turnstileReady || !token) return false;
        try {
            const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({ secret: turnstile.secret, response: String(token), remoteip: ip || '' }).toString()
            });
            const d = await r.json();
            return !!(d && d.success);
        } catch (e) { return false; }
    }

    app.options('/api/invite/:publicId', cors);
    app.post('/api/invite/:publicId', cors, handle(async (req, res) => {
        needReady();
        const project = await publicProject(req.params.publicId);
        const b = req.body || {};
        const ua = clean(req.headers['user-agent'], 400);
        const ip = clientIp(req);
        await store.bump(project.id, 'join_clicks');

        const deny = async (reason, status, message) => {
            await store.blocked(project.id, reason);
            logJson('blocked', { project: project.public_id, reason });
            return res.status(status).json({ ok: false, code: reason, error: message });
        };

        if (isBotUa(ua) || b.webdriver === true) return deny('bot', 403, 'Automated traffic is not allowed.');
        if (project.turnstile_enabled && turnstileReady && !(await checkTurnstile(b.turnstile, ip))) {
            return deny('turnstile', 403, 'Verification failed. Please try again.');
        }
        const a = normalizeAttribution(b);
        if (!RE.sid.test(a.sid)) return deny('bad_session', 400, 'Please reload the page and try again.');
        // No ad-origin requirement: direct / WhatsApp / Telegram / Instagram visitors can join too. Ad params are attribution only.
        if (await store.countLinksByIp(project.id, ip, RATE_WINDOW_MIN) >= LIMIT_LINKS_PER_IP) {
            return deny('rate_limit', 429, 'Too many attempts. Please wait a few minutes and try again.');
        }

        // Save / keep the visitor (first-touch attribution is never overwritten)
        const v = await store.upsertVisitor(project.id, Object.assign({}, a, { ip, ua }));
        if (Date.now() - new Date(v.created_at).getTime() < MIN_VISIT_AGE_MS) {
            return deny('too_fast', 429, 'One moment please...');
        }

        await store.recordEvent(project.id, v.id, 'click');      // a real JOIN NOW click (bots / blocked attempts never get here)
        await store.bump(project.id, 'link_requests');

        // One invite link per visitor session
        const existing = await store.getLinkByVisitor(v.id);
        if (existing) {
            if (new Date(existing.expires_at) > new Date()) return res.json({ ok: true, link: existing.link });
            return res.status(410).json({ ok: false, code: 'expired', error: 'This link expired. Please try again.' });
        }

        const botToken = secure.decrypt(project.bot_token_enc);
        const expireUnix = Math.floor(Date.now() / 1000) + LINK_TTL_MIN * 60;
        let link;
        try {
            link = await integ.createInviteLink(botToken, String(project.channel_id), ('v' + v.id).slice(0, 32), expireUnix);
        } catch (e) {
            logJson('invite_failed', { project: project.public_id, message: scrubError(e) });
            throw new UserError('We could not create your invite link right now. Please try again in a minute.', null, 502);
        }
        await store.insertLink({ projectId: project.id, visitorId: v.id, link, linkHash: sha256(link), expiresAt: new Date(expireUnix * 1000) });
        await store.bump(project.id, 'links_issued');
        res.json({ ok: true, link });
    }));

    // ----- Telegram webhook (one per bot / project) -----
    // ----- Meta delivery of a saved Join Request (inline first try + background retries) -----
    async function sendWithRetry(project, event) {
        const token = secure.decrypt(project.capi_token_enc);
        let last = null;
        for (let i = 0; i < retryDelays.length; i++) {
            if (retryDelays[i]) await new Promise(r => setTimeout(r, retryDelays[i]));
            last = await integ.sendEvents({ pixelId: project.pixel_id, accessToken: token, events: [event], testEventCode: '' });
            last.attempts = i + 1;
            if (last.ok) break;
            if (!isTransient(last)) break;
        }
        return last;
    }
    // Temporary problems are retried later; a rejected token / pixel / payload is not (retrying cannot fix it).
    function isTransient(r) { return r.httpStatus === 0 || r.httpStatus >= 500 || r.httpStatus === 429 || [1, 2, 4, 17, 32, 341, 613].includes(r.errorCode); }

    function eventFromJoin(project, j, visitor) {
        const at = j.attribution || {};
        return integ.buildSubscribeEvent({
            userId: j.telegram_user_id, eventId: j.event_id,
            eventTime: Number(j.event_time) || Math.floor(new Date(j.created_at).getTime() / 1000),
            fbc: at.fbc || (visitor && visitor.fbc), fbp: at.fbp || (visitor && visitor.fbp),
            ip: visitor && visitor.ip, userAgent: visitor && visitor.user_agent,
            sourceUrl: j.source_url || at.source_url || '', attribution: at,
            landingPageId: project.public_id, landingPageUrl: pageUrl(project)
        });
    }

    // The Join Request is ALREADY in PostgreSQL when this runs. Whatever happens here never removes it.
    async function deliverJoin(project, j, visitor) {
        const result = await sendWithRetry(project, eventFromJoin(project, j, visitor));
        const totalAttempts = Number(j.attempts || 0) + result.attempts;
        const ageSec = Math.floor(Date.now() / 1000) - (Number(j.event_time) || Math.floor(new Date(j.created_at).getTime() / 1000));
        let state = 'sent', nextRetryAt = null;
        if (!result.ok) {
            const canRetry = isTransient(result) && totalAttempts < MAX_CAPI_ATTEMPTS && ageSec < MAX_EVENT_AGE_SEC;
            state = canRetry ? 'pending_retry' : 'failed';
            if (canRetry) nextRetryAt = new Date(Date.now() + RETRY_DELAYS_MIN[Math.min(totalAttempts - 1, RETRY_DELAYS_MIN.length - 1)] * 60000);
        }
        await store.finishJoinEvent(j.id, Object.assign({}, result, { state, nextRetryAt }));
        await store.logCapi({ projectId: project.id, kind: 'join', eventId: j.event_id, ok: result.ok, httpStatus: result.httpStatus,
            eventsReceived: result.eventsReceived, fbtraceId: result.fbtraceId, error: result.error });
        // counters: success once; "failed" only when it is final
        if (result.ok) await store.bump(project.id, 'capi_success');
        else if (state === 'failed') await store.bump(project.id, 'capi_failed');
        await store.addHistory(project.id, result.ok ? 'capi_sent' : (state === 'failed' ? 'capi_failed' : 'capi_retry'), { eventId: j.event_id });
        logJson('capi', { project: project.public_id, kind: 'join', ok: result.ok, state, http: result.httpStatus,
            received: result.eventsReceived, fbtrace: result.fbtraceId, attempts: totalAttempts, error: result.error || undefined });
        return state;
    }

    // Background worker: re-sends Join Requests whose Meta delivery is still open. Same event_id => Meta de-duplicates.
    let retrying = false;
    async function retryPending() {
        if (retrying || !ctx.isDbReady()) return 0;
        retrying = true;
        let done = 0;
        try {
            const rows = await store.claimRetryJoins(20);
            for (const j of rows) {
                try {
                    const project = await store.getById(j.project_id);
                    if (!project) continue;
                    if (!isAdTraffic(j.attribution)) {       // e.g. restart between save and "skipped": never send non-ad joins
                        await store.finishJoinEvent(j.id, { state: 'skipped', attempts: 0, httpStatus: 0, eventsReceived: 0, fbtraceId: '', error: 'Not from a Meta ad: not sent to Meta', nextRetryAt: null });
                        continue;
                    }
                    const visitor = j.visitor_id ? await store.getVisitorById(j.visitor_id) : null;
                    await deliverJoin(project, j, visitor);
                    done++;
                } catch (e) { logJson('retry_error', { id: String(j.id), message: scrubError(e) }); }
            }
        } catch (e) { logJson('retry_error', { message: scrubError(e) }); }
        finally { retrying = false; }
        return done;
    }

    // Saves the request, then returns the Meta delivery step (or null). Throws if it could not be saved.
    async function recordJoinRequest(project, jr) {
        if (String(jr.chat && jr.chat.id) !== String(project.channel_id)) {
            logJson('join_other_chat', { project: project.public_id, chat: String(jr.chat && jr.chat.id) });
            return;
        }
        const userId = jr.from && jr.from.id;
        if (!userId) return;

        const linkUrl = jr.invite_link && jr.invite_link.invite_link;
        const link = linkUrl ? await store.findLinkByHash(project.id, sha256(linkUrl)) : null;

        // STRICT: only requests made through OUR unique link are attributed and sent to Meta.
        if (!link) {
            // Bookkeeping only: a failure here must never block the Telegram update queue.
            try {
                const fresh = await store.recordUnmatched({
                    projectId: project.id, chatId: String(jr.chat.id), telegramUserId: userId,
                    linkName: clean(jr.invite_link && jr.invite_link.name, 64), eventTime: Number(jr.date) || Math.floor(Date.now() / 1000)
                });
                if (fresh) await store.bump(project.id, 'unattributed_join_requests');
                logJson(fresh ? 'join_unattributed' : 'join_duplicate', { project: project.public_id, hadLink: !!linkUrl });
            } catch (e) { logJson('join_unattributed_save_failed', { project: project.public_id, message: scrubError(e) }); }
            return;
        }

        await store.markLinkUsed(link.id);
        const visitor = await store.getVisitorById(link.visitor_id);
        const attribution = visitor ? snapshotAttribution(visitor) : {};
        const chatId = String(jr.chat.id);
        const eventId = `join_${chatId}_${userId}`;

        // 1) SAVE FIRST (the database is the source of truth)
        const row = await store.insertJoinEvent({
            projectId: project.id, telegramUserId: userId, chatId, inviteLinkId: link.id,
            visitorId: visitor ? visitor.id : null, eventId, attribution,
            sourceUrl: visitor ? (visitor.source_url || '') : '', visitorSession: visitor ? visitor.session_id : '',
            eventTime: Number(jr.date) || Math.floor(Date.now() / 1000)
        });
        if (!row) { logJson('join_duplicate', { project: project.public_id }); return; }   // duplicate webhook / retry: one Subscribe per user per channel
        try { await store.bump(project.id, 'join_requests'); }      // the row is saved: a counter failure must not stop delivery
        catch (e) { logJson('counter_error', { project: project.public_id, message: scrubError(e) }); }

        return async () => {
        // 2) ONLY NOW tell Meta - and only for traffic that really came from a Meta ad. A real Join Request from a direct /
        //    WhatsApp / organic visitor stays saved and counted, but is never sent as an advertising conversion.
        if (!isAdTraffic(attribution)) {
            await store.finishJoinEvent(row.id, { state: 'skipped', attempts: 0, httpStatus: 0, eventsReceived: 0, fbtraceId: '', error: 'Not from a Meta ad: not sent to Meta', nextRetryAt: null });
            await store.addHistory(project.id, 'capi_skipped', { eventId: eventId });
            return;
        }
        await deliverJoin(project, row, visitor);
        };
    }

    // One bot can serve several pages: the unique invite link tells which page the Join Request belongs to.
    async function pageForJoin(project, jr) {
        const url = jr.invite_link && jr.invite_link.invite_link;
        if (!url || !store.findProjectByBotLink) return project;
        const hash = sha256(url);
        if (String(jr.chat && jr.chat.id) === String(project.channel_id) && await store.findLinkByHash(project.id, hash)) return project;
        return (await store.findProjectByBotLink(project.bot_id, String(jr.chat && jr.chat.id), hash)) || project;
    }

    async function handleUpdate(req, res, entry) {
        const jr = req.body && req.body.chat_join_request;
        if (!jr) return res.status(200).json({ ok: true });
        const project = await pageForJoin(entry, jr);
        if (project.status !== 'active') return res.status(200).json({ ok: true });
        // Acknowledge only AFTER the request is saved. On a failure Telegram gets a 500 and delivers the same update again.
        const saving = recordJoinRequest(project, jr);
        track(saving.catch(() => {}));
        const deliver = await saving;
        res.status(200).json({ ok: true });                       // Meta delivery runs after the answer
        if (deliver) track(deliver().catch(e => logJson('join_error', { project: project.public_id, message: scrubError(e) })));
    }
    const webhookFailed = (res, e) => {
        logJson('webhook_error', { message: scrubError(e) });
        if (!res.headersSent) res.status(500).json({ ok: false });
    };

    app.post('/api/tg/:publicId', async (req, res) => {
        try {
            if (!ctx.isDbReady() || !RE.publicId.test(String(req.params.publicId))) return res.status(404).end();
            const project = await store.getByPublicId(req.params.publicId);
            const given = String(req.get('x-telegram-bot-api-secret-token') || '');
            if (!project || !given || !secure.safeEqual(sha256(given), project.webhook_secret_hash)) return res.status(403).end();
            await handleUpdate(req, res, project);
        } catch (e) { webhookFailed(res, e); }
    });

    // Shared webhook of a bot that serves several pages.
    app.post('/api/tgbot/:botId', async (req, res) => {
        try {
            if (!ctx.isDbReady() || !/^\d{6,12}$/.test(String(req.params.botId))) return res.status(404).end();
            const pages = await store.listByBot(req.params.botId);
            const given = String(req.get('x-telegram-bot-api-secret-token') || '');
            const valid = !!given && pages.some((p) => {
                try { return secure.safeEqual(sha256(given), sha256(sharedSecret(secure.decrypt(p.bot_token_enc)))); } catch (e) { return false; }
            });
            if (!valid) return res.status(403).end();
            const chat = String(req.body && req.body.chat_join_request && req.body.chat_join_request.chat && req.body.chat_join_request.chat.id);
            await handleUpdate(req, res, pages.find((p) => String(p.channel_id) === chat) || pages[0]);
        } catch (e) { webhookFailed(res, e); }
    });

    const sharedUrl = (botId) => `${baseUrl}/api/tgbot/${botId}`;
    const otherPagesOfBot = async (botId, publicId) => (store.listByBot ? (await store.listByBot(botId)).filter((p) => p.public_id !== publicId) : []);
    const useSharedWebhook = (botToken, botId) => integ.setWebhook(botToken, sharedUrl(botId), sharedSecret(botToken));

    // ----- owner API -----
    if (earnStore) earn.registerUser({ app, auth, handle, needReady, log: logJson, listPrice: LANDING_PAGE_PRICE }, earnStore);

    app.get('/api/projects/config', auth, handle(async (req, res) => {
        let balance = 0;
        try { if (ctx.isDbReady()) balance = await store.getBalance(req.tgUser.id); } catch (e) { /* shown as 0, the server re-checks on create */ }
        res.json({ ok: true, encryptionReady: secure.isEncryptionReady(), turnstileAvailable: turnstileReady, maxProjects: MAX_PROJECTS_PER_USER, baseUrl: pageBase,
            price: LANDING_PAGE_PRICE, balance, referralDiscount: earn.DISCOUNT, maintenanceFee: maintenance.FEE, maintenanceDays: maintenance.PERIOD_DAYS });
    }));

    app.post('/api/projects/verify-channel', auth, handle(async (req, res) => {
        const now = Date.now();
        const hits = (verifyHits.get(req.tgUser.id) || []).filter(t => now - t < 60000);
        if (hits.length >= 10) throw new UserError('Too many checks. Please wait a minute.', null, 429);
        hits.push(now); verifyHits.set(req.tgUser.id, hits);

        const botToken = clean(req.body && req.body.botToken, 100);
        const channelId = clean(req.body && req.body.channelId, 30);
        if (!RE.botToken.test(botToken)) bad('botToken', 'The bot token looks wrong. It should look like 123456789:ABC...');
        if (!RE.channelId.test(channelId)) bad('channelId', 'Channel ID must start with -100 followed by digits.');
        const v = await integ.verifyBotAndChannel(botToken, channelId);
        res.json({ ok: true, botUsername: v.bot.username, channelTitle: v.chat.title, isAdmin: v.isAdmin, canInvite: v.canInvite, ready: v.isAdmin && v.canInvite });
    }));

    app.post('/api/projects', auth, handle(async (req, res) => {
        needReady();
        const v = validateProjectInput(req.body, false, ctx.findTemplate);
        if (ctx.ensureUser) await ctx.ensureUser(req.tgUser);   // the owner must exist in the users table
        const ownerId = req.tgUser.id;
        // Optional referral code typed by the BUYER. Validated here (not own code, exists, not blocked) and again inside the payment transaction.
        let referral = null, price = LANDING_PAGE_PRICE;
        const rawRef = req.body && req.body.referralCode ? String(req.body.referralCode).trim() : '';
        if (rawRef) {
            if (!earnStore) throw new UserError('Referral codes are not available right now.', 'referralCode', 503);
            referral = await earnStore.validateCode(ownerId, rawRef);
            price = LANDING_PAGE_PRICE - earn.DISCOUNT;
        }
        if (await store.countOwned(ownerId) >= MAX_PROJECTS_PER_USER) {
            throw new UserError(`You can create up to ${MAX_PROJECTS_PER_USER} projects.`, null, 400);
        }
        // Cheap early check (before any call to Telegram/Meta). The REAL check is the locked one inside the payment transaction below.
        const earlyBalance = await store.getBalance(ownerId);
        if (earlyBalance < price) {
            throw new UserError('Not enough balance. A landing page costs \u20B9' + price + ' and your wallet has \u20B9' + earlyBalance.toFixed(2) + '. Please add balance first.', null, 402, 'insufficient_balance');
        }
        const botIdFromToken = v.botToken.split(':')[0];
        if (ctx.mainBotId && String(ctx.mainBotId) === botIdFromToken) {
            bad('botToken', 'This is the GDX admin bot. Every project must use its own separate bot from @BotFather.');
        }
        // A bot can serve several pages of the SAME owner and channel. Anything else is refused (also enforced in the database).
        const holders = store.listByBot ? await store.listByBot(botIdFromToken) : [];
        const clash = holders.find((h) => String(h.owner_telegram_id) !== String(ownerId) || String(h.channel_id) !== v.channelId);
        if (clash) {
            const mine = String(clash.owner_telegram_id) === String(ownerId);
            throw new UserError(mine
                ? `This bot is already used by your landing page "${clash.page_name || clash.channel_name}" for a different channel. Use a different bot for this channel.`
                : 'This bot is already connected to another project. Use your own separate bot from @BotFather.', 'botToken', 409, 'bot_in_use');
        }
        const shared = holders.length > 0;
        // A DIFFERENT bot on a channel you already use is a separate rule (index ux_projects_owner_channel). It used to be reported as a bot problem.
        if (!MULTI_PAGE_PER_CHANNEL) {
            const ch = await store.channelHolder(ownerId, v.channelId);
            if (ch) throw new UserError(`You already have a landing page for this channel ("${ch.page_name || ch.channel_name}", bot @${ch.bot_username}). Edit that page, or ask the server owner to set ALLOW_MULTI_PAGE_PER_CHANNEL=1 to allow several pages per channel.`, 'channelId', 409, 'channel_in_use');
        }

        const check = await integ.verifyBotAndChannel(v.botToken, v.channelId);
        integ.assertBotReady(check);
        if (check.bot.id !== botIdFromToken) bad('botToken', 'This bot token is not valid.');
        const pixel = await integ.checkPixel(v.pixelId, v.capiToken, { testEventCode: v.testEventCode });

        const publicId = secure.randomToken(8);
        const webhookSecret = shared ? sharedSecret(v.botToken) : secure.randomToken(24);
        const createKey = /^[A-Za-z0-9_-]{8,64}$/.test(String((req.body && req.body.requestId) || '')) ? String(req.body.requestId) : null;
        let row, orderId, balanceAfter;
        const serviceName = 'Landing Page - ' + v.channelName;
        try {
            const made = await store.createPaidProject({
                publicId, ownerId, templateKey: v.templateKey, theme: v.theme, content: v.content,
                channelName: v.channelName, pageName: v.pageName || '', headline: v.headline, buttonText: v.buttonText, imageUrl: v.imageUrl,
                pixelId: v.pixelId, capiTokenEnc: secure.encrypt(v.capiToken), testEventCode: v.testEventCode,
                botTokenEnc: secure.encrypt(v.botToken), botId: botIdFromToken, botUsername: check.bot.username,
                channelId: v.channelId, channelTitle: check.chat.title, webhookSecretHash: sha256(webhookSecret),
                requireFbclid: v.requireFbclid, turnstileEnabled: v.turnstileEnabled && turnstileReady, channelUrl: v.channelUrl || '',
                autoRenew: !!(req.body && req.body.autoRenew === true), createKey
            }, price, serviceName, referral);
            if (made.referralInvalid) throw new UserError('This referral code is no longer valid. Remove it or use another one. You were not charged.', 'referralCode', 400, 'bad_referral_code');
            if (made.insufficient) {
                throw new UserError('Not enough balance. A landing page costs \u20B9' + price + ' and your wallet has \u20B9' + Number(made.balance).toFixed(2) + '. Please add balance first.', null, 402, 'insufficient_balance');
            }
            row = made.row; orderId = made.orderId; balanceAfter = made.balance;
        } catch (e) {
            if (e && e.code === '23505') {      // lost a race with another request: report the constraint that really fired (nothing was charged: same transaction)
                if (/create_key/.test(String(e.constraint || ''))) throw new UserError('This landing page was already created. Open Your Landing Pages. You were not charged twice.', null, 409, 'already_created');
                if (/owner_channel/.test(String(e.constraint || ''))) throw new UserError('You already have a landing page for this channel.', 'channelId', 409, 'channel_in_use');
                if (/bot/.test(String(e.constraint || ''))) throw new UserError('This bot is already connected to another project.', 'botToken', 409, 'bot_in_use');
                throw new UserError('This landing page already exists.', null, 409);
            }
            throw e;
        }

        try {
            if (shared) await useSharedWebhook(v.botToken, botIdFromToken);
            else await integ.setWebhook(v.botToken, `${baseUrl}/api/tg/${publicId}`, webhookSecret);
            await store.markWebhook(row.id);
        } catch (e) {
            try { await store.refundPaidProject(row.id, orderId, ownerId, price, serviceName, !!referral); }   // no half-created page and no lost money
            catch (re) { logJson('refund_after_webhook_failure_failed', { project: publicId, owner: String(ownerId), order: String(orderId), message: scrubError(re) }); }
            throw new UserError('Could not connect your bot to this page: ' + scrubError(e) + ' You were not charged.', 'botToken', 502);
        }
        // The purchase is now final (paid + bot connected): ONLY NOW is the referrer's commission credited. A failure here is retried by reconcilePending.
        if (referral) {
            try { await earnStore.confirmCommission(orderId); }
            catch (e) { logJson('commission_confirm_failed', { order: String(orderId), message: scrubError(e) }); }
        }
        if (shared) {
            try { await store.syncBotToken(botIdFromToken, ownerId, row.bot_token_enc); }
            catch (e) { logJson('token_sync_failed', { project: publicId, message: scrubError(e) }); }
        }
        await store.addHistory(row.id, 'created', { channel: v.channelName });
        await store.addHistory(row.id, 'order_created', { orderId: String(orderId) });
        logJson('project_created', { project: publicId, owner: String(ownerId), template: v.templateKey });
        res.json({ ok: true, project: serialize(row), balance: balanceAfter, price, listPrice: LANDING_PAGE_PRICE, discount: referral ? earn.DISCOUNT : 0, pixelVerified: pixel.verified, warning: pixel.warning || undefined });
    }));

    app.get('/api/projects', auth, handle(async (req, res) => {
        needReady();
        const rows = await store.listOwned(req.tgUser.id);
        res.json({ ok: true, projects: rows.map(serialize) });
    }));

    app.get('/api/projects/:id', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const stats = await store.getStats(p.id, 30);
        const analytics = await store.getAnalytics(p.id, ANALYTICS_TZ);
        res.json({
            ok: true, project: serialize(p), stats, analytics,
            adParams: 'landing_page_id=' + p.public_id + '&campaign_id={{campaign.id}}&campaign_name={{campaign.name}}&adset_id={{adset.id}}&adset_name={{adset.name}}&ad_id={{ad.id}}&ad_name={{ad.name}}&utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}'
        });
    }));

    // ----- Your Services: everything this user owns, read from PostgreSQL on every call -----
    const orderCode = (id) => 'GDX-' + String(id).padStart(6, '0');
    app.get('/api/services', auth, handle(async (req, res) => {
        needReady();
        const rows = await store.listOwned(req.tgUser.id);
        const orders = await store.listOrders(req.tgUser.id);
        res.json({
            ok: true,
            landingPages: rows.map(serialize),
            // Other purchased services already in this app (orders that are not landing pages). Nothing is invented.
            otherServices: orders.filter(o => !o.project_public_id && !/^Landing Page/i.test(o.service_name)).map(o => ({
                orderId: String(o.id), orderCode: orderCode(o.id), name: o.service_name, status: o.status, amount: Number(o.amount), createdAt: o.created_at }))
        });
    }));

    function orderView(o) {
        const p = o.project_public_id ? true : false;
        return { id: String(o.id), code: orderCode(o.id), service: o.service_name, amount: Number(o.amount), status: o.status, note: o.note || '',
            createdAt: o.created_at, updatedAt: o.updated_at, landingPageId: p ? o.project_public_id : null,
            pageUrl: p ? `${pageBase}/p/${o.project_public_id}` : null,
            link: p ? buildTrackingUrl(`${pageBase}/p/${o.project_public_id}`, o.project_public_id) : null };
    }
    app.get('/api/my-orders', auth, handle(async (req, res) => {
        needReady();
        res.json({ ok: true, orders: (await store.listOrders(req.tgUser.id)).map(orderView) });
    }));
    // Order details; for a landing-page order also that page's analytics + history. Only the buyer can open it (404 otherwise).
    app.get('/api/my-orders/:id', auth, handle(async (req, res) => {
        needReady();
        const oid = Number(req.params.id);
        const o = Number.isSafeInteger(oid) && oid > 0 ? await store.getOrder(oid, req.tgUser.id) : null;
        if (!o) throw new UserError('Order not found.', null, 404);
        const out = { ok: true, order: orderView(o) };
        if (o.project_public_id) {
            const p = await store.getOwned(o.project_public_id, req.tgUser.id);
            if (p) { out.project = serialize(p); out.analytics = await store.getAnalytics(p.id, ANALYTICS_TZ); out.history = mapHistory(await store.getHistory(p.id, 50)); }
        }
        res.json(out);
    }));
    const maintStore = ctx.maintenanceStore || (ctx.getPool ? maintenance.createStore(ctx.getPool) : null);
    if (maintStore) maintenance.register({ app, auth, handle, needReady, store: maintStore, owned, UserError, getBalance: (id) => store.getBalance(id) });
    const maintenanceTick = maintStore
        ? maintenance.createScheduler({ store: maintStore, notify: ctx.notify, timeZone: ANALYTICS_TZ, isReady: ctx.isDbReady, log: logJson })
        : async () => {};

    app.get('/api/projects/:id/history', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 50, 1), 200);
        res.json({ ok: true, history: mapHistory(await store.getHistory(p.id, limit)) });
    }));

    // Isolated analytics of ONE landing page. owned() = the caller must own it (404 otherwise); every query uses that project's id.
    app.get('/api/projects/:id/analytics', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        res.json({ ok: true, landingPageId: p.public_id, analytics: await store.getAnalytics(p.id, ANALYTICS_TZ) });
    }));

    // Tracking URL; optional custom parameters can be passed as a query string (duplicates are merged, not repeated).
    app.get('/api/projects/:id/tracking-url', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        res.json({ ok: true, landingPageId: p.public_id, trackingUrl: buildTrackingUrl(pageUrl(p), p.public_id, req.query) });
    }));

    // Validation + Meta check shared by the owner PATCH and the admin PATCH, so both follow exactly the same rules.
    // ---- credentials: what the OWNER (or the Super Admin) may read back. Never part of serialize(), never public, never cached, never logged. ----
    function safeDecrypt(enc) { try { return enc ? secure.decrypt(enc) : ''; } catch (e) { return null; } }
    function credentialsView(p) {
        const bot = safeDecrypt(p.bot_token_enc), capi = safeDecrypt(p.capi_token_enc);
        return {
            id: p.public_id, pageName: p.page_name || '', channelName: p.channel_name, channelUrl: p.channel_url || '',
            templateKey: p.template_key, theme: p.theme || {}, content: p.content || {}, imageUrl: p.image_url || '',
            buttonText: p.button_text, headline: p.headline || '', turnstileEnabled: !!p.turnstile_enabled, status: p.status,
            botToken: bot === null ? '' : bot, capiToken: capi === null ? '' : capi,
            botTokenUnreadable: bot === null, capiTokenUnreadable: capi === null,       // key rotated / data damaged: tell the UI instead of failing silently
            botId: String(p.bot_id), botUsername: p.bot_username || '', channelId: String(p.channel_id), channelTitle: p.channel_title || '',
            pixelId: p.pixel_id, testEventCode: p.test_event_code || '', webhookConnected: !!p.webhook_set_at
        };
    }

    // Validates the patch and, when the Telegram bot and/or channel changes, re-verifies it with Telegram BEFORE anything is saved.
    async function preparePatch(p, body) {
        const patch = validateProjectInput(body, true, ctx.findTemplate);
        if (patch.turnstileEnabled && !turnstileReady) patch.turnstileEnabled = false;
        let pixel = null;
        if ((patch.pixelId !== undefined && patch.pixelId !== p.pixel_id) || patch.capiToken) {
            // a changed Pixel or a new token is checked with the same rules as creation BEFORE anything is saved
            const token = patch.capiToken || secure.decrypt(p.capi_token_enc);
            pixel = await integ.checkPixel(patch.pixelId || p.pixel_id, token, { testEventCode: patch.testEventCode !== undefined ? patch.testEventCode : p.test_event_code });
            if (patch.capiToken) patch.capiTokenEnc = secure.encrypt(patch.capiToken);
        }
        delete patch.capiToken;

        let conn = null;
        const oldToken = safeDecrypt(p.bot_token_enc);
        const botChanged = !!patch.botToken && patch.botToken !== oldToken;
        const channelChanged = !!patch.channelId && patch.channelId !== String(p.channel_id);
        if (botChanged || channelChanged) {
            const token = botChanged ? patch.botToken : oldToken;
            if (!token) throw new UserError('The saved bot token cannot be read any more. Paste the bot token again to reconnect this page.', 'botToken', 400);
            const channelId = channelChanged ? patch.channelId : String(p.channel_id);
            const botId = token.split(':')[0];
            if (botChanged && ctx.mainBotId && String(ctx.mainBotId) === botId) bad('botToken', 'This is the GDX admin bot. Every project must use its own separate bot from @BotFather.');
            const clash = (await otherPagesOfBot(botId, p.public_id)).find((h) => String(h.owner_telegram_id) !== String(p.owner_telegram_id) || String(h.channel_id) !== String(channelId));
            if (clash) {
                throw new UserError('This bot is already used by another page for a different owner or channel. Use a separate bot from @BotFather.', 'botToken', 409, 'bot_in_use');
            }
            if (channelChanged && !MULTI_PAGE_PER_CHANNEL) {
                const ch = await store.channelHolder(p.owner_telegram_id, channelId);
                if (ch && ch.public_id !== p.public_id) {
                    throw new UserError(`This owner already has a landing page for that channel ("${ch.page_name || ch.channel_name}"). Edit that page instead.`, 'channelId', 409, 'channel_in_use');
                }
            }
            const check = await integ.verifyBotAndChannel(token, channelId);
            integ.assertBotReady(check);
            if (check.bot.id !== botId) bad('botToken', 'This bot token is not valid.');
            conn = { botChanged, channelChanged, token, oldToken, botId, botUsername: check.bot.username, channelId, channelTitle: check.chat.title };
        }
        delete patch.botToken; delete patch.channelId;
        return { patch, pixel, conn };
    }

    // Writes the patch. If the bot changed: the NEW bot's webhook is registered first, the row is updated in ONE statement, and only then is the
    // old bot's webhook removed. If the row update fails, the new webhook is removed again, so the page keeps working on the old bot.
    async function saveWithConnection(p, prepared, writeFn) {
        const patch = prepared.patch, conn = prepared.conn;
        let webhookSecret = null, shared = false;
        const oldBotId = String(p.bot_id);
        if (conn) {
            if (conn.botChanged) {
                shared = (await otherPagesOfBot(conn.botId, p.public_id)).length > 0;
                webhookSecret = shared ? sharedSecret(conn.token) : secure.randomToken(24);
                try {
                    if (shared) await useSharedWebhook(conn.token, conn.botId);
                    else await integ.setWebhook(conn.token, `${baseUrl}/api/tg/${p.public_id}`, webhookSecret);
                }
                catch (e) { throw new UserError('Could not connect the new bot to this page: ' + scrubError(e) + ' Nothing was changed.', 'botToken', 502); }
                patch.botTokenEnc = secure.encrypt(conn.token);
                patch.botId = conn.botId; patch.botUsername = conn.botUsername; patch.webhookSecretHash = sha256(webhookSecret);
            }
            if (conn.channelChanged) { patch.channelId = conn.channelId; }
            patch.channelTitle = conn.channelTitle;
        }
        let row;
        try { row = await writeFn(patch); }
        catch (e) {
            if (conn && conn.botChanged && !shared && conn.botId !== oldBotId) { try { await integ.deleteWebhook(conn.token); } catch (x) { /* best effort */ } }
            if (e && e.code === '23505') {
                if (/owner_channel/.test(String(e.constraint || ''))) throw new UserError('This owner already has a landing page for that channel.', 'channelId', 409, 'channel_in_use');
                if (/bot/.test(String(e.constraint || ''))) throw new UserError('This bot is already connected to another project.', 'botToken', 409, 'bot_in_use');
            }
            throw e;
        }
        if (conn && conn.botChanged) {
            try { await store.markWebhook(row.id); } catch (e) { /* webhook_set_at is informational */ }
            if (conn.botId === oldBotId) {          // same bot, new token: give it to every page of this bot
                if (shared) await store.syncBotToken(conn.botId, p.owner_telegram_id, row.bot_token_enc);
            } else if (conn.oldToken) {
                try {
                    if ((await otherPagesOfBot(oldBotId, p.public_id)).length) await useSharedWebhook(conn.oldToken, oldBotId);   // other pages still use the old bot
                    else await integ.deleteWebhook(conn.oldToken);
                } catch (e) { /* the old bot may be gone; harmless */ }
            }
        }
        return row;
    }
    const changedFields = (prepared) => {
        const f = Object.keys(prepared.patch).filter(k => !/token|webhook|^botId$|^botUsername$|^channelTitle$/i.test(k));
        if (prepared.conn && prepared.conn.botChanged) f.push('botConnection');
        if (prepared.conn && prepared.conn.channelChanged && !f.includes('channelId')) f.push('channelId');
        return f;
    };

    app.get('/api/projects/:id/credentials', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);          // 404 for anybody who is not the owner (never reveals that the page exists)
        res.set('Cache-Control', 'no-store');
        res.json({ ok: true, credentials: credentialsView(p) });
    }));

    app.patch('/api/projects/:id', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const prepared = await preparePatch(p, req.body);
        const row = await saveWithConnection(p, prepared, (patch) => store.updateOwned(p.public_id, req.tgUser.id, patch));
        await store.addHistory(p.id, 'updated', { fields: changedFields(prepared) });
        res.set('Cache-Control', 'no-store');
        res.json({ ok: true, project: serialize(row), pixelVerified: prepared.pixel ? prepared.pixel.verified : undefined, warning: prepared.pixel && prepared.pixel.warning ? prepared.pixel.warning : undefined });
    }));

    // ----- date-range analytics (Today / Yesterday / 7d / 30d / This month / Custom) -----
    function rangeOf(req) {
        try { return arange.resolveRange(req.query, ANALYTICS_TZ); }
        catch (e) { if (e && e.isRangeError) throw new UserError(e.message, 'range', 400); throw e; }
    }
    app.get('/api/projects/:id/analytics-range', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const range = rangeOf(req);
        const data = await store.getRangeAnalytics(arange.SCOPE_PROJECT(p.id), range, ANALYTICS_TZ);
        res.set('Cache-Control', 'private, max-age=15');
        res.json(Object.assign({ ok: true, timezone: ANALYTICS_TZ, leftWindowMinutes: LEFT_WINDOW_MIN }, data));
    }));
    app.get('/api/landing-pages/range', auth, handle(async (req, res) => {
        needReady();
        const range = rangeOf(req);
        const [data, pg] = await Promise.all([
            store.getRangeAnalytics(arange.SCOPE_OWNER(req.tgUser.id), range, ANALYTICS_TZ),
            store.pageCounts ? store.pageCounts(req.tgUser.id) : Promise.resolve({ total: 0, active: 0 })
        ]);
        res.set('Cache-Control', 'private, max-age=15');
        res.json(Object.assign({ ok: true, timezone: ANALYTICS_TZ, leftWindowMinutes: LEFT_WINDOW_MIN, pages: { total: pg.total, active: pg.active } }, data));
    }));

    // ----- channel logo upload (PNG / JPEG / WebP, max 1 MB, stored in PostgreSQL, served from this app) -----
    const uploadHits = new Map();
    const rawParser = (ctx.express || require('express')).raw({ type: ['image/png', 'image/jpeg', 'image/webp'], limit: LOGO_MAX_BYTES });
    const rawLogo = (req, res, next) => rawParser(req, res, (err) => {
        if (!err) return next();
        const big = err.status === 413 || err.type === 'entity.too.large';
        res.status(big ? 413 : 400).json({ ok: false, field: 'logo', error: big ? 'The logo is too large. Maximum size is 1 MB.' : 'Could not read the image. Use PNG, JPG or WebP.' });
    });
    app.post('/api/projects/:id/logo', auth, rawLogo, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const now = Date.now();
        const hits = (uploadHits.get(req.tgUser.id) || []).filter(t => now - t < 60000);
        if (hits.length >= 15) throw new UserError('Too many uploads. Please wait a minute.', 'logo', 429);
        hits.push(now); uploadHits.set(req.tgUser.id, hits);
        const buf = req.body;
        if (!Buffer.isBuffer(buf) || !buf.length) throw new UserError('Choose an image file (PNG, JPG or WebP).', 'logo');
        if (buf.length > LOGO_MAX_BYTES) throw new UserError('The logo is too large. Maximum size is 1 MB.', 'logo', 413);
        const mime = sniffImage(buf);
        if (!mime) throw new UserError('This file is not a PNG, JPG or WebP image.', 'logo');
        await store.saveLogo(p.id, mime, buf);
        const row = await store.updateOwned(p.public_id, req.tgUser.id, { imageUrl: `/p/${p.public_id}/logo?v=${Date.now()}` });
        await store.addHistory(p.id, 'updated', { fields: ['logo'] });
        res.json({ ok: true, project: serialize(row) });
    }));
    app.delete('/api/projects/:id/logo', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        await store.deleteLogo(p.id);
        const row = await store.updateOwned(p.public_id, req.tgUser.id, { imageUrl: '' });
        await store.addHistory(p.id, 'updated', { fields: ['logo_removed'] });
        res.json({ ok: true, project: serialize(row) });
    }));
    app.get('/p/:publicId/logo', handle(async (req, res) => {
        const l = ctx.isDbReady() && RE.publicId.test(String(req.params.publicId)) ? await store.getLogoByPublicId(req.params.publicId) : null;
        if (!l) return res.status(404).end();
        res.set({ 'Content-Type': l.mime, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=300', 'Content-Security-Policy': "default-src 'none'", 'Content-Disposition': 'inline' });
        res.send(l.data);
    }));

    // ----- Your Landing Pages: this owner's pages + real totals (never another user's) -----
    app.get('/api/landing-pages', auth, handle(async (req, res) => {
        needReady();
        const uid = req.tgUser.id;
        const rows = await store.listOwned(uid);
        const ov = await store.getOverview(uid, ANALYTICS_TZ, 14);
        const byId = new Map(ov.pages.map(r => [r.public_id, r]));
        const pages = rows.map(r => {
            const o = serialize(r), s = byId.get(r.public_id) || {};
            o.stats = { joins: Number(s.joins || 0), joinsToday: Number(s.joins_today || 0), clicks: Number(s.clicks || 0), visitors: Number(s.visitors || 0), lastJoinAt: s.last_join || null };
            return o;
        });
        const sum = (k) => pages.reduce((a, x) => a + x.stats[k], 0);
        const best = pages.slice().sort((a, b) => b.stats.joins - a.stats.joins)[0];
        res.json({
            ok: true, pages,
            overview: {
                timezone: ANALYTICS_TZ, totalPages: pages.length, activePages: pages.filter(x => x.status === 'active').length,
                totalJoins: sum('joins'), todayJoins: sum('joinsToday'), totalClicks: sum('clicks'), visitors: sum('visitors'),
                conversionRate: pct(sum('joins'), sum('visitors')),
                series: ov.series.map(r => ({ day: r.day, joins: Number(r.joins) })),
                best: best && best.stats.joins > 0 ? { id: best.id, name: best.displayName, joins: best.stats.joins } : null
            }
        });
    }));

    app.delete('/api/projects/:id', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const siblings = await otherPagesOfBot(p.bot_id, p.public_id);
        try {
            const token = secure.decrypt(p.bot_token_enc);
            if (siblings.length) await useSharedWebhook(token, String(p.bot_id));      // keep the other pages connected
            else await integ.deleteWebhook(token);
        } catch (e) { /* best effort */ }
        await store.deleteOwned(p.public_id, req.tgUser.id);
        logJson('project_deleted', { project: p.public_id });
        res.json({ ok: true });
    }));

    // Live check of the bot / channel / webhook connection of one project
    app.post('/api/projects/:id/check', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        const token = secure.decrypt(p.bot_token_enc);
        let v = null, error = '';
        try { v = await integ.verifyBotAndChannel(token, String(p.channel_id)); } catch (e) { error = e.message || 'Check failed'; }
        let webhookOk = false, pending = 0, lastError = '';
        try {
            const w = await integ.getWebhookInfo(token);
            webhookOk = w.url === `${baseUrl}/api/tg/${p.public_id}` || w.url === sharedUrl(p.bot_id);
            pending = w.pending_update_count || 0;
            lastError = w.last_error_message || '';
        } catch (e) { /* ignore */ }
        res.json({ ok: true, botOk: !!v, botUsername: v ? v.bot.username : p.bot_username, channelTitle: v ? v.chat.title : p.channel_title,
            isAdmin: !!(v && v.isAdmin), canInvite: !!(v && v.canInvite), webhookOk, pendingUpdates: pending, webhookError: lastError, error });
    }));

    // Sends a test Subscribe. It goes to the Meta "Test Events" tab ONLY (needs a Test Event Code),
    // so it can never be counted as a real conversion.
    app.post('/api/projects/:id/test-event', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        if (!p.test_event_code) {
            throw new UserError('Add a Test Event Code first (Edit project). Open Events Manager > Test Events to copy it.', 'testEventCode');
        }
        const eventId = 'test_' + secure.randomToken(6);
        const event = integ.buildSubscribeEvent({
            userId: 'test_' + p.public_id, eventId, eventTime: Math.floor(Date.now() / 1000),
            sourceUrl: pageUrl(p), attribution: {}
        });
        const r = await integ.sendEvents({ pixelId: p.pixel_id, accessToken: secure.decrypt(p.capi_token_enc), events: [event], testEventCode: p.test_event_code });
        await store.logCapi({ projectId: p.id, kind: 'test', eventId, ok: r.ok, httpStatus: r.httpStatus, eventsReceived: r.eventsReceived, fbtraceId: r.fbtraceId, error: r.error });
        logJson('capi', { project: p.public_id, kind: 'test', ok: r.ok, http: r.httpStatus, received: r.eventsReceived, fbtrace: r.fbtraceId, error: r.error || undefined });
        if (!r.ok) throw new UserError('Meta did not accept the test event: ' + (r.error || 'unknown error'), null, 502);
        res.json({ ok: true, eventsReceived: r.eventsReceived, fbtraceId: r.fbtraceId });
    }));

    app.get('/api/projects/:id/html', auth, handle(async (req, res) => {
        needReady();
        const p = await owned(req);
        res.set('Content-Disposition', `attachment; filename="gdx-landing-${p.public_id}.html"`);
        res.type('html').send(renderProjectPage(p, { apiBase: pageBase, turnstileSiteKey: turnstileReady ? turnstile.siteKey : '' }));
    }));

    // ----- SUPER ADMIN (see admin-users.js). Only mounted when server.js hands over the existing admin check. -----
    if (ctx.admin && ctx.getPool) {
        adminUsers.register({
            app, auth, adminOnly: ctx.admin.requireAdmin, isAdminId: ctx.admin.isAdminId, store, getPool: ctx.getPool,
            serialize, pageUrl, preparePatch, validate: (b) => validateProjectInput(b, true, ctx.findTemplate), rawLogo, sniffImage,
            logoMaxBytes: LOGO_MAX_BYTES, analyticsTz: ANALYTICS_TZ, mapHistory, needReady, handle, clientIp, log: logJson,
            credentialsView, saveWithConnection, changedFields, leftWindowMin: LEFT_WINDOW_MIN
        });
    }

    return {
        whenIdle: () => Promise.allSettled([...pending]),
        retryPending,
        maintenanceTick: () => track(maintenanceTick()),
        pendingCount: () => pending.size
    };
}

// ---------------- Production entry ----------------

function setup(app, deps) {
    const store = createPgStore(deps.getPool);
    const mainBotId = String(deps.mainBotToken || '').split(':')[0];
    const api = mount(app, {
        store,
        requireTelegramAuth: deps.requireTelegramAuth,
        ensureUser: deps.ensureUser,
        findTemplate: deps.findTemplate,
        isDbReady: deps.isDbReady,
        sendStatic: deps.sendStatic,
        baseUrl: deps.baseUrl,
        pageBaseUrl: deps.pageBaseUrl || process.env.PUBLIC_BASE_URL || deps.baseUrl,
        mainBotId,
        notify: deps.notify,
        getPool: deps.getPool,
        admin: deps.admin       // { requireAdmin, isAdminId } = the EXISTING ADMIN_TELEGRAM_ID check from server.js
    });

    // Graceful shutdown: stop accepting requests, finish in-flight CAPI sends, close the DB pool.
    let server = null;
    const origListen = app.listen.bind(app);
    app.listen = function () { server = origListen.apply(app, arguments); return server; };
    let closing = false;
    async function shutdown(signal) {
        if (closing) return;
        closing = true;
        logJson('shutdown', { signal });
        const force = setTimeout(() => process.exit(1), 10000);
        force.unref();
        try {
            if (server) await new Promise(r => server.close(r));
            await api.whenIdle();
            const pool = deps.getPool();
            if (pool) await pool.end();
        } catch (e) { /* ignore */ }
        process.exit(0);
    }
    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));

    return {
        async init() {
            try {
                const pool = deps.getPool();
                if (!pool) return;
                await initProjectSchema(pool);
                try { await adminUsers.initAdminSchema(pool); }      // one additive audit table; a failure here never affects the rest
                catch (e) { console.error('Admin audit table setup failed (admin edits still work, they just are not logged):', scrubError(e)); }
                try { await adminCenter.initCenterSchema(pool); }      // two nullable columns on transactions + indexes; additive only
                catch (e) { console.error('Admin center schema setup failed (balance changes stay disabled until it succeeds):', scrubError(e)); }
                try {
                    await earn.initSchema(pool);                       // new referral_* tables only; nothing existing is altered
                    const es = earn.createStore(() => pool);
                    const made = await es.backfillCodes();             // every existing user receives a unique referral code
                    if (made) console.log('Referral codes created for existing users:', made);
                    const rt = setInterval(() => { es.reconcilePending().catch(() => {}); }, 5 * 60 * 1000); rt.unref();
                    setTimeout(() => { es.reconcilePending().catch(() => {}); }, 30000).unref();
                } catch (e) { console.error('Resell & Earn setup failed (purchases without a referral code are unaffected):', scrubError(e)); }
                const timer = setInterval(() => { api.retryPending().catch(() => {}); }, RETRY_POLL_MS);
                timer.unref();
                setTimeout(() => api.retryPending().catch(() => {}), 15000).unref();   // pick up anything left over from a restart
                // maintenance: auto-renewals, 3-day reminders, notifications. All state is in PostgreSQL, so restarts are safe.
                const mt = setInterval(() => { api.maintenanceTick().catch(() => {}); }, 60 * 1000); mt.unref();
                setTimeout(() => api.maintenanceTick().catch(() => {}), 20000).unref();
                if (!secure.isEncryptionReady()) {
                    console.error('WARNING: TOKEN_ENCRYPTION_KEY is missing or invalid. Projects cannot be created until it is set in Railway > Variables.');
                }
            } catch (e) {
                // The project feature must never take the rest of GDX STORE down.
                console.error('Project feature setup failed (the rest of the app keeps working):', scrubError(e));
            }
        }
    };
}

module.exports = { LANDING_PAGE_PRICE, mapHistory, classifySource, shapeAnalytics, setup, mount, normalizeAttribution, isBotUa, validateProjectInput, clientIp, createPgStore, buildTrackingUrl, pct, sniffImage };
