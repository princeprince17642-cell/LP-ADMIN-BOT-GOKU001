/* projects-ui.js - "BUY NOW" project form, project list and project details (Landing Page + Tracking Generator).
   Self-contained: injects its own styles and a full-screen overlay. Opened from the BUY NOW button. */
(function () {
  'use strict';

  var tg = window.Telegram && window.Telegram.WebApp;
  var TEMPLATES = [
    { key: "premium-dark", name: "Premium Dark", tagline: "Elegant black and gold luxury look" },
    { key: "modern-gradient", name: "Modern Gradient", tagline: "Vibrant colors with glass cards" },
    { key: "minimal-premium", name: "Minimal Premium", tagline: "Clean, light and refined" },
    { key: "neon-tech", name: "Neon Tech", tagline: "Futuristic glowing neon style" },
    { key: "royal-purple", name: "Royal Purple", tagline: "Deep violet with glowing gold accents" },
    { key: "cyber-pink", name: "Cyber Pink", tagline: "Hot pink and electric blue neon" },
    { key: "ocean-wave", name: "Ocean Wave", tagline: "Cool aqua glass with a deep sea glow" },
    { key: "sunset-glow", name: "Sunset Glow", tagline: "Warm orange to magenta sunset" },
    { key: "emerald-luxe", name: "Emerald Luxe", tagline: "Rich emerald green with gold trim" },
    { key: "crimson-fire", name: "Crimson Fire", tagline: "Bold red and black with a fiery button" },
    { key: "aurora-borealis", name: "Aurora Borealis", tagline: "Animated northern lights colors" },
    { key: "glass-frost", name: "Glass Frost", tagline: "Light, icy frosted glass" },
    { key: "retro-wave", name: "Retro Wave", tagline: "80s synthwave grid and chrome text" },
    { key: "midnight-blue", name: "Midnight Blue", tagline: "Navy night sky with silver shine" },
    { key: "candy-pop", name: "Candy Pop", tagline: "Playful, bright and bubbly" },
    { key: "mono-bold", name: "Mono Bold", tagline: "Black, white and yellow, loud and clean" },
    { key: "zen-garden", name: "Zen Garden", tagline: "Calm sage green, soft and peaceful" },
    { key: "blueprint", name: "Blueprint", tagline: "Technical drawing lines on deep blue" },
    { key: "galaxy-dust", name: "Galaxy Dust", tagline: "Starry deep space with a soft cosmic glow" },
    { key: "golden-hour", name: "Golden Hour", tagline: "Warm cream and amber, like late sunlight" },
    { key: "forest-mist", name: "Forest Mist", tagline: "Dark forest green with misty glass cards" },
    { key: "rose-quartz", name: "Rose Quartz", tagline: "Soft pink and lilac, gentle and elegant" },
    { key: "matrix-code", name: "Matrix Code", tagline: "Black terminal with green scan lines" },
    { key: "lava-lamp", name: "Lava Lamp", tagline: "Slow, smooth drifting color blobs" },
    { key: "newsprint", name: "Newsprint", tagline: "Editorial newspaper look, bold and clean" },
    { key: "carbon-steel", name: "Carbon Steel", tagline: "Graphite carbon with a hot orange accent" }
  ];
  var FIELD_IDS = { referralCode: 'gp-ref', templateKey: 'gp-tpl', pixelId: 'gp-pixel', capiToken: 'gp-capi', testEventCode: 'gp-test', botToken: 'gp-bot', channelId: 'gp-channel',
    channelName: 'gp-name', pageName: 'gp-pagename', channelUrl: 'gp-channelurl', logo: 'gp-logo' };

  var AD_PARAMS = 'campaign_id={{campaign.id}}&campaign_name={{campaign.name}}&adset_id={{adset.id}}&adset_name={{adset.name}}&ad_id={{ad.id}}&ad_name={{ad.name}}&utm_source=facebook&utm_medium=paid&utm_campaign={{campaign.name}}&utm_content={{ad.name}}&utm_term={{adset.name}}';
  var root, body, titleEl, stack = [], cfg = null, lastKey = 'premium-dark', verified = null;

  // ---------- helpers ----------
  function esc(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function $(id) { return document.getElementById(id); }
  function tplName(k) { for (var i = 0; i < TEMPLATES.length; i++) if (TEMPLATES[i].key === k) return TEMPLATES[i].name; return k; }

  function api(path, opts) {
    opts = opts || {};
    var headers = { 'X-Telegram-Init-Data': tg ? tg.initData : '' };
    var init = { method: opts.method || 'GET', headers: headers };
    if (opts.body !== undefined) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(path, init).then(function (res) {
      return res.json().then(function (d) {
        if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Request failed'); e.field = d.field; e.status = res.status; throw e; }
        return d;
      }, function () { var e = new Error('Unexpected server response'); e.status = res.status; throw e; });
    });
  }
  function errText(e) { return (e && e.name === 'TypeError') ? 'Network problem. Please try again.' : (e && e.message) || 'Something went wrong.'; }

  var toastTimer;
  function toast(msg, kind) {
    var t = $('toast');
    if (!t) {      // host page has no toast element: create one instead of a blocking alert()
      t = document.createElement('div'); t.id = 'toast'; t.className = 'toast';
      t.setAttribute('style', 'position:fixed;left:50%;bottom:90px;transform:translateX(-50%);z-index:100000;background:#1b2440;color:#fff;padding:12px 18px;border-radius:12px;max-width:86%;font-size:14px;display:none');
      document.body.appendChild(t);
    }
    if (t.getAttribute('style') && /display:none/.test(t.getAttribute('style'))) t.style.display = 'block';
    t.textContent = msg; t.className = 'toast show ' + (kind || '');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.className = 'toast'; }, 3200);
  }
  function copy(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { toast('Copied', 'ok'); }, function () { toast(text, ''); });
    else toast(text, '');
  }
  function openLink(url) { if (tg && tg.openLink) tg.openLink(url); else window.open(url, '_blank'); }
  function confirmBox(msg, yes) {
    if (tg && tg.showConfirm) tg.showConfirm(msg, function (ok) { if (ok) yes(); });
    else if (window.confirm(msg)) yes();
  }
  function fmtDate(iso) { var d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }

  // ---------- styles ----------
  var CSS = '' +
  '.gp{position:fixed;inset:0;z-index:92;display:flex;flex-direction:column;background:#070913;color:#e8eefc;font-family:"Segoe UI",system-ui,-apple-system,Roboto,sans-serif;padding-top:env(safe-area-inset-top,0px)}' +
  '.gp[hidden]{display:none}' +
  '.gp *{box-sizing:border-box}' +
  '.gp-top{display:flex;align-items:center;gap:12px;padding:10px 14px;border-bottom:1px solid rgba(59,130,246,.22);background:rgba(11,17,32,.96)}' +
  '.gp-back{display:flex;align-items:center;gap:8px;padding:6px 14px 6px 6px;border-radius:999px;border:1px solid rgba(59,130,246,.3);background:rgba(11,17,32,.9);color:#fff;font:700 12px inherit;cursor:pointer}' +
  '.gp-back i{width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#3b82f6,#8b5cf6);font-style:normal;font-size:15px}' +
  '.gp-title{font-size:16px;font-weight:800;letter-spacing:.04em;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}' +
  '.gp-body{flex:1;overflow-y:auto;padding:16px 16px 40px;max-width:640px;width:100%;margin:0 auto;-webkit-overflow-scrolling:touch}' +
  '.gp-card{margin-bottom:14px;padding:16px;border-radius:20px;background:linear-gradient(160deg,rgba(255,255,255,.045),rgba(11,17,32,.97) 60%);border:1px solid rgba(59,130,246,.22)}' +
  '.gp-h{display:flex;align-items:center;gap:8px;margin:0 0 4px;font-size:12px;font-weight:800;letter-spacing:.18em;color:#7f8cab}' +
  '.gp-sub{margin:0 0 12px;font-size:12.5px;color:#7f8cab;line-height:1.5}' +
  '.gp label{display:block;margin:12px 0 6px;font-size:12.5px;font-weight:700;color:#cbd5f0}' +
  '.gp label small{font-weight:500;color:#7f8cab}' +
  '.gp input[type=text],.gp input[type=password],.gp input[type=url],.gp textarea{width:100%;padding:13px 14px;border-radius:13px;border:1px solid rgba(59,130,246,.25);background:rgba(7,9,19,.75);color:#fff;font:inherit;font-size:14px;outline:none}' +
  '.gp textarea{min-height:88px;resize:vertical}' +
  '.gp input:focus,.gp textarea:focus{border-color:rgba(139,92,246,.75);box-shadow:0 0 0 3px rgba(139,92,246,.18)}' +
  '.gp input.bad,.gp textarea.bad{border-color:#f87171}' +
  '.gp-err{margin-top:6px;font-size:12.5px;color:#fca5a5;line-height:1.4}' +
  '.gp-err:empty{display:none}' +
  '.gp-row{display:flex;gap:10px;align-items:stretch}' +
  '.gp-btn{display:inline-flex;align-items:center;justify-content:center;gap:8px;padding:13px 18px;border-radius:14px;border:0;font:800 12.5px inherit;letter-spacing:.12em;color:#fff;cursor:pointer;background:linear-gradient(135deg,#6366f1,#8b5cf6);box-shadow:0 8px 22px rgba(99,102,241,.4);transition:transform .15s,opacity .2s}' +
  '.gp-btn:active{transform:scale(.97)}.gp-btn:disabled{opacity:.55;cursor:default}' +
  '.gp-btn.wide{width:100%;margin-top:6px;padding:16px;font-size:14px}' +
  '.gp-btn.gold{color:#1a1400;background:linear-gradient(135deg,#fde047,#facc15 55%,#eab308);box-shadow:0 8px 24px rgba(250,204,21,.3)}' +
  '.gp-btn.green{background:linear-gradient(135deg,#22c55e,#06b6d4);box-shadow:0 8px 22px rgba(34,197,94,.3)}' +
  '.gp-btn.red{background:linear-gradient(135deg,#f87171,#ef4444);box-shadow:0 8px 22px rgba(239,68,68,.3)}' +
  '.gp-btn.ghost{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.2);box-shadow:none}' +
  '.gp-btn.sm{padding:10px 14px;font-size:11px;letter-spacing:.1em}' +
  '.gp-spin{width:15px;height:15px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:gprot .7s linear infinite}' +
  '@keyframes gprot{to{transform:rotate(360deg)}}' +
  '.gp-tpls{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
  '.gp-tpl{position:relative;padding:12px;border-radius:14px;border:1px solid rgba(59,130,246,.25);background:rgba(7,9,19,.6);cursor:pointer;text-align:left;color:#fff;font:inherit}' +
  '.gp-tpl b{display:block;font-size:13px}.gp-tpl span{display:block;margin-top:2px;font-size:11px;color:#7f8cab;line-height:1.35}' +
  '.gp-tpl.on{border-color:#facc15;box-shadow:0 0 18px rgba(250,204,21,.25);background:rgba(250,204,21,.06)}' +
  '.gp-tpl.on::after{content:"\\2713";position:absolute;top:8px;right:10px;color:#facc15;font-weight:900}' +
  '.gp-chips{display:flex;flex-wrap:wrap;gap:8px}' +
  '.gp-chip{padding:8px 13px;border-radius:999px;border:1px solid rgba(59,130,246,.28);background:rgba(11,17,32,.9);color:#9db0d6;font:700 12px inherit;cursor:pointer}' +
  '.gp-chip.on{color:#fff;background:linear-gradient(135deg,#3b82f6,#8b5cf6);border-color:transparent}' +
  '.gp-sw{width:30px;height:30px;border-radius:50%;border:2px solid transparent;cursor:pointer;padding:0}' +
  '.gp-sw.on{border-color:#fff;box-shadow:0 0 0 2px rgba(255,255,255,.25)}' +
  '.gp-auto{display:inline-grid;place-items:center;font:800 9px inherit;color:#cbd5f0;background:#1f2937}' +
  '.gp-ok{padding:10px 12px;margin-top:10px;border-radius:12px;font-size:12.5px;line-height:1.5;border:1px solid}' +
  '.gp-ok.good{color:#86efac;background:rgba(34,197,94,.1);border-color:rgba(34,197,94,.3)}' +
  '.gp-ok.warn{color:#fcd34d;background:rgba(245,158,11,.1);border-color:rgba(245,158,11,.3)}' +
  '.gp-ok.bad{color:#fca5a5;background:rgba(248,113,113,.08);border-color:rgba(248,113,113,.3)}' +
  '.gp-check{display:flex;align-items:flex-start;gap:10px;margin-top:12px;font-size:13px;color:#cbd5f0;line-height:1.45}' +
  '.gp-check input{margin-top:3px;width:18px;height:18px;accent-color:#8b5cf6;flex:0 0 auto}' +
  '.gp-note{padding:12px 14px;border-radius:14px;font-size:12.5px;line-height:1.55;color:#b6c0dc;background:rgba(59,130,246,.07);border:1px solid rgba(59,130,246,.25);margin-bottom:14px}' +
  '.gp-list{display:flex;flex-direction:column;gap:10px}' +
  '.gp-item{display:flex;align-items:center;gap:12px;padding:14px;border-radius:18px;border:1px solid rgba(59,130,246,.22);background:linear-gradient(160deg,rgba(255,255,255,.045),rgba(11,17,32,.97) 60%);cursor:pointer;text-align:left;color:#fff;font:inherit;width:100%}' +
  '.gp-item b{display:block;font-size:14.5px}.gp-item span{display:block;font-size:11.5px;color:#7f8cab;margin-top:2px}' +
  '.gp-chip2{padding:3px 9px;border-radius:6px;font-size:9px;font-weight:800;letter-spacing:.1em}' +
  '.gp-chip2.active{color:#4ade80;background:rgba(34,197,94,.14)}.gp-chip2.paused{color:#fbbf24;background:rgba(245,158,11,.14)}' +
  '.gp-url{display:flex;gap:8px;align-items:center;padding:10px 12px;border-radius:12px;background:rgba(7,9,19,.75);border:1px solid rgba(59,130,246,.25);font:12.5px ui-monospace,Menlo,Consolas,monospace;color:#93c5fd;word-break:break-all}' +
  '.gp-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}' +
  '.gp-stat{padding:12px;border-radius:14px;border:1px solid rgba(59,130,246,.2);background:rgba(7,9,19,.55)}' +
  '.gp-stat small{display:block;font-size:10px;font-weight:700;letter-spacing:.1em;color:#7f8cab}' +
  '.gp-stat b{display:block;margin-top:4px;font-size:20px}' +
  '.gp-tbl{width:100%;border-collapse:collapse;font-size:12px}' +
  '.gp-tbl th{padding:6px 4px;text-align:left;font-size:10px;letter-spacing:.1em;color:#7f8cab}' +
  '.gp-tbl td{padding:8px 4px;border-top:1px solid rgba(255,255,255,.06);word-break:break-all}' +
  '.gp-code{margin-top:8px;padding:10px 12px;border-radius:12px;background:rgba(7,9,19,.75);border:1px solid rgba(59,130,246,.25);font:11.5px ui-monospace,Menlo,Consolas,monospace;color:#cbd5f0;word-break:break-all}' +
  '.gp-empty{padding:34px 16px;text-align:center;color:#7f8cab;font-size:13.5px}' +
  '.gp-ico{width:42px;height:42px;border-radius:13px;display:grid;place-items:center;font-size:20px;background:linear-gradient(135deg,#6366f1,#ec4899);flex:0 0 42px}' +
  '.gp-hero{margin-bottom:12px;padding:18px;border-radius:22px;background:linear-gradient(150deg,rgba(236,72,153,.18),rgba(99,102,241,.1) 55%,rgba(11,17,32,.97));border:1px solid rgba(236,72,153,.28)}' +
  '.gp-hero small,.gp-tile small{display:block;font-size:10px;font-weight:800;letter-spacing:.14em;color:#8b95b3}' +
  '.gp-big{margin:6px 0 2px;font-size:40px;font-weight:900;line-height:1.05}' +
  '.gp-tile{padding:14px;border-radius:18px;background:linear-gradient(160deg,rgba(255,255,255,.045),rgba(11,17,32,.97) 65%);border:1px solid rgba(139,92,246,.22)}' +
  '.gp-tile b{display:block;margin-top:5px;font-size:24px;font-weight:900}.gp-tile b em{font-style:normal;font-size:13px;font-weight:600;color:#7f8cab}' +
  '.gp-tsub{margin-top:4px;font-size:11px;line-height:1.45;color:#7f8cab;font-weight:400}' +
  '.gp-bars{display:flex;align-items:flex-end;gap:5px;height:84px;margin-top:6px}' +
  '.gp-bar{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;gap:4px}' +
  '.gp-bar i{display:block;width:100%;border-radius:6px 6px 3px 3px;background:linear-gradient(180deg,#ec4899,#8b5cf6);opacity:.8}' +
  '.gp-bar small{font-size:8.5px;color:#7f8cab}' +
  '.gp-prog{height:6px;margin-top:10px;border-radius:99px;background:rgba(255,255,255,.08);overflow:hidden}.gp-prog i{display:block;height:100%;border-radius:99px;background:linear-gradient(90deg,#ec4899,#8b5cf6)}' +
  '.gp-rate{margin-top:12px;font-size:13px}.gp-rate b{font-size:15px}' +
  '.gp-tcards{display:grid;grid-template-columns:1fr 1fr;gap:12px}' +
  '.gp-tcard{padding:10px;border-radius:18px;border:1px solid rgba(139,92,246,.25);background:linear-gradient(160deg,rgba(255,255,255,.045),rgba(11,17,32,.97) 65%);display:flex;flex-direction:column}' +
  '.gp-tcard b{margin-top:10px;font-size:14px}.gp-tcard span{font-size:11px;color:#7f8cab;line-height:1.35;margin-top:2px}' +
  '.gp-thumb{position:relative;height:190px;border-radius:12px;overflow:hidden;background:#000;border:1px solid rgba(255,255,255,.08)}' +
  '.gp-thumb iframe{position:absolute;top:0;left:0;width:390px;height:620px;border:0;transform:scale(.4);transform-origin:0 0;pointer-events:none}' +
  '.gp-pv{height:calc(100vh - 210px);min-height:380px;border-radius:16px;overflow:hidden;border:1px solid rgba(139,92,246,.3);background:#000}.gp-pv iframe{width:100%;height:100%;border:0;background:#fff}' +
  '.gp-hero-btn{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;margin-top:12px;padding:12px;border-radius:14px;border:1px solid rgba(139,92,246,.45);background:rgba(139,92,246,.1);color:#c4b5fd;font:800 12px inherit;letter-spacing:.12em;cursor:pointer}' +
  '.gp{--g-grad:linear-gradient(135deg,#7c5cff 0%,#4f7cff 55%,#2f9bff 100%);--g-glass:linear-gradient(180deg,rgba(255,255,255,.065),rgba(255,255,255,.018) 55%,rgba(255,255,255,.012));--g-ease:cubic-bezier(.22,.8,.24,1);--g-w:640px;background:radial-gradient(700px 380px at 15% -100px,rgba(124,92,255,.24),transparent 70%),radial-gradient(560px 340px at 100% -40px,rgba(59,130,246,.18),transparent 70%),#060814}' +
  '.gp-top{padding-left:max(14px,calc((100% - var(--g-w))/2 + 14px));padding-right:max(14px,calc((100% - var(--g-w))/2 + 14px));background:rgba(8,10,24,.8);backdrop-filter:blur(18px);-webkit-backdrop-filter:blur(18px);border-bottom:1px solid rgba(139,120,255,.18);box-shadow:0 10px 30px rgba(90,80,255,.10)}' +
  '.gp-body{max-width:var(--g-w);width:100%;margin-left:auto;margin-right:auto;animation:gpin .4s var(--g-ease)}' +
  '@keyframes gpin{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}' +
  '.gp-card,.gp-item,.gp-tile,.gp-stat,.gp-hero,.gp-tcard,.gp-note,.gp-tpl{border-radius:20px;background:var(--g-glass),#0e1428;border:1px solid rgba(122,132,255,.20);box-shadow:0 12px 30px rgba(2,4,14,.5),inset 0 1px 0 rgba(255,255,255,.06)}' +
  '.gp-stat,.gp-tile,.gp-tpl{border-radius:16px}' +
  '.gp-hero{background:radial-gradient(380px 200px at 100% 0,rgba(236,72,153,.18),transparent 70%),radial-gradient(360px 220px at 0 100%,rgba(124,92,255,.22),transparent 70%),var(--g-glass),#0e1428;border-color:rgba(139,120,255,.34);box-shadow:0 18px 44px rgba(90,80,255,.22),inset 0 1px 0 rgba(255,255,255,.08)}' +
  '.gp-item,.gp-tcard,.gp-btn,.gp-chip,.gp-back,.gp-tpl,.gp-hero-btn{transition:transform .22s var(--g-ease),box-shadow .28s var(--g-ease),border-color .28s var(--g-ease),background-color .28s,background-position .5s var(--g-ease),filter .25s,opacity .2s}' +
  '@media (hover:hover){.gp-item:hover,.gp-tcard:hover,.gp-tpl:hover{transform:translateY(-2px);border-color:rgba(139,120,255,.42);box-shadow:0 18px 38px rgba(2,4,14,.6),0 0 26px rgba(110,90,255,.2)}.gp-btn:hover:not(:disabled){filter:brightness(1.09);box-shadow:0 12px 30px rgba(110,90,255,.5)}.gp-btn.ghost:hover{border-color:rgba(139,120,255,.45);box-shadow:0 0 20px rgba(110,90,255,.25)}.gp-back:hover{border-color:rgba(139,120,255,.45);box-shadow:0 0 18px rgba(110,90,255,.3)}}' +
  '.gp-item:active,.gp-tcard:active{transform:scale(.985)}' +
  '.gp-btn{font-family:inherit;font-size:13px;font-weight:800;background:var(--g-grad);background-size:140% 100%;box-shadow:0 10px 26px rgba(110,90,255,.4),inset 0 1px 0 rgba(255,255,255,.22)}' +
  '.gp-btn:active{transform:scale(.97);background-position:100% 0}' +
  '.gp-btn.ghost{background:var(--g-glass),rgba(255,255,255,.03);box-shadow:none}' +
  '.gp-btn.gold{box-shadow:0 10px 28px rgba(250,204,21,.32),inset 0 1px 0 rgba(255,255,255,.4)}' +
  '.gp-btn.green{box-shadow:0 10px 26px rgba(34,197,94,.34),inset 0 1px 0 rgba(255,255,255,.25)}' +
  '.gp-btn.red{box-shadow:0 10px 24px rgba(239,68,68,.3)}' +
  '.gp-tpl.on,.gp-chip.on{box-shadow:0 0 0 1px rgba(139,120,255,.6),0 0 28px rgba(124,92,255,.3)}' +
  '.gp-chip{background:var(--g-glass),#0c1124}' +
  '.gp-chip.on{background:var(--g-grad);border-color:transparent;color:#fff}' +
  '.gp input[type=text],.gp input[type=password],.gp input[type=url],.gp textarea{border-radius:14px;border:1px solid rgba(139,120,255,.22);background:rgba(5,7,18,.7);transition:border-color .25s,box-shadow .25s}' +
  '.gp input:focus,.gp textarea:focus{border-color:rgba(139,120,255,.9);box-shadow:0 0 0 3px rgba(124,92,255,.22),0 0 22px rgba(124,92,255,.22)}' +
  '.gp-bar i{background:linear-gradient(180deg,#c084fc,#7c5cff);box-shadow:0 0 14px rgba(124,92,255,.45);border-radius:5px 5px 2px 2px}' +
  '.gp-prog i{background:var(--g-grad);box-shadow:0 0 14px rgba(124,92,255,.6)}' +
  '.gp-big{background:linear-gradient(180deg,#fff,#cbbdff);-webkit-background-clip:text;background-clip:text;color:transparent}' +
  '.gp-list>*,.gp-tcards>*,.gp-grid>*{animation:gpin .5s var(--g-ease) both}' +
  '.gp-thumb{--s:.4;position:relative}' +
  '.gp-thumb iframe{left:50%;transform:translateX(-50%) scale(var(--s));transform-origin:50% 0}' +
  '@media (max-width:480px){.gp-tcard .gp-row{flex-direction:column}.gp-tcard .gp-btn{width:100%;flex:1 1 auto!important}}' +
  '@media (min-width:768px){.gp{--g-w:760px}.gp-body{padding-left:24px;padding-right:24px}.gp-list{display:grid;grid-template-columns:1fr 1fr;gap:12px}.gp-grid{grid-template-columns:repeat(4,1fr)}.gp-thumb{--s:.5;height:250px}.gp-tpls{grid-template-columns:repeat(4,1fr)}}' +
  '@media (min-width:1100px){.gp{--g-w:960px}.gp-tcards{grid-template-columns:repeat(4,1fr)}}' +
  '@media (prefers-reduced-motion:reduce){.gp-list>*,.gp-tcards>*,.gp-grid>*,.gp-body{animation:none}}';
  // ---- premium + performance layer ----
  // Lag fixes: no backdrop blur on the header (very costly on mid-range Android), no per-item entrance animations on long lists,
  // lighter shadows, and content-visibility so off-screen cards are not laid out at all.
  CSS += '' +
    '.gp-top{backdrop-filter:none!important;-webkit-backdrop-filter:none!important;background:#0a0e1d!important}' +
    '.gp-list>*,.gp-tcards>*,.gp-grid>*{animation:none!important}' +
    '.gp-card,.gp-item,.gp-tile,.gp-tcard{box-shadow:0 6px 18px rgba(2,4,14,.35)!important}' +
    '.gx-dcard,.gp-item{content-visibility:auto;contain-intrinsic-size:auto 330px}' +
    '.gp-body{overscroll-behavior:contain}' +
    '.gx-dgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}' +
    '.gx-dcard{position:relative;display:flex;flex-direction:column;padding:10px;border-radius:18px;text-align:left;cursor:pointer;color:#fff;font:inherit;background:linear-gradient(165deg,rgba(255,255,255,.045),rgba(12,17,36,.97) 62%);border:1.5px solid rgba(122,132,255,.2);transition:border-color .2s,box-shadow .2s}' +
    '.gx-dcard.on{border-color:#7c8cff;box-shadow:0 0 0 1px rgba(124,140,255,.55),0 10px 28px rgba(80,90,255,.22)!important}' +
    '.gx-dcard.on::after{content:"\\2713";position:absolute;top:16px;right:16px;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:linear-gradient(135deg,#6d5cff,#3f7bff);color:#fff;font-weight:800;font-size:13px}' +
    '.gx-thumb{position:relative;height:200px;border-radius:12px;overflow:hidden;background:linear-gradient(160deg,#10162e,#0a0e1d);border:1px solid rgba(255,255,255,.07)}' +
    '.gx-thumb iframe{position:absolute;top:0;left:50%;width:390px;height:640px;border:0;transform:translateX(-50%) scale(.31);transform-origin:50% 0;pointer-events:none;background:#000}' +
    '.gx-dcard b{margin-top:10px;font-size:14px}.gx-dcard span{margin-top:2px;font-size:11.5px;line-height:1.35;color:#8b95b3}' +
    '.gx-dcard .gx-pv{margin-top:9px;padding:8px;border-radius:10px;text-align:center;font:700 11px inherit;letter-spacing:.1em;color:#aab6dc;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.1)}' +
    '.gx-bar{position:sticky;bottom:-1px;z-index:5;display:flex;align-items:center;gap:12px;margin:14px -4px 0;padding:12px;border-radius:16px;background:rgba(10,14,29,.97);border:1px solid rgba(122,132,255,.3);box-shadow:0 -8px 24px rgba(2,4,14,.5)}' +
    '.gx-bar div{min-width:0;flex:1;font-size:12px;color:#8b95b3}.gx-bar b{display:block;font-size:14px;color:#fff;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}' +
    '.gx-bar .gp-btn{flex:0 0 auto;margin:0;padding:13px 20px}' +
    '.gx-sel{display:flex;gap:14px;align-items:stretch}.gx-sel .gx-thumb{flex:0 0 108px;height:150px}.gx-sel .gx-thumb iframe{transform:translateX(-50%) scale(.277)}' +
    '.gx-sel>div:last-child{min-width:0;flex:1;display:flex;flex-direction:column}' +
    '.gx-price{display:inline-flex;align-items:baseline;gap:6px;margin-top:8px;padding:7px 12px;border-radius:12px;background:rgba(124,140,255,.12);border:1px solid rgba(124,140,255,.35);font-size:12px;color:#aab6dc;align-self:flex-start}.gx-price b{font-size:19px;color:#fff}' +
    '.gx-step{display:inline-grid;place-items:center;width:22px;height:22px;margin-right:8px;border-radius:50%;font-size:11px;font-weight:800;color:#fff;background:linear-gradient(135deg,#6d5cff,#3f7bff)}' +
    '.gp select{width:100%;padding:13px 14px;border-radius:14px;border:1px solid rgba(139,120,255,.22);background:rgba(5,7,18,.7);color:#fff;font:inherit;font-size:15px}' +
    '@media (min-width:768px){.gx-dgrid{grid-template-columns:repeat(3,minmax(0,1fr))}.gx-thumb{height:240px}.gx-thumb iframe{transform:translateX(-50%) scale(.37)}}' +
    '@media (min-width:1100px){.gx-dgrid{grid-template-columns:repeat(4,minmax(0,1fr))}}' +
    '@media (max-width:360px){.gx-sel{flex-direction:column}.gx-sel .gx-thumb{flex:0 0 auto;width:100%;height:170px}.gx-bar{flex-wrap:wrap}.gx-bar .gp-btn{width:100%}}';

  var stylesDone = false;
  function ensureStyles() {      // also used by admin-ui.js so the admin screens share the exact same look
    if (stylesDone) return;
    stylesDone = true;
    if (window.GDXUI) window.GDXUI.ensureStyles();
    var st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st);
  }
  function ensureDom() {
    if (root) return;
    ensureStyles();
    root = document.createElement('div'); root.id = 'gdxp'; root.className = 'gp'; root.hidden = true;
    root.innerHTML = '<div class="gp-top"><button type="button" class="gp-back" id="gpBack"><i>&#8249;</i>BACK</button><div class="gp-title" id="gpTitle"></div></div><div class="gp-body" id="gpBody"></div>';
    document.body.appendChild(root);
    body = $('gpBody'); titleEl = $('gpTitle');
    $('gpBack').addEventListener('click', back);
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
  function close() {
    if (!root || root.hidden) return;
    root.hidden = true; document.body.style.overflow = ''; stack = [];
    if (tg && tg.BackButton) { tg.BackButton.offClick(onTgBack); tg.BackButton.hide(); }
  }
  function push(screen, args, replace) {
    if (replace) stack.pop();
    stack.push({ screen: screen, args: args || {} });
    render();
  }
  function back() {
    if (stack.length <= 1) { close(); return; }
    stack.pop(); render();
  }
  function render() {
    var cur = stack[stack.length - 1];
    body.scrollTop = 0;
    if (cur.screen === 'form') renderForm(cur.args);
    else if (cur.screen === 'list') renderList();
    else if (cur.screen === 'pages') renderPages();
    else if (cur.screen === 'designs') renderDesigns(cur.args);
    else if (cur.screen === 'preview') renderPreview(cur.args.key);
    else if (cur.screen === 'orders') renderOrders();
    else if (cur.screen === 'order') renderOrder(cur.args.id);
    else if (cur.screen === 'detail') renderDetail(cur.args.id);
  }

  function loadCfg() {
    // fetched fresh every time the form opens: the wallet balance changes after deposits / purchases
    return api('/api/projects/config').then(function (c) { cfg = c; return c; }, function () { cfg = cfg || { turnstileAvailable: false }; return cfg; });
  }
  function loadTemplates() {
    return fetch('/api/landing/templates').then(function (r) { return r.json(); }).then(function (d) { if (d && d.templates && d.templates.length) TEMPLATES = d.templates; }).catch(function () {});
  }

  // ---------- FORM (create + edit) ----------
  var pendingLogo = null, removeLogo = false, logoObjUrl = '';
  var LOGO_TYPES = ['image/png', 'image/jpeg', 'image/webp'], LOGO_MAX = 1024 * 1024;

  function avatar(p, size) {
    var s = size || 44, st = 'width:' + s + 'px;height:' + s + 'px;border-radius:50%;flex:0 0 ' + s + 'px;';
    if (p && p.imageUrl) return '<img src="' + esc(p.imageUrl) + '" alt="" referrerpolicy="no-referrer" style="' + st + 'object-fit:cover;background:#111">';
    var ch = (Array.from(String((p && (p.displayName || p.channelName)) || 'G').trim())[0] || 'G').toUpperCase();
    return '<div style="' + st + 'display:grid;place-items:center;background:linear-gradient(135deg,#6366f1,#ec4899);font-weight:800">' + esc(ch) + '</div>';
  }

  function renderForm(args) {
    var edit = !!args.project, p = args.project || {};
    if (edit && !args.cred) {
      // The owner's COMPLETE saved configuration (bot token, channel id, CAPI token ...) comes from an authenticated, owner-only endpoint.
      titleEl.textContent = 'EDIT LANDING PAGE';
      body.innerHTML = window.GDXUI.skeleton(4);
      api('/api/projects/' + p.id + '/credentials').then(function (d) { args.cred = d.credentials; renderForm(args); })
        .catch(function (e) { retryBox(function () { renderForm(args); }, e); });
      return;
    }
    if (!edit && !args.cfgDone) {
      // the create form always starts from fresh price + wallet data (the balance changes after deposits and purchases), whichever screen led here
      titleEl.textContent = 'CREATE YOUR PAGE';
      body.innerHTML = window.GDXUI.skeleton(3);
      loadCfg().then(function () { args.cfgDone = true; if (stack.length && stack[stack.length - 1].args === args) renderForm(args); });
      return;
    }
    var cred = args.cred || {};
    if (!edit && !args.requestId) args.requestId = 'r' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);   // stops a double submit charging twice
    var tpl = edit ? p.templateKey : (args.templateKey || lastKey);
    lastKey = tpl;
    verified = null; pendingLogo = null; removeLogo = false;
    if (logoObjUrl) { try { URL.revokeObjectURL(logoObjUrl); } catch (e) { /* ignore */ } logoObjUrl = ''; }
    titleEl.textContent = edit ? 'EDIT LANDING PAGE' : 'CREATE YOUR PAGE';

    var tplHtml = TEMPLATES.map(function (t) {
      return '<button type="button" class="gp-tpl' + (t.key === tpl ? ' on' : '') + '" data-tpl="' + esc(t.key) + '"><b>' + esc(t.name) + '</b><span>' + esc(t.tagline) + '</span></button>';
    }).join('');

    var h = '';
    var price = cfg && cfg.price ? Number(cfg.price) : 1499, bal = cfg && cfg.balance !== undefined ? Number(cfg.balance) : null;
    var broke = !edit && bal !== null && bal < price;
    var money = function (v) { return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
    var tplObj = null; TEMPLATES.forEach(function (t) { if (t.key === tpl) tplObj = t; });
    var tname = tplObj ? tplObj.name : tpl, ttag = tplObj ? tplObj.tagline : '';

    if (!edit) {
      // ONLY the design the user chose (name, live preview, price). The full list is never shown again here.
      h += '<div class="gp-card" id="gp-seldesign" style="border-color:' + (broke ? 'rgba(239,68,68,.5)' : 'rgba(124,140,255,.4)') + '"><div class="gx-sel">' + thumbHtml(tpl) +
        '<div><div class="gp-h" style="margin:0">YOUR SELECTED DESIGN</div><b style="margin-top:6px;font-size:18px">' + esc(tname) + '</b><div class="gp-sub" style="margin:3px 0 0">' + esc(ttag) + '</div>' +
        '<div class="gx-price"><span>Price</span><b>&#8377;' + price.toLocaleString('en-IN') + '</b></div>' +
        '<div class="gp-row" style="margin-top:auto;padding-top:10px"><button type="button" class="gp-btn sm ghost" id="gp-chg" style="flex:1">CHANGE DESIGN</button><button type="button" class="gp-btn sm ghost" id="gp-pvw" style="flex:1">PREVIEW</button></div></div></div>' +
        (bal !== null ? '<div class="gp-sub" style="margin:12px 0 0">Your wallet: <b>&#8377;' + money(bal) + '</b> &middot; charged once when the page is created.</div>' : '') +
        (broke ? '<div class="gp-ok warn" id="gp-lowwarn" style="margin-top:10px;border-color:rgba(239,68,68,.5)">Not enough balance. Add &#8377;' + money(price - bal) + ' more (Account &gt; Add Funds) or redeem a gift code, then come back.</div>' : '') + '</div>';
      h += '<div class="gp-card" id="gp-refcard"><div class="gp-h"><span class="gx-step">&#8377;</span>REFERRAL CODE <small>(optional)</small></div><div class="gp-sub">Got a referral code? Enter it to get \u20B9' + (cfg && cfg.referralDiscount ? cfg.referralDiscount : 200) + ' off this purchase. A code can be used only once per purchase and you cannot use your own.</div>' +
        '<div class="gp-row" style="margin-top:8px"><input type="text" id="gp-ref" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="GDX-XXXXXXXX" style="text-transform:uppercase"><button type="button" class="gp-btn sm" id="gp-ref-go">APPLY</button></div><div class="gp-err" data-err="referralCode"></div><div id="gp-ref-res"></div></div>';
      h += '<div class="gp-note">Fill the sections below. A <b>Subscribe</b> event is sent to Meta <b>only</b> when a visitor sends a Telegram <b>Join Request</b> through the unique link made by your page. Tokens are encrypted at rest.</div>';
    } else {
      h += '<div class="gp-card"><div class="gp-h"><span class="gx-step">1</span>DESIGN</div><div class="gx-sel" style="margin-top:8px">' + thumbHtml(tpl) + '<div><label for="gp-tplsel" style="margin-top:0">Landing page design</label><select id="gp-tplsel">' +
        TEMPLATES.map(function (t) { return '<option value="' + esc(t.key) + '"' + (t.key === tpl ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select><div class="gp-sub" id="gp-tpltag" style="margin:8px 0 0">' + esc(ttag) + '</div></div></div><div class="gp-err" data-err="templateKey"></div></div>';
    }

    if (!edit) {
      h += '<div class="gp-card"><div class="gp-h"><span class="gx-step">1</span>META PIXEL &amp; TRACKING</div><div class="gp-sub">From Meta Events Manager &gt; your Pixel &gt; Settings.</div>' +
        '<label for="gp-pixel">Pixel ID</label><input type="text" id="gp-pixel" inputmode="numeric" autocomplete="off" placeholder="e.g. 1234567890123456"><div class="gp-err" data-err="pixelId"></div>' +
        '<label for="gp-capi">CAPI Access Token</label>' + window.GDXUI.secretField('gp-capi', '', 'Paste the Conversions API token') + '<div class="gp-err" data-err="capiToken"></div>' +
        '<label for="gp-test">Test Event Code <small>(optional)</small></label><input type="text" id="gp-test" autocomplete="off" placeholder="e.g. TEST12345"><div class="gp-err" data-err="testEventCode"></div>' +
        '<label>Campaign tracking parameters</label><div class="gp-sub" style="margin:0 0 6px">Add this in your Meta ad &gt; Tracking &gt; URL parameters. Then every join is linked to its campaign, ad set and ad.</div><div class="gp-code" id="gp-params">' + esc(AD_PARAMS) + '</div><button type="button" class="gp-btn sm ghost" id="gp-copyparams" style="margin-top:8px">COPY PARAMETERS</button></div>';

      h += '<div class="gp-card"><div class="gp-h"><span class="gx-step">2</span>TELEGRAM BOT &amp; CHANNEL</div><div class="gp-sub">Use <b>your own</b> bot (create it in @BotFather). One bot can serve several of your pages for the <b>same</b> channel. Add the bot to your channel as an admin with the <b>Invite users via link</b> permission.</div>' +
        '<label for="gp-bot">Bot Token</label>' + window.GDXUI.secretField('gp-bot', '', '123456789:ABC...') + '<div class="gp-err" data-err="botToken"></div>' +
        '<label for="gp-channel">Channel ID</label><div class="gp-row"><input type="text" id="gp-channel" inputmode="numeric" autocomplete="off" placeholder="-1001234567890"><button type="button" class="gp-btn sm" id="gp-verify">VERIFY</button></div><div class="gp-err" data-err="channelId"></div><div id="gp-vres"></div>' +
        '<div class="gp-ok warn" style="margin-top:10px">Heads up: connecting replaces any webhook this bot already has.</div></div>';
    } else {
      var U = window.GDXUI;
      h += '<div class="gp-card"><div class="gp-h"><span class="gx-step">2</span>TELEGRAM BOT &amp; CHANNEL</div><div class="gp-sub">Currently connected: bot <b>@' + esc(cred.botUsername || p.botUsername) + '</b> &middot; channel <b>' + esc(cred.channelTitle || p.channelTitle) + '</b>. You can change the bot or channel here: the new values are verified with Telegram first and the webhook is moved automatically.</div>' +
        (cred.botTokenUnreadable ? '<div class="gp-ok bad">The saved bot token could not be read. Paste your bot token again to reconnect this page.</div>' : '') +
        '<label for="gp-bot">Bot Token</label>' + U.secretField('gp-bot', cred.botToken, '123456789:ABC...') + '<div class="gp-err" data-err="botToken"></div>' +
        '<label for="gp-channel">Channel ID</label><div class="gp-row"><input type="text" id="gp-channel" inputmode="numeric" autocomplete="off" value="' + esc(cred.channelId) + '" placeholder="-1001234567890"><button type="button" class="gp-btn sm" id="gp-verify">VERIFY</button></div><div class="gp-err" data-err="channelId"></div><div id="gp-vres"></div>' +
        '<div class="gp-ok warn" style="margin-top:10px">Changing the bot connects the new bot to this page and disconnects the old one. One bot can serve several pages only when they use the same channel.</div></div>';
      h += '<div class="gp-card"><div class="gp-h"><span class="gx-step">3</span>META PIXEL &amp; CONVERSIONS API</div>' +
        '<label for="gp-pixel">Pixel ID</label><input type="text" id="gp-pixel" inputmode="numeric" autocomplete="off" value="' + esc(cred.pixelId) + '"><div class="gp-err" data-err="pixelId"></div>' +
        '<label for="gp-capi">CAPI Access Token</label>' + (cred.capiTokenUnreadable ? '<div class="gp-ok bad">The saved token could not be read. Paste a new one.</div>' : '') + U.secretField('gp-capi', cred.capiToken, 'Conversions API token') + '<div class="gp-err" data-err="capiToken"></div>' +
        '<label for="gp-test">Test Event Code <small>(optional)</small></label><input type="text" id="gp-test" autocomplete="off" value="' + esc(cred.testEventCode) + '" placeholder="e.g. TEST12345"><div class="gp-err" data-err="testEventCode"></div>' +
        '<label>Campaign tracking parameters</label><div class="gp-code" id="gp-params">' + esc(AD_PARAMS) + '</div><button type="button" class="gp-btn sm ghost" id="gp-copyparams" style="margin-top:8px">COPY PARAMETERS</button></div>';
    }

    h += '<div class="gp-card"><div class="gp-h">' + (edit ? '<span class="gx-step">4</span>PAGE DETAILS' : '<span class="gx-step">3</span>PAGE DETAILS') + '</div>' +
      '<label for="gp-pagename">Landing page name <small>(only you see it; optional)</small></label><input type="text" id="gp-pagename" maxlength="60" autocomplete="off" value="' + esc(edit ? p.pageName : '') + '" placeholder="e.g. Summer campaign"><div class="gp-err" data-err="pageName"></div>' +
      '<label for="gp-name">Channel name <small>(shown on the page)</small></label><input type="text" id="gp-name" maxlength="60" autocomplete="off" value="' + esc(edit ? p.channelName : '') + '" placeholder="e.g. My Community"><div class="gp-err" data-err="channelName"></div>' +
      '<label for="gp-channelurl">Channel URL <small>(optional, e.g. https://t.me/yourchannel)</small></label><input type="url" id="gp-channelurl" maxlength="200" autocomplete="off" value="' + esc(edit ? (p.channelUrl || '') : '') + '" placeholder="https://t.me/yourchannel"><div class="gp-err" data-err="channelUrl"></div>' +
      '<label>Channel logo <small>(PNG, JPG or WebP, max 1 MB)</small></label>' +
      '<div class="gp-row" style="align-items:center"><div id="gp-logo-prev">' + avatar(edit ? p : null, 64) + '</div><div style="flex:1;display:flex;flex-direction:column;gap:8px">' +
      '<button type="button" class="gp-btn sm ghost" id="gp-logo-btn">UPLOAD LOGO</button>' +
      ((edit && p.imageUrl) ? '<button type="button" class="gp-btn sm ghost" id="gp-logo-rm">REMOVE LOGO</button>' : '') + '</div></div>' +
      '<input type="file" id="gp-logo" accept="image/png,image/jpeg,image/webp" hidden><div class="gp-err" data-err="logo"></div>' +
      '<div class="gp-sub" id="gp-logo-note" style="margin:6px 0 0">' + (edit && p.imageUrl && !p.hasUploadedLogo ? 'This page uses an image link from before. Uploading a logo replaces it.' : 'The logo appears in your selected design.') + '</div></div>';

    if (cfg && cfg.turnstileAvailable) h += '<div class="gp-card"><div class="gp-h">PROTECTION</div><label class="gp-check"><input type="checkbox" id="gp-ts"' + (edit && p.turnstileEnabled ? ' checked' : '') + '><span>Show a Cloudflare Turnstile check on the Join button.</span></label></div>';

    if (!edit) {
      var mFee = money0((cfg && cfg.maintenanceFee) || 1000), mDays = (cfg && cfg.maintenanceDays) || 30;
      h += '<div class="gp-card"><div class="gp-h">MONTHLY MAINTENANCE AUTO-RENEWAL</div><div class="gp-sub">Monthly Maintenance: <b>\u20B9' + mFee + ' / ' + mDays + ' Days</b><br>Automatically renew your landing page every ' + mDays + ' days using your available wallet balance. The first ' + mDays + ' days are included with creation.</div>' +
        '<label class="gp-check"><input type="radio" name="gp-autorenew" value="1"><span>Enable Auto-Renewal</span></label>' +
        '<label class="gp-check"><input type="radio" name="gp-autorenew" value="0"><span>Disable Auto-Renewal</span></label><div class="gp-err" data-err="autoRenew"></div></div>';
    }
    h += '<div class="gp-err" id="gp-top-err" style="margin:0 0 10px;font-size:13.5px"></div>';
    h += '<button type="button" class="gp-btn gold wide" id="gp-submit">' + (edit ? 'SAVE CHANGES' : (broke ? 'NOT ENOUGH BALANCE' : 'CREATE LANDING PAGE - \u20B9' + price.toLocaleString('en-IN'))) + '</button>';
    if (broke) h = h.replace('id="gp-submit"', 'id="gp-submit" disabled style="opacity:.55"');
    body.innerHTML = h;

    body.querySelectorAll('[data-tpl]').forEach(function (b) {
      b.addEventListener('click', function () {
        body.querySelectorAll('[data-tpl]').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on'); lastKey = b.getAttribute('data-tpl');
      });
    });
    $('gp-logo-btn').addEventListener('click', function () { $('gp-logo').click(); });
    $('gp-logo').addEventListener('change', function () { pickLogo(this, edit ? p : null); });
    if ($('gp-logo-rm')) $('gp-logo-rm').addEventListener('click', function () {
      pendingLogo = null; removeLogo = true; $('gp-logo').value = '';
      $('gp-logo-prev').innerHTML = avatar({ channelName: val('gp-name') || p.channelName }, 64);
      $('gp-logo-note').textContent = 'The logo will be removed when you save.'; setErr('logo', '');
    });
    if (!edit) {
      var refApplied = '';
      var applyBtn = $('gp-ref-go'), refIn = $('gp-ref');
      var showPrice = function (final, discount) {
        var pb = body.querySelector('.gx-price b'); if (pb) pb.innerHTML = '&#8377;' + final.toLocaleString('en-IN') + (discount ? ' <s style="font-weight:400;font-size:12px;color:#7f8cab">&#8377;' + (final + discount).toLocaleString('en-IN') + '</s>' : '');
      };
      // the wallet check follows the price that will really be charged (discounted when a code is applied)
      var syncBuy = function (final) {
        var sb = $('gp-submit'); if (!sb || bal === null) return;
        var low = bal < final; sb.disabled = low; sb.style.opacity = low ? '.55' : '';
        var lw = $('gp-lowwarn'); if (lw) { lw.hidden = !low; if (low) lw.innerHTML = 'Not enough balance. Add &#8377;' + (final - bal).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' more (Account &gt; Add Funds) or redeem a gift code, then come back.'; }
        sb.textContent = low ? 'NOT ENOUGH BALANCE' : 'CREATE LANDING PAGE - \u20B9' + final.toLocaleString('en-IN');
      };
      var clearRef = function () { refApplied = ''; $('gp-ref-res').innerHTML = ''; showPrice(price, 0); syncBuy(price); };
      refIn.addEventListener('input', function () { if (refApplied) clearRef(); });
      applyBtn.addEventListener('click', function () {
        var v = refIn.value.trim(); clearErrors();
        if (!v) { setErr('referralCode', 'Enter a referral code.'); return; }
        applyBtn.disabled = true; applyBtn.innerHTML = '<span class="gp-spin"></span>';
        api('/api/earn/validate-code', { method: 'POST', body: { code: v } }).then(function (r) {
          refApplied = v; refIn.value = r.code; showPrice(r.finalPrice, r.discount); syncBuy(r.finalPrice);
          $('gp-ref-res').innerHTML = '<div class="gp-ok good" style="margin-top:8px">&#10003; Code applied. You save \u20B9' + r.discount + '. You pay \u20B9' + r.finalPrice.toLocaleString('en-IN') + '.</div>';
        }).catch(function (e) { clearRef(); setErr('referralCode', errText(e)); })
          .then(function () { applyBtn.disabled = false; applyBtn.textContent = 'APPLY'; });
      });
      body.__ref = function () { return refApplied; };
    }
    $('gp-verify').addEventListener('click', doVerify); $('gp-copyparams').addEventListener('click', function () { copy(AD_PARAMS); });
    window.GDXUI.bindEyes(body);
    watchThumbs(body);
    if (!edit) {
      $('gp-chg').addEventListener('click', function () { stack.pop(); push('designs', { current: tpl }); });
      $('gp-pvw').addEventListener('click', function () { push('preview', { key: tpl }); });
    } else {
      $('gp-tplsel').addEventListener('change', function () {
        lastKey = this.value; var t = null; TEMPLATES.forEach(function (x) { if (x.key === lastKey) t = x; });
        $('gp-tpltag').textContent = t ? t.tagline : '';
        var bx = body.querySelector('.gx-thumb'); bx.setAttribute('data-k', lastKey); bx.removeAttribute('data-m'); mountThumb(bx);
      });
    }
    $('gp-submit').addEventListener('click', function () { submitForm(edit, p); });
  }

  // Checks the chosen file (type + size) and shows it before anything is saved.
  function pickLogo(input, p) {
    setErr('logo', '');
    var f = input.files && input.files[0];
    if (!f) return;
    if (LOGO_TYPES.indexOf(f.type) < 0) { input.value = ''; pendingLogo = null; setErr('logo', 'Only PNG, JPG or WebP images are allowed.'); return; }
    if (f.size > LOGO_MAX) { input.value = ''; pendingLogo = null; setErr('logo', 'This image is ' + (f.size / 1048576).toFixed(1) + ' MB. The maximum is 1 MB.'); return; }
    if (f.size < 100) { input.value = ''; pendingLogo = null; setErr('logo', 'This file looks empty.'); return; }
    pendingLogo = f; removeLogo = false;
    if (logoObjUrl) { try { URL.revokeObjectURL(logoObjUrl); } catch (e) { /* ignore */ } }
    logoObjUrl = URL.createObjectURL(f);
    $('gp-logo-prev').innerHTML = '<img src="' + logoObjUrl + '" alt="" style="width:64px;height:64px;border-radius:50%;object-fit:cover">';
    $('gp-logo-note').textContent = 'Preview only: ' + f.name.slice(0, 40) + ' (' + Math.max(1, Math.round(f.size / 1024)) + ' KB). It is saved when you press the button below.';
  }

  function uploadLogo(id, file) {
    return fetch('/api/projects/' + id + '/logo', { method: 'POST', headers: { 'X-Telegram-Init-Data': tg ? tg.initData : '', 'Content-Type': file.type }, body: file })
      .then(function (res) {
        return res.json().then(function (d) {
          if (!res.ok || d.ok === false) { var e = new Error(d.error || 'Logo upload failed'); e.field = 'logo'; throw e; }
          return d;
        }, function () { throw new Error('Logo upload failed'); });
      });
  }

  function val(id) { var n = $(id); return n ? n.value.trim() : ''; }
  function setErr(field, msg) {
    var n = body.querySelector('[data-err="' + field + '"]');
    var input = $(FIELD_IDS[field] || '');
    if (n) n.textContent = msg || '';
    if (input && input.classList) input.classList.toggle('bad', !!msg);
    if (!n && $('gp-top-err')) $('gp-top-err').textContent = msg || '';
  }
  function clearErrors() {
    body.querySelectorAll('[data-err]').forEach(function (n) { n.textContent = ''; });
    body.querySelectorAll('.bad').forEach(function (n) { n.classList.remove('bad'); });
    $('gp-top-err').textContent = '';
  }

  function doVerify() {
    clearErrors();
    var btn = $('gp-verify'), res = $('gp-vres');
    var bot = val('gp-bot'), ch = val('gp-channel');
    if (!/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(bot)) { setErr('botToken', 'Enter the full bot token first (123456789:ABC...).'); return; }
    if (!/^-100\d{6,14}$/.test(ch)) { setErr('channelId', 'Channel ID must start with -100 followed by digits.'); return; }
    btn.disabled = true; btn.innerHTML = '<span class="gp-spin"></span>';
    api('/api/projects/verify-channel', { method: 'POST', body: { botToken: bot, channelId: ch } }).then(function (d) {
      verified = d;
      var nm = $('gp-name'); if (nm && !nm.value.trim() && d.channelTitle) nm.value = d.channelTitle.slice(0, 60);
      res.innerHTML = '<div class="gp-ok ' + (d.ready ? 'good' : 'warn') + '">Bot <b>@' + esc(d.botUsername) + '</b> &middot; Channel <b>' + esc(d.channelTitle) + '</b><br>' +
        (d.isAdmin ? '&#10003; Bot is admin' : '&#10007; Bot is NOT admin') + ' &middot; ' + (d.canInvite ? '&#10003; Can invite users' : '&#10007; Missing "Invite users via link" permission') + '</div>';
    }).catch(function (e) {
      verified = null; res.innerHTML = '';
      setErr(e.field === 'botToken' ? 'botToken' : 'channelId', errText(e));
    }).then(function () { btn.disabled = false; btn.textContent = 'VERIFY'; });
  }

  function collect(edit) {
    var tplOn = body.querySelector('.gp-tpl.on');
    var o = {
      templateKey: tplOn ? tplOn.getAttribute('data-tpl') : lastKey,
      pageName: val('gp-pagename'), channelName: val('gp-name'), channelUrl: val('gp-channelurl'),
      testEventCode: val('gp-test'), turnstileEnabled: !!($('gp-ts') && $('gp-ts').checked), pixelId: val('gp-pixel')
    };
    if (!edit && body.__ref && body.__ref()) o.referralCode = body.__ref();
    if (edit) {
      var cr = (stack[stack.length - 1].args || {}).cred || {};
      var sel = $('gp-tplsel'); if (sel) o.templateKey = sel.value;
      // only what really changed is sent: an unchanged CAPI token must not trigger a Meta re-check, an unchanged bot must not touch Telegram
      var tk = val('gp-capi'); if (tk && tk !== cr.capiToken) o.capiToken = tk;
      var bt = val('gp-bot'); if (bt && bt !== cr.botToken) o.botToken = bt;
      var ci = val('gp-channel'); if (ci && ci !== cr.channelId) o.channelId = ci;
    }
    else {
      o.capiToken = val('gp-capi'); o.botToken = val('gp-bot'); o.channelId = val('gp-channel');
      var ar = body.querySelector('input[name="gp-autorenew"]:checked'); if (ar) o.autoRenew = ar.value === '1';
      o.requestId = (stack[stack.length - 1].args || {}).requestId;
    }
    return o;
  }

  function clientValidate(o, edit) {
    var errs = [];
    if (!edit && o.autoRenew === undefined) errs.push(['autoRenew', 'Choose Enable or Disable Auto-Renewal.']);
    if (!/^\d{8,20}$/.test(o.pixelId)) errs.push(['pixelId', 'Pixel ID must be 8 to 20 digits.']);
    if (!edit) {
      if (!/^[A-Za-z0-9_-]{20,600}$/.test(o.capiToken)) errs.push(['capiToken', 'Paste the full CAPI access token.']);
      if (!/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(o.botToken)) errs.push(['botToken', 'The bot token looks wrong (123456789:ABC...).']);
      if (!/^-100\d{6,14}$/.test(o.channelId)) errs.push(['channelId', 'Channel ID must start with -100 followed by digits.']);
    } else {
      if (o.capiToken && !/^[A-Za-z0-9_-]{20,600}$/.test(o.capiToken)) errs.push(['capiToken', 'The new token looks incomplete.']);
      if (o.botToken && !/^\d{6,12}:[A-Za-z0-9_-]{30,50}$/.test(o.botToken)) errs.push(['botToken', 'The bot token looks wrong (123456789:ABC...).']);
      if (o.channelId && !/^-100\d{6,14}$/.test(o.channelId)) errs.push(['channelId', 'Channel ID must start with -100 followed by digits.']);
    }
    if (o.testEventCode && !/^[A-Za-z0-9_-]{3,40}$/.test(o.testEventCode)) errs.push(['testEventCode', 'Test Event Code looks wrong (example: TEST12345).']);
    if (o.pageName.length > 60) errs.push(['pageName', 'Landing page name can be up to 60 characters.']);
    if (o.channelName.length < 2 || o.channelName.length > 60) errs.push(['channelName', 'Name must be 2 to 60 characters.']);
    if (o.channelUrl && !/^(https?:\/\/)?(t|telegram)\.me\/[A-Za-z0-9_+\/-]{3,100}$/i.test(o.channelUrl) && !/^@[A-Za-z0-9_]{4,32}$/.test(o.channelUrl)) errs.push(['channelUrl', 'Channel URL must look like https://t.me/yourchannel']);
    return errs;
  }

  function goDetail(id, create) {
    if (create) stack = [{ screen: 'list', args: {} }, { screen: 'pages', args: {} }, { screen: 'detail', args: { id: id } }];
    else { stack.pop(); stack.push({ screen: 'detail', args: { id: id } }); }
    render();
  }

  function submitForm(edit, p) {
    clearErrors();
    var o = collect(edit);
    var errs = clientValidate(o, edit);
    if (errs.length) {
      errs.forEach(function (e) { setErr(e[0], e[1]); });
      var first = body.querySelector('.bad') || body.querySelector('[data-err="' + errs[0][0] + '"]'); if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }
    var btn = $('gp-submit'), label = btn.textContent;
    btn.disabled = true;
    btn.innerHTML = '<span class="gp-spin"></span> ' + (edit ? 'SAVING...' : 'CHECKING BOT, CHANNEL &amp; PIXEL...');
    var logoFile = pendingLogo, dropLogo = removeLogo, warn = '';
    var req = edit ? api('/api/projects/' + p.id, { method: 'PATCH', body: o }) : api('/api/projects', { method: 'POST', body: o });
    req.then(function (d) {
      warn = d.warning || '';
      var id = d.project.id;
      var step = Promise.resolve();
      if (logoFile) step = uploadLogo(id, logoFile).catch(function (e) { warn = 'Saved, but the logo was not uploaded: ' + errText(e) + ' Open EDIT to try again.'; });
      else if (edit && dropLogo) step = api('/api/projects/' + id + '/logo', { method: 'DELETE' }).catch(function () { warn = 'Saved, but the logo could not be removed.'; });
      return step.then(function () { return id; });
    }).then(function (id) {
      if (!edit) { try { window.dispatchEvent(new CustomEvent('gdx-wallet-changed')); } catch (e2) { /* ignore */ } }
      toast(edit ? (o.botToken || o.channelId ? 'Saved. Bot / channel verified and connected.' : 'Changes saved. The public page is updated.') : 'Your landing page is ready!', 'ok');
      if (warn) setTimeout(function () { toast(warn, 'err'); }, 1200);
      goDetail(id, !edit);
    }).catch(function (e) {
      btn.disabled = false; btn.textContent = label;
      if (e.field && body.querySelector('[data-err="' + e.field + '"]')) {
        setErr(e.field, errText(e));
        var n = $(FIELD_IDS[e.field] || ''); if (n && n.scrollIntoView) n.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else { $('gp-top-err').textContent = errText(e); }
    });
  }

  // ---------- tracking helpers ----------
  function shareLink(url, text) {
    if (tg && tg.openTelegramLink) { tg.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent(url) + '&text=' + encodeURIComponent(text || '')); return; }
    if (navigator.share) { navigator.share({ url: url, text: text || '' }).catch(function () {}); return; }
    copy(url);
  }
  function canShare() { return !!((tg && tg.openTelegramLink) || navigator.share); }
  function num(n) { return (n === null || n === undefined) ? 'Unavailable' : Number(n).toLocaleString('en-IN'); }
  function rate(r) { return (r === null || r === undefined) ? '&mdash;' : r + '%'; }
  var DIMS = [['campaign', 'Campaign'], ['adset', 'Ad set'], ['ad', 'Ad'], ['utm_source', 'UTM source'], ['utm_medium', 'UTM medium'], ['utm_campaign', 'UTM campaign'], ['utm_content', 'UTM content'], ['source_type', 'Source']];
  var ACT = { page_view: 'Page opened', join_click: 'JOIN NOW clicked', join_request: 'Telegram Join Request received', created: 'Landing page created', updated: 'Landing page updated',
    capi_sent: 'Meta Subscribe sent', capi_failed: 'Meta Subscribe failed', capi_retry: 'Meta Subscribe will retry', capi_skipped: 'Join Request saved (not from a Meta ad, not sent to Meta)', order_created: 'Order created' };
  var SRC = { meta_ad: 'Meta ad', utm_campaign: 'Campaign link', organic: 'Organic', referral: 'Referral', direct: 'Direct' };
  var CAPI_TXT = { sent: 'Meta: sent', pending_retry: 'Meta: will retry', failed: 'Meta: failed', pending: 'Meta: sending' };

  function breakdownTable(a, dim) {
    var rows = (a.breakdowns[dim] || []);
    if (!rows.length) return '<div class="gp-sub" style="margin:0">No traffic yet.</div>';
    return '<table class="gp-tbl"><tr><th>' + esc(dim.replace('_', ' ').toUpperCase()) + '</th><th>VISITS</th><th>CLICKS</th><th>JOIN REQ.</th><th>CONV.</th></tr>' + rows.map(function (r) {
      var label = r.unattributed ? 'Unattributed / unknown' : (dim === 'source_type' ? esc(SRC[r.key] || r.key) : esc(r.name || r.key) + (r.name && r.key !== r.name ? '<br><small style="color:#7f8cab">' + esc(r.key) + '</small>' : ''));
      return '<tr><td>' + label + '</td><td>' + r.visits + '</td><td>' + r.clicks + '</td><td>' + r.joinRequests + '</td><td>' + rate(r.conversionRate) + '</td></tr>';
    }).join('') + '</table>';
  }

  function analyticsHtml(a) {
    var t = a.totals, d = a.today, r = a.rates;
    function tile(label, v, sub) { return '<div class="gp-tile"><small>' + label + '</small><b>' + v + '</b>' + (sub ? '<div class="gp-tsub">' + sub + '</div>' : '') + '</div>'; }
    function rateRow(label, v, hint) {
      return '<div class="gp-rate"><div style="display:flex;justify-content:space-between"><span>' + label + '</span><b>' + rate(v) + '</b></div><div class="gp-prog"><i style="width:' + (v === null || v === undefined ? 0 : Math.min(100, v)) + '%"></i></div><div class="gp-tsub">' + hint + '</div></div>';
    }
    var h = '<div class="gp-hero"><small>JOIN REQUESTS &middot; ALL TIME</small><div class="gp-big">' + num(t.joinRequests) + '</div>' +
      '<div class="gp-sub" style="margin:2px 0 0">' + num(d.joinRequests) + ' today &middot; only actual Telegram Join Requests are counted (a click or a Telegram redirect is not a Join Request)</div></div>';

    h += '<div class="gp-grid" style="margin-bottom:12px">' +
      tile('TOTAL VISITORS', num(t.uniqueVisitors), num(t.pageViews) + ' page views') +
      tile('TODAY&#39;S VISITORS', num(d.uniqueVisitors)) +
      tile('TOTAL CLICKS', num(t.totalClicks), 'tracked JOIN NOW taps') +
      tile('TODAY&#39;S CLICKS', num(d.totalClicks)) +
      tile('JOIN NOW CLICKS', num(t.joinClicks), 'people who clicked') +
      tile('JOIN REQUESTS', num(t.joinRequests), 'actual Telegram requests') + '</div>';
    h += '<div class="gp-tile" style="margin-bottom:12px"><small>CLICKED BUT LEFT</small><b>' + num(t.clickedButLeft) + '</b><div class="gp-tsub">Pressed JOIN NOW, no Join Request within ' + esc(a.leftWindowMinutes) + ' minutes.' +
      (t.clickedPending ? ' ' + num(t.clickedPending) + ' more still inside that window are not counted yet.' : '') + ' A request that arrives later is never counted as left.</div></div>';

    h += '<div class="gp-card"><div class="gp-h">RATES</div>' +
      rateRow('Conversion Rate', r.conversionRate, 'Join Requests &divide; Visitors &times; 100') +
      rateRow('Join Request Rate', r.joinRequestRate, 'Join Requests &divide; JOIN NOW Clicks &times; 100') +
      rateRow('Left Rate', r.leftRate, 'Clicked but Left &divide; Eligible JOIN NOW Clicks &times; 100 (eligible: ' + num(t.eligibleClicks) + ')') +
      '<div class="gp-sub" style="margin:10px 0 0">&mdash; means no data yet (the divisor is zero). Day boundary: ' + esc(a.timezone) + '.</div></div>';

    h += '<div class="gp-card"><div class="gp-h">FUNNEL</div>' + a.funnel.map(function (f, i) {
      return '<div class="gp-code" style="margin-top:' + (i ? 6 : 0) + 'px"><b>' + esc(f.label) + ':</b> ' + (f.value === null ? 'Unavailable' : num(f.value)) + (f.note && f.value === null ? '<br><small style="color:#7f8cab">' + esc(f.note) + '</small>' : '') + '</div>';
    }).join('') + '<div class="gp-sub" style="margin:10px 0 0">Meta (CAPI) delivery of Join Requests: sent <b>' + a.capi.sent + '</b> &middot; will retry <b>' + (a.capi.pendingRetry + a.capi.pending) + '</b> &middot; failed <b>' + a.capi.failed + '</b> &middot; not from a Meta ad (not sent) <b>' + (a.capi.skipped || 0) + '</b>' +
      (a.otherJoinRequests ? '<br>Join requests not made through your page (never sent to Meta): <b>' + a.otherJoinRequests + '</b>' : '') + '</div></div>';

    h += '<div class="gp-card"><div class="gp-h">CAMPAIGN VISITORS</div><div class="gp-chips" id="d-dims" style="margin-bottom:10px">' + DIMS.map(function (x, i) {
      return '<button type="button" class="gp-chip' + (i === 0 ? ' on' : '') + '" data-dim="' + x[0] + '">' + x[1] + '</button>';
    }).join('') + '</div><div id="d-bd">' + breakdownTable(a, 'campaign') + '</div></div>';
    return h;
  }

  // ---------- YOUR SERVICES / YOUR LANDING PAGES / DESIGNS (always loaded from the database) ----------
  function tabs(active) {
    return '<div class="gp-row" style="margin:0 0 14px"><button type="button" class="gp-btn sm ' + (active === 'services' ? 'gold' : 'ghost') + '" data-tab="list" style="flex:1">YOUR SERVICES</button>' +
      '<button type="button" class="gp-btn sm ' + (active === 'orders' ? 'gold' : 'ghost') + '" data-tab="orders" style="flex:1">ORDERS</button></div>';
  }
  function bindTabs() {
    body.querySelectorAll('[data-tab]').forEach(function (b) { b.addEventListener('click', function () { stack = [{ screen: b.getAttribute('data-tab'), args: {} }]; render(); }); });
  }
  function dateOnly(v) { try { return new Date(v).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }); } catch (e) { return ''; } }
  function retryBox(fn, e) {
    body.innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '<br><br><button type="button" class="gp-btn sm ghost" id="gp-retry">TRY AGAIN</button></div>';
    var r = $('gp-retry'); if (r) r.addEventListener('click', fn);
  }

  // Your Services: a short menu. The landing pages themselves live one level deeper.
  // ---------- monthly maintenance ----------
  function money0(v) { return Number(v).toLocaleString('en-IN'); }
  function expired(p) { return !!(p.maintenance && p.maintenance.status === 'expired'); }
  function chip(p) { var s = expired(p) ? 'expired' : p.status; return '<span class="gp-chip2 ' + esc(expired(p) ? 'paused' : p.status) + '">' + esc(s.toUpperCase()) + '</span>'; }
  function maintLines(p) {
    var m = p.maintenance; if (!m) return '';
    return 'Maintenance Status: <b>' + (expired(p) ? 'Expired - payment due' : 'Active') + '</b><br>Expiry Date: <b>' + esc(dateOnly(m.expiresAt)) + ', ' + esc(new Date(m.expiresAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })) + '</b><br>Maintenance Fee: <b>\u20B9' + money0(m.fee) + '</b> / ' + m.periodDays + ' days<br>Auto-Renewal: <b>' + (m.autoRenew ? 'Enabled' : 'Disabled') + '</b>';
  }
  function addFunds() { close(); if (window.GDXAddFunds) window.GDXAddFunds(); }
  function renewPage(p, btn, done) {
    var m = p.maintenance;
    confirmBox('Pay \u20B9' + money0(m.fee) + ' from your wallet to renew "' + p.displayName + '" for ' + m.periodDays + ' days?', function () {
      btn.disabled = true;
      api('/api/projects/' + p.id + '/maintenance/renew', { method: 'POST', body: { expiresAt: m.expiresAt } }).then(function () {
        try { window.dispatchEvent(new CustomEvent('gdx-wallet-changed')); } catch (e) { /* ignore */ }
        toast('Maintenance renewed successfully.', 'ok'); done();
      }).catch(function (e) {
        btn.disabled = false; toast(errText(e), 'err');
        if (/not enough balance/i.test(errText(e))) confirmBox(errText(e) + ' Open Add Funds now?', addFunds);
        else done();
      });
    });
  }
  function loadMaintenance(p) {
    var box = $('d-maint'); if (!box) return;
    api('/api/projects/' + p.id + '/maintenance').then(function (d) {
      p.maintenance = d.maintenance;
      var low = d.balance < d.maintenance.fee;
      box.innerHTML = '<div class="gp-h">MONTHLY MAINTENANCE</div><div class="gp-sub">' + maintLines(p) + '<br>Wallet: <b>\u20B9' + money0(d.balance) + '</b></div>' +
        '<div class="gp-row"><button type="button" class="gp-btn sm gold" id="d-renew" style="flex:1">RENEW MAINTENANCE</button>' +
        '<button type="button" class="gp-btn sm ghost" id="d-auto" style="flex:1">' + (d.maintenance.autoRenew ? 'DISABLE' : 'ENABLE') + ' AUTO-RENEWAL</button></div>' +
        (low ? '<button type="button" class="gp-btn sm ghost" id="d-funds" style="margin-top:8px">ADD FUNDS</button>' : '') +
        (d.history.length ? '<div class="gp-h" style="margin-top:14px">RENEWAL HISTORY</div>' + d.history.map(function (h) {
          return '<div class="gp-code">\u20B9' + money0(h.amount) + ' &middot; ' + esc(h.kind) + ' &middot; ' + esc(dateOnly(h.paidAt)) + ' &middot; active until ' + esc(dateOnly(h.periodEnd)) + '</div>';
        }).join('') : '');
      $('d-renew').addEventListener('click', function () { renewPage(p, this, function () { renderDetail(p.id); }); });
      $('d-auto').addEventListener('click', function () {
        var b = this; b.disabled = true;
        api('/api/projects/' + p.id + '/maintenance/auto-renew', { method: 'POST', body: { enabled: !p.maintenance.autoRenew } })
          .then(function () { toast('Auto-Renewal updated', 'ok'); loadMaintenance(p); })
          .catch(function (e) { b.disabled = false; toast(errText(e), 'err'); });
      });
      if ($('d-funds')) $('d-funds').addEventListener('click', addFunds);
    }).catch(function (e) { box.innerHTML = '<div class="gp-sub" style="margin:0">' + esc(errText(e)) + '</div>'; });
  }

  function renderList() {
    titleEl.textContent = 'YOUR SERVICES';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/services').then(function (d) {
      var n = d.landingPages.length;
      var h = tabs('services') +
        '<button type="button" class="gp-item" id="gp-lp-tile"><span class="gp-ico">&#9636;</span><span style="flex:1"><b>Your Landing Pages</b><span>' + n + ' page' + (n === 1 ? '' : 's') + ' &middot; create, edit and track</span></span><i style="font-style:normal;font-size:22px;color:#7f8cab">&#8250;</i></button>';
      if (d.otherServices.length) {
        h += '<div class="gp-h" style="margin:18px 0 8px">OTHER SERVICES</div>' + d.otherServices.map(function (o) {
          return '<div class="gp-card"><div style="display:flex;justify-content:space-between;gap:10px"><div><b>' + esc(o.name) + '</b><div class="gp-sub" style="margin:2px 0 0">Order ' + esc(o.orderCode) + ' &middot; ' + esc(dateOnly(o.createdAt)) + '</div></div><span class="gp-chip2">' + esc(String(o.status).toUpperCase()) + '</span></div></div>';
        }).join('');
      }
      body.innerHTML = h; bindTabs();
      $('gp-lp-tile').addEventListener('click', function () { push('pages', {}); });
    }).catch(function (e) { retryBox(renderList, e); });
  }

  function bars(series) {
    var max = 1; series.forEach(function (x) { if (x.joins > max) max = x.joins; });
    return '<div class="gp-bars">' + series.map(function (x, i) {
      var hgt = x.joins > 0 ? Math.max(8, Math.round(x.joins / max * 100)) : 4;
      return '<div class="gp-bar" title="' + esc(x.day) + ': ' + x.joins + '"><i style="height:' + hgt + '%' + (i === series.length - 1 ? ';opacity:1' : '') + '"></i><small>' + esc(x.day.slice(8)) + '</small></div>';
    }).join('') + '</div>';
  }

  // Your Landing Pages: totals + searchable list. Each entry: name, channel, design, status, Edit, Analytics.
  // ---------- date-range analytics dashboard (cards + 4 charts), shared by "Your Landing Pages" and a single page ----------
  // Everything shown comes from /api/.../range (real track_events + verified Telegram join_events). Nothing is estimated here.
  function rangeDashboard(host, url, single) {
    var U = window.GDXUI, st = { range: '7d', from: '', to: '' }, seq = 0;
    host.innerHTML = '<div id="rd-bar"></div><div id="rd-cards"></div><div id="rd-charts"></div><div class="gx-note" id="rd-note"></div>';
    var cards = host.querySelector('#rd-cards'), charts = host.querySelector('#rd-charts'), note = host.querySelector('#rd-note');
    U.rangeBar(host.querySelector('#rd-bar'), st, load);
    function load() {
      var my = ++seq;
      cards.innerHTML = U.skeleton(5); charts.innerHTML = '';
      api(url + '?' + U.rangeQuery(st)).then(function (d) { if (my === seq && host.isConnected) draw(d); })
        .catch(function (e) { if (my !== seq) return; cards.innerHTML = '<div class="gp-ok bad">' + esc(errText(e)) + '</div><button type="button" class="gp-btn sm ghost" id="rd-retry" style="margin-top:8px">TRY AGAIN</button>'; var r = host.querySelector('#rd-retry'); if (r) r.addEventListener('click', load); });
    }
    function draw(d) {
      var t = d.totals;
      var first = single ? { icon: 'eye', label: 'Page Views', value: U.n(t.pageViews), color: '#38bdf8', sub: 'Every load of the page' }
        : { icon: 'pages', label: 'Active Pages', value: U.n(d.pages.active) + '<em> / ' + U.n(d.pages.total) + '</em>', color: '#38bdf8', sub: 'Live landing pages' };
      cards.innerHTML = '<div class="gx-cards five">' +
        U.card(first) +
        U.card({ icon: 'users', label: 'Total Visitors', value: U.n(t.visitors), color: '#8b7bff', sub: 'Unique visitors in this period' }) +
        U.card({ icon: 'click', label: 'Total Clicks', value: U.n(t.clicks), color: '#f59e0b', sub: 'JOIN button taps' }) +
        U.card({ icon: 'join', label: 'Real Join Requests', value: U.n(t.joinRequests), color: '#22c55e', sub: 'Verified Telegram requests' }) +
        U.card({ icon: 'left', label: 'Clicked But Left', value: U.n(t.clickedButLeft), color: '#f87171', sub: t.clickedPending ? U.n(t.clickedPending) + ' more still within the ' + d.leftWindowMinutes + '-min window' : 'No join request after ' + d.leftWindowMinutes + ' min', wide: true }) + '</div>';
      var s = d.series;
      var hosts = ['visitors', 'clicks', 'joins', 'left'].map(function (k) { var x = document.createElement('div'); x.setAttribute('data-c', k); return x; });
      charts.innerHTML = ''; hosts.forEach(function (x) { charts.appendChild(x); });
      U.lineChart(hosts[0], { title: 'Visitors over time', series: [{ key: 'visitors', label: 'Visitors', color: '#8b7bff' }], data: s });
      U.lineChart(hosts[1], { title: 'Clicks over time', series: [{ key: 'clicks', label: 'Clicks', color: '#f59e0b' }], data: s });
      U.lineChart(hosts[2], { title: 'Real Join Requests over time', series: [{ key: 'joinRequests', label: 'Join requests', color: '#22c55e' }], data: s });
      U.lineChart(hosts[3], { title: 'Clicked But Left over time', series: [{ key: 'clickedButLeft', label: 'Clicked but left', color: '#f87171' }], data: s });
      note.innerHTML = esc(d.range.from) + ' &rarr; ' + esc(d.range.to) + ' &middot; ' + esc(d.timezone) + '. <b>Real Join Requests</b> are Telegram join requests received by the server through the unique invite links of your page; visits, clicks and link opens are never counted as joins. <b>Clicked But Left</b> = people who tapped JOIN but sent no join request within ' + d.leftWindowMinutes + ' minutes (counted once per person).' +
        (d.sources ? '<br>Join requests: <b>' + U.n(d.sources.metaAttributed) + '</b> from Meta ads (' + U.n(d.sources.metaSent) + ' sent to Meta), <b>' + U.n(d.sources.otherViaPage) + '</b> via your page without ad data, <b>' + U.n(d.sources.unmatched) + '</b> outside your page (not counted above, never sent to Meta).' : '');
    }
    load();
  }

  function renderPages() {
    titleEl.textContent = 'YOUR LANDING PAGES';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/landing-pages').then(function (d) {
      var ov = d.overview, pages = d.pages, h = '';
      h += '<button type="button" class="gp-btn gold wide" id="gp-new" style="margin:0 0 14px">+ NEW LANDING PAGE</button>';
      if (!pages.length) {
        h += '<div class="gp-empty">You have no landing pages yet.<br>Tap NEW LANDING PAGE, choose a design and press BUY NOW.</div>';
        body.innerHTML = h; $('gp-new').addEventListener('click', function () { push('designs', {}); }); return;
      }
      h += '<div id="gp-range"></div>';
      if (ov.best) h += '<div class="gx-panel" style="display:flex;align-items:center;gap:12px"><span style="font-size:22px">&#127942;</span><div style="min-width:0"><small style="font-size:10px;font-weight:800;letter-spacing:.14em;color:#8b95b3">BEST PERFORMER (ALL TIME)</small><b style="font-size:15px;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(ov.best.name) + ' &middot; ' + num(ov.best.joins) + ' join requests</b></div></div>';
      h += '<div class="gp-h" style="margin:14px 0 8px">ALL PAGES</div><input type="text" id="gp-search" placeholder="Search pages..." autocomplete="off" style="margin-bottom:10px"><div id="gp-plist"></div>';
      body.innerHTML = h;
      rangeDashboard($('gp-range'), '/api/landing-pages/range', false);
      $('gp-new').addEventListener('click', function () { push('designs', {}); });
      var max = 1; pages.forEach(function (p) { if (p.stats.joins > max) max = p.stats.joins; });
      function byId(id) { for (var i = 0; i < pages.length; i++) if (pages[i].id === id) return pages[i]; return null; }
      function draw(filter) {
        var f = (filter || '').toLowerCase();
        var rows = pages.filter(function (p) { return !f || (p.displayName + ' ' + p.channelName).toLowerCase().indexOf(f) >= 0; });
        $('gp-plist').innerHTML = rows.length ? rows.map(function (p) {
          return '<div class="gp-card"><div style="display:flex;gap:12px;align-items:center">' + avatar(p, 46) +
            '<div style="min-width:0;flex:1"><b style="display:block;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + esc(p.displayName) + '</b>' +
            '<div class="gp-sub" style="margin:2px 0 0">Channel: ' + esc(p.channelName) + '<br>Design: ' + esc(tplName(p.templateKey)) + '</div></div>' +
            chip(p) + '</div>' +
            '<div class="gp-sub" style="margin:8px 0 0">' + maintLines(p) + '</div>' +
            '<button type="button" class="gp-btn sm gold" data-renew="' + esc(p.id) + '" style="width:100%;margin-top:8px">RENEW MAINTENANCE</button>' +
            '<div class="gp-prog"><i style="width:' + Math.round(p.stats.joins / max * 100) + '%"></i></div>' +
            '<div class="gp-sub" style="margin:4px 0 0">' + num(p.stats.joins) + ' join requests &middot; ' + num(p.stats.clicks) + ' clicks &middot; ' + num(p.stats.visitors) + ' visitors</div>' +
            '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm" data-edit="' + esc(p.id) + '" style="flex:1">EDIT</button>' +
            '<button type="button" class="gp-btn sm green" data-open="' + esc(p.id) + '" style="flex:1">ANALYTICS</button></div>' +
            '<div class="gp-row" style="margin-top:8px"><button type="button" class="gp-btn sm ghost" data-lcopy="' + esc(p.id) + '" style="flex:1">COPY LINK</button>' +
            '<button type="button" class="gp-btn sm ghost" data-lprev="' + esc(p.id) + '" style="flex:1">PREVIEW</button></div></div>';
        }).join('') : '<div class="gp-empty">No page matches your search.</div>';
        body.querySelectorAll('[data-renew]').forEach(function (b) { b.addEventListener('click', function () { var p = byId(b.getAttribute('data-renew')); if (p) renewPage(p, b, renderPages); }); });
        body.querySelectorAll('[data-open]').forEach(function (b) { b.addEventListener('click', function () { push('detail', { id: b.getAttribute('data-open') }); }); });
        body.querySelectorAll('[data-edit]').forEach(function (b) { b.addEventListener('click', function () { var p = byId(b.getAttribute('data-edit')); if (p) push('form', { project: p }); }); });
        body.querySelectorAll('[data-lcopy]').forEach(function (b) { b.addEventListener('click', function () { var p = byId(b.getAttribute('data-lcopy')); if (p) copy(p.link); }); });
        body.querySelectorAll('[data-lprev]').forEach(function (b) { b.addEventListener('click', function () { var p = byId(b.getAttribute('data-lprev')); if (p) openLink(p.previewUrl); }); });
      }
      draw('');
      $('gp-search').addEventListener('input', function () { draw(this.value); });
    }).catch(function (e) { retryBox(renderPages, e); });
  }

  // ---- design thumbnails are real, scaled previews of the SAME renderer the published page uses (/preview/landing/:key).
  // Each preview is a full web page, so they are mounted only while near the screen and removed again when far away:
  // 30+ live iframes at once was the main reason this screen froze on average phones.
  var thumbObs = null;
  function thumbHtml(key) { return '<div class="gx-thumb" data-k="' + esc(key) + '"></div>'; }
  function mountThumb(box) {
    if (box.getAttribute('data-m')) return;
    box.setAttribute('data-m', '1');
    box.innerHTML = '<iframe src="/preview/landing/' + esc(box.getAttribute('data-k')) + '" sandbox="" tabindex="-1" title="Design preview"></iframe>';
  }
  function unmountThumb(box) { if (box.getAttribute('data-m')) { box.removeAttribute('data-m'); box.innerHTML = ''; } }
  function watchThumbs(root) {
    if (thumbObs) { thumbObs.disconnect(); thumbObs = null; }
    var boxes = root.querySelectorAll('.gx-thumb[data-k]');
    if (!('IntersectionObserver' in window)) { for (var i = 0; i < Math.min(boxes.length, 4); i++) mountThumb(boxes[i]); return; }
    thumbObs = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) mountThumb(e.target); else unmountThumb(e.target); }); }, { root: body, rootMargin: '300px 0px' });
    boxes.forEach(function (bx) { thumbObs.observe(bx); });
  }

  // Selecting a design never buys anything. CONTINUE goes to the create form with ONLY that design.
  function buyDesign(key) {
    lastKey = key;
    api('/api/landing/select', { method: 'POST', body: { template: key } }).catch(function () { /* the selection is also sent with the form */ });
    push('form', { templateKey: key });
  }
  function renderDesigns(args) {
    titleEl.textContent = 'CHOOSE A DESIGN';
    // starts with NOTHING selected (the user must choose); coming back via CHANGE DESIGN keeps the design that was picked
    var cur0 = args && args.current, chosen = cur0 && TEMPLATES.some(function (t) { return t.key === cur0; }) ? cur0 : '';
    var h = '<div class="gp-note">Tap a design to select it. The page you publish looks exactly like its preview.</div><div class="gx-dgrid" id="gx-dg">' +
      TEMPLATES.map(function (t) {
        return '<div class="gx-dcard' + (t.key === chosen ? ' on' : '') + '" role="button" tabindex="0" data-pick="' + esc(t.key) + '" aria-pressed="' + (t.key === chosen) + '">' + thumbHtml(t.key) +
          '<b>' + esc(t.name) + '</b><span>' + esc(t.tagline) + '</span><button type="button" class="gx-pv" data-prev="' + esc(t.key) + '">PREVIEW</button></div>';
      }).join('') + '</div>' +
      '<div class="gx-bar"><div><span id="gx-bsub">' + (chosen ? 'Selected design' : 'No design selected yet') + '</span><b id="gx-bname">' + esc(chosen ? tplName(chosen) : 'Tap a design above') + '</b></div><button type="button" class="gp-btn gold" id="gx-cont"' + (chosen ? '' : ' disabled') + '>CONTINUE</button></div>';
    body.innerHTML = h;
    watchThumbs(body);
    function pick(k) {
      chosen = k;
      body.querySelectorAll('.gx-dcard').forEach(function (c) { var on = c.getAttribute('data-pick') === k; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
      $('gx-bname').textContent = tplName(k); $('gx-bsub').textContent = 'Selected design'; $('gx-cont').disabled = false;
    }
    body.querySelectorAll('[data-pick]').forEach(function (c) {
      c.addEventListener('click', function () { pick(c.getAttribute('data-pick')); });
      c.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(c.getAttribute('data-pick')); } });
    });
    body.querySelectorAll('[data-prev]').forEach(function (b) { b.addEventListener('click', function (e) { e.stopPropagation(); push('preview', { key: b.getAttribute('data-prev') }); }); });
    $('gx-cont').addEventListener('click', function () { if (chosen) buyDesign(chosen); });
  }
  function renderPreview(key) {
    titleEl.textContent = tplName(key).toUpperCase() + ' PREVIEW';
    body.innerHTML = '<div class="gp-pv"><iframe src="/preview/landing/' + esc(key) + '" sandbox="" title="' + esc(tplName(key)) + '"></iframe></div>' +
      '<div class="gp-row" style="margin-top:12px"><button type="button" class="gp-btn ghost" id="pv-back" style="flex:1">&#8249; BACK</button><button type="button" class="gp-btn gold" id="pv-buy" style="flex:1">BUY NOW</button></div>';
    $('pv-back').addEventListener('click', back);
    $('pv-buy').addEventListener('click', function () { buyDesign(key); });
  }

  function renderOrders() {
    titleEl.textContent = 'ORDERS';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/my-orders').then(function (d) {
      var h = tabs('orders');
      if (!d.orders.length) h += '<div class="gp-empty">No orders yet.</div>';
      h += d.orders.map(function (o) {
        return '<div class="gp-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:10px"><div style="min-width:0"><b>' + esc(o.service) + '</b>' +
          '<div class="gp-sub" style="margin:2px 0 0">Order ' + esc(o.code) + ' &middot; ' + esc(dateOnly(o.createdAt)) + (o.landingPageId ? '<br>Landing page ID ' + esc(o.landingPageId) : '') + '</div></div><span class="gp-chip2">' + esc(String(o.status).toUpperCase()) + '</span></div>' +
          (o.link ? '<div class="gp-url" style="margin-top:10px"><span style="flex:1">' + esc(o.pageUrl) + '</span></div>' : '') +
          '<div class="gp-row" style="margin-top:10px">' + (o.link ? '<button type="button" class="gp-btn sm" data-ocopy="' + esc(o.id) + '" style="flex:1">COPY LINK</button>' : '') + '<button type="button" class="gp-btn sm ghost" data-order="' + esc(o.id) + '" style="flex:1">VIEW DETAILS</button></div></div>';
      }).join('');
      body.innerHTML = h; bindTabs();
      body.querySelectorAll('[data-order]').forEach(function (b) { b.addEventListener('click', function () { push('order', { id: b.getAttribute('data-order') }); }); });
      body.querySelectorAll('[data-ocopy]').forEach(function (b) { b.addEventListener('click', function () { d.orders.forEach(function (o) { if (o.id === b.getAttribute('data-ocopy')) copy(o.link); }); }); });
    }).catch(function (e) { body.innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '</div>'; });
  }

  function renderOrder(id) {
    titleEl.textContent = 'ORDER DETAILS';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/my-orders/' + id).then(function (d) {
      var o = d.order;
      var h = '<div class="gp-card"><div style="display:flex;justify-content:space-between;gap:10px"><div><b style="font-size:16px">' + esc(o.service) + '</b><div class="gp-sub" style="margin:2px 0 0">Order ' + esc(o.code) + '<br>' + esc(fmtDate(o.createdAt)) + '<br>Amount: ' + esc(o.amount.toFixed(2)) + '</div></div><span class="gp-chip2">' + esc(String(o.status).toUpperCase()) + '</span></div></div>';
      if (d.project) {
        var p = d.project;
        h += '<div class="gp-card"><div class="gp-h">LANDING PAGE</div><div class="gp-sub"><b>' + esc(p.channelName) + '</b><br>ID: ' + esc(p.landingPageId) + '</div><div class="gp-url"><span style="flex:1">' + esc(p.link) + '</span></div>' +
          '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm" id="o-copy" style="flex:1">COPY LINK</button><button type="button" class="gp-btn sm green" id="o-prev" style="flex:1">PREVIEW</button><button type="button" class="gp-btn sm ghost" id="o-open" style="flex:1">MANAGE</button></div></div>';
        h += analyticsHtml(d.analytics);
      } else if (o.landingPageId) h += '<div class="gp-card"><div class="gp-sub" style="margin:0">The landing page of this order was deleted. Its analytics are gone with it.</div></div>';
      body.innerHTML = h;
      if (d.project) {
        $('o-copy').addEventListener('click', function () { copy(d.project.link); });
        $('o-prev').addEventListener('click', function () { openLink(d.project.previewUrl); });
        $('o-open').addEventListener('click', function () { push('detail', { id: d.project.id }); });
        bindDims(d.analytics);
      }
    }).catch(function (e) { body.innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '</div>'; });
  }
  function bindDims(a) {
    var dimBox = $('d-dims');
    if (dimBox) dimBox.querySelectorAll('[data-dim]').forEach(function (b) {
      b.addEventListener('click', function () {
        dimBox.querySelectorAll('[data-dim]').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on'); $('d-bd').innerHTML = breakdownTable(a, b.getAttribute('data-dim'));
      });
    });
  }

  // ---------- DETAIL ----------
  var STAT_LABELS = [['page_views', 'Page views'], ['join_clicks', 'Join attempts (all)'], ['link_requests', 'Link requests'], ['links_issued', 'Links issued'],
    ['join_requests', 'Join requests'], ['capi_success', 'CAPI sent'], ['capi_failed', 'CAPI failed'], ['blocked', 'Blocked clicks']];

  function renderDetail(id) {
    titleEl.textContent = 'ANALYTICS';
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    api('/api/projects/' + id).then(function (d) {
      var p = d.project, s = d.stats, t = s.totals;
      titleEl.textContent = String(p.displayName).toUpperCase();
      var h = '<div class="gp-card"><div style="display:flex;justify-content:space-between;align-items:center;gap:12px">' + avatar(p, 48) + '<div style="flex:1;min-width:0"><b style="font-size:16px">' + esc(p.displayName) + '</b><div class="gp-sub" style="margin:2px 0 0">Channel: ' + esc(p.channelName) + '<br>' + esc(tplName(p.templateKey)) + ' &middot; bot @' + esc(p.botUsername) + (p.channelUrl ? '<br>' + esc(p.channelUrl) : '') + '</div></div>' + chip(p) + '</div></div>';
      h += '<div class="gp-card" id="d-maint"><div class="gp-h">MONTHLY MAINTENANCE</div><div class="gp-sub" style="margin:0">' + maintLines(p) + '</div></div>';


      h += '<div class="gp-card"><div class="gp-h">YOUR LINK</div><div class="gp-sub">ID: <b>' + esc(p.landingPageId) + '</b> &middot; Created ' + esc(fmtDate(p.createdAt)) + '<br>One link for everything: paste it in your Meta ad or share it anywhere. Campaign details are filled in by Meta and tracked automatically.</div><div class="gp-url" id="d-track"><span style="flex:1">' + esc(p.link) + '</span></div>' +
        '<div class="gp-row" style="margin-top:10px"><button type="button" class="gp-btn sm" id="d-copy" style="flex:1">COPY LINK</button>' + (canShare() ? '<button type="button" class="gp-btn sm ghost" id="d-share" style="flex:1">SHARE</button>' : '') + '<button type="button" class="gp-btn sm green" id="d-open" style="flex:1">PREVIEW</button></div>' +
        '</div>';


      h += '<div class="gp-h" style="margin:4px 0 8px">PERFORMANCE</div><div id="d-range"></div>';
      if (d.analytics) h += analyticsHtml(d.analytics);
      h += '<div class="gp-card"><div class="gp-h">BOT &amp; CHANNEL CONNECTION</div><div class="gp-sub" style="margin:0 0 8px">Bot <b>@' + esc(p.botUsername) + '</b> &middot; Channel <b>' + esc(p.channelTitle) + '</b> &middot; Webhook: <b>' + (p.webhookConnected ? 'connected' : 'not connected') + '</b></div><div id="d-conn"></div><button type="button" class="gp-btn sm ghost" id="d-check">CHECK CONNECTION</button></div>';

      h += '<div class="gp-card"><div class="gp-h">RECENT META (CAPI) RESULTS</div>';
      if (!s.recentCapi.length) h += '<div class="gp-sub" style="margin:0">Nothing sent yet.</div>';
      else h += s.recentCapi.map(function (c) {
        return '<div class="gp-code">' + (c.ok ? '&#10003;' : '&#10007;') + ' ' + esc(c.kind) + ' &middot; HTTP ' + esc(c.httpStatus) + ' &middot; received ' + esc(c.eventsReceived) + ' &middot; ' + esc(fmtDate(c.createdAt)) + (c.error ? '<br>' + esc(c.error) : '') + (c.fbtraceId ? '<br>trace ' + esc(c.fbtraceId) : '') + '</div>';
      }).join('');
      h += '</div>';


      h += '<div class="gp-row"><button type="button" class="gp-btn ghost" id="d-edit" style="flex:1">EDIT</button><button type="button" class="gp-btn ghost" id="d-pause" style="flex:1">' + (p.status === 'active' ? 'PAUSE' : 'RESUME') + '</button><button type="button" class="gp-btn red" id="d-del" style="flex:1">DELETE</button></div>';
      body.innerHTML = h;

      rangeDashboard($('d-range'), '/api/projects/' + p.id + '/analytics-range', true);
      loadMaintenance(p);
      $('d-check').addEventListener('click', function () { checkConn(p); });
      $('d-copy').addEventListener('click', function () { copy(p.link); });
      if ($('d-share')) $('d-share').addEventListener('click', function () { shareLink(p.link, p.channelName); });
      $('d-open').addEventListener('click', function () { openLink(p.previewUrl); });
      var dimBox = $('d-dims');
      if (dimBox) dimBox.querySelectorAll('[data-dim]').forEach(function (b) {
        b.addEventListener('click', function () {
          dimBox.querySelectorAll('[data-dim]').forEach(function (x) { x.classList.remove('on'); });
          b.classList.add('on'); $('d-bd').innerHTML = breakdownTable(d.analytics, b.getAttribute('data-dim'));
        });
      });
      $('d-edit').addEventListener('click', function () { push('form', { project: p }); });
      $('d-pause').addEventListener('click', function () {
        api('/api/projects/' + p.id, { method: 'PATCH', body: { status: p.status === 'active' ? 'paused' : 'active' } }).then(function () { toast('Updated', 'ok'); renderDetail(p.id); }).catch(function (e) { toast(errText(e), 'err'); });
      });
      $('d-del').addEventListener('click', function () {
        confirmBox('Delete this project and its page? This cannot be undone.', function () {
          api('/api/projects/' + p.id, { method: 'DELETE' }).then(function () { toast('Project deleted', 'ok'); stack = [{ screen: 'list', args: {} }, { screen: 'pages', args: {} }]; render(); }).catch(function (e) { toast(errText(e), 'err'); });
        });
      });
    }).catch(function (e) { body.innerHTML = '<div class="gp-empty">' + esc(errText(e)) + '</div>'; });
  }

  function checkConn(p) {
    var btn = $('d-check'), box = $('d-conn');
    btn.disabled = true; box.innerHTML = '<div class="gp-sub">Checking...</div>';
    api('/api/projects/' + p.id + '/check', { method: 'POST' }).then(function (d) {
      var good = d.botOk && d.isAdmin && d.canInvite && d.webhookOk;
      box.innerHTML = '<div class="gp-ok ' + (good ? 'good' : 'warn') + '">' +
        (d.botOk ? '&#10003; Bot works' : '&#10007; Bot cannot reach the channel') + '<br>' +
        (d.isAdmin ? '&#10003; Bot is admin' : '&#10007; Bot is not admin') + '<br>' +
        (d.canInvite ? '&#10003; Can create invite links' : '&#10007; Missing "Invite users via link" permission') + '<br>' +
        (d.webhookOk ? '&#10003; Webhook points to this project' : '&#10007; Webhook is not set to this project') +
        (d.webhookError ? '<br>Telegram: ' + esc(d.webhookError) : '') + (d.error ? '<br>' + esc(d.error) : '') + '</div>';
    }).catch(function (e) { box.innerHTML = '<div class="gp-ok bad">' + esc(errText(e)) + '</div>'; })
      .then(function () { btn.disabled = false; });
  }

  // ---------- public API ----------
  function open(templateKey) {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    if (templateKey) lastKey = templateKey;
    ensureDom();
    stack = [];
    show();
    body.innerHTML = '<div class="gp-empty">Loading...</div>';
    Promise.all([loadCfg(), loadTemplates()]).then(function () {
      if (cfg && cfg.encryptionReady === false) {
        titleEl.textContent = 'NOT READY';
        body.innerHTML = '<div class="gp-card"><div class="gp-h">SETUP NEEDED</div><div class="gp-sub">Project tokens cannot be stored yet. The server owner must add <b>TOKEN_ENCRYPTION_KEY</b> in Railway &gt; Variables.</div></div>';
        stack = [{ screen: 'none', args: {} }];
        return;
      }
      push('form', { templateKey: templateKey || lastKey, cfgDone: true });
    });
  }
  function openList() {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); stack = []; show(); push('list', {});
  }
  function openPages() {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); stack = []; show(); push('pages', {});
  }
  function openOrders() {
    if (!tg || !tg.initData) { toast('Please open GDX STORE inside Telegram.', 'err'); return; }
    ensureDom(); stack = []; show(); push('orders', {});
  }

  // Entry points are re-created whenever the host page re-renders (a one-time injection used to vanish with it).
  function injectEntry() {
    var head = document.querySelector('#landing .lp-head');
    if (!head || head.querySelector('.gp-hero-btn') || document.getElementById('openServices')) return;
    var b = document.createElement('button');
    b.type = 'button'; b.className = 'gp-hero-btn'; b.textContent = 'YOUR SERVICES';
    b.addEventListener('click', openList);
    head.appendChild(b);
  }
  var navTries = 0;
  // Adds "Your Services" next to the existing bottom navigation (clones the Orders item so the style matches).
  function injectNav() {
    if (document.querySelector('[data-gdx-services]') || navTries++ > 20) return;
    var all = document.body.querySelectorAll('*'), item = null, i, el, n, par;
    for (i = 0; i < all.length && !item; i++) {
      el = all[i];
      if (el.children.length > 2 || !/^\s*orders\s*$/i.test(el.textContent || '')) continue;
      for (n = el; n && n !== document.body; n = n.parentNode) {
        par = n.parentNode;
        if (par && par.children.length >= 3 && par.children.length <= 8 && /home/i.test(par.textContent) && /account/i.test(par.textContent)) { item = n; break; }
      }
    }
    if (!item) return;
    var c = item.cloneNode(true);
    c.setAttribute('data-gdx-services', '1');
    [c].concat([].slice.call(c.querySelectorAll('*'))).forEach(function (x) {
      x.removeAttribute('onclick'); x.removeAttribute('id'); x.removeAttribute('href');
      [].slice.call(x.attributes).forEach(function (at) { if (/^data-(?!gdx)/.test(at.name)) x.removeAttribute(at.name); });
      x.classList.remove('active', 'on', 'selected');
    });
    var w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT, null), t;
    while ((t = w.nextNode())) { if (/orders/i.test(t.nodeValue)) t.nodeValue = t.nodeValue.replace(/orders/i, 'Your Services'); }
    c.addEventListener('click', function (e) { e.preventDefault(); e.stopPropagation(); openList(); }, true);
    item.parentNode.insertBefore(c, item.nextSibling);
  }
  // injectNav() (5th bottom tab) intentionally NOT called: host nav is a fixed 4-column grid.
  function injectAll() { try { injectEntry(); } catch (e) { /* never break the host page */ } }
  var injT = 0;
  function scheduleInject() { if (injT) return; injT = setTimeout(function () { injT = 0; injectAll(); }, 400); }
  function startInject() {
    injectAll();
    if (window.MutationObserver) new MutationObserver(scheduleInject).observe(document.body, { childList: true, subtree: true });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', startInject); else startInject();

  window.GDXProjects = { open: open, openList: openList, openPages: openPages, openServices: openList, openOrders: openOrders, ensureStyles: ensureStyles };
})()
