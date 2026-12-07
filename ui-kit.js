/* ui-kit.js - shared premium UI pieces: styles (gx-*), date-range bar, stat cards, dependency-free SVG line charts.
   Loaded before projects-ui.js / admin-center-ui.js. Pure presentation: no data is invented here, everything is drawn from what the API returns. */
(function () {
  'use strict';
  if (window.GDXUI) return;

  function esc(v) { return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'); }
  function n(v) { return (v === null || v === undefined) ? '&mdash;' : Number(v).toLocaleString('en-IN'); }
  function money(v) { return '&#8377;' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function dayLabel(d) { var p = String(d).split('-'); var m = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][Number(p[1]) - 1]; return Number(p[2]) + ' ' + m; }

  var ICONS = {
    pages: '<path d="M4 5h16v14H4z"/><path d="M4 9h16"/><path d="M8 13h5"/>',
    users: '<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5.2a3.2 3.2 0 010 5.6M18.5 14.4c1.6.8 2.5 2.7 2.5 5.6"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    click: '<path d="M9 3l1 5M4 8l4 2M12 12l8 3-4 2-2 4z"/>',
    join: '<path d="M21 4L3 11l6 2 2 6 3-4 5 3z"/>',
    left: '<path d="M15 4h4v16h-4"/><path d="M10 8l-4 4 4 4"/><path d="M6 12h10"/>',
    money: '<path d="M12 3v18"/><path d="M16.5 7.5C16 6 14.2 5 12 5s-4 1-4 3 1.8 2.6 4 3 4 1 4 3-1.8 3-4 3-4-1-4.5-2.5"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    gift: '<path d="M4 10h16v10H4z"/><path d="M12 10v10M3 7h18v3H3z"/><path d="M12 7c-2.5 0-4-1-4-2.5S10 3 12 7zM12 7c2.5 0 4-1 4-2.5S14 3 12 7z"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.1A9.7 9.7 0 0112 6c6.4 0 10 6 10 6a17 17 0 01-3.2 3.9M6.5 7.6C3.9 9.3 2 12 2 12s3.6 7 10 7c1.5 0 2.8-.4 4-.9"/>'
  };
  function icon(name) { return '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + (ICONS[name] || '') + '</svg>'; }

  var CSS = '' +
    '.gx-cards{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:0 0 14px}' +
    '.gx-card{position:relative;min-width:0;padding:14px 14px 13px;border-radius:18px;background:linear-gradient(165deg,rgba(255,255,255,.05),rgba(12,17,36,.96) 62%);border:1px solid rgba(122,132,255,.18);box-shadow:0 8px 22px rgba(2,4,14,.4);transition:transform .2s,border-color .2s}' +
    '.gx-card::before{content:"";position:absolute;inset:0 0 auto 0;height:2px;border-radius:18px 18px 0 0;background:var(--c,#7c5cff);opacity:.75}' +
    '.gx-card.wide{grid-column:1/-1}' +
    '@media (hover:hover){.gx-card:hover{transform:translateY(-2px);border-color:rgba(139,120,255,.4)}}' +
    '.gx-ic{width:32px;height:32px;border-radius:10px;display:grid;place-items:center;color:var(--c,#7c5cff);background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.07)}' +
    '.gx-ic svg{width:17px;height:17px}' +
    '.gx-lab{margin-top:10px;font-size:10.5px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:#8b95b3}' +
    '.gx-val{margin-top:3px;font-size:26px;font-weight:800;line-height:1.1;color:#f3f6ff;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}' +
    '.gx-val em{font-style:normal;font-size:13px;font-weight:600;color:#7f8cab}' +
    '.gx-sub{margin-top:4px;font-size:11px;line-height:1.4;color:#7f8cab}' +
    '.gx-sec{margin:18px 0 8px;font-size:11px;font-weight:800;letter-spacing:.16em;text-transform:uppercase;color:#8b95b3}' +
    '.gx-panel{margin-bottom:14px;padding:14px;border-radius:18px;background:linear-gradient(165deg,rgba(255,255,255,.04),rgba(12,17,36,.96) 62%);border:1px solid rgba(122,132,255,.18)}' +
    '.gx-range{display:flex;flex-wrap:wrap;gap:7px;margin:0 0 12px}' +
    '.gx-rc{padding:8px 12px;border-radius:999px;border:1px solid rgba(122,132,255,.25);background:rgba(12,17,36,.9);color:#9db0d6;font:700 12px inherit;cursor:pointer;transition:background .2s,color .2s}' +
    '.gx-rc.on{color:#fff;background:linear-gradient(135deg,#6d5cff,#3f7bff);border-color:transparent}' +
    '.gx-custom{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-end;margin:0 0 12px;padding:12px;border-radius:14px;background:rgba(7,9,19,.6);border:1px solid rgba(122,132,255,.18)}' +
    '.gx-custom label{display:block;margin:0 0 4px;font-size:11px;font-weight:700;color:#8b95b3}' +
    '.gx-custom input{width:100%;padding:10px 10px;border-radius:10px;border:1px solid rgba(122,132,255,.25);background:rgba(5,7,18,.8);color:#fff;font:inherit;font-size:14px;color-scheme:dark}' +
    '.gx-custom>div{flex:1 1 130px;min-width:0}' +
    '.gx-chart{margin-bottom:12px;padding:14px 12px 10px;border-radius:18px;background:linear-gradient(165deg,rgba(255,255,255,.04),rgba(12,17,36,.96) 62%);border:1px solid rgba(122,132,255,.18)}' +
    '.gx-ch{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin:0 2px 6px}' +
    '.gx-ch b{font-size:13px;color:#e8eefc}.gx-ch span{font-size:11.5px;color:#8b95b3}' +
    '.gx-svg{display:block;width:100%;height:auto;touch-action:pan-y;overflow:visible}' +
    '.gx-tip{position:absolute;pointer-events:none;z-index:3;padding:7px 9px;border-radius:10px;background:rgba(5,7,18,.96);border:1px solid rgba(139,120,255,.4);font-size:11.5px;line-height:1.45;color:#e8eefc;white-space:nowrap;transform:translate(-50%,-110%)}' +
    '.gx-leg{display:flex;flex-wrap:wrap;gap:12px;margin:6px 2px 0;font-size:11px;color:#8b95b3}' +
    '.gx-leg i{display:inline-block;width:8px;height:8px;border-radius:50%;margin-right:5px;background:var(--c)}' +
    '.gx-skel{border-radius:18px;height:84px;background:linear-gradient(90deg,rgba(255,255,255,.03),rgba(255,255,255,.07),rgba(255,255,255,.03));background-size:200% 100%;animation:gxsk 1.3s linear infinite}' +
    '@keyframes gxsk{to{background-position:-200% 0}}' +
    '.gx-empty{padding:26px 14px;text-align:center;color:#7f8cab;font-size:13px}' +
    '.gx-note{margin:0 0 12px;font-size:11.5px;line-height:1.5;color:#7f8cab}' +
    '.gx-eye{position:absolute;right:6px;bottom:5px;width:38px;height:38px;display:grid;place-items:center;border-radius:10px;color:#9db0d6;background:none;border:0;cursor:pointer}' +
    '.gx-eye svg{width:19px;height:19px}.gx-fld{position:relative}.gx-fld input{padding-right:48px!important}' +
    '@media (min-width:640px){.gx-cards{grid-template-columns:repeat(3,minmax(0,1fr))}.gx-val{font-size:28px}}' +
    '@media (min-width:1000px){.gx-cards.five{grid-template-columns:repeat(5,minmax(0,1fr))}}' +
    '@media (prefers-reduced-motion:reduce){.gx-skel{animation:none}.gx-card{transition:none}}';

  var done = false;
  function ensureStyles() { if (done) return; done = true; var s = document.createElement('style'); s.textContent = CSS; document.head.appendChild(s); }

  function card(o) {
    return '<div class="gx-card' + (o.wide ? ' wide' : '') + '" style="--c:' + esc(o.color || '#7c5cff') + '"><div class="gx-ic">' + icon(o.icon) + '</div>' +
      '<div class="gx-lab">' + esc(o.label) + '</div><div class="gx-val">' + o.value + '</div>' + (o.sub ? '<div class="gx-sub">' + o.sub + '</div>' : '') + '</div>';
  }
  function skeleton(count) { var h = '<div class="gx-cards">'; for (var i = 0; i < count; i++) h += '<div class="gx-skel"></div>'; return h + '</div>'; }

  // ---- date range bar ----
  var PRESETS = [['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 Days'], ['30d', 'Last 30 Days'], ['month', 'This Month'], ['custom', 'Custom']];
  function rangeQuery(st) {
    var q = 'range=' + encodeURIComponent(st.range);
    if (st.range === 'custom') q += '&from=' + encodeURIComponent(st.from || '') + '&to=' + encodeURIComponent(st.to || '');
    return q;
  }
  // mount(el, state, onChange): draws the chips (+ custom date inputs). onChange(state) fires only for a valid selection.
  function rangeBar(el, st, onChange) {
    function draw() {
      var h = '<div class="gx-range">' + PRESETS.map(function (p) { return '<button type="button" class="gx-rc' + (st.range === p[0] ? ' on' : '') + '" data-r="' + p[0] + '">' + p[1] + '</button>'; }).join('') + '</div>';
      if (st.range === 'custom') {
        h += '<div class="gx-custom"><div><label for="gx-from">From</label><input type="date" id="gx-from" value="' + esc(st.from || '') + '"></div>' +
          '<div><label for="gx-to">To</label><input type="date" id="gx-to" value="' + esc(st.to || '') + '"></div>' +
          '<button type="button" class="gp-btn sm" id="gx-apply" style="flex:0 0 auto">APPLY</button><div class="gp-err" id="gx-rerr" style="flex:1 1 100%"></div></div>';
      }
      el.innerHTML = h;
      el.querySelectorAll('[data-r]').forEach(function (b) {
        b.addEventListener('click', function () {
          var r = b.getAttribute('data-r'); if (r === st.range) return;
          st.range = r; draw();
          if (r !== 'custom') onChange(st);
        });
      });
      var ap = el.querySelector('#gx-apply');
      if (ap) ap.addEventListener('click', function () {
        var f = el.querySelector('#gx-from').value, t = el.querySelector('#gx-to').value, err = el.querySelector('#gx-rerr');
        if (!f || !t) { err.textContent = 'Choose both dates.'; return; }
        if (f > t) { err.textContent = 'The start date must be before the end date.'; return; }
        st.from = f; st.to = t; err.textContent = ''; onChange(st);
      });
    }
    draw();
  }

  // ---- line chart (inline SVG, no library) ----
  // series: [{key,label,color}], data: [{day, <key>: number}]
  function niceMax(m) { if (m <= 4) return 4; var p = Math.pow(10, Math.floor(Math.log(m) / Math.LN10)), f = m / p; var c = f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10; return c * p; }
  function lineChart(host, o) {
    var data = o.data || [], series = o.series, W = 340, H = 150, L = 30, R = 8, T = 8, B = 20;
    var uid = 'gx' + Math.random().toString(36).slice(2, 8);
    var total = series.map(function (s) { return data.reduce(function (a, r) { return a + Number(r[s.key] || 0); }, 0); });
    var sum = total.reduce(function (a, b) { return a + b; }, 0);
    var head = '<div class="gx-ch"><b>' + esc(o.title) + '</b><span>' + series.map(function (s, i) { return n(total[i]); }).join(' / ') + (o.unit ? ' ' + esc(o.unit) : '') + '</span></div>';
    if (!data.length || sum === 0) { host.innerHTML = '<div class="gx-chart">' + head + '<div class="gx-empty">No data in this period.</div></div>'; return; }
    var max = 1; data.forEach(function (r) { series.forEach(function (s) { max = Math.max(max, Number(r[s.key] || 0)); }); });
    max = niceMax(max);
    var iw = W - L - R, ih = H - T - B, step = data.length > 1 ? iw / (data.length - 1) : 0;
    function X(i) { return data.length > 1 ? L + i * step : L + iw / 2; }
    function Y(v) { return T + ih - (v / max) * ih; }
    var g = '';
    for (var k = 0; k <= 4; k++) { var gy = T + ih - (k / 4) * ih; g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + gy + '" y2="' + gy + '" stroke="rgba(255,255,255,.07)"/><text x="' + (L - 5) + '" y="' + (gy + 3) + '" text-anchor="end" font-size="9" fill="#7f8cab">' + Math.round(max * k / 4) + '</text>'; }
    var every = Math.max(1, Math.ceil(data.length / 6)), xl = '';
    data.forEach(function (r, i) { if (i % every === 0 || i === data.length - 1) xl += '<text x="' + X(i) + '" y="' + (H - 5) + '" text-anchor="middle" font-size="9" fill="#7f8cab">' + esc(dayLabel(r.day)) + '</text>'; });
    var paths = series.map(function (s, si) {
      var pts = data.map(function (r, i) { return X(i).toFixed(1) + ',' + Y(Number(r[s.key] || 0)).toFixed(1); });
      var area = si === 0 && data.length > 1 ? '<path d="M' + X(0) + ',' + (T + ih) + ' L' + pts.join(' L') + ' L' + X(data.length - 1) + ',' + (T + ih) + 'Z" fill="url(#' + uid + ')"/>' : '';
      var dots = data.length <= 31 ? data.map(function (r, i) { return Number(r[s.key]) > 0 ? '<circle cx="' + X(i).toFixed(1) + '" cy="' + Y(Number(r[s.key])).toFixed(1) + '" r="2.4" fill="' + s.color + '"/>' : ''; }).join('') : '';
      return '<defs><linearGradient id="' + uid + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="' + s.color + '" stop-opacity=".28"/><stop offset="1" stop-color="' + s.color + '" stop-opacity="0"/></linearGradient></defs>' + area +
        '<polyline points="' + pts.join(' ') + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' + dots;
    }).join('');
    var legend = series.length > 1 ? '<div class="gx-leg">' + series.map(function (s) { return '<span><i style="--c:' + s.color + '"></i>' + esc(s.label) + '</span>'; }).join('') + '</div>' : '';
    host.innerHTML = '<div class="gx-chart" style="position:relative">' + head + '<svg class="gx-svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.title) + '">' + g + xl + paths +
      '<line class="gx-cur" x1="0" x2="0" y1="' + T + '" y2="' + (T + ih) + '" stroke="rgba(255,255,255,.3)" style="display:none"/></svg>' + legend + '<div class="gx-tip" style="display:none"></div></div>';
    var svg = host.querySelector('svg'), tip = host.querySelector('.gx-tip'), cur = host.querySelector('.gx-cur'), box = host.querySelector('.gx-chart');
    function move(ev) {
      var pt = ev.touches ? ev.touches[0] : ev, r = svg.getBoundingClientRect(); if (!r.width) return;
      var x = (pt.clientX - r.left) / r.width * W, i = data.length > 1 ? Math.round((x - L) / step) : 0;
      i = Math.max(0, Math.min(data.length - 1, i));
      var row = data[i], px = X(i) / W * r.width + (r.left - box.getBoundingClientRect().left);
      cur.setAttribute('x1', X(i)); cur.setAttribute('x2', X(i)); cur.style.display = '';
      tip.innerHTML = '<b>' + esc(dayLabel(row.day)) + '</b><br>' + series.map(function (s) { return '<span style="color:' + s.color + '">&#9679;</span> ' + esc(s.label) + ': ' + n(row[s.key] || 0); }).join('<br>');
      tip.style.display = ''; tip.style.left = Math.max(60, Math.min(box.clientWidth - 60, px)) + 'px'; tip.style.top = (r.top - box.getBoundingClientRect().top + 30) + 'px';
    }
    function leave() { tip.style.display = 'none'; cur.style.display = 'none'; }
    svg.addEventListener('pointermove', move); svg.addEventListener('pointerdown', move); svg.addEventListener('pointerleave', leave);
  }

  // password-style field with a show/hide button. Returns HTML; wire with bindEyes(root).
  function secretField(id, value, ph) {
    return '<div class="gx-fld"><input type="password" id="' + id + '" autocomplete="off" autocapitalize="off" spellcheck="false" value="' + esc(value || '') + '" placeholder="' + esc(ph || '') + '">' +
      '<button type="button" class="gx-eye" data-eye="' + id + '" aria-label="Show or hide">' + icon('eye') + '</button></div>';
  }
  function bindEyes(root) {
    root.querySelectorAll('[data-eye]').forEach(function (b) {
      b.addEventListener('click', function () {
        var i = document.getElementById(b.getAttribute('data-eye')); if (!i) return;
        var show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = icon(show ? 'eyeOff' : 'eye');
      });
    });
  }

  window.GDXUI = { esc: esc, n: n, money: money, icon: icon, card: card, skeleton: skeleton, rangeBar: rangeBar, rangeQuery: rangeQuery, lineChart: lineChart, dayLabel: dayLabel, secretField: secretField, bindEyes: bindEyes, ensureStyles: ensureStyles };
})();
