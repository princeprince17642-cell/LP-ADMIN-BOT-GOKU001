/* earn-ui.js - the EARN tab (Resell & Earn). Everything about referral earnings lives here and nowhere else.
   It talks ONLY to /api/earn/*. It never reads the wallet endpoints, so deposit money cannot show up here, and the Account section has no
   reference to this file. The server decides what can be withdrawn; this file only draws what the server returns. */
(function () {
  'use strict';
  if (window.GDXEarn) return;
  var tg = window.Telegram && window.Telegram.WebApp;
  var root = null, tab = 'earn', data = null, loading = false;

  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function inr(v) { return '\u20B9' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function inr0(v) { return '\u20B9' + Number(v || 0).toLocaleString('en-IN'); }
  function dt(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }); }
  function errText(e) { return (e && e.name === 'TypeError') ? 'Network problem. Please try again.' : (e && e.message) || 'Something went wrong.'; }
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
  function toast(msg, kind) { var t = document.getElementById('toast'); if (!t) return; t.textContent = msg; t.className = 'toast show ' + (kind || ''); clearTimeout(toast.t); toast.t = setTimeout(function () { t.className = 'toast'; }, 3200); }
  function uuid() { var a = new Uint8Array(16); (window.crypto || window.msCrypto).getRandomValues(a); return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join(''); }

  var CSS = '' +
    '#earnRoot{padding-bottom:24px}.er-h{display:flex;align-items:center;gap:10px;margin:2px 0 14px}.er-h b{font-size:20px;letter-spacing:.02em}.er-h small{display:block;color:var(--muted);font-size:12px;margin-top:2px}' +
    '.er-sep{margin:0 0 14px;padding:10px 12px;border-radius:14px;font-size:12px;line-height:1.5;color:#9db0d6;background:rgba(59,130,246,.07);border:1px solid rgba(59,130,246,.2)}' +
    '.er-code{position:relative;margin-bottom:14px;padding:16px;border-radius:20px;background:linear-gradient(155deg,rgba(124,92,255,.22),rgba(12,17,36,.96) 65%);border:1px solid rgba(139,120,255,.4)}' +
    '.er-code small{font-size:10.5px;font-weight:800;letter-spacing:.14em;color:#aab6dc}.er-code .v{margin:6px 0 10px;font:800 26px ui-monospace,Menlo,Consolas,monospace;letter-spacing:.08em;word-break:break-all}' +
    '.er-code p{font-size:12px;line-height:1.5;color:#9db0d6;margin-top:10px}.er-row{display:flex;gap:8px}.er-row>*{flex:1}' +
    '.er-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-bottom:14px}' +
    '.er-card{min-width:0;padding:14px;border-radius:18px;background:linear-gradient(165deg,rgba(255,255,255,.05),rgba(12,17,36,.96) 62%);border:1px solid rgba(122,132,255,.2);box-shadow:0 6px 18px rgba(2,4,14,.35)}' +
    '.er-card.hl{border-color:rgba(34,197,94,.5);background:linear-gradient(165deg,rgba(34,197,94,.16),rgba(12,17,36,.96) 62%)}.er-card.wide{grid-column:1/-1}' +
    '.er-card small{display:block;font-size:10.5px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:#8b95b3}.er-card b{display:block;margin-top:6px;font-size:22px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}.er-card i{display:block;margin-top:4px;font-style:normal;font-size:11px;color:#7f8cab;line-height:1.4}' +
    '.er-btn{display:block;width:100%;padding:15px;border-radius:16px;font-weight:800;letter-spacing:.06em;text-align:center;color:#06101f;background:linear-gradient(135deg,#34d399,#22c55e);box-shadow:0 8px 22px rgba(34,197,94,.25)}.er-btn:disabled{opacity:.45;box-shadow:none;cursor:not-allowed;color:#cbd5e1;background:#1e293b}' +
    '.er-btn.sec{color:#e8eefc;background:rgba(255,255,255,.06);border:1px solid rgba(122,132,255,.3);box-shadow:none;padding:11px;font-size:12px}.er-need{margin:8px 0 14px;font-size:12px;color:#9db0d6;text-align:center;line-height:1.5}' +
    '.er-tabs{display:flex;gap:8px;margin:18px 0 10px}.er-tabs button{flex:1;padding:11px;border-radius:12px;font-weight:700;font-size:12.5px;color:#9db0d6;background:rgba(12,17,36,.9);border:1px solid rgba(122,132,255,.22)}.er-tabs button.on{color:#fff;background:linear-gradient(135deg,#6d5cff,#3f7bff);border-color:transparent}' +
    '.er-li{display:flex;gap:10px;align-items:center;padding:12px;margin-bottom:8px;border-radius:14px;background:rgba(12,17,36,.9);border:1px solid rgba(122,132,255,.16)}.er-li>div{min-width:0;flex:1}.er-li b{display:block;font-size:13.5px}.er-li small{display:block;margin-top:2px;font-size:11px;color:#7f8cab;word-break:break-word}.er-li .amt{flex:0 0 auto;font-weight:800;font-variant-numeric:tabular-nums}.er-li .amt.neg{color:#f87171}.er-li .amt.pos{color:#4ade80}' +
    '.er-chip{display:inline-block;padding:2px 8px;border-radius:6px;font-size:9.5px;font-weight:800;letter-spacing:.08em;margin-left:6px;vertical-align:1px;color:#93c5fd;background:rgba(59,130,246,.14)}.er-chip.good{color:#4ade80;background:rgba(34,197,94,.14)}.er-chip.warn{color:#fbbf24;background:rgba(245,158,11,.14)}.er-chip.bad{color:#f87171;background:rgba(248,113,113,.14)}' +
    '.er-empty{padding:22px 10px;text-align:center;color:#7f8cab;font-size:13px}.er-err{min-height:16px;margin-top:6px;font-size:12px;color:#f87171}' +
    '.er-sheet label{display:block;margin:14px 0 6px;font-size:12px;font-weight:700;color:#aab6dc}.er-sheet input[type=text],.er-sheet input[type=number]{width:100%;padding:14px;border-radius:14px;border:1px solid rgba(139,120,255,.25);background:rgba(5,7,18,.75);color:#fff;font:inherit;font-size:16px}' +
    '.er-m{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.er-m button{padding:12px 4px;border-radius:12px;font-size:12px;font-weight:700;color:#9db0d6;background:rgba(12,17,36,.9);border:1px solid rgba(122,132,255,.25)}.er-m button.on{color:#fff;border-color:#7c8cff;background:rgba(124,140,255,.2)}' +
    '.er-links{margin-top:18px;display:flex;flex-wrap:wrap;gap:14px;font-size:12px}.er-links a{color:#93c5fd;text-decoration:underline;cursor:pointer}' +
    '.er-skel{height:80px;border-radius:18px;margin-bottom:10px;background:linear-gradient(90deg,rgba(255,255,255,.03),rgba(255,255,255,.07),rgba(255,255,255,.03));background-size:200% 100%;animation:ersk 1.3s linear infinite}@keyframes ersk{to{background-position:-200% 0}}' +
    '@media (min-width:640px){.er-grid{grid-template-columns:repeat(4,minmax(0,1fr))}.er-card.wide{grid-column:auto}}@media (prefers-reduced-motion:reduce){.er-skel{animation:none}}';
  var styled = false;
  function style() { if (styled) return; styled = true; var s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); }

  // Every visit to the tab re-reads the server: earnings change when purchases are verified, so nothing may be shown from an old copy.
  function mount(el) { root = el; style(); tab = 'earn'; if (data) draw(); load(!!data); }

  function load(quiet) {
    loading = true; if (!quiet) root.innerHTML = '<div class="er-skel"></div><div class="er-skel"></div><div class="er-skel"></div>';
    api('/api/earn/summary').then(function (d) { data = d; loading = false; draw(); })
      .catch(function (e) { loading = false; if (quiet) return; root.innerHTML = '<div class="er-empty">' + esc(errText(e)) + '<br><br><button type="button" class="er-btn sec" id="er-retry">TRY AGAIN</button></div>'; root.querySelector('#er-retry').addEventListener('click', load); });
  }

  var WSTATE = { pending: ['warn', 'PENDING REVIEW'], approved: ['', 'APPROVED'], paid: ['good', 'PAID'], rejected: ['bad', 'REJECTED'] };

  function draw() {
    var s = data.summary, need = Math.max(s.minWithdrawal - s.available, 0);
    var h = '<div class="er-h"><div><b>Resell &amp; Earn</b><small>Earn ' + inr0(s.commissionPerSale) + ' every time someone buys a landing page with your code.</small></div></div>' +
      '<div class="er-sep">These earnings are separate from your wallet balance in Account. Only Resell &amp; Earn earnings can be withdrawn. Deposited money cannot.</div>' +
      '<div class="er-code"><small>YOUR REFERRAL CODE</small><div class="v" id="er-code">' + esc(s.code) + '</div><div class="er-row"><button type="button" class="er-btn sec" id="er-copy">COPY CODE</button><button type="button" class="er-btn sec" id="er-share">SHARE</button></div>' +
      '<p>Your buyer enters this code while buying a landing page and gets ' + inr0(s.buyerDiscount) + ' off. You earn ' + inr0(s.commissionPerSale) + ' once their purchase is completed and verified. You cannot use your own code.</p></div>' +
      (s.blocked ? '<div class="er-sep" style="border-color:rgba(245,158,11,.5);color:#fbbf24">Your referral account is under review. New referrals and withdrawals are on hold. Please contact support.</div>' : '') +
      '<div class="er-grid">' +
      '<div class="er-card"><small>Total Earnings</small><b>' + inr(s.totalEarnings) + '</b><i>All verified commissions</i></div>' +
      '<div class="er-card hl"><small>Available to Withdraw</small><b>' + inr(s.available) + '</b><i>' + (s.reserved ? inr(s.reserved) + ' reserved in pending requests' : 'Resell &amp; Earn earnings only') + '</i></div>' +
      '<div class="er-card"><small>Pending Commissions</small><b>' + inr(s.pendingAmount) + '</b><i>' + s.pendingCount + ' purchase' + (s.pendingCount === 1 ? '' : 's') + ' awaiting verification</i></div>' +
      '<div class="er-card"><small>Total Withdrawn</small><b>' + inr(s.withdrawn) + '</b><i>Paid out to you</i></div></div>' +
      '<button type="button" class="er-btn" id="er-wd"' + (s.canWithdraw && !s.blocked ? '' : ' disabled') + '>REQUEST WITHDRAWAL</button>' +
      '<div class="er-need">' + (s.canWithdraw ? 'Minimum withdrawal ' + inr0(s.minWithdrawal) + '. Requests are reviewed by the Admin, usually within 24 hours after verification.' : 'Minimum withdrawal is ' + inr0(s.minWithdrawal) + '. You need ' + inr(need) + ' more in earnings.') + '</div>' +
      '<div class="er-h" style="margin-top:6px"><div><b style="font-size:15px">Referral Statistics</b></div></div><div class="er-grid">' +
      '<div class="er-card"><small>Completed Referrals</small><b>' + s.stats.purchases + '</b></div><div class="er-card"><small>Different Buyers</small><b>' + s.stats.buyers + '</b></div>' +
      '<div class="er-card"><small>Awaiting Verification</small><b>' + s.pendingCount + '</b></div><div class="er-card"><small>Reversed</small><b>' + s.stats.reversed + '</b></div></div>';
    if (data.recent && data.recent.length) h += data.recent.map(function (r) { var c = { confirmed: ['good', 'CREDITED'], pending: ['warn', 'VERIFYING'], held: ['warn', 'ON HOLD'], cancelled: ['bad', 'CANCELLED'], reversed: ['bad', 'REVERSED'] }[r.status] || ['', r.status]; return '<div class="er-li"><div><b>' + esc(r.buyer) + '<span class="er-chip ' + c[0] + '">' + c[1] + '</span></b><small>' + dt(r.createdAt) + '</small></div><span class="amt">' + inr0(r.commission) + '</span></div>'; }).join('');
    h += '<div class="er-tabs"><button type="button" data-t="earn" class="' + (tab === 'earn' ? 'on' : '') + '">Earnings History</button><button type="button" data-t="wd" class="' + (tab === 'wd' ? 'on' : '') + '">Withdrawal History</button></div><div id="er-list"></div>' +
      '<div class="er-links"><a id="er-p1">Withdrawal Policy</a><a id="er-p2">Terms &amp; Conditions</a><a id="er-p3">Refund Policy</a></div>';
    root.innerHTML = h;
    $('er-copy').addEventListener('click', function () { copy(s.code); });
    $('er-share').addEventListener('click', function () {
      var text = 'Buy your Telegram landing page on GDX STORE and get ' + inr0(s.buyerDiscount) + ' off with my code ' + s.code;
      if (navigator.share) navigator.share({ text: text }).catch(function () {}); else copy(text);
    });
    $('er-wd').addEventListener('click', function () { if (s.canWithdraw && !s.blocked) sheet(); });
    root.querySelectorAll('[data-t]').forEach(function (b) { b.addEventListener('click', function () { tab = b.getAttribute('data-t'); draw(); }); });
    ['er-p1:withdrawal', 'er-p2:terms', 'er-p3:refund'].forEach(function (x) { var p = x.split(':'); $(p[0]).addEventListener('click', function () { policy(p[1]); }); });
    list(1, true);
  }
  function $(id) { return root.querySelector('#' + id); }
  function copy(t) { if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { toast('Copied', 'ok'); }, function () { toast('Copy failed', 'err'); }); else toast('Copy is not supported here', 'err'); }

  function list(page, reset) {
    var box = $('er-list'); if (!box) return;
    var which = tab;
    if (reset) box.innerHTML = '<div class="er-skel"></div>';
    api('/api/earn/' + (which === 'earn' ? 'history' : 'withdrawals') + '?page=' + page).then(function (d) {
      if (which !== tab || !$('er-list')) return;
      if (reset) box.innerHTML = '';
      if (!d.items.length && reset) box.innerHTML = '<div class="er-empty">' + (which === 'earn' ? 'No earnings yet. Share your code to start.' : 'No withdrawal requests yet.') + '</div>';
      var html = d.items.map(function (x) {
        if (which === 'earn') {
          var neg = x.amount < 0;
          return '<div class="er-li"><div><b>' + (x.kind === 'commission' ? 'Referral commission' : 'Adjustment') + (x.kind === 'commission' && x.detail === 'reversed' ? '<span class="er-chip bad">REVERSED</span>' : '') + '</b><small>' + dt(x.createdAt) + (x.kind === 'adjustment' ? ' &middot; ' + esc(x.detail) : '') + '</small></div><span class="amt ' + (neg ? 'neg' : 'pos') + '">' + (neg ? '-' : '+') + inr0(Math.abs(x.amount)) + '</span></div>';
        }
        var c = WSTATE[x.status] || ['', x.status];
        return '<div class="er-li"><div><b>' + esc(x.methodLabel) + '<span class="er-chip ' + c[0] + '">' + c[1] + '</span></b><small>' + dt(x.createdAt) + ' &middot; ' + esc(x.destination) + '</small>' +
          (x.status === 'rejected' ? '<small style="color:#f87171">Reason: ' + esc(x.rejectReason) + '. The amount was returned to your available earnings.</small>' : '') + (x.status === 'paid' && x.paymentRef ? '<small>Reference: ' + esc(x.paymentRef) + '</small>' : '') + '</div><span class="amt">' + inr0(x.amount) + '</span></div>';
      }).join('');
      box.insertAdjacentHTML('beforeend', html);
      var m = box.querySelector('[data-more]'); if (m) m.remove();
      if (page * d.limit < d.total) { box.insertAdjacentHTML('beforeend', '<button type="button" class="er-btn sec" data-more>LOAD MORE</button>'); box.querySelector('[data-more]').addEventListener('click', function () { this.disabled = true; list(page + 1, false); }); }
    }).catch(function (e) { if (which === tab && $('er-list')) box.innerHTML = '<div class="er-empty">' + esc(errText(e)) + '</div>'; });
  }

  // Policy pages are shown INSIDE the Earn section (their text comes from the same source as the Account policy pages).
  function policy(key) {
    var pg = window.GDXGetPolicy && window.GDXGetPolicy(key);
    if (!pg) { toast('This page could not be opened.', 'err'); return; }
    var h = '<div class="er-sheet"><button type="button" class="er-btn sec" id="er-pb" style="margin-bottom:14px">&lsaquo; BACK TO EARN</button><div class="er-h"><div><b>' + esc(pg.title) + '</b></div></div>';
    if (pg.intro) h += '<p style="font-size:13px;line-height:1.6;color:#b6c2e0;margin-bottom:12px">' + esc(pg.intro) + '</p>';
    pg.sections.forEach(function (s) {
      h += '<div class="er-card" style="margin-bottom:10px">' + (s.h ? '<small style="color:#aab6dc">' + esc(s.h) + '</small>' : '') + (s.p ? '<i style="font-size:13px;color:#b6c2e0;margin-top:8px">' + esc(s.p) + '</i>' : '') +
        (s.list ? '<ul style="margin:8px 0 0 18px;font-size:13px;line-height:1.6;color:#b6c2e0">' + s.list.map(function (t) { return '<li>' + esc(t) + '</li>'; }).join('') + '</ul>' : '') + '</div>';
    });
    root.innerHTML = h + '</div>'; window.scrollTo(0, 0);
    $('er-pb').addEventListener('click', draw);
  }

  // ---- withdrawal form (a full-screen sheet inside the Earn section)
  function sheet() {
    var s = data.summary, key = uuid(), method = 'upi', qr = '', busy = false;
    root.innerHTML = '<div class="er-sheet"><div class="er-h"><div><b>Withdraw earnings</b><small>Available: ' + inr(s.available) + '</small></div></div>' +
      '<div class="er-sep">You are withdrawing from your <b>Resell &amp; Earn earnings</b>. Deposited wallet money cannot be withdrawn.</div>' +
      '<label for="er-amt">Amount (whole rupees, minimum ' + inr0(s.minWithdrawal) + ')</label><input type="number" id="er-amt" inputmode="numeric" min="' + s.minWithdrawal + '" max="' + Math.floor(s.available) + '" step="1" placeholder="' + s.minWithdrawal + '">' +
      '<button type="button" class="er-btn sec" id="er-all" style="margin-top:8px">WITHDRAW ALL (' + inr0(Math.floor(s.available)) + ')</button><div class="er-err" id="e-amount"></div>' +
      '<label>Payout method</label><div class="er-m" id="er-m"><button type="button" data-m="upi" class="on">UPI</button><button type="button" data-m="usdt_bep20">USDT BEP20</button><button type="button" data-m="usdt_trc20">USDT TRC20</button></div>' +
      '<div id="er-dest"></div><div class="er-err" id="e-destination"></div><div class="er-err" id="e-qrImage"></div>' +
      '<div class="er-need" style="text-align:left">The amount is reserved from your earnings when you submit. If the Admin rejects the request, it returns to your available earnings.</div>' +
      '<div class="er-err" id="e-top"></div><button type="button" class="er-btn" id="er-go">SUBMIT REQUEST</button><button type="button" class="er-btn sec" id="er-cancel" style="margin-top:10px">CANCEL</button></div>';
    function dest() {
      var d = $('er-dest');
      if (method === 'upi') d.innerHTML = '<label for="er-d">UPI ID</label><input type="text" id="er-d" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="name@bank"><label>or upload your UPI QR code</label><input type="file" id="er-qr" accept="image/png,image/jpeg,image/webp"><div class="er-need" style="text-align:left" id="er-qrn">Optional if you entered a UPI ID.</div>';
      else d.innerHTML = '<label for="er-d">USDT ' + (method === 'usdt_bep20' ? 'BEP20 (BSC)' : 'TRC20 (TRON)') + ' address</label><input type="text" id="er-d" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="' + (method === 'usdt_bep20' ? '0x...' : 'T...') + '"><div class="er-need" style="text-align:left">Double-check the address and network. Payments sent to a wrong address cannot be recovered.</div>';
      qr = '';
      var f = $('er-qr'); if (f) f.addEventListener('change', function () {
        var file = f.files && f.files[0]; qr = ''; $('e-qrImage').textContent = '';
        if (!file) return;
        if (file.size > 300 * 1024) { $('e-qrImage').textContent = 'The QR image must be smaller than 300 KB.'; f.value = ''; return; }
        var r = new FileReader(); r.onload = function () { qr = r.result; $('er-qrn').textContent = 'QR attached: ' + file.name; }; r.readAsDataURL(file);
      });
    }
    dest();
    $('er-m').querySelectorAll('[data-m]').forEach(function (b) { b.addEventListener('click', function () { method = b.getAttribute('data-m'); $('er-m').querySelectorAll('button').forEach(function (x) { x.classList.toggle('on', x === b); }); dest(); }); });
    $('er-all').addEventListener('click', function () { $('er-amt').value = Math.floor(s.available); });
    $('er-cancel').addEventListener('click', draw);
    $('er-go').addEventListener('click', function () {
      if (busy) return;
      ['amount', 'destination', 'qrImage', 'top'].forEach(function (k) { $('e-' + k).textContent = ''; });
      var amt = $('er-amt').value.trim(), d = ($('er-d').value || '').trim();
      if (!/^\d{1,7}$/.test(amt)) { $('e-amount').textContent = 'Enter a whole-rupee amount.'; return; }
      if (Number(amt) < s.minWithdrawal) { $('e-amount').textContent = 'The minimum withdrawal is ' + inr0(s.minWithdrawal) + '.'; return; }
      if (Number(amt) > s.available) { $('e-amount').textContent = 'You can withdraw at most ' + inr(s.available) + ' (your Resell & Earn earnings).'; return; }
      if (method === 'upi' && !d && !qr) { $('e-destination').textContent = 'Enter your UPI ID or upload your UPI QR code.'; return; }
      if (method !== 'upi' && !d) { $('e-destination').textContent = 'Enter your wallet address.'; return; }
      busy = true; var btn = $('er-go'); btn.disabled = true; btn.textContent = 'SUBMITTING...';
      api('/api/earn/withdrawals', { method: 'POST', body: { idempotencyKey: key, amount: amt, method: method, destination: d, qrImage: qr || undefined } }).then(function (r) {
        toast(r.duplicate ? 'This request was already submitted.' : 'Withdrawal requested. It is now pending admin review.', 'ok');
        data = null; tab = 'wd'; load();
      }).catch(function (e) {
        busy = false; btn.disabled = false; btn.textContent = 'SUBMIT REQUEST';
        var t = $('e-' + (e.field || 'top')) || $('e-top'); t.textContent = errText(e);
        if (e.status && e.status < 500 && e.status !== 429) key = uuid();       // a definitive refusal: the next try is a new request. A network/5xx error keeps the key so a retry cannot double-submit.
      });
    });
  }

  window.GDXEarn = { mount: mount };
})();
