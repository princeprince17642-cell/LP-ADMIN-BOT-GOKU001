/* admin-center-ui.js - "GDX STORE ADMIN / Manage Admin": ONE central dashboard with
   Dashboard | Payments | Gift Codes | Users | Landing Pages.
   Drawing only. Every call goes to /api/admin/* (Telegram login + ADMIN_TELEGRAM_ID checked on the server for each request);
   a non-admin who loads this file just gets 401/403 everywhere. Users / Landing Pages open the existing, tested admin editor (admin-ui.js). */
(function () {
  'use strict';
  var tg = window.Telegram && window.Telegram.WebApp;
  var U = window.GDXUI;
  var root, body, titleEl, tabsEl, tab = 'dash', sub = null, seq = 0;
  var esc = U.esc, n = U.n, money = U.money;

  function $(id) { return document.getElementById(id); }
  function errText(e) { return (e && e.name === 'TypeError') ? 'Network problem. Please try again.' : (e && e.message) || 'Something went wrong.'; }
  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '' } };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Request failed'); e.status = res.status; e.field = d.field; throw e; }
        return d;
      }, function () { var e = new Error('Unexpected server response'); e.status = res.status; throw e; });
    });
  }
  var toastT;
  function toast(msg, kind) {
    var t = $('toast'); if (!t) { alert(msg); return; }
    t.textContent = msg; t.className = 'toast show ' + (kind || ''); clearTimeout(toastT); toastT = setTimeout(function () { t.className = 'toast'; }, 3200);
  }
  function confirmBox(msg, yes) { if (tg && tg.showConfirm) tg.showConfirm(msg, function (ok) { if (ok) yes(); }); else if (window.confirm(msg)) yes(); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? '&mdash;' : esc(d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })); }
  function retry(host, fn, e) { host.innerHTML = '<div class="gx-empty">' + esc(errText(e)) + (e && e.status === 403 ? '<br>This area is only for the authorized admin.' : '') + '<br><br><button type="button" class="gp-btn sm ghost" data-retry>TRY AGAIN</button></div>'; host.querySelector('[data-retry]').addEventListener('click', fn); }

  var TABS = [['dash', 'Dashboard'], ['pay', 'Payments'], ['gift', 'Gift Codes'], ['earn', 'Resell & Earn'], ['users', 'Users'], ['pages', 'Landing Pages']];

  function ensureDom() {
    if (root) return;
    if (window.GDXProjects && window.GDXProjects.ensureStyles) window.GDXProjects.ensureStyles();
    U.ensureStyles();
    var st = document.createElement('style');
    st.textContent = '#gdxc{z-index:94}#gdxc .gx-tabs{display:flex;gap:8px;overflow-x:auto;margin:0 0 14px;padding:2px 0 4px;-webkit-overflow-scrolling:touch;scrollbar-width:none}#gdxc .gx-tabs::-webkit-scrollbar{display:none}' +
      '#gdxc .gx-tab{flex:0 0 auto;padding:10px 15px;border-radius:12px;border:1px solid rgba(122,132,255,.22);background:rgba(12,17,36,.9);color:#9db0d6;font:700 12.5px inherit;cursor:pointer;white-space:nowrap}' +
      '#gdxc .gx-tab.on{color:#fff;background:linear-gradient(135deg,#6d5cff,#3f7bff);border-color:transparent}' +
      '#gdxc .gx-row{display:flex;gap:10px;align-items:center;min-width:0;padding:13px;margin-bottom:10px;border-radius:16px;background:linear-gradient(165deg,rgba(255,255,255,.04),rgba(12,17,36,.96) 62%);border:1px solid rgba(122,132,255,.18);cursor:pointer;text-align:left;width:100%;color:#fff;font:inherit}' +
      '#gdxc .gx-row>div{min-width:0;flex:1}#gdxc .gx-row b{display:block;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#gdxc .gx-row small{display:block;margin-top:2px;font-size:11.5px;color:#8b95b3;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
      '#gdxc .gx-chip{flex:0 0 auto;padding:3px 9px;border-radius:6px;font-size:9px;font-weight:800;letter-spacing:.1em;color:#93c5fd;background:rgba(59,130,246,.14)}' +
      '#gdxc .gx-chip.good{color:#4ade80;background:rgba(34,197,94,.14)}#gdxc .gx-chip.warn{color:#fbbf24;background:rgba(245,158,11,.14)}#gdxc .gx-chip.bad{color:#f87171;background:rgba(248,113,113,.14)}' +
      '#gdxc .gx-kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid rgba(255,255,255,.06);font-size:13px}#gdxc .gx-kv:first-child{border-top:0}#gdxc .gx-kv span{color:#7f8cab;flex:0 0 auto}#gdxc .gx-kv b{font-weight:600;text-align:right;word-break:break-all;min-width:0}' +
      '#gdxc .gx-tbl{width:100%;border-collapse:collapse;font-size:12.5px}#gdxc .gx-tbl th{padding:6px 4px;text-align:right;font-size:10px;letter-spacing:.1em;color:#7f8cab}#gdxc .gx-tbl th:first-child,#gdxc .gx-tbl td:first-child{text-align:left}#gdxc .gx-tbl td{padding:9px 4px;border-top:1px solid rgba(255,255,255,.06);text-align:right;font-variant-numeric:tabular-nums}' +
      '#gdxc .gx-proof{max-width:100%;border-radius:12px;border:1px solid rgba(255,255,255,.12);margin-top:8px}' +
      '@media (min-width:768px){#gdxc .gp-body{max-width:960px}}';
    document.head.appendChild(st);
    root = document.createElement('div'); root.id = 'gdxc'; root.className = 'gp'; root.hidden = true;
    root.innerHTML = '<div class="gp-top"><button type="button" class="gp-back" id="gcBack"><i>&#8249;</i>BACK</button><div class="gp-title" id="gcTitle">GDX STORE ADMIN</div></div><div class="gp-body" id="gcBody"></div>';
    document.body.appendChild(root);
    body = $('gcBody'); titleEl = $('gcTitle');
    $('gcBack').addEventListener('click', back);
  }
  function onTgBack() { back(); }
  function show() { ensureDom(); if (root.hidden) { root.hidden = false; document.body.style.overflow = 'hidden'; if (tg && tg.BackButton) { tg.BackButton.show(); tg.BackButton.onClick(onTgBack); } } }
  function close() { if (!root || root.hidden) return; root.hidden = true; document.body.style.overflow = ''; sub = null; if (tg && tg.BackButton) { tg.BackButton.offClick(onTgBack); tg.BackButton.hide(); } }
  function back() { if (sub) { sub = null; render(); } else close(); }

  function shell() {
    body.innerHTML = '<div class="gx-tabs" id="gc-tabs" role="tablist">' + TABS.map(function (t) { return '<button type="button" class="gx-tab' + (t[0] === tab ? ' on' : '') + '" role="tab" data-t="' + t[0] + '">' + t[1] + '</button>'; }).join('') + '</div><div id="gc-view"></div>';
    body.querySelectorAll('[data-t]').forEach(function (b) { b.addEventListener('click', function () { tab = b.getAttribute('data-t'); sub = null; render(); }); });
    return $('gc-view');
  }
  function render() {
    seq++; body.scrollTop = 0;
    if (sub && sub.type === 'deposit') { titleEl.textContent = 'DEPOSIT #' + sub.id; return renderDeposit(sub.id); }
    if (sub && sub.type === 'gift') { titleEl.textContent = 'GIFT CODE'; return renderGiftDetail(sub.id); }
    titleEl.textContent = 'GDX STORE ADMIN';
    var v = shell();
    ({ dash: renderDash, pay: renderPay, gift: renderGift, earn: renderEarn, users: renderUsers, pages: renderPages }[tab])(v);
  }

  // ===================== A/E. DASHBOARD =====================
  var DS = { range: 'today', from: '', to: '' };
  function renderDash(v) {
    v.innerHTML = '<div id="dc-bar"></div><div id="dc-body"></div>';
    U.rangeBar($('dc-bar'), DS, load);
    var host = $('dc-body');
    function load() {
      var my = seq; host.innerHTML = U.skeleton(6);
      api('/api/admin/dashboard?' + U.rangeQuery(DS)).then(function (d) { if (my === seq) draw(host, d); }).catch(function (e) { if (my === seq) retry(host, load, e); });
    }
    load();
  }
  function depCards(d) {
    var x = d.deposits;
    return U.card({ icon: 'money', label: "Today's Deposits", value: money(x.todayAmount), color: '#22c55e', sub: n(x.todayCount) + ' completed today' }) +
      U.card({ icon: 'money', label: 'Total Deposits', value: money(x.totalAmount), color: '#38bdf8', sub: n(x.totalCount) + ' completed in total' }) +
      U.card({ icon: 'clock', label: 'Pending Deposits', value: n(x.pendingCount), color: '#f59e0b', sub: money(x.pendingAmount) + ' waiting for review' });
  }
  function draw(host, d) {
    var t = d.traffic, g = d.gift;
    var h = '<div class="gx-cards">' +
      U.card({ icon: 'users', label: 'Registered Users', value: n(d.users.total), color: '#8b7bff', sub: n(d.users.newInRange) + ' new in this period' }) +
      U.card({ icon: 'users', label: 'Active Users', value: n(d.users.activeInRange), color: '#38bdf8', sub: 'Opened the app in this period' }) +
      U.card({ icon: 'pages', label: 'Landing Pages', value: n(d.pages.total), color: '#a78bfa', sub: n(d.pages.active) + ' active &middot; ' + n(d.pages.paused) + ' paused' }) +
      U.card({ icon: 'eye', label: 'Total Visitors', value: n(t.visitors), color: '#8b7bff', sub: 'Unique, this period' }) +
      U.card({ icon: 'click', label: 'Total Clicks', value: n(t.clicks), color: '#f59e0b', sub: 'JOIN button taps' }) +
      U.card({ icon: 'join', label: 'Real Join Requests', value: n(t.joinRequests), color: '#22c55e', sub: 'Verified by Telegram webhook' }) +
      U.card({ icon: 'left', label: 'Clicked But Left', value: n(t.clickedButLeft), color: '#f87171', sub: n(t.clickedPending) + ' still within ' + d.leftWindowMinutes + '-min window' }) + depCards(d) +
      U.card({ icon: 'gift', label: 'Gift Codes', value: n(g.usable) + '<em> usable / ' + n(g.codes) + '</em>', color: '#ec4899', sub: n(g.redemptions) + ' redemptions &middot; ' + money(g.redeemedValue) + ' given' }) +
      U.card({ icon: 'gift', label: 'Gift Codes In Period', value: n(g.rangeRedemptions), color: '#ec4899', sub: money(g.rangeValue) + ' redeemed' }) + '</div>';
    h += '<div class="gx-sec">PERFORMANCE</div><div class="gx-panel"><table class="gx-tbl"><tr><th></th><th>CLICKS</th><th>JOINS</th><th>LEFT</th><th>DEPOSITS</th></tr>' +
      d.periods.map(function (p) { return '<tr><td>' + ({ today: 'Today', last7: 'Last 7 days', last30: 'Last 30 days' }[p.key]) + '</td><td>' + n(p.clicks) + '</td><td>' + n(p.joinRequests) + '</td><td>' + n(p.clickedButLeft) + '</td><td>' + money(p.depositsAmount) + '</td></tr>'; }).join('') + '</table></div>' +
      '<div class="gx-sec">TRENDS &middot; ' + esc(d.range.from) + ' &rarr; ' + esc(d.range.to) + '</div><div id="dc-ch"></div><div class="gx-note">All numbers are read live from the database (' + esc(d.timezone) + '). "Active users" = users who opened the app in the period. Real join requests only count verified Telegram join requests received through page invite links.</div>';
    host.innerHTML = h;
    var ch = $('dc-ch'), s = d.series;
    [['Visitors', 'visitors', '#8b7bff'], ['Clicks', 'clicks', '#f59e0b'], ['Real Join Requests', 'joinRequests', '#22c55e'], ['Clicked But Left', 'clickedButLeft', '#f87171'], ['Deposits (INR)', 'depositsAmount', '#38bdf8']].forEach(function (c) {
      var x = document.createElement('div'); ch.appendChild(x); U.lineChart(x, { title: c[0] + ' over time', series: [{ key: c[1], label: c[0], color: c[2] }], data: s });
    });
  }

  // ===================== A. PAYMENTS =====================
  var PS = { status: '', q: '', range: '30d', from: '', to: '' }, payOffset = 0;
  var PAY_F = [['', 'All'], ['pending', 'Pending'], ['verifying', 'Verifying'], ['approved', 'Approved'], ['rejected', 'Rejected']];
  var PCHIP = { completed: ['good', 'APPROVED'], failed: ['bad', 'REJECTED'], pending: ['warn', 'PENDING'], verifying: ['', 'VERIFYING'] };
  function renderPay(v) {
    v.innerHTML = '<div id="py-bar"></div><div id="py-stats"></div><div class="gx-sec">DEPOSIT REQUESTS</div>' +
      '<div class="gx-range" id="py-f">' + PAY_F.map(function (f) { return '<button type="button" class="gx-rc' + (PS.status === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '<input type="text" id="py-q" placeholder="Search user ID, reference, UTR or TXID" autocomplete="off" value="' + esc(PS.q) + '" style="margin-bottom:12px"><div id="py-list"></div>';
    U.rangeBar($('py-bar'), PS, loadStats);
    v.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { PS.status = b.getAttribute('data-f'); renderPay(v); }); });
    $('py-q').addEventListener('input', debounce(function () { PS.q = this.value.trim(); loadList(true); }, 350));
    function loadStats() {
      var my = seq, st = $('py-stats'); st.innerHTML = U.skeleton(3);
      api('/api/admin/dashboard?' + U.rangeQuery(PS)).then(function (d) {
        if (my !== seq) return;
        st.innerHTML = '<div class="gx-cards">' + depCards(d) + U.card({ icon: 'money', label: 'Revenue In Period', value: money(d.deposits.rangeAmount), color: '#a78bfa', sub: n(d.deposits.rangeCount) + ' approved deposits &middot; ' + n(d.deposits.rejectedCount) + ' rejected overall' }) + '</div>' +
          '<div class="gx-panel"><table class="gx-tbl"><tr><th></th><th>APPROVED</th><th>COUNT</th></tr>' + d.periods.map(function (p) { return '<tr><td>' + ({ today: 'Today', last7: 'Last 7 days', last30: 'Last 30 days' }[p.key]) + '</td><td>' + money(p.depositsAmount) + '</td><td>' + n(p.depositsCount) + '</td></tr>'; }).join('') + '</table></div><div id="py-ch"></div>';
        U.lineChart($('py-ch'), { title: 'Approved deposits (INR)', series: [{ key: 'depositsAmount', label: 'Deposits', color: '#22c55e' }], data: d.series });
      }).catch(function (e) { if (my === seq) retry(st, loadStats, e); });
    }
    function loadList(reset) {
      var my = seq; if (reset) payOffset = 0;
      var l = $('py-list'); if (reset) l.innerHTML = U.skeleton(3);
      api('/api/admin/payments?limit=20&offset=' + payOffset + '&status=' + encodeURIComponent(PS.status) + '&q=' + encodeURIComponent(PS.q)).then(function (d) {
        if (my !== seq) return;
        var html = d.deposits.map(function (x) {
          var c = PCHIP[x.status] || ['', String(x.status).toUpperCase()];
          return '<button type="button" class="gx-row" data-d="' + esc(x.id) + '"><div><b>' + money(x.amount) + ' &middot; ' + esc(x.method === 'upi' ? 'UPI' : x.method === 'usdt_bep20' ? 'USDT BEP20' : 'Deposit') + '</b><small>' + esc(x.user.firstName || x.user.username || 'User') + ' &middot; ID ' + esc(x.telegramId) + ' &middot; ' + fmt(x.createdAt) + '</small></div><span class="gx-chip ' + c[0] + '">' + c[1] + '</span></button>';
        }).join('');
        if (reset) l.innerHTML = '';
        if (!d.deposits.length && reset) l.innerHTML = '<div class="gx-empty">No deposits match.</div>';
        l.insertAdjacentHTML('beforeend', html);
        var more = l.querySelector('[data-more]'); if (more) more.remove();
        payOffset += d.deposits.length;
        if (payOffset < d.total) { l.insertAdjacentHTML('beforeend', '<button type="button" class="gp-btn sm ghost wide" data-more>LOAD MORE (' + (d.total - payOffset) + ' left)</button>'); l.querySelector('[data-more]').addEventListener('click', function () { this.disabled = true; loadList(false); }); }
        l.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { sub = { type: 'deposit', id: b.getAttribute('data-d') }; render(); }; });
      }).catch(function (e) { if (my === seq) retry(l, function () { loadList(true); }, e); });
    }
    loadStats(); loadList(true);
  }

  function renderDeposit(id) {
    body.innerHTML = U.skeleton(3);
    var my = seq;
    api('/api/admin/payments/' + encodeURIComponent(id)).then(function (d) {
      if (my !== seq) return;
      var x = d.deposit, c = PCHIP[x.status] || ['', x.status], open = x.status === 'pending' || x.status === 'verifying';
      var kv = function (k, val) { return '<div class="gx-kv"><span>' + k + '</span><b>' + val + '</b></div>'; };
      var h = '<div class="gx-panel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><b style="font-size:22px">' + money(x.amount) + '</b><span class="gx-chip ' + c[0] + '">' + c[1] + '</span></div><div style="margin-top:10px">' +
        kv('Reference', esc(x.reference) || '&mdash;') + kv('User', esc(x.user.firstName || '') + (x.user.username ? ' @' + esc(x.user.username) : '') + ' (' + esc(x.telegramId) + ')') + kv('User balance', x.user.balance === null ? '&mdash;' : money(x.user.balance)) +
        kv('Method', esc(x.method)) + (x.payAmount ? kv('Exact pay amount', money(x.payAmount)) : '') + (x.expectedUsdt ? kv('Expected USDT', esc(x.expectedUsdt)) : '') + kv('UTR / TXID', esc(x.refValue) || '&mdash;') +
        kv('Created', fmt(x.createdAt)) + kv('Submitted', x.submittedAt ? fmt(x.submittedAt) : '&mdash;') + (x.verifiedAt ? kv('Decided', fmt(x.verifiedAt)) : '') + (x.reviewedBy ? kv('Reviewed by', esc(x.reviewedBy)) : '') +
        (x.rejectReason ? kv('Reject reason', esc(x.rejectReason)) : '') + (x.reviewNote ? kv('Note', esc(x.reviewNote)) : '') + (x.autoVerification && x.autoVerification.detail ? kv('Auto check', esc(x.autoVerification.detail)) : '') + '</div></div>';
      h += '<div class="gx-panel"><div class="gp-h">PAYMENT PROOFS (' + d.proofs.length + ')</div>' + (d.proofs.length ? d.proofs.map(function (p) { return '<div data-proof="' + esc(p.id) + '" class="gx-note">Loading proof...' + (p.sameImageUsedOnOtherDeposits ? ' <b style="color:#fbbf24">Same image used on ' + p.sameImageUsedOnOtherDeposits + ' other deposit(s)!</b>' : '') + '</div>'; }).join('') : '<div class="gx-note" style="margin:0">No screenshot uploaded.</div>') + '</div>';
      if (d.audit.length) h += '<div class="gx-panel"><div class="gp-h">HISTORY</div>' + d.audit.map(function (a) { return '<div class="gx-kv"><span>' + esc(a.action) + '</span><b>' + fmt(a.createdAt) + '</b></div>'; }).join('') + '</div>';
      if (open) h += '<div class="gx-panel"><div class="gp-h">DECISION</div><label for="dp-note">Note <small>(optional)</small></label><input type="text" id="dp-note" maxlength="300" autocomplete="off">' +
        (!x.refValue ? '<label for="dp-ref">UTR / TXID <small>(only if the user did not send one)</small></label><input type="text" id="dp-ref" autocomplete="off">' : '') +
        (x.method === 'upi' ? '<label for="dp-recv">Amount you received <small>(optional check)</small></label><input type="text" id="dp-recv" inputmode="decimal" autocomplete="off" placeholder="' + esc(x.payAmount || x.amount) + '">' : '') +
        '<button type="button" class="gp-btn green wide" id="dp-ok">APPROVE &amp; CREDIT WALLET</button><label for="dp-why">Rejection reason <small>(required to reject)</small></label><input type="text" id="dp-why" maxlength="300" autocomplete="off"><div class="gp-err" id="dp-err"></div><button type="button" class="gp-btn red wide" id="dp-no">REJECT</button></div>';
      body.innerHTML = h;
      body.querySelectorAll('[data-proof]').forEach(function (el) {
        fetch('/api/admin/payments/' + encodeURIComponent(id) + '/proofs/' + encodeURIComponent(el.getAttribute('data-proof')), { headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '' } })
          .then(function (r) { if (!r.ok) throw new Error('x'); return r.blob(); }).then(function (b) { var u = URL.createObjectURL(b); el.className = ''; el.innerHTML = '<img class="gx-proof" alt="Payment proof" src="' + u + '">'; })
          .catch(function () { el.textContent = 'Proof could not be loaded.'; });
      });
      if (!open) return;
      function act(path, payload, btn, label) {
        $('dp-err').textContent = ''; btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
        return api('/api/admin/payments/' + encodeURIComponent(id) + '/' + path, { method: 'POST', body: payload }).then(function () { toast(path === 'approve' ? 'Approved. Wallet credited.' : 'Rejected.', 'ok'); renderDeposit(id); })
          .catch(function (e) {
            btn.disabled = false; btn.innerHTML = label; $('dp-err').textContent = errText(e);
            if (path === 'approve' && /not working|unavailable/i.test(e.message) && !payload.force) {
              $('dp-err').insertAdjacentHTML('afterend', '<button type="button" class="gp-btn sm ghost" id="dp-force" style="margin-bottom:8px">I CHECKED BSCSCAN: APPROVE ANYWAY</button>');
              $('dp-force').addEventListener('click', function () { confirmBox('Approve without the automatic blockchain check?', function () { payload.force = true; act('approve', payload, $('dp-ok'), label); }); });
            }
          });
      }
      $('dp-ok').addEventListener('click', function () {
        var b = this, p = { note: $('dp-note').value.trim() };
        if ($('dp-ref') && $('dp-ref').value.trim()) p.reference = $('dp-ref').value.trim();
        if ($('dp-recv') && $('dp-recv').value.trim()) p.receivedAmount = $('dp-recv').value.trim();
        confirmBox('Approve ' + x.amount + ' INR and credit the user wallet?', function () { act('approve', p, b, 'APPROVE &amp; CREDIT WALLET'); });
      });
      $('dp-no').addEventListener('click', function () {
        var why = $('dp-why').value.trim(); if (why.length < 3) { $('dp-err').textContent = 'Write a rejection reason (at least 3 characters).'; return; }
        var b = this; confirmBox('Reject this deposit?', function () { act('reject', { reason: why, note: $('dp-note').value.trim() }, b, 'REJECT'); });
      });
    }).catch(function (e) { retry(body, function () { renderDeposit(id); }, e); });
  }

  // ===================== B. GIFT CODES =====================
  var GS = { status: '', q: '' };
  var GFILT = [['', 'All'], ['active', 'Usable'], ['unused', 'Unused'], ['redeemed', 'Fully redeemed'], ['inactive', 'Deactivated'], ['expired', 'Expired']];
  var GCHIP = { unused: ['', 'UNUSED'], partly_used: ['warn', 'PARTLY USED'], redeemed: ['good', 'REDEEMED'], inactive: ['bad', 'INACTIVE'], expired: ['bad', 'EXPIRED'] };
  function renderGift(v) {
    v.innerHTML = '<div class="gx-panel"><div class="gp-h">CREATE GIFT CODE</div><div class="gp-sub">Leave the code empty to generate one.</div>' +
      '<label for="gc-code">Code <small>(optional)</small></label><input type="text" id="gc-code" maxlength="40" autocomplete="off" autocapitalize="characters" spellcheck="false">' +
      '<div class="gp-row"><div style="flex:1"><label for="gc-amt">Amount (INR)</label><input type="text" id="gc-amt" inputmode="decimal" autocomplete="off"></div><div style="flex:1"><label for="gc-uses">Usage limit</label><input type="text" id="gc-uses" inputmode="numeric" autocomplete="off" value="1"></div></div>' +
      '<div class="gp-err" id="gc-err" style="margin-top:8px"></div><button type="button" class="gp-btn gold wide" id="gc-go">CREATE CODE</button></div>' +
      '<div id="gc-stats"></div><div class="gx-sec">ALL GIFT CODES</div><div class="gx-range">' + GFILT.map(function (f) { return '<button type="button" class="gx-rc' + (GS.status === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div>' +
      '<input type="text" id="gc-q" placeholder="Search code" autocomplete="off" value="' + esc(GS.q) + '" style="margin-bottom:12px"><div id="gc-list"></div>';
    v.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { GS.status = b.getAttribute('data-f'); renderGift(v); }); });
    $('gc-q').addEventListener('input', debounce(function () { GS.q = this.value.trim().toUpperCase(); load(); }, 350));
    $('gc-go').addEventListener('click', function () {
      var btn = this, err = $('gc-err'); err.textContent = '';
      var amount = $('gc-amt').value.trim(), uses = $('gc-uses').value.trim();
      if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount) || !(Number(amount) > 0)) { err.textContent = 'Enter an amount between 0.01 and 100000.'; return; }
      if (!/^\d{1,6}$/.test(uses) || Number(uses) < 1) { err.textContent = 'Usage limit must be a whole number, 1 or more.'; return; }
      btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
      api('/api/admin/gift-codes', { method: 'POST', body: { code: $('gc-code').value.trim(), amount: amount, maxUses: uses } }).then(function (r) {
        toast('Created ' + r.code, 'ok'); if (navigator.clipboard) navigator.clipboard.writeText(r.code).catch(function () {}); renderGift(v);
      }).catch(function (e) { err.textContent = errText(e); btn.disabled = false; btn.textContent = 'CREATE CODE'; });
    });
    function load() {
      var my = seq, l = $('gc-list'); l.innerHTML = U.skeleton(2);
      api('/api/admin/gift-codes?limit=50&status=' + encodeURIComponent(GS.status) + '&q=' + encodeURIComponent(GS.q)).then(function (d) {
        if (my !== seq) return;
        l.innerHTML = d.codes.length ? d.codes.map(function (c) {
          var ch = GCHIP[c.state] || ['', c.state];
          return '<button type="button" class="gx-row" data-g="' + esc(c.id) + '"><div><b>' + esc(c.code) + ' &middot; ' + money(c.amount) + '</b><small>Used ' + c.usedCount + ' / ' + c.maxUses + ' &middot; created ' + fmt(c.createdAt) + '</small></div><span class="gx-chip ' + ch[0] + '">' + ch[1] + '</span></button>';
        }).join('') + (d.total > d.codes.length ? '<div class="gx-note">Showing the newest ' + d.codes.length + ' of ' + d.total + '. Use search or filters to find older codes.</div>' : '') : '<div class="gx-empty">No gift codes match.</div>';
        l.querySelectorAll('[data-g]').forEach(function (b) { b.onclick = function () { sub = { type: 'gift', id: b.getAttribute('data-g') }; render(); }; });
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    (function stats() {
      var my = seq; api('/api/admin/dashboard?range=30d').then(function (d) {
        if (my !== seq || !$('gc-stats')) return; var g = d.gift;
        $('gc-stats').innerHTML = '<div class="gx-cards" style="margin-top:14px">' + U.card({ icon: 'gift', label: 'Usable Codes', value: n(g.usable) + '<em> / ' + n(g.codes) + '</em>', color: '#ec4899', sub: n(g.unused) + ' never used &middot; ' + n(g.inactive) + ' deactivated' }) +
          U.card({ icon: 'gift', label: 'Redeemed', value: n(g.redemptions), color: '#22c55e', sub: money(g.redeemedValue) + ' given in total' }) + '</div>';
      }).catch(function () {});
    })();
    load();
  }
  function renderGiftDetail(id) {
    body.innerHTML = U.skeleton(3); var my = seq;
    api('/api/admin/gift-codes/' + encodeURIComponent(id)).then(function (d) {
      if (my !== seq) return;
      var c = d.code, ch = GCHIP[c.state] || ['', c.state];
      var kv = function (k, val) { return '<div class="gx-kv"><span>' + k + '</span><b>' + val + '</b></div>'; };
      body.innerHTML = '<div class="gx-panel"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><b style="font-size:20px;word-break:break-all">' + esc(c.code) + '</b><span class="gx-chip ' + ch[0] + '">' + ch[1] + '</span></div><div style="margin-top:10px">' +
        kv('Amount', money(c.amount)) + kv('Usage', c.usedCount + ' of ' + c.maxUses + ' (' + c.remaining + ' left)') + kv('Created', fmt(c.createdAt)) + kv('Last redeemed', c.lastRedeemedAt ? fmt(c.lastRedeemedAt) : '&mdash;') + kv('Expires', c.expiresAt ? fmt(c.expiresAt) : 'Never') + '</div>' +
        '<div class="gp-row" style="margin-top:12px"><button type="button" class="gp-btn sm ' + (c.isActive ? 'red' : 'green') + '" id="gd-toggle" style="flex:1">' + (c.isActive ? 'DEACTIVATE' : 'ACTIVATE') + '</button><button type="button" class="gp-btn sm ghost" id="gd-copy" style="flex:1">COPY CODE</button></div></div>' +
        '<div class="gx-panel"><div class="gp-h">EDIT</div><label for="gd-max">Usage limit <small>(not below ' + c.usedCount + ')</small></label><input type="text" id="gd-max" inputmode="numeric" value="' + c.maxUses + '">' +
        (c.usedCount === 0 ? '<label for="gd-amt">Amount (INR)</label><input type="text" id="gd-amt" inputmode="decimal" value="' + c.amount + '">' : '<div class="gx-note" style="margin-top:8px">The amount is locked because the code was already redeemed.</div>') +
        '<div class="gp-err" id="gd-err" style="margin-top:8px"></div><button type="button" class="gp-btn wide" id="gd-save">SAVE CHANGES</button></div>' +
        '<div class="gx-panel"><div class="gp-h">REDEEMED BY (' + d.redemptions.length + ')</div>' + (d.redemptions.length ? d.redemptions.map(function (r) { return '<div class="gx-kv"><span>' + esc(r.name || (r.username ? '@' + r.username : 'User')) + ' &middot; ' + esc(r.telegramId) + '</span><b>' + money(r.amount) + '<br><small style="color:#7f8cab;font-weight:400">' + fmt(r.at) + '</small></b></div>'; }).join('') : '<div class="gx-note" style="margin:0">Nobody has redeemed this code yet.</div>') + '</div>';
      function patch(p, btn, label) { btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>'; api('/api/admin/gift-codes/' + encodeURIComponent(id), { method: 'PATCH', body: p }).then(function () { toast('Saved', 'ok'); renderGiftDetail(id); }).catch(function (e) { $('gd-err').textContent = errText(e); btn.disabled = false; btn.innerHTML = label; }); }
      $('gd-toggle').addEventListener('click', function () { var b = this, l = b.innerHTML; confirmBox((c.isActive ? 'Deactivate ' : 'Activate ') + c.code + '?', function () { patch({ isActive: !c.isActive }, b, l); }); });
      $('gd-copy').addEventListener('click', function () { if (navigator.clipboard) navigator.clipboard.writeText(c.code).then(function () { toast('Copied', 'ok'); }); });
      $('gd-save').addEventListener('click', function () { var p = { maxUses: $('gd-max').value.trim() }; if ($('gd-amt')) p.amount = $('gd-amt').value.trim(); patch(p, this, 'SAVE CHANGES'); });
    }).catch(function (e) { retry(body, function () { renderGiftDetail(id); }, e); });
  }

  // ===================== RESELL & EARN (affiliates, referral purchases, commissions, withdrawals, fraud, audit) =====================
  function renderEarn(v) {
    if (window.GDXAdminEarn) return window.GDXAdminEarn.render(v);
    v.innerHTML = U.skeleton(3);
    var sc = document.createElement('script'); sc.src = '/admin-earn-ui.js';
    sc.onload = function () { if (window.GDXAdminEarn && tab === 'earn' && v.isConnected) window.GDXAdminEarn.render(v); };
    sc.onerror = function () { retry(v, function () { renderEarn(v); }, new Error('Could not load the Resell & Earn screens.')); };
    document.head.appendChild(sc);
  }

  // ===================== C / D. USERS + LANDING PAGES (open the full admin editor) =====================
  function needAdminUi(cb) {
    if (window.GDXAdmin && window.GDXAdmin.openUser) return cb(true);
    var s = document.createElement('script'); s.src = '/admin-ui.js'; s.onload = function () { cb(!!(window.GDXAdmin && window.GDXAdmin.openUser)); }; s.onerror = function () { cb(false); }; document.head.appendChild(s);
  }
  function openAdmin(fn) { needAdminUi(function (ok) { if (ok) fn(window.GDXAdmin); else toast('Could not load the editor. Try again.', 'err'); }); }
  var QS = { users: '', pages: '' };
  function renderUsers(v) {
    v.innerHTML = '<input type="text" id="us-q" placeholder="Search by Telegram ID, @username, name or page" autocomplete="off" value="' + esc(QS.users) + '" style="margin-bottom:12px"><div id="us-list"></div>';
    $('us-q').addEventListener('input', debounce(function () { QS.users = this.value.trim(); load(); }, 350));
    function load() {
      var my = seq, l = $('us-list'); l.innerHTML = U.skeleton(3);
      api('/api/admin/users?limit=30&sort=recent&q=' + encodeURIComponent(QS.users)).then(function (d) {
        if (my !== seq) return;
        l.innerHTML = '<div class="gx-note">' + n(d.total) + ' registered users. Tap a user for the profile, balance, deposits, pages and activity.</div>' + (d.users.length ? d.users.map(function (u) {
          return '<button type="button" class="gx-row" data-u="' + esc(u.telegramId) + '"><div><b>' + esc(u.fullName || u.username || 'Telegram user') + '</b><small>' + (u.username ? '@' + esc(u.username) + ' &middot; ' : '') + 'ID ' + esc(u.telegramId) + ' &middot; ' + n(u.pagesTotal) + ' pages</small></div><b style="flex:0 0 auto;font-size:13px">' + money(u.balance) + '</b></button>';
        }).join('') : '<div class="gx-empty">No user found.</div>') + (d.total > d.users.length ? '<button type="button" class="gp-btn sm ghost wide" id="us-all">OPEN FULL USER LIST</button>' : '');
        l.querySelectorAll('[data-u]').forEach(function (b) { b.onclick = function () { openAdmin(function (a) { a.openUser(b.getAttribute('data-u')); }); }; });
        if ($('us-all')) $('us-all').addEventListener('click', function () { openAdmin(function (a) { a.openUsers(); }); });
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    load();
  }
  function renderPages(v) {
    v.innerHTML = '<input type="text" id="pg-q" placeholder="Search page ID, name, channel, bot or owner" autocomplete="off" value="' + esc(QS.pages) + '" style="margin-bottom:12px"><div id="pg-list"></div>';
    $('pg-q').addEventListener('input', debounce(function () { QS.pages = this.value.trim(); load(); }, 350));
    function load() {
      var my = seq, l = $('pg-list'); l.innerHTML = U.skeleton(3);
      api('/api/admin/landing-pages?limit=30&sort=updated&q=' + encodeURIComponent(QS.pages)).then(function (d) {
        if (my !== seq) return;
        l.innerHTML = '<div class="gx-note">' + n(d.total) + ' landing pages. Open one to see ALL its saved settings (bot token, channel ID, pixel, CAPI token ...) and edit them.</div>' + (d.pages.length ? d.pages.map(function (p) {
          return '<button type="button" class="gx-row" data-p="' + esc(p.id) + '"><div><b>' + esc(p.displayName) + '</b><small>' + esc(p.owner.fullName || p.owner.username || ('ID ' + p.owner.telegramId)) + ' &middot; @' + esc(p.botUsername) + ' &middot; ' + n(p.stats.joins) + ' joins</small></div><span class="gx-chip ' + (p.status === 'active' ? 'good' : 'warn') + '">' + esc(p.status.toUpperCase()) + '</span></button>';
        }).join('') : '<div class="gx-empty">No landing page found.</div>') + (d.total > d.pages.length ? '<button type="button" class="gp-btn sm ghost wide" id="pg-all">OPEN FULL PAGE LIST</button>' : '');
        l.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () { openAdmin(function (a) { a.openPage(b.getAttribute('data-p')); }); }; });
        if ($('pg-all')) $('pg-all').addEventListener('click', function () { openAdmin(function (a) { a.openPages(''); }); });
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    load();
  }

  function open(startTab) {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); tab = startTab || 'dash'; sub = null; show(); render();
  }
  window.GDXAdminCenter = { open: open };
})();
