/* admin-ui.js - SUPER ADMIN screens (Users, User profile, all Landing Pages, full page editor, preview).
   Opened from the admin-only panel in the Account tab. Reuses the look of projects-ui.js (its stylesheet is shared).
   Security note: this file only draws screens. Every request goes to /api/admin/*, which the server protects with the
   existing ADMIN_TELEGRAM_ID check; a non-admin who loads this file still gets 403 from every call. */
(function () {
  'use strict';

  var tg = window.Telegram && window.Telegram.WebApp;
  var TEMPLATES = [], cfg = null, root, body, titleEl, stack = [];
  var US = { q: '', sort: 'newest', filter: 'all' };          // users list state (kept while you go back and forth)
  var PS = { q: '', status: '', sort: 'newest', owner: '' };   // landing pages list state
  var pendingLogo = null, removeLogo = false, logoObjUrl = '';
  var LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'], LOGO_MAX = 1024 * 1024;

  // ---------- helpers ----------
  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function $(id) { return document.getElementById(id); }
  function tplName(k) { for (var i = 0; i < TEMPLATES.length; i++) if (TEMPLATES[i].key === k) return TEMPLATES[i].name; return k; }
  function n(v) { return (v === null || v === undefined) ? '&mdash;' : Number(v).toLocaleString('en-IN'); }
  function rate(r) { return (r === null || r === undefined) ? '&mdash;' : r + '%'; }
  function money(v) { return '&#8377;' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? '&mdash;' : esc(d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })); }
  function fmtDay(iso) { var d = new Date(iso); return isNaN(d) ? '&mdash;' : esc(d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })); }
  function errText(e) { return (e && e.name === 'TypeError') ? 'Network problem. Please try again.' : (e && e.message) || 'Something went wrong.'; }
  function headers(extra) { var h = { 'X-Telegram-Init-Data': tg ? tg.initData : '' }; for (var k in (extra || {})) h[k] = extra[k]; return h; }

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: headers() };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Request failed'); e.field = d.field; e.status = res.status; throw e; }
        return d;
      }, function () { var e = new Error('Unexpected server response'); e.status = res.status; throw e; });
    });
  }
  var toastTimer;
  function toast(msg, kind) {
    var t = $('toast');
    if (!t) {
      t = document.createElement('div'); t.id = 'toast'; t.className = 'toast';
      t.setAttribute('style', 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:100000;background:#1b2440;color:#fff;padding:12px 18px;border-radius:12px;max-width:86%;font-size:14px;display:none');
      document.body.appendChild(t);
    }
    if (t.getAttribute('style') && /display:none/.test(t.getAttribute('style'))) t.style.display = 'block';
    t.style.zIndex = '100000';
    t.textContent = msg; t.className = 'toast show ' + (kind || '');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, 3400);
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast('Copied', 'ok'); }, function () { toast(text, ''); });
    else toast(text, '');
  }
  function openLink(url) { if (!/^https?:\/\//i.test(String(url))) return; if (tg && tg.openLink) tg.openLink(url); else window.open(url, '_blank', 'noopener'); }
  function confirmBox(msg, yes) {
    if (tg && tg.showConfirm) tg.showConfirm(msg, function (ok) { if (ok) yes(); });
    else if (window.confirm(msg)) yes();
  }
  function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }

  // ---------- styles (only what the shared projects-ui stylesheet does not have) ----------
  var CSS = '' +
    '.ga-kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid rgba(255,255,255,.06);font-size:13px}' +
    '.ga-kv:first-of-type{border-top:0}.ga-kv span{color:#7f8cab;flex:0 0 auto}.ga-kv b{font-weight:600;text-align:right;word-break:break-all;min-width:0}' +
    '.ga-chips{display:flex;gap:8px;overflow-x:auto;padding:2px 0 10px;-webkit-overflow-scrolling:touch}.ga-chips .gp-chip{flex:0 0 auto;white-space:nowrap}' +
    '.ga-tag{display:inline-block;padding:3px 9px;border-radius:6px;font-size:9px;font-weight:800;letter-spacing:.1em;color:#93c5fd;background:rgba(59,130,246,.14)}' +
    '.ga-tag.warn{color:#fbbf24;background:rgba(245,158,11,.14)}.ga-tag.good{color:#4ade80;background:rgba(34,197,94,.14)}' +
    '.ga-row{display:flex;gap:10px;align-items:center;min-width:0}.ga-grow{flex:1;min-width:0}' +
    '.ga-name{display:block;font-size:15px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.ga-mono{font:11.5px ui-monospace,Menlo,Consolas,monospace;color:#93c5fd;word-break:break-all}' +
    '.ga-pv iframe{width:100%;height:100%;border:0;background:#fff}' +
    '.ga-sel{width:100%;padding:12px 14px;border-radius:13px;border:1px solid rgba(139,120,255,.25);background:rgba(5,7,18,.75);color:#fff;font:inherit;font-size:14px}' +
    '.ga-det summary{cursor:pointer;font-size:12px;font-weight:800;letter-spacing:.16em;color:#7f8cab;list-style:none}.ga-det summary::-webkit-details-marker{display:none}' +
    '.ga-more{margin-top:12px}.ga-warn{color:#fbbf24}.ga-good{color:#4ade80}.ga-bad{color:#f87171}' +
    '@media (min-width:768px){.ga-2col{display:grid;grid-template-columns:1fr 1fr;gap:12px}.ga-2col>.gp-card{margin-bottom:0}}';

  function ensureDom() {
    if (root) return;
    if (window.GDXProjects && window.GDXProjects.ensureStyles) window.GDXProjects.ensureStyles();
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'gdxadm'; root.className = 'gp'; root.hidden = true;
    root.setAttribute('style', 'z-index:93');
    root.innerHTML = '<div class="gp-top"><button type="button" class="gp-back" id="gaBack"><i>&#8249;</i>BACK</button><div class="gp-title" id="gaTitle"></div></div><div class="gp-body" id="gaBody"></div>';
    document.body.appendChild(root);
    body = $('gaBody'); titleEl = $('gaTitle');
    $('gaBack').addEventListener('click', back);
  }

  // ---------- navigation ----------
  function onTgBack() { back(); }
  function show() {
    ensureDom();
    if (root.hidden) {
      root.hidden = false; document.body.style.overflow = 'hidden';
      if (tg && tg.BackButton) { tg.BackButton.show(); tg.BackButton.onClick(onTgBack); }
    }
  }
  function dropLogoPreview() {
    pendingLogo = null; removeLogo = false;
    if (logoObjUrl) { try { URL.revokeObjectURL(logoObjUrl); } catch (e) { /* ignore */ } logoObjUrl = ''; }
  }
  function close() {
    if (!root || root.hidden) return;
    dropLogoPreview();
    root.hidden = true; document.body.style.overflow = ''; stack = [];
    if (tg && tg.BackButton) { tg.BackButton.offClick(onTgBack); tg.BackButton.hide(); }
  }
  function push(screen, args, replace) { if (replace) stack.pop(); stack.push({ screen: screen, args: args || {} }); render(); }
  function back() { if (stack.length <= 1) { close(); return; } stack.pop(); render(); }
  function render() {
    var cur = stack[stack.length - 1];
    body.scrollTop = 0;
    ({ home: renderHome, users: renderUsers, user: renderUser, pages: renderPages, page: renderPage, edit: renderEdit, preview: renderPreview, saved: renderSaved }[cur.screen] || renderHome)(cur.args);
  }
  function retryBox(fn, e) {
    body.innerHTML = '<div class="gp-empty">' + esc(errText(e)) + (e && e.status === 403 ? '<br>This area is only for the authorized admin.' : '') + '<br><br><button type="button" class="gp-btn sm ghost" id="ga-retry">TRY AGAIN</button></div>';
    var r = $('ga-retry'); if (r) r.addEventListener('click', fn);
  }

  // ---------- small building blocks ----------
  function avatarOf(p, size) {
    var s = size || 44, st = 'width:' + s + 'px;height:' + s + 'px;border-radius:50%;flex:0 0 ' + s + 'px;';
    if (p && p.imageUrl) return '<img src="' + esc(p.imageUrl) + '" alt="" referrerpolicy="no-referrer" style="' + st + 'object-fit:cover;background:#111">';
    var ch = (Array.from(String((p && (p.displayName || p.channelName)) || 'G').trim())[0] || 'G').toUpperCase();
    return '<div style="' + st + 'display:grid;place-items:center;background:linear-gradient(135deg,#6366f1,#ec4899);font-weight:800">' + esc(ch) + '</div>';
  }
  function userAvatar(u, size) {
    var s = size || 44, ch = (Array.from(String(u.fullName || u.username || 'U').trim())[0] || 'U').toUpperCase();
    return '<div style="width:' + s + 'px;height:' + s + 'px;border-radius:50%;flex:0 0 ' + s + 'px;display:grid;place-items:center;background:linear-gradient(135deg,#3b82f6,#8b5cf6);font-weight:800">' + esc(ch) + '</div>';
  }
  function kv(k, v) { return '<div class="ga-kv"><span>' + k + '</span><b>' + v + '</b></div>'; }
  function tile(label, v, sub) { return '<div class="gp-tile"><small>' + label + '</small><b>' + v + '</b>' + (sub ? '<div class="gp-tsub">' + sub + '</div>' : '') + '</div>'; }
  function chipsHtml(list, current, attr) {
    return '<div class="ga-chips">' + list.map(function (x) { return '<button type="button" class="gp-chip' + (x[0] === current ? ' on' : '') + '" ' + attr + '="' + esc(x[0]) + '">' + esc(x[1]) + '</button>'; }).join('') + '</div>';
  }
  function statusChip(s) { return '<span class="gp-chip2 ' + esc(s) + '">' + esc(String(s).toUpperCase()) + '</span>'; }
  function loadTemplates() {
    if (TEMPLATES.length) return Promise.resolve();
    return fetch('/api/landing/templates').then(function (r) { return r.json(); }).then(function (d) { if (d && d.templates) TEMPLATES = d.templates; }).catch(function () {});
  }
  function ownerLine(o) {
    if (!o) return '';
    return esc(o.fullName || 'Telegram user') + (o.username ? ' &middot; @' + esc(o.username) : '') + ' &middot; ID ' + esc(o.telegramId);
  }

  // ---------- HOME ----------
  function renderHome() {
    titleEl.textContent = 'SUPER ADMIN';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/admin/overview').then(function (d) {
      var o = d.overview;
      body.innerHTML = '<div class="gp-note">Every user and every landing page on the platform, read live from the database. Changes you save here update the original page and its public link.</div>' +
        '<div class="gp-grid" style="margin-bottom:14px">' + tile('REGISTERED USERS', n(o.users)) + tile('LANDING PAGES', n(o.pages), n(o.owners) + ' owners') + tile('ACTIVE PAGES', n(o.activePages)) + tile('PAUSED PAGES', n(o.pausedPages)) + '</div>' +
        '<button type="button" class="gp-btn gold wide" id="ga-users" style="margin-bottom:10px">USERS</button>' +
        '<button type="button" class="gp-btn wide" id="ga-pages">ALL LANDING PAGES</button>';
      $('ga-users').addEventListener('click', function () { push('users'); });
      $('ga-pages').addEventListener('click', function () { PS.owner = ''; push('pages'); });
    }).catch(function (e) { retryBox(renderHome, e); });
  }

  // ---------- USERS ----------
  var U_FILTERS = [['all', 'All'], ['with_pages', 'With pages'], ['active_pages', 'Active pages'], ['paused_pages', 'Paused pages'], ['no_pages', 'No pages']];
  var U_SORTS = [['newest', 'Newest'], ['oldest', 'Oldest'], ['recent', 'Last seen'], ['pages', 'Most pages'], ['balance', 'Balance'], ['name', 'Name']];

  function renderUsers() {
    titleEl.textContent = 'USERS';
    body.innerHTML = '<input type="text" id="ga-q" placeholder="Search Telegram ID, @username, name or page..." autocomplete="off" value="' + esc(US.q) + '" style="margin-bottom:10px">' +
      chipsHtml(U_FILTERS, US.filter, 'data-f') + chipsHtml(U_SORTS, US.sort, 'data-s') + '<div id="ga-count" class="gp-sub"></div><div id="ga-list" class="gp-list"></div><div id="ga-more"></div>';
    $('ga-q').addEventListener('input', debounce(function () { US.q = this.value.trim(); loadUsers(1); }, 350));
    body.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { US.filter = b.getAttribute('data-f'); renderUsers(); }); });
    body.querySelectorAll('[data-s]').forEach(function (b) { b.addEventListener('click', function () { US.sort = b.getAttribute('data-s'); renderUsers(); }); });
    loadUsers(1);
  }
  function loadUsers(page) {
    var list = $('ga-list'); if (!list) return;
    if (page === 1) list.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/admin/users?page=' + page + '&sort=' + encodeURIComponent(US.sort) + '&filter=' + encodeURIComponent(US.filter) + '&q=' + encodeURIComponent(US.q)).then(function (d) {
      if (!$('ga-list')) return;     // the user already left this screen
      $('ga-count').textContent = d.total + ' user' + (d.total === 1 ? '' : 's') + (US.q ? ' match' : ' registered');
      var html = d.users.map(function (u) {
        return '<button type="button" class="gp-item" data-u="' + esc(u.telegramId) + '">' + userAvatar(u, 42) +
          '<span class="ga-grow"><b class="ga-name">' + esc(u.fullName || 'Telegram user') + '</b><span>' + (u.username ? '@' + esc(u.username) : 'no username') + ' &middot; ID ' + esc(u.telegramId) + '</span>' +
          '<span>' + n(u.pagesTotal) + ' page' + (u.pagesTotal === 1 ? '' : 's') + ' &middot; ' + n(u.joinRequests) + ' join req. &middot; joined ' + fmtDay(u.registeredAt) + '</span></span>' +
          '<i style="font-style:normal;font-size:22px;color:#7f8cab">&#8250;</i></button>';
      }).join('');
      if (page === 1) list.innerHTML = html || '<div class="gp-empty">No user matches.</div>'; else list.insertAdjacentHTML('beforeend', html);
      var shown = (page - 1) * d.limit + d.users.length;
      $('ga-more').innerHTML = shown < d.total ? '<button type="button" class="gp-btn ghost wide ga-more" id="ga-loadmore">LOAD MORE (' + (d.total - shown) + ' left)</button>' : '';
      if ($('ga-loadmore')) $('ga-loadmore').addEventListener('click', function () { this.disabled = true; loadUsers(page + 1); });
      list.querySelectorAll('[data-u]').forEach(function (b) { b.onclick = function () { push('user', { id: b.getAttribute('data-u') }); }; });
    }).catch(function (e) { if ($('ga-list')) $('ga-list').innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '</div>'; });
  }

  // ---------- USER PROFILE ----------
  var ACC = { has_active_pages: ['HAS ACTIVE PAGES', 'good'], all_pages_paused: ['ALL PAGES PAUSED', 'warn'], no_pages: ['NO LANDING PAGES YET', ''] };
  var ACT = { page_view: 'Page opened', join_click: 'JOIN NOW clicked', join_request: 'Join Request received', created: 'Landing page created', updated: 'Landing page updated', capi_sent: 'Meta Subscribe sent', capi_failed: 'Meta Subscribe failed', capi_retry: 'Meta Subscribe will retry', capi_skipped: 'Join Request saved (not from a Meta ad)', order_created: 'Order created' };
  var ADM = { landing_page_updated: 'Admin edited the page', landing_page_logo_changed: 'Admin changed the logo', landing_page_logo_removed: 'Admin removed the logo' };

  function pageCard(p, showOwner) {
    return '<div class="gp-card"><div class="ga-row">' + avatarOf(p, 46) +
      '<div class="ga-grow"><b class="ga-name">' + esc(p.displayName) + '</b><div class="gp-sub" style="margin:2px 0 0">' +
      (showOwner ? 'Owner: ' + ownerLine(p.owner) + '<br>' : '') + 'Channel: ' + esc(p.channelName) + '<br>Design: ' + esc(tplName(p.templateKey)) + '<br>ID: <span class="ga-mono">' + esc(p.id) + '</span></div></div>' + statusChip(p.status) + '</div>' +
      '<div class="gp-sub" style="margin:8px 0 0">' + n(p.stats.joins) + ' join requests &middot; ' + n(p.stats.clicks) + ' clicks &middot; ' + n(p.stats.visitors) + ' visitors<br>Created ' + fmtDay(p.createdAt) + ' &middot; Modified ' + fmtDay(p.updatedAt) + '</div>' +
      '<div class="gp-url" style="margin-top:8px"><span style="flex:1">' + esc(p.pageUrl) + '</span></div>' +
      '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm" data-edit="' + esc(p.id) + '" style="flex:1">EDIT</button>' +
      '<button type="button" class="gp-btn sm green" data-view="' + esc(p.id) + '" style="flex:1">DETAILS</button>' +
      '<button type="button" class="gp-btn sm ghost" data-prev="' + esc(p.id) + '" style="flex:1">PREVIEW</button></div></div>';
  }
  function bindPageCards(pages) {
    function by(id) { for (var i = 0; i < pages.length; i++) if (pages[i].id === id) return pages[i]; return null; }
    body.querySelectorAll('[data-edit]').forEach(function (b) { b.onclick = function () { var p = by(b.getAttribute('data-edit')); if (p) push('edit', { project: p }); }; });
    body.querySelectorAll('[data-view]').forEach(function (b) { b.onclick = function () { push('page', { id: b.getAttribute('data-view') }); }; });
    body.querySelectorAll('[data-prev]').forEach(function (b) { b.onclick = function () { push('preview', { id: b.getAttribute('data-prev') }); }; });
  }

  function renderUser(args) {
    titleEl.textContent = 'USER PROFILE';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    Promise.all([api('/api/admin/users/' + encodeURIComponent(args.id)), loadTemplates()]).then(function (res) {
      var d = res[0], u = d.user, t = d.totals, acc = ACC[u.accountStatus] || ['', ''];
      titleEl.textContent = String(u.fullName || u.username || 'USER').toUpperCase();
      var h = '<div class="gp-card"><div class="ga-row">' + userAvatar(u, 54) + '<div class="ga-grow"><b class="ga-name" style="font-size:17px">' + esc(u.fullName || 'Telegram user') + '</b>' +
        '<div class="gp-sub" style="margin:2px 0 0">' + (u.username ? '@' + esc(u.username) : 'No username') + '</div></div><span class="ga-tag ' + acc[1] + '">' + acc[0] + '</span></div>' +
        '<div style="margin-top:10px">' + kv('Telegram ID', '<span class="ga-mono">' + esc(u.telegramId) + '</span>') + kv('First name', esc(u.firstName) || '&mdash;') + kv('Last name', esc(u.lastName) || '&mdash;') +
        kv('Username', u.username ? '@' + esc(u.username) : '&mdash;') + kv('Registered', fmt(u.registeredAt)) + kv('Last seen in app', fmt(u.lastSeenAt)) + kv('Wallet balance', money(u.balance)) + kv('Total bonus', money(u.totalBonus)) + '</div>' +
        '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm ghost" id="u-copyid" style="flex:1">COPY ID</button>' + (u.telegramLink ? '<button type="button" class="gp-btn sm ghost" id="u-tg" style="flex:1">OPEN IN TELEGRAM</button>' : '') + '</div>' +
        '<div class="gp-sub" style="margin:10px 0 0">Status is worked out from this user&#39;s real landing pages. The database has no ban or suspension field.</div></div>';

      h += '<div class="gp-card" id="u-bal"><div class="gp-h">ADJUST FUNDS</div><div class="gp-sub">Wallet: <b>' + money(u.balance) + '</b>. Every change is saved in the transaction history with your admin ID, the amount, the reason and the time.</div>' +
        '<div class="gx-range" id="bal-dir"><button type="button" class="gx-rc on" data-d="add">+ Add funds</button><button type="button" class="gx-rc" data-d="deduct">&minus; Deduct funds</button></div>' +
        '<label for="bal-amt">Amount (INR)</label><input type="text" id="bal-amt" inputmode="decimal" autocomplete="off" placeholder="e.g. 500"><div class="gp-err" data-err="amount"></div>' +
        '<label for="bal-why">Reason <small>(required, saved in history)</small></label><input type="text" id="bal-why" maxlength="200" autocomplete="off" placeholder="e.g. Manual UPI top-up, ref 1234"><div class="gp-err" data-err="reason"></div>' +
        '<div class="gp-err" id="bal-top" style="margin-top:8px"></div><button type="button" class="gp-btn gold wide" id="bal-go">APPLY CHANGE</button></div>';
      h += '<div class="gp-grid" style="margin-bottom:12px">' + tile('LANDING PAGES', n(t.pages), n(t.activePages) + ' active &middot; ' + n(t.pausedPages) + ' paused') + tile('VISITORS', n(t.visitors), n(t.views) + ' page views') + tile('JOIN NOW CLICKS', n(t.clicks)) +
        tile('JOIN REQUESTS', n(t.joinRequests), 'conversion ' + rate(t.conversionRate)) + tile('META SENT', n(t.capiSent)) + tile('META FAILED', n(t.capiFailed)) + '</div>';

      h += '<div class="gp-h" style="margin:14px 0 8px">LANDING PAGES (' + d.pages.length + ')</div>';
      h += d.pages.length ? d.pages.map(function (p) { return pageCard(p, false); }).join('') : '<div class="gp-card"><div class="gp-sub" style="margin:0">This user has no landing pages.</div></div>';

      if (d.campaigns.length) h += '<div class="gp-card"><div class="gp-h">CAMPAIGNS (BY JOIN REQUESTS)</div><table class="gp-tbl"><tr><th>CAMPAIGN</th><th>JOIN REQ.</th></tr>' +
        d.campaigns.map(function (c) { return '<tr><td>' + (c.campaignId || c.campaignName ? esc(c.campaignName || c.campaignId) + (c.campaignName && c.campaignId ? '<br><small style="color:#7f8cab">' + esc(c.campaignId) + '</small>' : '') : 'Unattributed / unknown') + '</td><td>' + n(c.joinRequests) + '</td></tr>'; }).join('') + '</table></div>';

      h += '<div class="gp-card ga-det"><details><summary>ORDERS (' + d.orders.length + ')</summary>' + (d.orders.length ? d.orders.map(function (o) {
        return '<div class="gp-code"><b>' + esc(o.service) + '</b> &middot; ' + esc(o.code) + '<br>' + money(o.amount) + ' &middot; ' + esc(String(o.status).toUpperCase()) + ' &middot; ' + fmt(o.createdAt) + (o.landingPageId ? '<br>Page ID ' + esc(o.landingPageId) : '') + '</div>'; }).join('') : '<div class="gp-sub" style="margin:10px 0 0">No orders.</div>') + '</details></div>';
      h += '<div class="gp-card ga-det"><details><summary>TRANSACTIONS (' + d.transactions.length + (d.transactions.length >= 50 ? '+' : '') + ')</summary>' + (d.transactions.length ? d.transactions.map(function (x) {
        return '<div class="gp-code"><b>' + esc(x.type) + '</b> &middot; ' + money(x.amount) + ' &middot; ' + esc(x.status) + '<br>' + fmt(x.createdAt) + (x.balanceAfter === null ? '' : ' &middot; balance after ' + money(x.balanceAfter)) + (x.note ? '<br>' + esc(x.note) : '') + '</div>'; }).join('') : '<div class="gp-sub" style="margin:10px 0 0">No transactions.</div>') + '</details></div>';
      h += '<div class="gp-card ga-det"><details><summary>DEPOSITS (' + d.deposits.length + (d.deposits.length >= 50 ? '+' : '') + ')</summary>' + (d.deposits.length ? d.deposits.map(function (x) {
        return '<div class="gp-code">' + money(x.amount) + ' &middot; ' + esc(x.status) + (x.method ? ' &middot; ' + esc(x.method) : '') + '<br>' + fmt(x.createdAt) + (x.reference ? '<br>Ref ' + esc(x.reference) : '') + '</div>'; }).join('') : '<div class="gp-sub" style="margin:10px 0 0">No deposits.</div>') + '</details></div>';
      h += '<div class="gp-card ga-det"><details><summary>ACTIVITY HISTORY (' + d.activity.length + ')</summary>' + (d.activity.length ? d.activity.map(function (a) {
        return '<div class="gp-code">' + esc(ACT[a.kind] || a.kind) + '<br><small style="color:#7f8cab">' + esc(a.page) + ' &middot; ' + fmt(a.at) + '</small></div>'; }).join('') : '<div class="gp-sub" style="margin:10px 0 0">No recorded activity.</div>') + '</details></div>';
      if (d.adminActions.length) h += '<div class="gp-card ga-det"><details><summary>ADMIN CHANGES (' + d.adminActions.length + ')</summary>' + d.adminActions.map(function (a) {
        return '<div class="gp-code">' + esc(ADM[a.action] || a.action) + (a.landingPageId ? ' &middot; ' + esc(a.landingPageId) : '') + (a.details && a.details.fields ? '<br>Fields: ' + esc(a.details.fields.join(', ')) : '') + '<br><small style="color:#7f8cab">' + fmt(a.at) + '</small></div>'; }).join('') + '</details></div>';
      body.innerHTML = h;
      $('u-copyid').addEventListener('click', function () { copy(u.telegramId); });
      var balDir = 'add';
      body.querySelectorAll('#bal-dir [data-d]').forEach(function (b) { b.addEventListener('click', function () { balDir = b.getAttribute('data-d'); body.querySelectorAll('#bal-dir [data-d]').forEach(function (x) { x.classList.toggle('on', x === b); }); }); });
      $('bal-go').addEventListener('click', function () {
        var amt = val('bal-amt'), why = val('bal-why'), btn = this, ea = $('u-bal').querySelector('[data-err="amount"]'), er = $('u-bal').querySelector('[data-err="reason"]');
        ea.textContent = ''; er.textContent = ''; $('bal-top').textContent = '';
        if (!/^\d{1,9}(\.\d{1,2})?$/.test(amt) || !(Number(amt) > 0)) { ea.textContent = 'Enter an amount greater than 0 (max 2 decimals).'; return; }
        if (why.length < 3) { er.textContent = 'Write a reason (at least 3 characters).'; return; }
        confirmBox((balDir === 'add' ? 'Add ' : 'Deduct ') + '\u20B9' + amt + (balDir === 'add' ? ' to ' : ' from ') + (u.fullName || u.username || u.telegramId) + '?', function () {
          btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
          api('/api/admin/users/' + encodeURIComponent(u.telegramId) + '/balance', { method: 'POST', body: { direction: balDir, amount: amt, reason: why } }).then(function (r) {
            toast('Done. New balance \u20B9' + r.balanceAfter.toFixed(2), 'ok'); renderUser(args);
          }).catch(function (e) { btn.disabled = false; btn.textContent = 'APPLY CHANGE'; (e.field === 'amount' ? ea : e.field === 'reason' ? er : $('bal-top')).textContent = errText(e); });
        });
      });
      if ($('u-tg')) $('u-tg').addEventListener('click', function () { openLink(u.telegramLink); });
      bindPageCards(d.pages);
    }).catch(function (e) { retryBox(function () { renderUser(args); }, e); });
  }

  // ---------- ALL LANDING PAGES ----------
  var P_STATUS = [['', 'All'], ['active', 'Active'], ['paused', 'Paused']];
  var P_SORTS = [['newest', 'Newest'], ['updated', 'Recently edited'], ['joins', 'Most joins'], ['name', 'Name']];
  function renderPages() {
    titleEl.textContent = 'ALL LANDING PAGES';
    body.innerHTML = '<input type="text" id="ga-q" placeholder="Search page ID, name, channel, owner ID or @username..." autocomplete="off" value="' + esc(PS.q) + '" style="margin-bottom:10px">' +
      (PS.owner ? '<div class="gp-ok warn" style="margin:0 0 10px">Showing pages of user ' + esc(PS.owner) + ' <button type="button" class="gp-chip" id="ga-clr-owner" style="margin-left:8px">CLEAR</button></div>' : '') +
      chipsHtml(P_STATUS, PS.status, 'data-st') + chipsHtml(P_SORTS, PS.sort, 'data-s') + '<div id="ga-count" class="gp-sub"></div><div id="ga-list"></div><div id="ga-more"></div>';
    $('ga-q').addEventListener('input', debounce(function () { PS.q = this.value.trim(); loadPages(1); }, 350));
    body.querySelectorAll('[data-st]').forEach(function (b) { b.addEventListener('click', function () { PS.status = b.getAttribute('data-st'); renderPages(); }); });
    body.querySelectorAll('[data-s]').forEach(function (b) { b.addEventListener('click', function () { PS.sort = b.getAttribute('data-s'); renderPages(); }); });
    if ($('ga-clr-owner')) $('ga-clr-owner').addEventListener('click', function () { PS.owner = ''; renderPages(); });
    loadTemplates().then(function () { loadPages(1); });
  }
  var shownPages = [];
  function loadPages(page) {
    var list = $('ga-list'); if (!list) return;
    if (page === 1) { shownPages = []; list.innerHTML = '<div class="gp-empty">Loading...</div>'; }
    api('/api/admin/landing-pages?page=' + page + '&sort=' + encodeURIComponent(PS.sort) + '&status=' + encodeURIComponent(PS.status) + '&owner=' + encodeURIComponent(PS.owner) + '&q=' + encodeURIComponent(PS.q)).then(function (d) {
      if (!$('ga-list')) return;
      $('ga-count').textContent = d.total + ' landing page' + (d.total === 1 ? '' : 's') + (PS.q || PS.status ? ' match' : ' on the platform');
      shownPages = shownPages.concat(d.pages);
      var html = d.pages.map(function (p) { return pageCard(p, true); }).join('');
      if (page === 1) list.innerHTML = html || '<div class="gp-empty">No landing page matches.</div>'; else list.insertAdjacentHTML('beforeend', html);
      var shown = (page - 1) * d.limit + d.pages.length;
      $('ga-more').innerHTML = shown < d.total ? '<button type="button" class="gp-btn ghost wide ga-more" id="ga-loadmore">LOAD MORE (' + (d.total - shown) + ' left)</button>' : '';
      if ($('ga-loadmore')) $('ga-loadmore').addEventListener('click', function () { this.disabled = true; loadPages(page + 1); });
      bindPageCards(shownPages);
    }).catch(function (e) { if ($('ga-list')) $('ga-list').innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '</div>'; });
  }

  // ---------- PAGE DETAIL ----------
  function analyticsBlock(a) {
    var t = a.totals, d = a.today, r = a.rates;
    var h = '<div class="gp-grid" style="margin-bottom:12px">' + tile('VISITORS', n(t.uniqueVisitors), n(t.pageViews) + ' page views') + tile('TODAY', n(d.uniqueVisitors), 'visitors') + tile('JOIN NOW CLICKS', n(t.totalClicks), n(d.totalClicks) + ' today') +
      tile('JOIN REQUESTS', n(t.joinRequests), n(d.joinRequests) + ' today') + tile('CONVERSION', rate(r.conversionRate)) + tile('CLICKED BUT LEFT', n(t.clickedButLeft), 'rate ' + rate(r.leftRate)) + '</div>';
    h += '<div class="gp-card"><div class="gp-h">META (CAPI) DELIVERY</div><div class="gp-sub" style="margin:0">Sent <b>' + n(a.capi.sent) + '</b> &middot; will retry <b>' + n((a.capi.pendingRetry || 0) + (a.capi.pending || 0)) + '</b> &middot; failed <b>' + n(a.capi.failed) + '</b> &middot; not from a Meta ad <b>' + n(a.capi.skipped) + '</b></div></div>';
    var rows = (a.breakdowns && a.breakdowns.campaign) || [];
    if (rows.length) h += '<div class="gp-card"><div class="gp-h">CAMPAIGNS</div><table class="gp-tbl"><tr><th>CAMPAIGN</th><th>VISITS</th><th>CLICKS</th><th>JOIN REQ.</th></tr>' + rows.slice(0, 10).map(function (x) {
      return '<tr><td>' + (x.unattributed ? 'Unattributed / unknown' : esc(x.name || x.key)) + '</td><td>' + n(x.visits) + '</td><td>' + n(x.clicks) + '</td><td>' + n(x.joinRequests) + '</td></tr>'; }).join('') + '</table></div>';
    return h;
  }

  function renderPage(args) {
    titleEl.textContent = 'LANDING PAGE';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    Promise.all([api('/api/admin/landing-pages/' + encodeURIComponent(args.id)), loadTemplates(), cfgLoad()]).then(function (res) {
      var d = res[0], p = d.project;
      titleEl.textContent = String(p.displayName).toUpperCase();
      var h = '<div class="gp-card"><div class="ga-row">' + avatarOf(p, 52) + '<div class="ga-grow"><b class="ga-name" style="font-size:16px">' + esc(p.displayName) + '</b><div class="gp-sub" style="margin:2px 0 0">' + esc(tplName(p.templateKey)) + '</div></div>' + statusChip(p.status) + '</div>' +
        '<div class="gp-row" style="margin-top:12px"><button type="button" class="gp-btn gold" id="p-edit" style="flex:1">EDIT PAGE</button><button type="button" class="gp-btn green" id="p-prev" style="flex:1">PREVIEW</button></div>' +
        '<div class="gp-row" style="margin-top:8px"><button type="button" class="gp-btn sm ghost" id="p-toggle" style="flex:1">' + (p.status === 'active' ? 'PAUSE PAGE' : 'RESUME PAGE') + '</button><button type="button" class="gp-btn sm ghost" id="p-live" style="flex:1">OPEN LIVE PAGE</button></div>' +
        '<div class="gp-sub" style="margin:8px 0 0">PREVIEW never counts as a visit. OPEN LIVE PAGE is the real public URL and counts as one visit.</div></div>';

      h += '<div class="ga-2col"><div class="gp-card"><div class="gp-h">OWNER</div>' + kv('Name', esc(p.owner.fullName) || '&mdash;') + kv('Username', p.owner.username ? '@' + esc(p.owner.username) : '&mdash;') + kv('Telegram ID', '<span class="ga-mono">' + esc(p.owner.telegramId) + '</span>') +
        '<button type="button" class="gp-btn sm ghost" id="p-owner" style="width:100%;margin-top:10px">OPEN USER PROFILE</button></div>' +
        '<div class="gp-card"><div class="gp-h">PAGE</div>' + kv('Page ID', '<span class="ga-mono">' + esc(p.id) + '</span>') + kv('Page name', esc(p.pageName) || '&mdash;') + kv('Channel name (shown)', esc(p.channelName)) + kv('Button text', esc(p.buttonText)) +
        kv('Design', esc(tplName(p.templateKey))) + kv('Logo', p.imageUrl ? (p.hasUploadedLogo ? 'Uploaded' : 'Image link') : 'None') + kv('Created', fmt(p.createdAt)) + kv('Last modified', fmt(p.updatedAt)) + '</div></div>';

      h += '<div class="gp-card" style="margin-top:12px"><div class="gp-h">TELEGRAM CHANNEL &amp; BOT</div>' + kv('Channel (Telegram)', esc(p.channelTitle)) + kv('Channel ID', '<span class="ga-mono">' + esc(p.channelId) + '</span>') + kv('Channel URL', esc(p.channelUrl) || '&mdash;') +
        kv('Bot', '@' + esc(p.botUsername)) + kv('Webhook', p.webhookConnected ? '<span class="ga-good">connected</span>' : '<span class="ga-warn">not connected</span>') + kv('Meta Pixel ID', '<span class="ga-mono">' + esc(p.pixelId) + '</span>') +
        kv('CAPI token', p.hasCapiToken ? 'saved (hidden)' : 'none') + kv('Bot token', p.hasBotToken ? 'saved (hidden)' : 'none') + kv('Test Event Code', esc(p.testEventCode) || '&mdash;') + kv('Turnstile', p.turnstileEnabled ? 'on' : 'off') + '</div>';

      h += '<div class="gp-card"><div class="gp-h">LINKS</div><div class="gp-sub">Public page URL</div><div class="gp-url"><span style="flex:1">' + esc(p.pageUrl) + '</span></div>' +
        '<div class="gp-sub" style="margin-top:10px">Ad / tracking link</div><div class="gp-url"><span style="flex:1">' + esc(p.link) + '</span></div>' +
        '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm ghost" id="p-copy" style="flex:1">COPY PAGE URL</button><button type="button" class="gp-btn sm ghost" id="p-copy2" style="flex:1">COPY AD LINK</button></div></div>';

      h += analyticsBlock(d.analytics);
      h += '<div class="gp-card ga-det"><details><summary>RECENT ACTIVITY (' + d.history.length + ')</summary>' + (d.history.length ? d.history.slice(0, 30).map(function (a) {
        return '<div class="gp-code">' + esc(ACT[a.type] || a.type) + (a.campaignName ? ' &middot; ' + esc(a.campaignName) : '') + '<br><small style="color:#7f8cab">' + fmt(a.at) + '</small></div>'; }).join('') : '<div class="gp-sub" style="margin:10px 0 0">No activity yet.</div>') + '</details></div>';
      if (d.adminActions.length) h += '<div class="gp-card ga-det"><details><summary>ADMIN CHANGES (' + d.adminActions.length + ')</summary>' + d.adminActions.map(function (a) {
        return '<div class="gp-code">' + esc(ADM[a.action] || a.action) + (a.details && a.details.fields ? '<br>Fields: ' + esc(a.details.fields.join(', ')) : '') + '<br><small style="color:#7f8cab">by ' + esc(a.by) + ' &middot; ' + fmt(a.at) + '</small></div>'; }).join('') + '</details></div>';
      body.innerHTML = h;

      $('p-edit').addEventListener('click', function () { push('edit', { project: p }); });
      $('p-prev').addEventListener('click', function () { push('preview', { id: p.id }); });
      $('p-live').addEventListener('click', function () { openLink(p.pageUrl); });
      $('p-owner').addEventListener('click', function () { push('user', { id: p.owner.telegramId }); });
      $('p-copy').addEventListener('click', function () { copy(p.pageUrl); });
      $('p-copy2').addEventListener('click', function () { copy(p.link); });
      $('p-toggle').addEventListener('click', function () {
        var to = p.status === 'active' ? 'paused' : 'active';
        confirmBox(to === 'paused' ? 'Pause this page? Its public URL will show "Page not available" until you resume it.' : 'Resume this page and make its public URL available again?', function () {
          api('/api/admin/landing-pages/' + encodeURIComponent(p.id), { method: 'PATCH', body: { status: to } }).then(function () { toast(to === 'paused' ? 'Page paused' : 'Page is live again', 'ok'); renderPage(args); }).catch(function (e) { toast(errText(e), 'err'); });
        });
      });
    }).catch(function (e) { retryBox(function () { renderPage(args); }, e); });
  }
  function cfgLoad() {
    if (cfg) return Promise.resolve(cfg);
    return api('/api/projects/config').then(function (c) { cfg = c; return c; }, function () { cfg = { turnstileAvailable: false }; return cfg; });
  }

  // ---------- PREVIEW ----------
  function renderPreview(args) {
    titleEl.textContent = args.draft ? 'PREVIEW OF YOUR CHANGES' : 'PAGE PREVIEW';
    body.innerHTML = '<div class="gp-empty">Loading preview...</div>';
    var req = args.draft ? api('/api/admin/landing-pages/' + encodeURIComponent(args.id) + '/preview', { method: 'POST', body: args.draft }) : api('/api/admin/landing-pages/' + encodeURIComponent(args.id) + '/preview');
    req.then(function (d) {
      body.innerHTML = '<div class="gp-note" style="margin-bottom:10px">' + (args.draft ? 'This is how the page will look <b>after you save</b>. Nothing has been saved yet and no visit is counted.' + (args.logoPending ? ' A newly chosen (or removed) logo is not shown in this preview; it is applied when you save.' : '') : 'Preview only: tracking is off, no visit is counted, and the Join button does nothing here.') + '</div>' +
        '<div class="gp-pv ga-pv"><iframe id="ga-frame" title="Landing page preview" sandbox="allow-scripts"></iframe></div>' +
        '<div class="gp-row" style="margin-top:12px"><button type="button" class="gp-btn ghost" id="pv-back" style="flex:1">&#8249; BACK</button></div>';
      $('ga-frame').srcdoc = d.html;
      $('pv-back').addEventListener('click', back);
    }).catch(function (e) { retryBox(function () { renderPreview(args); }, e); });
  }

  // ---------- EDIT FORM ----------
  var FIELD = { templateKey: 'ga-tpl', pageName: 'ga-pagename', channelName: 'ga-name', channelUrl: 'ga-channelurl', buttonText: 'ga-button', pixelId: 'ga-pixel', capiToken: 'ga-capi', botToken: 'ga-bot', channelId: 'ga-channel', testEventCode: 'ga-test', logo: 'ga-logo', status: 'ga-status' };
  function val(id) { var x = $(id); return x ? x.value.trim() : ''; }
  function setErr(field, msg) {
    var m = body.querySelector('[data-err="' + field + '"]'), input = $(FIELD[field] || '');
    if (m) m.textContent = msg || '';
    if (input && input.classList) input.classList.toggle('bad', !!msg);
    if (!m && $('ga-top-err')) $('ga-top-err').textContent = msg || '';
  }
  function clearErrors() {
    body.querySelectorAll('[data-err]').forEach(function (m) { m.textContent = ''; });
    body.querySelectorAll('.bad').forEach(function (m) { m.classList.remove('bad'); });
    if ($('ga-top-err')) $('ga-top-err').textContent = '';
  }

  function renderEdit(args) {
    var p = args.project;
    titleEl.textContent = 'EDIT: ' + String(p.displayName).toUpperCase();
    if (!args.draftValues) dropLogoPreview();        // coming back from PREVIEW CHANGES keeps what you typed (and the chosen logo)
    var f = Object.assign({}, p, args.draftValues || {});      // f = values shown in the form, p = the saved page
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    Promise.all([loadTemplates(), cfgLoad(), args.cred ? Promise.resolve({ credentials: args.cred }) : api('/api/admin/landing-pages/' + encodeURIComponent(p.id) + '/credentials')]).then(function (rs) {
      // The COMPLETE saved configuration (bot token, channel id, pixel, CAPI token, test code ...). Super Admin only; every reveal is audit-logged server side.
      var cred = args.cred = rs[2].credentials;
      var bv = f.botToken !== undefined ? f.botToken : cred.botToken, cv = f.channelId !== undefined ? f.channelId : cred.channelId, kv2 = f.capiToken !== undefined ? f.capiToken : cred.capiToken;
      var tplHtml = TEMPLATES.map(function (t) {
        return '<button type="button" class="gp-tpl' + (t.key === f.templateKey ? ' on' : '') + '" data-tpl="' + esc(t.key) + '"><b>' + esc(t.name) + '</b><span>' + esc(t.tagline) + '</span></button>';
      }).join('');
      var h = '<div class="gp-note"><b>Admin edit.</b> You are editing the page of ' + ownerLine(p.owner) + '. <b>SAVE &amp; PUBLISH</b> updates the original page record, so its public link (<span class="ga-mono">' + esc(p.pageUrl) + '</span>) shows the change right away. Use PREVIEW CHANGES first to check without saving.</div>';
      h += '<div class="gp-card"><div class="gp-h">DESIGN</div><div class="gp-sub">Pick one of the existing designs.</div><div class="gp-tpls" id="ga-tpl">' + tplHtml + '</div><div class="gp-err" data-err="templateKey"></div></div>';
      h += '<div class="gp-card"><div class="gp-h">PAGE CONTENT</div>' +
        '<label for="ga-pagename">Landing page name <small>(internal, optional)</small></label><input type="text" id="ga-pagename" maxlength="60" autocomplete="off" value="' + esc(f.pageName) + '"><div class="gp-err" data-err="pageName"></div>' +
        '<label for="ga-name">Channel name <small>(shown on the page)</small></label><input type="text" id="ga-name" maxlength="60" autocomplete="off" value="' + esc(f.channelName) + '"><div class="gp-err" data-err="channelName"></div>' +
        '<label for="ga-button">Button text</label><input type="text" id="ga-button" maxlength="30" autocomplete="off" value="' + esc(f.buttonText) + '"><div class="gp-err" data-err="buttonText"></div>' +
        '<label for="ga-channelurl">Telegram channel link <small>(https://t.me/..., optional)</small></label><input type="url" id="ga-channelurl" maxlength="200" autocomplete="off" value="' + esc(f.channelUrl) + '" placeholder="https://t.me/yourchannel"><div class="gp-err" data-err="channelUrl"></div>' +
        '<div class="gp-sub" style="margin:8px 0 0">The Join button always uses a fresh invite link that the page&#39;s bot creates for its connected channel (<span class="ga-mono">' + esc(p.channelId) + '</span>). The bot and channel can be changed in the TELEGRAM BOT &amp; CHANNEL section below.</div></div>';
      h += '<div class="gp-card"><div class="gp-h">LOGO</div><label>Channel logo <small>(PNG, JPG or WebP, max 1 MB)</small></label>' +
        '<div class="gp-row" style="align-items:center"><div id="ga-logo-prev">' + (pendingLogo && logoObjUrl ? '<img src="' + logoObjUrl + '" alt="" style="width:64px;height:64px;border-radius:50%;object-fit:cover">' : (removeLogo ? avatarOf({ channelName: f.channelName }, 64) : avatarOf(p, 64))) + '</div><div style="flex:1;display:flex;flex-direction:column;gap:8px"><button type="button" class="gp-btn sm ghost" id="ga-logo-btn">UPLOAD LOGO</button>' +
        (p.imageUrl && !removeLogo ? '<button type="button" class="gp-btn sm ghost" id="ga-logo-rm">REMOVE LOGO</button>' : '') + '</div></div><input type="file" id="ga-logo" accept="image/png,image/jpeg,image/webp" hidden><div class="gp-err" data-err="logo"></div><div class="gp-sub" id="ga-logo-note" style="margin:6px 0 0">The logo is saved when you press SAVE &amp; PUBLISH.</div></div>';
      var U = window.GDXUI;
      h += '<div class="gp-card"><div class="gp-h">TELEGRAM BOT &amp; CHANNEL</div><div class="gp-sub">Connected: bot <b>@' + esc(cred.botUsername) + '</b> (id <span class="ga-mono">' + esc(cred.botId) + '</span>) &middot; channel <b>' + esc(cred.channelTitle) + '</b>. Changing either is verified with Telegram first and the webhook is moved to the new bot automatically.</div>' +
        (cred.botTokenUnreadable ? '<div class="gp-ok bad">The saved bot token cannot be decrypted (the encryption key changed?). Paste the bot token again to reconnect this page.</div>' : '') +
        '<label for="ga-bot">Bot Token</label>' + U.secretField('ga-bot', bv, '123456789:ABC...') + '<div class="gp-err" data-err="botToken"></div>' +
        '<label for="ga-channel">Channel ID</label><div class="gp-row"><input type="text" id="ga-channel" inputmode="numeric" autocomplete="off" value="' + esc(cv) + '" placeholder="-1001234567890"><button type="button" class="gp-btn sm" id="ga-verify">VERIFY</button></div><div class="gp-err" data-err="channelId"></div><div id="ga-vres"></div></div>';
      h += '<div class="gp-card"><div class="gp-h">META PIXEL &amp; TRACKING</div><div class="gp-sub">Shown to you as Super Admin. Handle with care.</div>' +
        '<label for="ga-pixel">Pixel ID</label><input type="text" id="ga-pixel" inputmode="numeric" autocomplete="off" value="' + esc(f.pixelId) + '"><div class="gp-err" data-err="pixelId"></div>' +
        '<label for="ga-capi">CAPI Access Token</label>' + (cred.capiTokenUnreadable ? '<div class="gp-ok bad">The saved token cannot be decrypted. Paste a new one.</div>' : '') + U.secretField('ga-capi', kv2, 'Conversions API token') + '<div class="gp-err" data-err="capiToken"></div>' +
        '<label for="ga-test">Test Event Code <small>(optional)</small></label><input type="text" id="ga-test" autocomplete="off" value="' + esc(f.testEventCode) + '"><div class="gp-err" data-err="testEventCode"></div>' +
        (cfg && cfg.turnstileAvailable ? '<label class="gp-check"><input type="checkbox" id="ga-ts"' + (f.turnstileEnabled ? ' checked' : '') + '><span>Show a Cloudflare Turnstile check on the Join button.</span></label>' : '') + '</div>';
      h += '<div class="gp-card"><div class="gp-h">PUBLISHING</div><label for="ga-status">Page status</label><select id="ga-status" class="ga-sel"><option value="active"' + (f.status === 'active' ? ' selected' : '') + '>Active (public link works)</option><option value="paused"' + (f.status === 'paused' ? ' selected' : '') + '>Paused (public link shows "Page not available")</option></select><div class="gp-err" data-err="status"></div></div>';
      h += '<div class="gp-err" id="ga-top-err" style="margin:0 0 10px;font-size:13.5px"></div>' +
        '<button type="button" class="gp-btn green wide" id="ga-preview" style="margin-top:0">PREVIEW CHANGES</button>' +
        '<button type="button" class="gp-btn gold wide" id="ga-save" style="margin-top:10px">SAVE &amp; PUBLISH</button>';
      body.innerHTML = h;

      body.querySelectorAll('[data-tpl]').forEach(function (b) {
        b.addEventListener('click', function () { body.querySelectorAll('[data-tpl]').forEach(function (x) { x.classList.remove('on'); }); b.classList.add('on'); });
      });
      window.GDXUI.bindEyes(body);
      $('ga-verify').addEventListener('click', function () {
        clearErrors(); var bt = val('ga-bot'), ch = val('ga-channel'), btn = this, out = $('ga-vres');
        if (!/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(bt)) { setErr('botToken', 'Enter the full bot token first.'); return; }
        if (!/^-100\d{6,14}$/.test(ch)) { setErr('channelId', 'Channel ID must start with -100 followed by digits.'); return; }
        btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
        api('/api/projects/verify-channel', { method: 'POST', body: { botToken: bt, channelId: ch } }).then(function (v) {
          out.innerHTML = '<div class="gp-ok ' + (v.ready ? 'good' : 'warn') + '">Bot <b>@' + esc(v.botUsername) + '</b> &middot; Channel <b>' + esc(v.channelTitle) + '</b><br>' + (v.isAdmin ? '&#10003; Bot is admin' : '&#10007; Bot is NOT admin') + ' &middot; ' + (v.canInvite ? '&#10003; Can invite users' : '&#10007; Missing invite permission') + '</div>';
        }).catch(function (e) { out.innerHTML = ''; setErr(e.field === 'botToken' ? 'botToken' : 'channelId', errText(e)); }).then(function () { btn.disabled = false; btn.textContent = 'VERIFY'; });
      });
      $('ga-logo-btn').addEventListener('click', function () { $('ga-logo').click(); });
      $('ga-logo').addEventListener('change', function () { pickLogo(this); });
      if ($('ga-logo-rm')) $('ga-logo-rm').addEventListener('click', function () {
        pendingLogo = null; removeLogo = true; $('ga-logo').value = '';
        $('ga-logo-prev').innerHTML = avatarOf({ channelName: val('ga-name') || p.channelName }, 64);
        $('ga-logo-note').textContent = 'The logo will be removed when you save.'; setErr('logo', '');
      });
      $('ga-preview').addEventListener('click', function () {
        clearErrors(); var o = collect(p), errs = validate(o);
        if (errs.length) { showErrs(errs); return; }
        stack[stack.length - 1].args.draftValues = o;
        push('preview', { id: p.id, draft: previewBody(o), logoPending: !!pendingLogo || removeLogo });
      });
      $('ga-save').addEventListener('click', function () { save(p); });
    }).catch(function (e) { retryBox(function () { renderEdit(args); }, e); });
  }

  function pickLogo(input) {
    setErr('logo', '');
    var f = input.files && input.files[0];
    if (!f) return;
    if (LOGO_TYPES.indexOf(f.type) < 0) { input.value = ''; pendingLogo = null; setErr('logo', 'Only PNG, JPG or WebP images are allowed.'); return; }
    if (f.size > LOGO_MAX) { input.value = ''; pendingLogo = null; setErr('logo', 'This image is ' + (f.size / 1048576).toFixed(1) + ' MB. The maximum is 1 MB.'); return; }
    if (f.size < 100) { input.value = ''; pendingLogo = null; setErr('logo', 'This file looks empty.'); return; }
    pendingLogo = f; removeLogo = false;
    if (logoObjUrl) { try { URL.revokeObjectURL(logoObjUrl); } catch (e) { /* ignore */ } }
    logoObjUrl = URL.createObjectURL(f);
    $('ga-logo-prev').innerHTML = '<img src="' + logoObjUrl + '" alt="" style="width:64px;height:64px;border-radius:50%;object-fit:cover">';
    $('ga-logo-note').textContent = 'Selected: ' + f.name.slice(0, 40) + ' (' + Math.max(1, Math.round(f.size / 1024)) + ' KB). It is saved when you press SAVE & PUBLISH.';
  }

  function collect(p) {
    var on = body.querySelector('.gp-tpl.on');
    var o = {
      templateKey: on ? on.getAttribute('data-tpl') : p.templateKey, pageName: val('ga-pagename'), channelName: val('ga-name'), channelUrl: val('ga-channelurl'),
      buttonText: val('ga-button'), pixelId: val('ga-pixel'), testEventCode: val('ga-test'), status: val('ga-status') || p.status
    };
    if ($('ga-ts')) o.turnstileEnabled = !!$('ga-ts').checked;      // only sent when the control exists, so nothing is changed silently
    var cr = (stack[stack.length - 1].args || {}).cred || {};
    var tk = val('ga-capi'); if (tk && tk !== cr.capiToken) o.capiToken = tk;       // only real changes are sent (no needless Meta / Telegram calls)
    var bt = val('ga-bot'); if (bt && bt !== cr.botToken) o.botToken = bt;
    var ci = val('ga-channel'); if (ci && ci !== cr.channelId) o.channelId = ci;
    return o;
  }
  function previewBody(o) { return { templateKey: o.templateKey, pageName: o.pageName, channelName: o.channelName, channelUrl: o.channelUrl, buttonText: o.buttonText }; }
  function validate(o) {
    var errs = [];
    if (!/^\d{8,20}$/.test(o.pixelId)) errs.push(['pixelId', 'Pixel ID must be 8 to 20 digits.']);
    if (o.capiToken && !/^[A-Za-z0-9_-]{20,600}$/.test(o.capiToken)) errs.push(['capiToken', 'The new token looks incomplete.']);
    if (o.botToken && !/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(o.botToken)) errs.push(['botToken', 'The bot token looks wrong (123456789:ABC...).']);
    if (o.channelId && !/^-100\d{6,14}$/.test(o.channelId)) errs.push(['channelId', 'Channel ID must start with -100 followed by digits.']);
    if (o.testEventCode && !/^[A-Za-z0-9_-]{3,40}$/.test(o.testEventCode)) errs.push(['testEventCode', 'Test Event Code looks wrong (example: TEST12345).']);
    if (o.pageName.length > 60) errs.push(['pageName', 'Landing page name can be up to 60 characters.']);
    if (o.channelName.length < 2 || o.channelName.length > 60) errs.push(['channelName', 'Channel name must be 2 to 60 characters.']);
    if (o.buttonText.length < 2 || o.buttonText.length > 30) errs.push(['buttonText', 'Button text must be 2 to 30 characters.']);
    if (o.channelUrl && !/^(https?:\/\/)?(t|telegram)\.me\/[A-Za-z0-9_+\/-]{3,100}$/i.test(o.channelUrl) && !/^@[A-Za-z0-9_]{4,32}$/.test(o.channelUrl)) errs.push(['channelUrl', 'Channel link must look like https://t.me/yourchannel']);
    return errs;
  }
  function showErrs(errs) {
    errs.forEach(function (e) { setErr(e[0], e[1]); });
    var first = body.querySelector('.bad'); if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  function uploadLogo(id, file) {
    return fetch('/api/admin/landing-pages/' + encodeURIComponent(id) + '/logo', { method: 'POST', headers: headers({ 'Content-Type': file.type }), body: file }).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Logo upload failed'); e.field = 'logo'; throw e; }
        return d;
      }, function () { throw new Error('Logo upload failed'); });
    });
  }

  function save(p) {
    clearErrors();
    var o = collect(p), errs = validate(o);
    if (errs.length) { showErrs(errs); return; }
    var btn = $('ga-save'), label = btn.innerHTML;
    btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span> SAVING...';
    var logoFile = pendingLogo, dropLogo = removeLogo, warn = '', result = null;
    api('/api/admin/landing-pages/' + encodeURIComponent(p.id), { method: 'PATCH', body: o }).then(function (d) {
      result = d; warn = d.warning || '';
      if (logoFile) return uploadLogo(p.id, logoFile).catch(function (e) { warn = 'Saved, but the logo was not uploaded: ' + errText(e); });
      if (dropLogo) return api('/api/admin/landing-pages/' + encodeURIComponent(p.id) + '/logo', { method: 'DELETE' }).catch(function () { warn = 'Saved, but the logo could not be removed.'; });
    }).then(function () {
      toast('Saved. The public page is updated.', 'ok');
      push('saved', { id: p.id, result: result, warn: warn, expectName: o.channelName }, true);
    }).catch(function (e) {
      btn.disabled = false; btn.innerHTML = label;
      if (e.field && body.querySelector('[data-err="' + e.field + '"]')) { setErr(e.field, errText(e)); var f = $(FIELD[e.field] || ''); if (f && f.scrollIntoView) f.scrollIntoView({ block: 'center', behavior: 'smooth' }); }
      else $('ga-top-err').textContent = errText(e);
    });
  }

  // ---------- SAVED: proof that the ORIGINAL public page changed ----------
  function renderSaved(args) {
    var r = args.result, v = r.verification, p = r.project;
    dropLogoPreview();
    titleEl.textContent = 'SAVED';
    function line(ok, text) { return '<div class="gp-code" style="margin-top:6px"><span class="' + (ok ? 'ga-good' : 'ga-bad') + '">' + (ok ? '&#10003;' : '&#10007;') + '</span> ' + text + '</div>'; }
    var h = '<div class="gp-card"><div class="gp-h">CHANGES SAVED</div><div class="gp-sub">The original landing page <span class="ga-mono">' + esc(p.id) + '</span> of ' + ownerLine(p.owner) + ' was updated. No copy was created.</div>' +
      line(v.sameRecord, 'Saved to the original record (same page ID and owner)') +
      line(v.persisted, 'Read back from the database: values match what you saved') +
      line(v.renderedChannelName && v.renderedButton && v.renderedTemplate, 'The page the server renders shows the new channel name, button and design') +
      (v.publiclyVisible ? line(true, 'Page is <b>active</b>: public URL <span class="ga-mono">' + esc(v.publicUrl) + '</span>') : '<div class="gp-code" style="margin-top:6px"><span class="ga-warn">&#9888;</span> Page is <b>paused</b>: its public URL shows "Page not available" until you resume it.</div>') +
      '<div id="ga-live" class="gp-code" style="margin-top:6px"><span class="gp-spin"></span> Checking the live public URL...</div>' +
      (args.warn ? '<div class="gp-ok warn">' + esc(args.warn) + '</div>' : '') + (r.pixelVerified === false ? '<div class="gp-ok warn">Meta could not confirm the Pixel/token pair.</div>' : '') + '</div>' +
      '<button type="button" class="gp-btn green wide" id="sv-prev">PREVIEW PAGE</button>' +
      '<button type="button" class="gp-btn ghost wide" id="sv-edit" style="margin-top:10px">EDIT AGAIN</button>' +
      '<button type="button" class="gp-btn ghost wide" id="sv-done" style="margin-top:10px">DONE</button>';
    body.innerHTML = h;
    $('sv-prev').addEventListener('click', function () { push('preview', { id: p.id }); });
    $('sv-edit').addEventListener('click', function () { api('/api/admin/landing-pages/' + encodeURIComponent(p.id)).then(function (d) { stack.pop(); push('edit', { project: d.project }); }).catch(function (e) { toast(errText(e), 'err'); }); });
    $('sv-done').addEventListener('click', back);
    // Real request to the same public route visitors use (?preview=1 so it is NOT counted as a visit).
    fetch('/p/' + encodeURIComponent(p.id) + '?preview=1', { cache: 'no-store' }).then(function (res) {
      return res.text().then(function (t) { return { status: res.status, text: t }; });
    }).then(function (x) {
      var box = $('ga-live'); if (!box) return;
      if (x.status === 404) { box.innerHTML = (v.publiclyVisible ? '<span class="ga-bad">&#10007;</span> The live URL answered 404' : '<span class="ga-good">&#10003;</span> The live URL correctly shows "not available" while the page is paused'); return; }
      var doc = new DOMParser().parseFromString(x.text, 'text/html'), cn = doc.querySelector('.cname'), shown = cn ? cn.textContent : '';
      box.innerHTML = shown === p.channelName ? '<span class="ga-good">&#10003;</span> Live URL check: the public page now shows <b>' + esc(shown) + '</b>' : '<span class="ga-bad">&#10007;</span> Live URL shows &quot;' + esc(shown) + '&quot; (expected &quot;' + esc(p.channelName) + '&quot;)';
    }).catch(function () { var box = $('ga-live'); if (box) box.innerHTML = '<span class="ga-warn">&#9888;</span> Could not reach the live URL from here. Open it to check.'; });
  }

  // ---------- public API ----------
  function open() {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); stack = []; show(); push('home');
  }
  // Entry points used by the central admin shell (admin-center-ui.js). z-index 96 keeps these screens above the shell (z 94).
  function openAt(screen, args) {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); root.style.zIndex = '96'; stack = []; show(); push(screen, args || {});
  }
  window.GDXAdmin = { open: open, openUsers: function () { openAt('users'); }, openUser: function (id) { openAt('user', { id: id }); },
    openPages: function (owner) { PS.owner = owner || ''; openAt('pages'); }, openPage: function (id) { openAt('page', { id: id }); } };
})();
