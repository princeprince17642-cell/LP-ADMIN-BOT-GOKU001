'use strict';
// Date-range analytics (Today / Yesterday / Last 7 / Last 30 / This month / Custom) for landing pages.
//
// Every number comes from the real tables: track_events (views, JOIN NOW clicks), visitors, join_events (verified Telegram join
// requests written by the webhook). Nothing is estimated and nothing is hard-coded.
//
// Definitions (identical to the existing per-page analytics in projects.js):
//   visitors          = distinct visitors that produced a view or click event in the range
//   clicks            = every tracked JOIN NOW click in the range
//   joinRequests      = rows in join_events created in the range (only requests that came through OUR unique invite links)
//   clickedButLeft    = visitors whose LAST click falls in the range, who have NO join_events row (at any time), and whose last click is
//                       older than the attribution window. Someone whose request arrives later is never counted as left.
//   clickedPending    = same, but still inside the window (could still join). Shown separately, never counted as left.

const MAX_DAYS = 366;
const RE_DAY = /^\d{4}-\d{2}-\d{2}$/;
const PRESETS = ['today', 'yesterday', '7d', '30d', 'month', 'custom'];

function pad(n) { return String(n).padStart(2, '0'); }

// "Today" as a calendar date in the given IANA time zone (falls back to UTC for an invalid zone).
function todayIn(tz, now) {
    const d = now instanceof Date ? now : new Date();
    try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
        const get = (t) => parts.find((p) => p.type === t).value;
        return get('year') + '-' + get('month') + '-' + get('day');
    } catch (e) {
        return d.toISOString().slice(0, 10);
    }
}
function addDays(day, n) {
    const [y, m, d] = day.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d + n));
    return dt.getUTCFullYear() + '-' + pad(dt.getUTCMonth() + 1) + '-' + pad(dt.getUTCDate());
}
function validDay(s) {
    if (!RE_DAY.test(String(s))) return false;
    const [y, m, d] = String(s).split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
function diffDays(a, b) {
    const t = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
    return Math.round((t(b) - t(a)) / 86400000);
}

// query: { range, from, to }.  Returns { key, from, to, days } or throws an Error with .isRangeError.
function resolveRange(query, tz, now) {
    const q = query || {};
    const key = PRESETS.includes(String(q.range)) ? String(q.range) : '7d';
    const today = todayIn(tz || 'UTC', now);
    let from, to;
    if (key === 'today') { from = today; to = today; }
    else if (key === 'yesterday') { from = to = addDays(today, -1); }
    else if (key === '7d') { to = today; from = addDays(today, -6); }
    else if (key === '30d') { to = today; from = addDays(today, -29); }
    else if (key === 'month') { to = today; from = today.slice(0, 8) + '01'; }
    else {
        from = String(q.from || ''); to = String(q.to || '');
        if (!validDay(from) || !validDay(to)) { const e = new Error('Choose a valid start and end date.'); e.isRangeError = true; throw e; }
        if (from > to) { const e = new Error('The start date must be before the end date.'); e.isRangeError = true; throw e; }
        if (to > today) to = today;                       // the future has no data
        if (from > to) { const e = new Error('The start date cannot be in the future.'); e.isRangeError = true; throw e; }
    }
    const days = diffDays(from, to) + 1;
    if (days > MAX_DAYS) { const e = new Error('The date range can be at most ' + MAX_DAYS + ' days.'); e.isRangeError = true; throw e; }
    return { key, from, to, days };
}

// scope = { cond: "<sql using alias placeholder {a}>", params: [...] }.  Parameters $1..$4 are reserved: tz, from, to, windowMin.
// Scope params therefore start at $5.
const SCOPE_PROJECT = (projectId) => ({ cond: (a) => `${a}.project_id = $5`, params: [projectId] });
const SCOPE_OWNER = (ownerId) => ({ cond: (a) => `${a}.project_id IN (SELECT id FROM projects WHERE owner_telegram_id = $5)`, params: [ownerId] });
const SCOPE_PLATFORM = () => ({ cond: () => 'TRUE', params: [] });

function rangeQueries(scope) {
    const lo = `(($2::date)::timestamp AT TIME ZONE $1::text)`;
    const hi = `((($3::date) + 1)::timestamp AT TIME ZONE $1::text)`;
    const sc = (a) => scope.cond(a);

    const series = `
        WITH days AS (
            SELECT d::date AS day FROM generate_series($2::date, $3::date, INTERVAL '1 day') d
        ), ev AS (
            SELECT (e.created_at AT TIME ZONE $1::text)::date AS day,
                   COUNT(*) FILTER (WHERE e.kind = 'view')  AS views,
                   COUNT(*) FILTER (WHERE e.kind = 'click') AS clicks,
                   COUNT(DISTINCT e.visitor_id)             AS visitors
            FROM track_events e
            WHERE ${sc('e')} AND e.created_at >= ${lo} AND e.created_at < ${hi}
            GROUP BY 1
        ), jr AS (
            SELECT (j.created_at AT TIME ZONE $1::text)::date AS day, COUNT(*) AS joins
            FROM join_events j
            WHERE ${sc('j')} AND j.created_at >= ${lo} AND j.created_at < ${hi}
            GROUP BY 1
        ), lc AS (
            SELECT e.visitor_id, MAX(e.created_at) AS last_click
            FROM track_events e
            WHERE ${sc('e')} AND e.kind = 'click'
            GROUP BY e.visitor_id
        ), cl AS (
            SELECT (lc.last_click AT TIME ZONE $1::text)::date AS day,
                   COUNT(*) FILTER (WHERE lc.last_click <  NOW() - ($4::int * INTERVAL '1 minute')) AS left_n,
                   COUNT(*) FILTER (WHERE lc.last_click >= NOW() - ($4::int * INTERVAL '1 minute')) AS pending_n
            FROM lc
            WHERE lc.last_click >= ${lo} AND lc.last_click < ${hi}
              AND NOT EXISTS (SELECT 1 FROM join_events j WHERE j.visitor_id = lc.visitor_id)
            GROUP BY 1
        )
        SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
               COALESCE(ev.views, 0) AS views, COALESCE(ev.clicks, 0) AS clicks, COALESCE(ev.visitors, 0) AS visitors,
               COALESCE(jr.joins, 0) AS joins, COALESCE(cl.left_n, 0) AS left_n, COALESCE(cl.pending_n, 0) AS pending_n
        FROM days
        LEFT JOIN ev ON ev.day = days.day
        LEFT JOIN jr ON jr.day = days.day
        LEFT JOIN cl ON cl.day = days.day
        ORDER BY days.day`;

    // Distinct visitors across the WHOLE range (the sum of daily distincts would count a returning visitor twice).
    const unique = `
        SELECT COUNT(DISTINCT e.visitor_id) AS visitors
        FROM track_events e
        WHERE ${sc('e')} AND e.created_at >= ${lo} AND e.created_at < ${hi}
          AND $4::int IS NOT NULL`;      // PostgreSQL rejects a bound parameter that no part of the statement refers to
    // Classification of the same join_events rows that drive Meta delivery, plus requests that bypassed our links.
    const inRange = (a) => `${sc(a)} AND ${a}.created_at >= ${lo} AND ${a}.created_at < ${hi}`;
    const meta = ['fbclid', 'fbc', 'campaign_id', 'adset_id', 'ad_id'].map((k) => `COALESCE(j.attribution->>'${k}','') <> ''`).join(' OR ');
    const sources = `
        SELECT COUNT(*) FILTER (WHERE ${meta}) AS meta_attributed,
               COUNT(*) FILTER (WHERE NOT (${meta})) AS other_via_page,
               COUNT(*) FILTER (WHERE j.status = 'sent') AS meta_sent,
               (SELECT COUNT(*) FROM join_unmatched u WHERE ${inRange('u')}
                   AND NOT EXISTS (SELECT 1 FROM join_events x WHERE x.project_id = u.project_id AND x.chat_id = u.chat_id AND x.telegram_user_id = u.telegram_user_id)) AS unmatched
        FROM join_events j
        WHERE ${inRange('j')} AND $4::int IS NOT NULL`;
    return { series, unique, sources };
}

function shapeRange(range, seriesRows, uniqueRow, extra) {
    const n = (x) => Number(x || 0);
    const series = (seriesRows || []).map((r) => ({
        day: r.day, views: n(r.views), clicks: n(r.clicks), visitors: n(r.visitors),
        joinRequests: n(r.joins), clickedButLeft: n(r.left_n), clickedPending: n(r.pending_n)
    }));
    const sum = (k) => series.reduce((a, r) => a + r[k], 0);
    const totals = {
        visitors: n(uniqueRow && uniqueRow.visitors), pageViews: sum('views'), clicks: sum('clicks'),
        joinRequests: sum('joinRequests'), clickedButLeft: sum('clickedButLeft'), clickedPending: sum('clickedPending')
    };
    return Object.assign({ range, totals, series }, extra || {});
}

// q(text, params) -> { rows }.  Returns the full range analytics for one scope.
async function loadRange(q, scope, range, tz, windowMin) {
    const sqls = rangeQueries(scope);
    const params = [tz, range.from, range.to, windowMin].concat(scope.params);
    const [s, u] = await Promise.all([q(sqls.series, params), q(sqls.unique, params)]);
    let extra;
    try {
        const c = (await q(sqls.sources, params)).rows[0];
        if (c) extra = { sources: { metaAttributed: Number(c.meta_attributed), metaSent: Number(c.meta_sent), otherViaPage: Number(c.other_via_page), unmatched: Number(c.unmatched) } };
    } catch (e) { console.error('Join source breakdown unavailable:', e.message); }      // never breaks the main numbers
    return shapeRange(range, s.rows, u.rows[0], extra);
}

module.exports = { resolveRange, loadRange, shapeRange, rangeQueries, todayIn, addDays, validDay, diffDays, SCOPE_PROJECT, SCOPE_OWNER, SCOPE_PLATFORM, MAX_DAYS, PRESETS };
