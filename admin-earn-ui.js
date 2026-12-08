/* admin-earn-ui.js - Super Admin control of Resell & Earn, mounted inside GDX STORE ADMIN (admin-center-ui.js) as the "Earn" tab.
   Drawing only: every /api/admin/earn/* call is authorised by the server (Telegram login + ADMIN_TELEGRAM_ID) on each request. */
(function () {
  'use strict';
  var tg = window.Telegram && window.Telegram.WebApp;
  var U = window.GDXUI, esc = U.esc, n = U.n, money = U.money;
  var host, view = 'overview', sub = null, seq = 0, WS = 'pending', PS = '', CS = '', QA = '', QW = '';

  function api(path, opts) {
    opts = opts || {};
    var init = { method: opts.method || 'GET', headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '' } };
    if (opts.body !== undefined) { init.headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Request failed'); e.status = res.status; e.field = d.field; e.code = d.code; throw e; }
        return d;
      }, function () { var e = new Error('Unexpected server response'); e.status = res.status; throw e; });
    });
  }
  function errText(e) { return (e && e.name === 'TypeError') ? 'Network problem. Please try again.' : (e && e.message) || 'Something went wrong.'; }
  function toast(m, k) { var t = document.getElementById('toast'); if (!t) { alert(m); return; } t.textContent = m; t.className = 'toast show ' + (k || ''); clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = 'toast'; }, 3200); }
  function confirmBox(m, yes) { if (tg && tg.showConfirm) tg.showConfirm(m, function (ok) { if (ok) yes(); }); else if (window.confirm(m)) yes(); }
  function debounce(fn, ms) { var t; return function () { var a = arguments, c = this; clearTimeout(t); t = setTimeout(function () { fn.apply(c, a); }, ms); }; }
  function fmt(iso) { var d = new Date(iso); return isNaN(d) ? '&mdash;' : esc(d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })); }
  function $(id) { return host.querySelector('#' + id); }
  function retry(el, fn, e) { el.innerHTML = '<div class="gx-empty">' + esc(errText(e)) + '<br><br><button type="button" class="gp-btn sm ghost" data-retry>TRY AGAIN</button></div>'; el.querySelector('[data-retry]').addEventListener('click', fn); }
  function kv(k, v) { return '<div class="gx-kv"><span>' + k + '</span><b>' + v + '</b></div>'; }
  function who(name, un, id) { return esc(name || un || 'User') + (un ? ' @' + esc(un) : '') + ' <span style="color:#7f8cab">(' + esc(id) + ')</span>'; }
  var CH = { confirmed: ['good', 'CONFIRMED'], pending: ['warn', 'PENDING'], held: ['warn', 'ON HOLD'], cancelled: ['bad', 'CANCELLED'], reversed: ['bad', 'REVERSED'], credited: ['good', 'CREDITED'], approved: ['', 'APPROVED'], paid: ['good', 'PAID'], rejected: ['bad', 'REJECTED'] };
  function chip(s) { var c = CH[s] || ['', String(s).toUpperCase()]; return '<span class="gx-chip ' + c[0] + '">' + c[1] + '</span>'; }
  function copy(t) { if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('Copied', 'ok'); }); }

  var VIEWS = [['overview', 'Overview'], ['affiliates', 'Affiliates'], ['purchases', 'Referral Purchases'], ['commissions', 'Commissions'], ['withdrawals', 'Withdrawals'], ['fraud', 'Fraud'], ['audit', 'Audit']];
  function render(h) {
    host = h; seq++;
    host.innerHTML = '<div class="gx-tabs" id="ae-tabs">' + VIEWS.map(function (v) { return '<button type="button" class="gx-tab' + (v[0] === view && !sub ? ' on' : '') + '" data-v="' + v[0] + '">' + v[1] + '</button>'; }).join('') + '</div><div id="ae-body"></div>';
    host.querySelectorAll('[data-v]').forEach(function (b) { b.addEventListener('click', function () { view = b.getAttribute('data-v'); sub = null; render(host); }); });
    var body = $('ae-body');
    if (sub && sub.type === 'affiliate') return affiliate(body, sub.id);
    if (sub && sub.type === 'withdrawal') return withdrawal(body, sub.id);
    ({ overview: overview, affiliates: affiliates, purchases: purchases, commissions: commissions, withdrawals: withdrawals, fraud: fraud, audit: audit }[view])(body);
  }
  function backBtn() { return '<button type="button" class="gp-btn sm ghost" id="ae-back" style="margin-bottom:12px">&lsaquo; BACK</button>'; }
  function bindBack() { var b = $('ae-back'); if (b) b.addEventListener('click', function () { sub = null; render(host); }); }

  // ================= overview
  function overview(body) {
    var my = seq; body.innerHTML = U.skeleton(6);
    api('/api/admin/earn/overview').then(function (d) {
      if (my !== seq) return; var o = d.overview, m = o.money, w = o.withdrawals;
      body.innerHTML = '<div class="gx-cards">' +
        U.card({ icon: 'money', label: 'Referral Revenue', value: money(m.revenue), color: '#38bdf8', sub: n(o.purchases.completed) + ' completed referral purchases' }) +
        U.card({ icon: 'gift', label: 'Total Discounts', value: money(m.discounts), color: '#f59e0b', sub: 'Given to buyers (\u20B9' + d.discount + ' each)' }) +
        U.card({ icon: 'join', label: 'Total Commissions', value: money(m.commissions), color: '#22c55e', sub: 'Credited to affiliates' }) +
        U.card({ icon: 'money', label: 'Net Contribution', value: money(m.netContribution), color: '#a78bfa', sub: 'Revenue minus commissions (discounts are already out of revenue)' }) +
        U.card({ icon: 'users', label: 'Affiliates', value: n(o.affiliates), color: '#8b7bff', sub: n(o.codes.total) + ' codes &middot; ' + n(o.codes.blocked) + ' blocked' }) +
        U.card({ icon: 'clock', label: 'Owed To Affiliates', value: money(o.owedToAffiliates), color: '#f87171', sub: 'Earnings not yet paid out (incl. reserved)' }) +
        U.card({ icon: 'clock', label: 'Pending Withdrawals', value: n(w.pendingCount + w.approvedCount), color: '#f59e0b', sub: money(w.pendingAmount + w.approvedAmount) + ' awaiting payment' }) +
        U.card({ icon: 'money', label: 'Paid Out', value: money(w.paidAmount), color: '#22c55e', sub: n(w.paidCount) + ' paid &middot; ' + n(w.rejectedCount) + ' rejected' }) + '</div>' +
        '<div class="gx-panel"><div class="gp-h">PURCHASE STATES</div>' + kv('Open (pending / held)', n(o.purchases.open) + ' (' + n(o.purchases.held) + ' held)') + kv('Cancelled', n(o.purchases.cancelled)) + kv('Reversed', n(o.purchases.reversed)) + kv('Gross list value', money(m.grossListValue)) + '</div>' +
        '<div class="gp-row"><button type="button" class="gp-btn sm ghost" id="ae-int" style="flex:1">CHECK LEDGER INTEGRITY</button><button type="button" class="gp-btn sm ghost" id="ae-rec" style="flex:1">SETTLE PENDING</button></div><div id="ae-out" class="gx-note" style="margin-top:10px"></div>';
      $('ae-int').addEventListener('click', function () { api('/api/admin/earn/integrity').then(function (r) { var i = r.integrity; $('ae-out').innerHTML = i.mismatches.length ? '<b style="color:#f87171">' + i.mismatches.length + ' balance(s) differ from their ledgers:</b><br>' + i.mismatches.map(function (x) { return esc(JSON.stringify(x)); }).join('<br>') : '<b style="color:#4ade80">OK.</b> ' + i.checked + ' balances match their commission, adjustment and withdrawal ledgers exactly.'; }).catch(function (e) { toast(errText(e), 'err'); }); });
      $('ae-rec').addEventListener('click', function () { api('/api/admin/earn/reconcile', { method: 'POST', body: {} }).then(function (r) { toast('Settled: ' + r.result.confirmed + ' confirmed, ' + r.result.cancelled + ' cancelled, ' + r.result.waiting + ' waiting', 'ok'); }).catch(function (e) { toast(errText(e), 'err'); }); });
    }).catch(function (e) { if (my === seq) retry(body, function () { overview(body); }, e); });
  }

  // ================= affiliates
  function affiliates(body) {
    body.innerHTML = '<input type="text" id="ae-q" placeholder="Search code, name, @username or Telegram ID" value="' + esc(QA) + '" autocomplete="off" style="margin-bottom:10px"><div class="gx-range"><button type="button" class="gx-rc on" id="ae-act">With referrals</button><button type="button" class="gx-rc" id="ae-all">All codes</button><button type="button" class="gx-rc" id="ae-blk">Blocked</button></div><div id="ae-l"></div>';
    var mode = 'active';
    function load() {
      var my = seq, l = $('ae-l'); l.innerHTML = U.skeleton(2);
      api('/api/admin/earn/affiliates?limit=40&q=' + encodeURIComponent(QA) + (mode === 'active' ? '&active=1' : mode === 'blocked' ? '&blocked=1' : '')).then(function (d) {
        if (my !== seq) return;
        l.innerHTML = '<div class="gx-note">' + n(d.total) + ' result(s).</div>' + (d.affiliates.length ? d.affiliates.map(function (a) {
          return '<button type="button" class="gx-row" data-a="' + esc(a.userId) + '"><div><b>' + esc(a.name || a.username || a.userId) + ' &middot; ' + esc(a.code) + (a.blocked ? ' &#9940;' : '') + '</b><small>' + n(a.purchases) + ' sales &middot; revenue ' + money(a.revenue) + ' &middot; commissions ' + money(a.commissions) + ' &middot; net ' + money(a.netContribution) + '</small></div><b style="flex:0 0 auto;font-size:12px">' + money(a.available) + '<br><small style="font-weight:400">available</small></b></button>';
        }).join('') : '<div class="gx-empty">No affiliates match.</div>');
        l.querySelectorAll('[data-a]').forEach(function (b) { b.onclick = function () { sub = { type: 'affiliate', id: b.getAttribute('data-a') }; render(host); }; });
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    $('ae-q').addEventListener('input', debounce(function () { QA = this.value.trim(); load(); }, 350));
    [['ae-act', 'active'], ['ae-all', 'all'], ['ae-blk', 'blocked']].forEach(function (x) { $(x[0]).addEventListener('click', function () { mode = x[1]; ['ae-act', 'ae-all', 'ae-blk'].forEach(function (i) { $(i).classList.toggle('on', i === x[0]); }); load(); }); });
    load();
  }
  function affiliate(body, id) {
    var my = seq; body.innerHTML = backBtn() + U.skeleton(3); bindBack();
    api('/api/admin/earn/affiliates/' + encodeURIComponent(id)).then(function (d) {
      if (my !== seq) return; var p = d.performance, b = d.balances;
      body.innerHTML = backBtn() + '<div class="gx-panel"><b style="font-size:17px">' + esc(d.user.name || d.user.username || d.user.userId) + '</b> ' + (d.blocked ? '<span class="gx-chip bad">CODE BLOCKED</span>' : '') +
        '<div style="margin-top:8px">' + kv('Telegram ID', esc(d.user.userId)) + kv('Referral code', esc(d.code)) + (d.blockedReason ? kv('Block reason', esc(d.blockedReason)) : '') + '</div>' +
        '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm ' + (d.blocked ? 'green' : 'red') + '" id="af-blk" style="flex:1">' + (d.blocked ? 'UNBLOCK CODE' : 'BLOCK CODE') + '</button><button type="button" class="gp-btn sm ghost" id="af-user" style="flex:1">OPEN USER</button></div></div>' +
        '<div class="gx-cards">' + U.card({ icon: 'money', label: 'Revenue Generated', value: money(p.revenue), color: '#38bdf8', sub: n(p.purchases) + ' sales' }) + U.card({ icon: 'gift', label: 'Discounts Given', value: money(p.discounts), color: '#f59e0b' }) +
        U.card({ icon: 'join', label: 'Commissions', value: money(p.commissions), color: '#22c55e' }) + U.card({ icon: 'money', label: 'Net Contribution', value: money(p.netContribution), color: '#a78bfa' }) +
        U.card({ icon: 'money', label: 'Available Earnings', value: money(b.available), color: '#22c55e', sub: money(b.reserved) + ' reserved &middot; ' + money(b.withdrawn) + ' withdrawn' }) + '</div>' +
        '<div class="gx-panel"><div class="gp-h">ADJUST EARNINGS (whole rupees, negative to deduct)</div><div class="gp-row"><div style="flex:1"><input type="text" id="af-amt" inputmode="numeric" placeholder="e.g. 200 or -200"></div></div><input type="text" id="af-why" maxlength="300" placeholder="Reason (required, audited)" style="margin-top:8px"><div class="gp-err" id="af-err"></div><button type="button" class="gp-btn sm wide" id="af-adj">RECORD ADJUSTMENT</button></div>' +
        sect('REFERRAL PURCHASES (' + d.purchases.length + ')', d.purchases.map(function (o) { return '<div class="gx-kv"><span>#' + esc(o.id) + ' &middot; order ' + esc(o.orderId) + '<br><small>' + who(o.buyerName, o.buyerUsername, o.buyerId) + '</small></span><b>' + chip(o.status) + '<br>paid ' + money(o.paid) + ' &middot; disc ' + money(o.discount) + '<br><small style="font-weight:400;color:#7f8cab">' + fmt(o.createdAt) + '</small></b></div>'; })) +
        sect('COMMISSIONS (' + d.commissions.length + ')', d.commissions.map(function (c) { return '<div class="gx-kv"><span>#' + esc(c.id) + ' &middot; order ' + esc(c.orderId) + '<br><small>' + fmt(c.createdAt) + (c.reversalReason ? ' &middot; ' + esc(c.reversalReason) : '') + '</small></span><b>' + money(c.amount) + ' ' + chip(c.status) + (c.status === 'credited' ? '<br><button type="button" class="gp-btn sm red" data-rev="' + esc(c.id) + '" style="margin-top:6px">REVERSE</button>' : '') + '</b></div>'; })) +
        sect('ADJUSTMENTS (' + d.adjustments.length + ')', d.adjustments.map(function (a) { return '<div class="gx-kv"><span>' + esc(a.kind) + ' &middot; ' + esc(a.reason) + '<br><small>admin ' + esc(a.adminId) + ' &middot; ' + fmt(a.createdAt) + '</small></span><b>' + (a.amount < 0 ? '-' : '+') + money(Math.abs(a.amount)) + '</b></div>'; })) +
        sect('WITHDRAWALS (' + d.withdrawals.length + ')', d.withdrawals.map(function (w) { return '<button type="button" class="gx-row" data-w="' + esc(w.id) + '"><div><b>' + money(w.amount) + ' &middot; ' + esc(w.methodLabel) + '</b><small>' + esc(w.destination) + ' &middot; ' + fmt(w.createdAt) + '</small></div>' + chip(w.status) + '</button>'; })) +
        sect('CODES THIS USER USED AS A BUYER (' + d.usedCodes.length + ')', d.usedCodes.map(function (u) { return '<div class="gx-kv"><span>' + esc(u.code) + ' &middot; order ' + esc(u.orderId) + '</span><b>' + chip(u.status) + ' paid ' + money(u.paid) + '</b></div>'; }));
      bindBack();
      $('af-user').addEventListener('click', function () { if (window.GDXAdmin && window.GDXAdmin.openUser) window.GDXAdmin.openUser(id); else toast('Open the Users tab to see the full profile.'); });
      $('af-blk').addEventListener('click', function () {
        var blocked = !d.blocked, why = blocked ? window.prompt('Reason for blocking this code (shown to nobody, saved in the audit log):') : '';
        if (blocked && (!why || why.trim().length < 3)) { toast('A reason is required to block a code.', 'err'); return; }
        api('/api/admin/earn/affiliates/' + encodeURIComponent(id) + '/block', { method: 'POST', body: { blocked: blocked, reason: why } }).then(function () { toast(blocked ? 'Code blocked' : 'Code unblocked', 'ok'); affiliate(body, id); }).catch(function (e) { toast(errText(e), 'err'); });
      });
      $('af-adj').addEventListener('click', function () {
        var amt = $('af-amt').value.trim(), why = $('af-why').value.trim(), er = $('af-err'); er.textContent = '';
        if (!/^-?\d{1,7}$/.test(amt) || Number(amt) === 0) { er.textContent = 'Enter a whole-rupee amount other than 0.'; return; }
        if (why.length < 3) { er.textContent = 'A reason is required.'; return; }
        confirmBox('Record ' + (Number(amt) > 0 ? '+' : '') + amt + ' INR of withdrawable earnings for this user?', function () {
          api('/api/admin/earn/adjustments', { method: 'POST', body: { userId: id, amount: amt, reason: why } }).then(function () { toast('Recorded', 'ok'); affiliate(body, id); }).catch(function (e) { er.textContent = errText(e); });
        });
      });
      body.querySelectorAll('[data-rev]').forEach(function (b) { b.addEventListener('click', function () { reverse(b.getAttribute('data-rev'), function () { affiliate(body, id); }); }); });
      body.querySelectorAll('[data-w]').forEach(function (b) { b.addEventListener('click', function () { sub = { type: 'withdrawal', id: b.getAttribute('data-w') }; render(host); }); });
    }).catch(function (e) { if (my === seq) retry(body, function () { affiliate(body, id); }, e); });
  }
  function sect(t, rows) { return '<div class="gx-panel"><div class="gp-h">' + t + '</div>' + (rows.length ? rows.join('') : '<div class="gx-note" style="margin:0">Nothing yet.</div>') + '</div>'; }
  function reverse(id, done) {
    var why = window.prompt('Reason for reversing commission #' + id + ' (saved in the audit log):');
    if (!why || why.trim().length < 3) { if (why !== null) toast('A reason is required.', 'err'); return; }
    confirmBox('Reverse this commission? The amount is removed from the user\'s earnings.', function () {
      api('/api/admin/earn/commissions/' + encodeURIComponent(id) + '/reverse', { method: 'POST', body: { reason: why } }).then(function () { toast('Commission reversed', 'ok'); done(); }).catch(function (e) { toast(errText(e), 'err'); });
    });
  }

  // ================= referral purchases / commissions
  function purchases(body) {
    var F = [['', 'All'], ['pending', 'Pending'], ['held', 'On hold'], ['confirmed', 'Confirmed'], ['cancelled', 'Cancelled'], ['reversed', 'Reversed']];
    body.innerHTML = '<div class="gx-range">' + F.map(function (f) { return '<button type="button" class="gx-rc' + (PS === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div><div id="ae-l"></div>';
    body.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { PS = b.getAttribute('data-f'); purchases(body); }); });
    var my = seq, l = $('ae-l'); l.innerHTML = U.skeleton(2);
    api('/api/admin/earn/purchases?limit=40&status=' + encodeURIComponent(PS)).then(function (d) {
      if (my !== seq) return;
      l.innerHTML = '<div class="gx-note">' + n(d.total) + ' referral purchase(s).</div>' + (d.purchases.length ? d.purchases.map(function (o) {
        return '<div class="gx-panel"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(o.code) + ' &middot; order ' + esc(o.orderId) + '</b>' + chip(o.status) + '</div>' +
          kv('Buyer', who(o.buyer.name, o.buyer.username, o.buyer.id)) + kv('Referrer', who(o.referrer.name, o.referrer.username, o.referrer.id)) + kv('List price / discount / paid', money(o.listPrice) + ' / ' + money(o.discount) + ' / ' + money(o.paid)) + kv('Commission', money(o.commission)) + kv('Date', fmt(o.createdAt)) + (o.holdReason ? kv('Hold reason', esc(o.holdReason)) : '') +
          ((o.status === 'held' || o.status === 'pending') ? '<div class="gp-row" style="margin-top:8px"><button type="button" class="gp-btn sm green" data-rel="' + esc(o.id) + '" style="flex:1">RELEASE COMMISSION</button><button type="button" class="gp-btn sm red" data-can="' + esc(o.id) + '" style="flex:1">CANCEL</button></div>' : '') + '</div>';
      }).join('') : '<div class="gx-empty">Nothing here.</div>');
      function act(id, a) { confirmBox((a === 'release' ? 'Release the commission for' : 'Cancel') + ' referral purchase #' + id + '?', function () { api('/api/admin/earn/purchases/' + encodeURIComponent(id) + '/' + a, { method: 'POST', body: {} }).then(function () { toast('Done', 'ok'); purchases(body); }).catch(function (e) { toast(errText(e), 'err'); }); }); }
      l.querySelectorAll('[data-rel]').forEach(function (b) { b.addEventListener('click', function () { act(b.getAttribute('data-rel'), 'release'); }); });
      l.querySelectorAll('[data-can]').forEach(function (b) { b.addEventListener('click', function () { act(b.getAttribute('data-can'), 'cancel'); }); });
    }).catch(function (e) { if (my === seq) retry(l, function () { purchases(body); }, e); });
  }
  function commissions(body) {
    body.innerHTML = '<div class="gx-range">' + [['', 'All'], ['credited', 'Credited'], ['reversed', 'Reversed']].map(function (f) { return '<button type="button" class="gx-rc' + (CS === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div><div id="ae-l"></div>';
    body.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { CS = b.getAttribute('data-f'); commissions(body); }); });
    var my = seq, l = $('ae-l'); l.innerHTML = U.skeleton(2);
    api('/api/admin/earn/commissions?limit=40&status=' + encodeURIComponent(CS)).then(function (d) {
      if (my !== seq) return;
      l.innerHTML = '<div class="gx-note">' + n(d.total) + ' commission record(s).</div>' + (d.commissions.length ? d.commissions.map(function (c) {
        return '<div class="gx-row" style="cursor:default"><div><b>#' + esc(c.id) + ' &middot; ' + money(c.amount) + '</b><small>' + esc(c.referrerName || c.referrerUsername || c.referrerId) + ' &middot; order ' + esc(c.orderId) + ' &middot; ' + fmt(c.createdAt) + (c.reversalReason ? ' &middot; ' + esc(c.reversalReason) : '') + '</small></div>' + chip(c.status) + (c.status === 'credited' ? '<button type="button" class="gp-btn sm red" data-rev="' + esc(c.id) + '">REVERSE</button>' : '') + '</div>';
      }).join('') : '<div class="gx-empty">Nothing here.</div>');
      l.querySelectorAll('[data-rev]').forEach(function (b) { b.addEventListener('click', function () { reverse(b.getAttribute('data-rev'), function () { commissions(body); }); }); });
    }).catch(function (e) { if (my === seq) retry(l, function () { commissions(body); }, e); });
  }

  // ================= withdrawals
  function withdrawals(body) {
    var F = [['pending', 'Pending'], ['approved', 'Approved'], ['paid', 'Paid'], ['rejected', 'Rejected'], ['', 'All']];
    body.innerHTML = '<div class="gx-range">' + F.map(function (f) { return '<button type="button" class="gx-rc' + (WS === f[0] ? ' on' : '') + '" data-f="' + f[0] + '">' + f[1] + '</button>'; }).join('') + '</div><input type="text" id="ae-q" placeholder="Search user ID, @username or payout address" value="' + esc(QW) + '" autocomplete="off" style="margin-bottom:10px"><div id="ae-l"></div>';
    body.querySelectorAll('[data-f]').forEach(function (b) { b.addEventListener('click', function () { WS = b.getAttribute('data-f'); withdrawals(body); }); });
    function load() {
      var my = seq, l = $('ae-l'); l.innerHTML = U.skeleton(2);
      api('/api/admin/earn/withdrawals?limit=40&status=' + encodeURIComponent(WS) + '&q=' + encodeURIComponent(QW)).then(function (d) {
        if (my !== seq) return;
        l.innerHTML = '<div class="gx-note">' + n(d.total) + ' request(s).</div>' + (d.withdrawals.length ? d.withdrawals.map(function (w) {
          return '<button type="button" class="gx-row" data-w="' + esc(w.id) + '"><div><b>' + money(w.amount) + ' &middot; ' + esc(w.methodLabel) + '</b><small>' + esc(w.userName || w.username || w.userId) + ' (' + esc(w.userId) + ') &middot; ' + esc(w.destination) + ' &middot; ' + fmt(w.createdAt) + '</small></div>' + chip(w.status) + '</button>';
        }).join('') : '<div class="gx-empty">No withdrawal requests here.</div>');
        l.querySelectorAll('[data-w]').forEach(function (b) { b.onclick = function () { sub = { type: 'withdrawal', id: b.getAttribute('data-w') }; render(host); }; });
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    $('ae-q').addEventListener('input', debounce(function () { QW = this.value.trim(); load(); }, 350));
    load();
  }
  function withdrawal(body, id) {
    var my = seq; body.innerHTML = backBtn() + U.skeleton(3); bindBack();
    api('/api/admin/earn/withdrawals/' + encodeURIComponent(id)).then(function (d) {
      if (my !== seq) return; var w = d.withdrawal, b = d.userBalances;
      body.innerHTML = backBtn() + '<div class="gx-panel"><div style="display:flex;justify-content:space-between;align-items:center"><b style="font-size:22px">' + money(w.amount) + '</b>' + chip(w.status) + '</div><div style="margin-top:10px">' +
        kv('User', esc(w.userName || w.username || '') + ' (' + esc(w.userId) + ')') + kv('Method', esc(w.methodLabel)) + kv('Pay to', esc(w.destination) + ' <button type="button" class="gp-btn sm ghost" id="wd-copy" style="margin-left:6px;padding:4px 8px">COPY</button>') +
        kv('Requested', fmt(w.createdAt)) + (w.approvedAt ? kv('Approved', fmt(w.approvedAt)) : '') + (w.paidAt ? kv('Paid', fmt(w.paidAt)) : '') + (w.rejectedAt ? kv('Rejected', fmt(w.rejectedAt)) : '') +
        (w.reviewedBy ? kv('Reviewed by', esc(w.reviewedBy)) : '') + (w.paymentRef ? kv('Payment reference', esc(w.paymentRef)) : '') + (w.rejectReason ? kv('Reject reason', esc(w.rejectReason)) : '') + '</div>' +
        (w.hasQr ? '<div id="wd-qr" class="gx-note">Loading QR...</div>' : '') + '</div>' +
        (d.sharedDestinationWith.length ? '<div class="gp-ok warn" style="margin-bottom:12px">&#9888; The same payout destination is used by other account(s): ' + d.sharedDestinationWith.map(esc).join(', ') + '. Check the Fraud tab before paying.</div>' : '') +
        '<div class="gx-panel"><div class="gp-h">USER EARNINGS</div>' + kv('Total earnings', money(b.totalEarnings)) + kv('Available', money(b.available)) + kv('Reserved (open requests)', money(b.reserved)) + kv('Already withdrawn', money(b.withdrawn)) + '</div>' +
        (d.otherRequests.length ? sect('OTHER REQUESTS', d.otherRequests.map(function (o) { return '<div class="gx-kv"><span>#' + esc(o.id) + ' &middot; ' + fmt(o.createdAt) + '</span><b>' + money(o.amount) + ' ' + chip(o.status) + '</b></div>'; })) : '') +
        ((w.status === 'pending' || w.status === 'approved') ? '<div class="gx-panel"><div class="gp-h">DECISION</div>' + (w.status === 'pending' ? '<button type="button" class="gp-btn green wide" id="wd-ok">APPROVE (verified)</button>' : '<label for="wd-ref">Payment reference (UTR / transaction hash)</label><input type="text" id="wd-ref" maxlength="120" autocomplete="off"><button type="button" class="gp-btn gold wide" id="wd-pay" style="margin-top:10px">MARK AS PAID</button>') +
          '<label for="wd-why">Rejection reason (shown to the user)</label><input type="text" id="wd-why" maxlength="300" autocomplete="off"><div class="gp-err" id="wd-err"></div><button type="button" class="gp-btn red wide" id="wd-no">REJECT &amp; RETURN FUNDS</button></div>' : '');
      bindBack();
      $('wd-copy').addEventListener('click', function () { copy(w.destination); });
      if (w.hasQr) fetch('/api/admin/earn/withdrawals/' + encodeURIComponent(id) + '/qr', { headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '' } }).then(function (r) { if (!r.ok) throw 0; return r.blob(); }).then(function (bl) { $('wd-qr').outerHTML = '<img class="gx-proof" alt="UPI QR code" src="' + URL.createObjectURL(bl) + '" style="max-width:260px;background:#fff;padding:8px">'; }).catch(function () { var q = $('wd-qr'); if (q) q.textContent = 'QR image could not be loaded.'; });
      function act(a, payload, label, btn) {
        $('wd-err') && ($('wd-err').textContent = ''); btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
        api('/api/admin/earn/withdrawals/' + encodeURIComponent(id) + '/' + a, { method: 'POST', body: payload }).then(function () { toast('Done', 'ok'); withdrawal(body, id); }).catch(function (e) { btn.disabled = false; btn.innerHTML = label; var er = $('wd-err'); if (er) er.textContent = errText(e); else toast(errText(e), 'err'); });
      }
      if ($('wd-ok')) $('wd-ok').addEventListener('click', function () { var b2 = this; confirmBox('Approve ' + w.amount + ' INR to ' + w.destination + '?', function () { act('approve', {}, 'APPROVE (verified)', b2); }); });
      if ($('wd-pay')) $('wd-pay').addEventListener('click', function () { var b2 = this, ref = $('wd-ref').value.trim(); if (ref.length < 4) { $('wd-err').textContent = 'Enter the payment reference first.'; return; } confirmBox('Confirm you have paid ' + w.amount + ' INR to ' + w.destination + '?', function () { act('pay', { paymentRef: ref }, 'MARK AS PAID', b2); }); });
      if ($('wd-no')) $('wd-no').addEventListener('click', function () { var b2 = this, why = $('wd-why').value.trim(); if (why.length < 3) { $('wd-err').textContent = 'A rejection reason is required.'; return; } confirmBox('Reject this request and return the funds to the user\'s earnings?', function () { act('reject', { reason: why }, 'REJECT & RETURN FUNDS', b2); }); });
    }).catch(function (e) { if (my === seq) retry(body, function () { withdrawal(body, id); }, e); });
  }

  // ================= fraud / audit
  function fraud(body) {
    var my = seq; body.innerHTML = U.skeleton(2);
    api('/api/admin/earn/fraud').then(function (d) {
      if (my !== seq) return;
      var SEV = { high: 'bad', medium: 'warn', low: '' };
      body.innerHTML = '<div class="gx-note">Signals are computed from real referral, order and withdrawal records. They are hints for review, not proof.</div>' + (d.signals.length ? d.signals.map(function (s) {
        return '<div class="gx-panel"><div style="display:flex;justify-content:space-between;gap:8px"><b>' + esc(s.type.replace(/_/g, ' ').toUpperCase()) + '</b><span class="gx-chip ' + (SEV[s.severity] || '') + '">' + esc(s.severity.toUpperCase()) + '</span></div><div class="gx-note" style="margin:8px 0">' + esc(s.detail) + '</div>' +
          s.userIds.map(function (u) { return '<button type="button" class="gp-btn sm ghost" data-u="' + esc(u) + '" style="margin-right:6px">OPEN ' + esc(u) + '</button>'; }).join('') + '</div>';
      }).join('') : '<div class="gx-empty">No suspicious patterns found.</div>');
      body.querySelectorAll('[data-u]').forEach(function (b) { b.addEventListener('click', function () { sub = { type: 'affiliate', id: b.getAttribute('data-u') }; render(host); }); });
    }).catch(function (e) { if (my === seq) retry(body, function () { fraud(body); }, e); });
  }
  function audit(body) {
    var page = 1;
    body.innerHTML = '<div class="gx-note">Append-only history of every referral, commission, adjustment and withdrawal action.</div><div id="ae-l"></div>';
    function load() {
      var my = seq, l = $('ae-l');
      api('/api/admin/earn/audit?limit=30&page=' + page).then(function (d) {
        if (my !== seq) return;
        l.insertAdjacentHTML('beforeend', d.entries.map(function (a) { return '<div class="gx-kv"><span>' + esc(a.action) + '<br><small>' + esc(a.role) + (a.actorId ? ' ' + esc(a.actorId) : '') + ' &middot; ' + esc(a.entity) + ' ' + esc(a.entityId) + '</small></span><b style="font-weight:400;font-size:11.5px">' + fmt(a.createdAt) + '<br><span style="color:#7f8cab">' + esc(JSON.stringify(a.details)).slice(0, 120) + '</span></b></div>'; }).join('') || '<div class="gx-empty">No entries yet.</div>');
        var m = l.querySelector('[data-more]'); if (m) m.remove();
        if (page * d.limit < d.total) { l.insertAdjacentHTML('beforeend', '<button type="button" class="gp-btn sm ghost wide" data-more>LOAD MORE</button>'); l.querySelector('[data-more]').addEventListener('click', function () { page++; this.disabled = true; load(); }); }
      }).catch(function (e) { if (my === seq) retry(l, load, e); });
    }
    load();
  }

  window.GDXAdminEarn = { render: render };
})();
