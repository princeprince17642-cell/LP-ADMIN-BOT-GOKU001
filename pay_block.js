  // =====================================================
  //  PAYMENTS: Add Funds, deposit detail, deposit history, admin payments
  //  Every status and amount shown here comes from the server; nothing is trusted from this page.
  // =====================================================
  var payPollTimer = null;
  function stopPayPoll(){ if (payPollTimer) { clearInterval(payPollTimer); payPollTimer = null; } }
  function backFor(name){ return name === 'deposit' ? 'deposits' : (name === 'admindep' ? 'adminpay' : 'main'); }
  var METHOD_LABEL = { upi: 'UPI', usdt_bep20: 'USDT (BEP20)', legacy: 'Deposit' };
  var payCfg = null;
  var pay = { method: 'upi' };

  function copyText(text, label){
    function done(){ toast((label || 'Text') + ' copied', 'ok'); }
    function fallback(){
      var t = document.createElement('textarea');
      t.value = text; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0';
      document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); done(); } catch (e) { toast('Could not copy', 'err'); }
      document.body.removeChild(t);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, fallback);
    else fallback();
  }
  function kvRow(label, value, copy, stack){
    var row = el('div', 'irow' + (stack ? ' stack' : ''));
    row.appendChild(el('span', '', label));
    var b = el('b', '', value);
    if (copy) {
      var c = el('button', 'copy-btn', 'COPY'); c.type = 'button';
      c.addEventListener('click', function(){ copyText(copy, label); });
      b.appendChild(c);
    }
    row.appendChild(b);
    return row;
  }
  function panel(title, sub){
    var p = el('div', 'panel');
    if (title) p.appendChild(el('div', 'panel-title', title));
    if (sub) p.appendChild(el('div', 'panel-sub', sub));
    return p;
  }
  function loadPayCfg(){
    return api('/api/payments/config').then(function(d){ payCfg = d.config; return payCfg; });
  }
  function methodEnabled(m){ return !!(payCfg && payCfg.methods && payCfg.methods[m] && payCfg.methods[m].enabled); }

  // ---------- Deposit History ----------
  var depState = { list: [], tab: 'completed' };
  var depList = document.getElementById('depList');
  var TAB_LABEL = { completed: 'successful', failed: 'rejected', pending: 'pending', verifying: 'under verification' };
  var TAB_ORDER = ['completed', 'verifying', 'pending', 'failed'];

  function depCounts(){
    var c = { completed: 0, failed: 0, pending: 0, verifying: 0 };
    depState.list.forEach(function(d){ if (c.hasOwnProperty(d.status)) c[d.status]++; });
    return c;
  }
  function renderDeposits(){
    var c = depCounts();
    document.getElementById('nCompleted').textContent = c.completed;
    document.getElementById('nFailed').textContent = c.failed;
    document.getElementById('nPending').textContent = c.pending;
    document.getElementById('nVerifying').textContent = c.verifying;
    document.querySelectorAll('#depTabs .tab-pill').forEach(function(b){
      b.className = 'tab-pill' + (b.dataset.tab === depState.tab ? ' on-' + b.dataset.tab : '');
    });
    depList.textContent = '';
    var items = depState.list.filter(function(d){ return d.status === depState.tab; });
    if (!items.length) { depList.appendChild(emptyBox('No ' + TAB_LABEL[depState.tab] + ' deposits', 'Nothing to show here yet.')); return; }
    items.forEach(function(d){
      var tappable = d.method !== 'legacy';
      var row = el(tappable ? 'button' : 'div', 'row' + (tappable ? ' pay-row' : ''));
      if (tappable) row.type = 'button';
      var ico = el('div', 'row-ico ico-' + d.status);
      ico.appendChild(svgIcon(ICON[d.status] || ICON.pending));
      row.appendChild(ico);
      var main = el('div', 'row-main');
      main.appendChild(el('div', 'row-title', (METHOD_LABEL[d.method] || 'Deposit') + (d.method === 'legacy' ? '' : ' deposit')));
      main.appendChild(el('div', 'row-date', formatDate(d.createdAt)));
      if (d.reference) main.appendChild(el('div', 'row-note', d.reference));
      row.appendChild(main);
      var side = el('div', 'row-side');
      side.appendChild(el('div', 'row-amt amt-' + d.status, '\u20B9' + formatINR(d.amount)));
      side.appendChild(el('span', 'chip chip-' + d.status, ((d.userStatus && d.userStatus.label) || d.status).toUpperCase()));
      row.appendChild(side);
      if (tappable) row.addEventListener('click', function(){ showDeposit(d); });
      depList.appendChild(row);
    });
  }
  document.querySelectorAll('#depTabs .tab-pill').forEach(function(b){
    b.addEventListener('click', function(){ depState.tab = b.dataset.tab; renderDeposits(); });
  });
  function openDeposits(){
    showAcc('deposits');
    depList.textContent = '';
    depList.appendChild(emptyBox('Loading', 'Please wait...'));
    api('/api/payments/deposits').then(function(data){
      depState.list = data.deposits;
      var c = depCounts();
      if (!c[depState.tab]) { for (var i = 0; i < TAB_ORDER.length; i++) { if (c[TAB_ORDER[i]]) { depState.tab = TAB_ORDER[i]; break; } } }
      renderDeposits();
    }).catch(function(){
      depList.textContent = '';
      depList.appendChild(emptyBox('Could not load deposits', 'Please go back and try again.'));
    });
  }

  // ---------- Add Funds ----------
  var afMsg = document.getElementById('afMsg'), afCreate = document.getElementById('afCreate');
  var AF_STEPS = {
    upi: [
      'Enter the amount and tap CREATE DEPOSIT.',
      'Pay exactly that amount to the UPI ID shown. Put the deposit reference in the payment note.',
      'Enter your UTR (the transaction ID from your UPI app). A screenshot is optional.',
      'An admin checks the bank record. Your balance is added only after approval.'
    ],
    usdt_bep20: [
      'Enter the amount in INR and tap CREATE DEPOSIT.',
      'Send exactly the USDT amount shown to the wallet address shown, on BNB Smart Chain (BEP20) only.',
      'Enter the transaction hash (TXID) from your wallet.',
      'We verify it on the blockchain and add your balance automatically. Wrong network, token, address or amount is not credited.'
    ]
  };
  function renderAddFunds(){
    var box = document.getElementById('afMethods');
    box.textContent = '';
    [['upi', 'UPI (India)', 'Pay in INR from any UPI app'], ['usdt_bep20', 'USDT (BEP20)', 'Pay in USDT on BNB Smart Chain']].forEach(function(m){
      var on = methodEnabled(m[0]);
      var b = el('button', 'menu-item' + (pay.method === m[0] ? ' sel' : '')); b.type = 'button'; b.disabled = !on;
      var w = el('span', 'pay-mwrap');
      w.appendChild(el('span', 'menu-text', m[1]));
      w.appendChild(el('span', 'pay-msub', on ? m[2] : 'Currently unavailable'));
      b.appendChild(w);
      b.addEventListener('click', function(){ pay.method = m[0]; renderAddFunds(); });
      box.appendChild(b);
    });
    var hint = 'Minimum \u20B9' + payCfg.minInr + ', maximum \u20B9' + payCfg.maxInr + '.';
    if (pay.method === 'usdt_bep20' && methodEnabled('usdt_bep20')) hint += ' Rate: 1 USDT = \u20B9' + payCfg.methods.usdt_bep20.rate + '.';
    document.getElementById('afHint').textContent = hint;
    var steps = document.getElementById('afSteps'); steps.textContent = '';
    AF_STEPS[pay.method].forEach(function(t){ steps.appendChild(el('li', '', t)); });
    afCreate.disabled = !methodEnabled(pay.method);
  }
  function openAddFunds(){
    if (state.view !== 'account') go('account');
    showAcc('addfunds');
    afMsg.hidden = true;
    document.getElementById('afBal').textContent = '\u20B9' + document.getElementById('balNum').textContent;
    loadWallet().then(function(){ document.getElementById('afBal').textContent = '\u20B9' + document.getElementById('balNum').textContent; });
    loadPayCfg().then(function(){
      if (!methodEnabled(pay.method)) pay.method = methodEnabled('upi') ? 'upi' : (methodEnabled('usdt_bep20') ? 'usdt_bep20' : pay.method);
      renderAddFunds();
      if (!methodEnabled('upi') && !methodEnabled('usdt_bep20')) setMsg(afMsg, 'Deposits are not available right now. Please contact support.', 'err');
    }).catch(function(e){ setMsg(afMsg, friendlyError(e), 'err'); });
  }
  afCreate.addEventListener('click', function(){
    var amount = document.getElementById('afAmount').value.trim();
    if (!amount) { setMsg(afMsg, 'Please enter an amount.', 'err'); return; }
    afCreate.disabled = true; afMsg.hidden = true;
    api('/api/payments/deposits', { method: 'POST', body: { method: pay.method, amount: amount } }).then(function(d){
      document.getElementById('afAmount').value = '';
      showDeposit(d.deposit);
      loadWallet();
    }).catch(function(e){ setMsg(afMsg, friendlyError(e), 'err'); }).then(function(){ afCreate.disabled = !methodEnabled(pay.method); });
  });

  // ---------- Deposit detail ----------
  function showDeposit(dep){
    showAcc('deposit');
    renderDeposit(dep);
    if (dep.method === 'usdt_bep20' && dep.status === 'verifying') {
      payPollTimer = setInterval(function(){
        api('/api/payments/deposits/' + encodeURIComponent(dep.id)).then(function(d){
          if (state.acc !== 'deposit') return;
          if (d.deposit.status !== dep.status || d.deposit.confirmations !== dep.confirmations) { dep = d.deposit; renderDeposit(dep); if (dep.status !== 'verifying') { stopPayPoll(); loadWallet(); } }
        }).catch(function(){});
      }, 15000);
    }
  }
  function renderDeposit(dep){
    var box = document.getElementById('depDetail');
    box.textContent = '';
    var us = dep.userStatus || {};
    var isUsdt = dep.method === 'usdt_bep20';
    var head = panel();
    head.style.marginTop = '0';
    var top = el('div', 'pay-top');
    top.appendChild(el('div', 'pay-amt', '\u20B9' + formatINR(dep.amount)));
    top.appendChild(el('span', 'chip chip-' + dep.status, (us.label || dep.status).toUpperCase()));
    head.appendChild(top);
    head.appendChild(kvRow('Deposit ID', '#' + dep.id));
    head.appendChild(kvRow('Reference', dep.reference, dep.reference));
    head.appendChild(kvRow('Method', METHOD_LABEL[dep.method] || dep.method));
    head.appendChild(kvRow('Created', formatDate(dep.createdAt)));
    if (dep.refValue) head.appendChild(kvRow(isUsdt ? 'TXID' : 'UTR', dep.refValue, null, isUsdt));
    head.appendChild(el('div', 'msg ' + (us.code === 'approved' ? 'ok' : us.code === 'rejected' ? 'err' : 'info'), us.message || ''));
    box.appendChild(head);

    var open = dep.status === 'pending' || dep.status === 'verifying';
    var ins = dep.instructions;
    if (open && ins) {
      var p = panel(isUsdt ? 'PAY WITH USDT (BEP20)' : 'PAY BY UPI');
      if (!isUsdt) {
        if (ins.qrUrl) { var img = document.createElement('img'); img.className = 'pay-qr'; img.alt = 'UPI QR code'; img.referrerPolicy = 'no-referrer'; img.src = ins.qrUrl; p.appendChild(img); }
        p.appendChild(kvRow('UPI ID', ins.upiId, ins.upiId));
        p.appendChild(kvRow('Amount', '\u20B9' + ins.amount, ins.amount));
        p.appendChild(kvRow('Payment note', ins.reference, ins.reference));
        var a = document.createElement('a'); a.className = 'btn-primary btn-gold btn-wide'; a.textContent = 'PAY WITH UPI APP'; a.href = ins.link; p.appendChild(a);
        p.appendChild(el('div', 'pay-hint', 'Pay the exact amount and add the payment note so your payment can be matched.'));
      } else {
        p.appendChild(kvRow('Network', ins.network));
        p.appendChild(kvRow('Send exactly', ins.usdtAmount + ' USDT', ins.usdtAmount));
        p.appendChild(kvRow('Wallet address', ins.wallet, ins.wallet, true));
        p.appendChild(el('div', 'pay-hint', 'Send only USDT on BNB Smart Chain (BEP20). Other networks or tokens cannot be recovered. The amount must match exactly, including the decimals.'));
      }
      box.appendChild(p);
    }

    if (dep.status === 'pending') {
      var sp = panel(isUsdt ? 'SUBMIT TRANSACTION HASH' : 'SUBMIT UTR', isUsdt ? 'After sending, paste the transaction hash (TXID) from your wallet.' : 'After paying, enter the UTR / transaction ID from your UPI app.');
      var inp = el('input', 'field pay-inp'); inp.type = 'text'; inp.maxLength = 80; inp.autocomplete = 'off'; inp.spellcheck = false;
      inp.setAttribute('autocapitalize', 'off'); inp.placeholder = isUsdt ? '0x...' : 'UTR / transaction ID';
      var sb = el('button', 'btn-primary btn-wide', 'SUBMIT'); sb.type = 'button';
      var sm = el('div', 'msg'); sm.hidden = true;
      sb.addEventListener('click', function(){
        var v = inp.value.trim();
        if (!v) { setMsg(sm, isUsdt ? 'Please enter the transaction hash.' : 'Please enter the UTR.', 'err'); return; }
        sb.disabled = true; sm.hidden = true;
        api('/api/payments/deposits/' + encodeURIComponent(dep.id) + '/submit', { method: 'POST', body: { reference: v } }).then(function(d){
          toast('Deposit submitted', 'ok'); showDeposit(d.deposit); loadWallet();
        }).catch(function(e){ setMsg(sm, friendlyError(e), 'err'); sb.disabled = false; });
      });
      sp.appendChild(inp); sp.appendChild(sb); sp.appendChild(sm);
      box.appendChild(sp);
    }

    if (open) {
      var up = panel('PAYMENT SCREENSHOT (OPTIONAL)', 'JPG, PNG or WebP, up to 3 MB. A screenshot helps the admin, but it never approves a payment by itself.');
      var fi = el('input', 'field pay-inp'); fi.type = 'file'; fi.accept = 'image/jpeg,image/png,image/webp';
      var ub = el('button', 'btn-primary btn-wide', 'UPLOAD SCREENSHOT'); ub.type = 'button';
      var um = el('div', 'msg'); um.hidden = true;
      ub.addEventListener('click', function(){
        var f = fi.files && fi.files[0];
        if (!f) { setMsg(um, 'Choose an image first.', 'err'); return; }
        if (['image/jpeg', 'image/png', 'image/webp'].indexOf(f.type) < 0) { setMsg(um, 'Only JPG, PNG or WebP images are allowed.', 'err'); return; }
        if (f.size > 3 * 1024 * 1024) { setMsg(um, 'File is too large (max 3 MB).', 'err'); return; }
        ub.disabled = true; um.hidden = true;
        fetch('/api/payments/deposits/' + encodeURIComponent(dep.id) + '/proof', { method: 'POST', headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '', 'Content-Type': f.type }, body: f })
          .then(function(res){ return res.json().then(function(d){ if (!res.ok) throw new Error(d.error || 'Upload failed'); return d; }, function(){ throw new Error('Upload failed'); }); })
          .then(function(d){ setMsg(um, 'Screenshot uploaded (' + d.proofCount + '/3).', 'ok'); fi.value = ''; })
          .catch(function(e){ setMsg(um, friendlyError(e), 'err'); })
          .then(function(){ ub.disabled = false; });
      });
      up.appendChild(fi); up.appendChild(ub); up.appendChild(um);
      box.appendChild(up);
    }

    if (dep.status === 'verifying') {
      var rb = el('button', 'btn-primary btn-wide', 'CHECK STATUS'); rb.type = 'button';
      rb.addEventListener('click', function(){
        rb.disabled = true;
        var call = isUsdt ? api('/api/payments/deposits/' + encodeURIComponent(dep.id) + '/recheck', { method: 'POST' }) : api('/api/payments/deposits/' + encodeURIComponent(dep.id));
        call.then(function(d){ showDeposit(d.deposit); if (d.deposit.status === 'completed') loadWallet(); })
          .catch(function(e){ toast(friendlyError(e), 'err'); rb.disabled = false; });
      });
      box.appendChild(rb);
    }
  }

  // ---------- Admin: payments ----------
  var adState = { status: '', q: '' };
  var ADMIN_FILTERS = [['', 'All'], ['pending', 'Pending'], ['verifying', 'Verifying'], ['approved', 'Approved'], ['rejected', 'Rejected']];
  var AD_CHIP = { completed: 'completed', failed: 'failed', pending: 'pending', verifying: 'verifying' };

  function loadAdminPayStatus(){
    var node = document.getElementById('adminPayWarn');
    api('/api/admin/payments/config-status').then(function(d){
      var st = d.status, lines = [];
      if (!st.upi.ready) lines.push('UPI is disabled. Missing: ' + st.upi.missing.join(', '));
      if (!st.usdt_bep20.ready) lines.push('USDT BEP20 is disabled. Missing: ' + st.usdt_bep20.missing.join(', '));
      (st.warnings || []).forEach(function(w){ lines.push(w); });
      node.textContent = lines.join('\n'); node.hidden = !lines.length;
    }).catch(function(){});
  }
  document.getElementById('adminPayOpen').addEventListener('click', openAdminPay);
  function openAdminPay(){
    showAcc('adminpay');
    var f = document.getElementById('adPayFilters'); f.textContent = '';
    ADMIN_FILTERS.forEach(function(x){
      var b = el('button', 'fp' + (adState.status === x[0] ? ' on' : ''), x[1]); b.type = 'button';
      b.addEventListener('click', function(){ adState.status = x[0]; openAdminPay(); });
      f.appendChild(b);
    });
    loadAdminList();
  }
  function loadAdminList(){
    var list = document.getElementById('adPayList');
    list.textContent = ''; list.appendChild(emptyBox('Loading', 'Please wait...'));
    var qs = '?limit=50' + (adState.status ? '&status=' + adState.status : '') + (adState.q ? '&q=' + encodeURIComponent(adState.q) : '');
    api('/api/admin/payments' + qs).then(function(d){
      list.textContent = '';
      if (!d.deposits.length) { list.appendChild(emptyBox('No deposits found', 'Try a different filter or search.')); return; }
      d.deposits.forEach(function(x){
        var row = el('button', 'row pay-row'); row.type = 'button';
        var ico = el('div', 'row-ico ico-' + x.status); ico.appendChild(svgIcon(ICON[x.status] || ICON.pending)); row.appendChild(ico);
        var main = el('div', 'row-main');
        main.appendChild(el('div', 'row-title', '#' + x.id + ' \u00B7 ' + (METHOD_LABEL[x.method] || x.method)));
        main.appendChild(el('div', 'row-date', (x.user.username ? '@' + x.user.username + ' \u00B7 ' : '') + x.telegramId));
        main.appendChild(el('div', 'row-note', formatDate(x.createdAt)));
        row.appendChild(main);
        var side = el('div', 'row-side');
        side.appendChild(el('div', 'row-amt amt-' + x.status, '\u20B9' + formatINR(x.amount)));
        side.appendChild(el('span', 'chip chip-' + x.status, x.displayStatus.toUpperCase()));
        row.appendChild(side);
        row.addEventListener('click', function(){ openAdminDep(x.id); });
        list.appendChild(row);
      });
    }).catch(function(e){ list.textContent = ''; list.appendChild(emptyBox('Could not load deposits', friendlyError(e))); });
  }
  function adminSearch(){ adState.q = document.getElementById('adPaySearch').value.trim(); loadAdminList(); }
  document.getElementById('adPayGo').addEventListener('click', adminSearch);
  document.getElementById('adPaySearch').addEventListener('keydown', function(e){ if (e.key === 'Enter') adminSearch(); });

  function fetchBlobUrl(path){
    return fetch(path, { headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '' } }).then(function(r){
      if (!r.ok) throw new Error('Could not load file');
      return r.blob();
    }).then(function(b){ return URL.createObjectURL(b); });
  }
  function openAdminDep(id){
    showAcc('admindep');
    var box = document.getElementById('adDetail');
    box.textContent = ''; box.appendChild(emptyBox('Loading', 'Please wait...'));
    api('/api/admin/payments/' + encodeURIComponent(id)).then(function(d){ renderAdminDep(d); }).catch(function(e){
      box.textContent = ''; box.appendChild(emptyBox('Could not load deposit', friendlyError(e)));
    });
  }
  function renderAdminDep(data){
    var d = data.deposit, box = document.getElementById('adDetail');
    var isUsdt = d.method === 'usdt_bep20';
    box.textContent = '';
    var head = panel(); head.style.marginTop = '0';
    var top = el('div', 'pay-top');
    top.appendChild(el('div', 'pay-amt', '\u20B9' + formatINR(d.amount)));
    top.appendChild(el('span', 'chip chip-' + d.status, d.displayStatus.toUpperCase()));
    head.appendChild(top);
    head.appendChild(kvRow('Deposit ID', '#' + d.id));
    head.appendChild(kvRow('Reference', d.reference, d.reference));
    head.appendChild(kvRow('User', (d.user.firstName || '') + (d.user.username ? ' @' + d.user.username : '')));
    head.appendChild(kvRow('Telegram ID', d.telegramId, d.telegramId));
    if (d.user.balance !== null) head.appendChild(kvRow('Current balance', '\u20B9' + formatINR(d.user.balance)));
    head.appendChild(kvRow('Method', METHOD_LABEL[d.method] || d.method));
    head.appendChild(kvRow('Requested', '\u20B9' + formatINR(d.amount)));
    if (isUsdt && d.expectedUsdt) head.appendChild(kvRow('Expected USDT', d.expectedUsdt));
    if (d.receivedAmount !== null) head.appendChild(kvRow('Received', d.receivedAmount + (isUsdt ? ' USDT' : ' INR')));
    if (d.refValue) head.appendChild(kvRow(isUsdt ? 'TXID' : 'UTR', d.refValue, d.refValue, true));
    head.appendChild(kvRow('Created', formatDate(d.createdAt)));
    if (d.submittedAt) head.appendChild(kvRow('Submitted', formatDate(d.submittedAt)));
    if (d.verifiedAt) head.appendChild(kvRow('Verified', formatDate(d.verifiedAt)));
    if (d.reviewedBy) head.appendChild(kvRow('Reviewed by', d.reviewedBy));
    if (d.rejectReason) head.appendChild(kvRow('Rejection reason', d.rejectReason));
    box.appendChild(head);

    if (isUsdt && d.autoVerification) {
      var av = d.autoVerification, vp = panel('BLOCKCHAIN CHECK');
      vp.appendChild(kvRow('Result', av.verdict || 'not checked yet'));
      if (av.detail) vp.appendChild(kvRow('Detail', av.detail));
      vp.appendChild(kvRow('Confirmations', String(av.confirmations)));
      if (av.receivedUsdt) vp.appendChild(kvRow('USDT received', av.receivedUsdt));
      if (av.from) vp.appendChild(kvRow('Sender', av.from, av.from, true));
      vp.appendChild(kvRow('Checks run', String(av.attempts)));
      box.appendChild(vp);
    }

    var pp = panel('PAYMENT PROOF');
    if (!data.proofs.length) pp.appendChild(el('div', 'pay-hint', 'No screenshot uploaded.'));
    data.proofs.forEach(function(pr){
      var img = document.createElement('img'); img.className = 'pay-proof'; img.alt = 'Payment screenshot';
      fetchBlobUrl('/api/admin/payments/' + encodeURIComponent(d.id) + '/proofs/' + encodeURIComponent(pr.id)).then(function(u){ img.src = u; }).catch(function(){ img.alt = 'Could not load image'; });
      pp.appendChild(img);
      if (pr.sameImageUsedOnOtherDeposits > 0) pp.appendChild(el('div', 'pay-flag', 'Warning: this exact image was also uploaded on ' + pr.sameImageUsedOnOtherDeposits + ' other deposit(s).'));
    });
    box.appendChild(pp);

    var canAct = d.status === 'pending' || d.status === 'verifying';
    if (canAct) {
      var ap = panel('ACTIONS');
      var msg = el('div', 'msg'); msg.hidden = true;
      var reload = function(){ openAdminDep(d.id); loadAdminPayStatus(); };
      var fail = function(e, btn){ setMsg(msg, friendlyError(e), 'err'); if (btn) btn.disabled = false; };
      if (d.status === 'verifying') {
        var recv = null, note = el('input', 'field pay-inp'); note.type = 'text'; note.maxLength = 300; note.placeholder = 'Internal note (optional)';
        if (!isUsdt) { recv = el('input', 'field pay-inp'); recv.type = 'text'; recv.inputMode = 'decimal'; recv.maxLength = 12; recv.placeholder = 'Amount seen in bank (optional check, must be \u20B9' + d.amount + ')'; ap.appendChild(recv); }
        ap.appendChild(note);
        var ab = el('button', 'btn-primary btn-green btn-wide', isUsdt ? 'APPROVE (VERIFIES ON-CHAIN)' : 'APPROVE AND ADD BALANCE'); ab.type = 'button';
        ab.addEventListener('click', function(){
          confirmAction('Approve \u20B9' + formatINR(d.amount) + ' for user ' + d.telegramId + '?', function(){
            ab.disabled = true; msg.hidden = true;
            api('/api/admin/payments/' + encodeURIComponent(d.id) + '/approve', { method: 'POST', body: { receivedAmount: recv ? recv.value.trim() : '', note: note.value.trim() } })
              .then(function(){ toast('Deposit approved', 'ok'); reload(); loadWallet(); }).catch(function(e){ fail(e, ab); });
          });
        });
        ap.appendChild(ab);
        if (isUsdt) {
          var cb = el('button', 'btn-primary btn-wide', 'RE-CHECK ON BLOCKCHAIN'); cb.type = 'button';
          cb.addEventListener('click', function(){
            cb.disabled = true; msg.hidden = true;
            api('/api/admin/payments/' + encodeURIComponent(d.id) + '/reverify', { method: 'POST' }).then(function(r){ toast('Result: ' + r.verdict, 'ok'); reload(); }).catch(function(e){ fail(e, cb); });
          });
          ap.appendChild(cb);
        }
      }
      var why = el('input', 'field pay-inp'); why.type = 'text'; why.maxLength = 300; why.placeholder = 'Rejection reason (required, shown to user)';
      var rb = el('button', 'btn-primary btn-danger btn-wide', 'REJECT'); rb.type = 'button';
      rb.addEventListener('click', function(){
        var r = why.value.trim();
        if (r.length < 3) { setMsg(msg, 'Please enter a rejection reason.', 'err'); return; }
        confirmAction('Reject this deposit?', function(){
          rb.disabled = true; msg.hidden = true;
          api('/api/admin/payments/' + encodeURIComponent(d.id) + '/reject', { method: 'POST', body: { reason: r } })
            .then(function(){ toast('Deposit rejected', 'ok'); reload(); }).catch(function(e){ fail(e, rb); });
        });
      });
      ap.appendChild(why); ap.appendChild(rb); ap.appendChild(msg);
      box.appendChild(ap);
    }

    var lp = panel('HISTORY');
    if (!data.audit.length) lp.appendChild(el('div', 'pay-hint', 'No admin or system actions yet.'));
    data.audit.forEach(function(a){
      lp.appendChild(el('div', 'pay-audit', formatDate(a.createdAt) + ' \u00B7 ' + a.action.replace(/_/g, ' ') + (a.actorId && a.actorId !== '0' ? ' \u00B7 by ' + a.actorId : ' \u00B7 system')));
    });
    box.appendChild(lp);
  }

