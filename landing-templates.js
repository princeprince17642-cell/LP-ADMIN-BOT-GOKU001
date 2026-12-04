// landing-templates.js
// 26 "JOIN OUR COMMUNITY" landing page designs (4 originals + 12 + 10 added). Pure HTML + CSS (no scripts).

const LANDING_TEMPLATES = [
    { key: 'premium-dark',    name: 'Premium Dark',    tagline: 'Elegant black and gold luxury look' },
    { key: 'modern-gradient', name: 'Modern Gradient', tagline: 'Vibrant colors with glass cards' },
    { key: 'minimal-premium', name: 'Minimal Premium', tagline: 'Clean, light and refined' },
    { key: 'neon-tech',       name: 'Neon Tech',       tagline: 'Futuristic glowing neon style' }
];

const SAMPLE = {
    name: 'Your Community',
    badge: 'OPEN COMMUNITY',
    headline: 'JOIN OUR COMMUNITY',
    sub: 'Get exclusive updates, tips and special offers straight on Telegram. Join in just one tap.',
    button: 'JOIN NOW',
    link: '#',
    features: [
        { title: 'Instant Updates', text: 'Get news and announcements the moment they happen.' },
        { title: 'Exclusive Content', text: 'Members-only posts, offers and early access.' },
        { title: 'Friendly Community', text: 'Learn, share and grow together with others.' }
    ]
};

const ICONS = [
    '<svg viewBox="0 0 24 24"><path d="M6 8a6 6 0 1112 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21a2 2 0 004 0"/></svg>',
    '<svg viewBox="0 0 24 24"><path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/></svg>',
    '<svg viewBox="0 0 24 24"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 010 6.8"/><path d="M18 14.4c2 .8 3.5 2.6 3.5 5.6"/></svg>'
];
const PLANE = '<svg viewBox="0 0 24 24"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>';

function esc(v) {
    return String(v == null ? '' : v)
        .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

// Only https:// and tg:// links are allowed in a landing page button.
function safeLink(url) {
    const u = String(url || '').trim();
    return /^(https:\/\/|tg:\/\/)\S+$/i.test(u) ? u : '#';
}

// Logo: an https:// URL (older pages) or this app's own uploaded-logo path. Nothing else is ever rendered as an image.
function safeImg(url) {
    const u = String(url || '').trim();
    if (/^\/p\/[a-f0-9]{16}\/logo(\?v=\d{1,14})?$/.test(u)) return u;
    try { const x = new URL(u); return x.protocol === 'https:' ? x.href : ''; } catch (e) { return ''; }
}

function findTemplate(key) {
    return LANDING_TEMPLATES.find(t => t.key === key) || null;
}

const BASE_CSS = `
*{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
a{text-decoration:none;color:inherit}
svg{fill:none;stroke-linecap:round;stroke-linejoin:round;stroke-width:1.9}
.btn svg{width:18px;height:18px;stroke:currentColor}
.feat i svg{width:20px;height:20px}
.feat i{font-style:normal}
.emblem{overflow:hidden}
.emblem img{display:block;width:100%;height:100%;object-fit:cover;border-radius:inherit}
:where(button.btn){border:0;cursor:pointer;font-family:inherit;text-transform:none;-webkit-appearance:none;appearance:none}
`;

// Extra CSS used only by the live (published) page: spinner, hint, toast. Never affects the look of the design.
const LIVE_CSS = `
.btn .spin{display:none;width:18px;height:18px;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:gdxrot .7s linear infinite}
.btn.busy .spin{display:inline-block}
.btn.busy .ic{display:none}
.btn[disabled]{opacity:.65;cursor:progress}
.btn .ic{display:inline-flex}
.hint{margin-top:14px;font:400 12.5px/1.5 system-ui,sans-serif;opacity:.8;display:none}
.hint a{text-decoration:underline;font-weight:700}
.ts{margin:16px auto 0;display:flex;justify-content:center}
.toast{position:fixed;left:50%;bottom:28px;z-index:9;max-width:90%;transform:translate(-50%,20px);opacity:0;pointer-events:none;padding:13px 18px;border-radius:14px;background:#1f2937;color:#fff;border:1px solid rgba(248,113,113,.6);font:400 14px/1.4 system-ui,sans-serif;text-align:center;transition:.25s}
.toast.show{opacity:1;transform:translate(-50%,0)}
@keyframes gdxrot{to{transform:rotate(360deg)}}
`;

const RESP_CSS = `
@media(min-width:760px){
  .wrap{max-width:880px}
  .sub{max-width:560px}
  body:not(.t-minimal-premium) .feats{grid-template-columns:repeat(3,1fr)}
  body:not(.t-minimal-premium) .feat{flex-direction:column}
}
@media(min-width:760px){body.t-minimal-premium .wrap{max-width:640px}}
@media(prefers-reduced-motion:reduce){*{animation:none!important;transition:none!important}}
`;

const THEMES = {

'premium-dark': `
body{background:#0a0a0c;color:#f5f1e6;font-family:Georgia,'Times New Roman',serif;min-height:100vh}
.bg{position:fixed;inset:0;pointer-events:none;background:radial-gradient(700px 380px at 50% -80px,rgba(212,175,55,.2),transparent 70%),radial-gradient(500px 300px at 100% 100%,rgba(212,175,55,.08),transparent 70%)}
.wrap{position:relative;max-width:520px;margin:0 auto;padding:52px 22px 44px;text-align:center}
.emblem{width:96px;height:96px;margin:0 auto 18px;border-radius:50%;padding:3px;background:conic-gradient(from 180deg,#8a6d1d,#f6e08a,#b8902a,#f6e08a,#8a6d1d);box-shadow:0 0 44px rgba(212,175,55,.35)}
.emblem span{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:#0a0a0c;color:#f0d77a;font-size:36px;font-weight:700}
.cname{font:600 12px system-ui,sans-serif;letter-spacing:.3em;text-transform:uppercase;color:#b9b3a1}
.badge{display:inline-block;margin-top:14px;padding:7px 18px;border:1px solid rgba(212,175,55,.5);border-radius:999px;font:700 11px/1 system-ui,sans-serif;letter-spacing:.28em;color:#e6c963}
h1{margin:20px 0 14px;font-size:clamp(30px,9vw,46px);line-height:1.1;letter-spacing:.06em;background:linear-gradient(180deg,#fff4c2,#d4af37 60%,#9c7a1a);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#b9b3a1;font:400 15px/1.75 system-ui,sans-serif;max-width:400px;margin:0 auto 28px}
.btn{display:inline-flex;align-items:center;gap:10px;padding:17px 36px;border-radius:999px;background:linear-gradient(135deg,#f6e08a,#d4af37 55%,#a5822a);color:#1a1400;font:800 14px system-ui,sans-serif;letter-spacing:.2em;box-shadow:0 12px 32px rgba(212,175,55,.35)}
.divider{height:1px;margin:40px auto 26px;width:70%;background:linear-gradient(90deg,transparent,rgba(212,175,55,.65),transparent)}
.feats{display:grid;gap:12px;text-align:left}
.feat{display:flex;gap:14px;align-items:flex-start;padding:16px;border-radius:18px;background:linear-gradient(160deg,rgba(212,175,55,.09),rgba(255,255,255,.02));border:1px solid rgba(212,175,55,.25)}
.feat i{flex:0 0 42px;height:42px;border-radius:13px;display:grid;place-items:center;background:rgba(212,175,55,.12);border:1px solid rgba(212,175,55,.38)}
.feat i svg{stroke:#e6c963}
.feat b{display:block;font:700 15px system-ui,sans-serif;color:#fff;margin-bottom:4px}
.feat span{font:400 13px/1.55 system-ui,sans-serif;color:#a9a392}
.foot{margin-top:32px;font:600 11px system-ui,sans-serif;letter-spacing:.2em;color:#6f6a5a;text-align:center}
`,

'modern-gradient': `
body{font-family:'Segoe UI',system-ui,-apple-system,Roboto,sans-serif;color:#fff;min-height:100vh;background:linear-gradient(135deg,#4f46e5 0%,#9333ea 38%,#ec4899 74%,#f97316 100%);background-attachment:fixed}
.bg{position:fixed;inset:0;pointer-events:none;background:radial-gradient(520px 320px at 15% 8%,rgba(255,255,255,.28),transparent 70%),radial-gradient(480px 360px at 92% 92%,rgba(0,0,0,.28),transparent 70%)}
.wrap{position:relative;max-width:520px;margin:0 auto;padding:48px 20px 38px;text-align:center}
.emblem{width:90px;height:90px;margin:0 auto 20px;border-radius:30px;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.45);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);display:grid;place-items:center;box-shadow:0 16px 44px rgba(0,0,0,.28);transform:rotate(-6deg)}
.emblem span{font-size:38px;font-weight:800;transform:rotate(6deg)}
.cname{font-size:12px;font-weight:700;letter-spacing:.24em;text-transform:uppercase;opacity:.9}
.badge{display:inline-block;margin-top:14px;padding:7px 16px;border-radius:999px;background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.38);font-size:11px;font-weight:700;letter-spacing:.2em}
h1{margin:18px 0 12px;font-size:clamp(32px,10vw,52px);line-height:1.05;font-weight:900;text-shadow:0 8px 32px rgba(0,0,0,.28)}
.sub{opacity:.94;font-size:16px;line-height:1.65;max-width:400px;margin:0 auto 28px}
.btn{display:inline-flex;gap:10px;align-items:center;padding:17px 38px;border-radius:18px;background:#fff;color:#7c3aed;font-weight:800;font-size:15px;letter-spacing:.12em;box-shadow:0 16px 36px rgba(0,0,0,.32)}
.divider{display:none}
.feats{margin-top:36px;display:grid;gap:12px;text-align:left}
.feat{display:flex;gap:14px;padding:16px;border-radius:22px;background:rgba(255,255,255,.15);border:1px solid rgba(255,255,255,.3);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px)}
.feat i{flex:0 0 44px;height:44px;border-radius:15px;background:rgba(255,255,255,.24);display:grid;place-items:center}
.feat i svg{stroke:#fff}
.feat b{display:block;font-size:15px;margin-bottom:3px}
.feat span{font-size:13px;line-height:1.55;opacity:.9}
.foot{margin-top:30px;font-size:11px;letter-spacing:.18em;opacity:.75;text-align:center}
`,

'minimal-premium': `
body{background:#f7f5f0;color:#111;font-family:'Helvetica Neue',Helvetica,Arial,sans-serif;min-height:100vh}
.bg{display:none}
.wrap{max-width:520px;margin:0 auto;padding:64px 28px 44px;text-align:left}
.emblem{width:58px;height:58px;border-radius:50%;background:#111;color:#f7f5f0;display:grid;place-items:center;margin-bottom:18px}
.emblem span{font-size:22px;font-weight:700}
.cname{font-size:12px;letter-spacing:.26em;text-transform:uppercase;color:#7a766b}
.badge{display:inline-block;margin:34px 0 16px;font-size:11px;letter-spacing:.28em;color:#111;border-bottom:1px solid #111;padding-bottom:7px}
h1{font-size:clamp(38px,12vw,64px);line-height:1;font-weight:300;letter-spacing:-.02em;margin:0 0 20px}
.sub{color:#5a574f;font-size:16px;line-height:1.75;max-width:430px;margin:0 0 32px}
.btn{display:inline-flex;align-items:center;gap:12px;padding:17px 32px;background:#111;color:#fff;border-radius:4px;font-size:13px;font-weight:600;letter-spacing:.22em}
.divider{height:1px;background:#d9d5ca;margin:48px 0 4px}
.feats{counter-reset:f}
.feat{counter-increment:f;display:flex;gap:18px;padding:22px 0;border-bottom:1px solid #e4e0d6}
.feat i{display:none}
.feat::before{content:counter(f,decimal-leading-zero);flex:0 0 32px;font-size:12px;letter-spacing:.14em;color:#9a968b;padding-top:4px}
.feat b{display:block;font-size:17px;font-weight:600;margin-bottom:5px}
.feat span{font-size:14px;line-height:1.65;color:#6a675e}
.foot{margin-top:36px;font-size:11px;letter-spacing:.2em;color:#9a968b}
`,

'neon-tech': `
body{background:#04050d;color:#d7f6ff;font-family:'Courier New',ui-monospace,Menlo,monospace;min-height:100vh}
.bg{position:fixed;inset:0;pointer-events:none;background:linear-gradient(rgba(0,229,255,.07) 1px,transparent 1px),linear-gradient(90deg,rgba(0,229,255,.07) 1px,transparent 1px);background-size:34px 34px;-webkit-mask-image:radial-gradient(circle at 50% 28%,#000,transparent 78%);mask-image:radial-gradient(circle at 50% 28%,#000,transparent 78%)}
.bg::after{content:"";position:absolute;inset:0;background:radial-gradient(420px 260px at 85% 8%,rgba(255,43,214,.2),transparent 70%),radial-gradient(420px 280px at 10% 95%,rgba(0,229,255,.18),transparent 70%)}
.wrap{position:relative;max-width:520px;margin:0 auto;padding:50px 20px 40px;text-align:center}
.emblem{width:88px;height:88px;margin:0 auto 20px;display:grid;place-items:center;border:2px solid #00e5ff;border-radius:24px;color:#00e5ff;box-shadow:0 0 26px rgba(0,229,255,.55),inset 0 0 22px rgba(0,229,255,.25);animation:pulse 3s ease-in-out infinite}
.emblem span{font-size:36px;font-weight:700;text-shadow:0 0 14px #00e5ff}
.cname{font-size:12px;letter-spacing:.32em;color:#ff2bd6;text-transform:uppercase;text-shadow:0 0 10px rgba(255,43,214,.7)}
.badge{display:inline-block;margin-top:14px;padding:6px 14px;border:1px solid #ff2bd6;color:#ff2bd6;font-size:11px;letter-spacing:.22em;box-shadow:0 0 14px rgba(255,43,214,.45)}
h1{margin:20px 0 12px;font-size:clamp(28px,9vw,46px);font-weight:700;letter-spacing:.08em;color:#fff;text-shadow:0 0 8px #00e5ff,0 0 28px rgba(0,229,255,.8),0 0 60px rgba(0,229,255,.4)}
.sub{color:#9fc8d6;font-size:14px;line-height:1.8;max-width:420px;margin:0 auto 28px}
.btn{display:inline-flex;gap:10px;align-items:center;padding:15px 34px;background:rgba(0,229,255,.08);border:2px solid #00e5ff;color:#00e5ff;font-weight:700;letter-spacing:.22em;text-shadow:0 0 10px #00e5ff;box-shadow:0 0 22px rgba(0,229,255,.5),inset 0 0 18px rgba(0,229,255,.18)}
.divider{height:1px;margin:38px auto 24px;background:linear-gradient(90deg,transparent,#00e5ff,transparent);box-shadow:0 0 12px #00e5ff}
.feats{display:grid;gap:12px;text-align:left}
.feat{display:flex;gap:14px;padding:16px;border:1px solid rgba(0,229,255,.35);border-left:3px solid #ff2bd6;background:rgba(0,229,255,.04);box-shadow:inset 0 0 24px rgba(0,229,255,.06)}
.feat i{flex:0 0 40px;height:40px;display:grid;place-items:center;border:1px solid rgba(0,229,255,.5);box-shadow:0 0 12px rgba(0,229,255,.3)}
.feat i svg{stroke:#00e5ff}
.feat b{display:block;font-size:14px;color:#fff;letter-spacing:.06em;margin-bottom:4px}
.feat span{font-size:12.5px;line-height:1.65;color:#8fb8c6}
.foot{margin-top:32px;font-size:11px;letter-spacing:.22em;color:#4f7a89;text-align:center}
@keyframes pulse{50%{box-shadow:0 0 40px rgba(0,229,255,.85),inset 0 0 30px rgba(0,229,255,.35)}}
`
};

// ---------- 12 additional designs (same structure and content, each with its own look and a big glowing JOIN button) ----------
const NX_BASE = `
:where(body.nx){min-height:100vh;font-family:'Segoe UI',system-ui,-apple-system,Roboto,sans-serif;overflow-x:hidden}
:where(body.nx) .bg{position:fixed;inset:0;pointer-events:none}
:where(body.nx) .wrap{position:relative;max-width:520px;margin:0 auto;padding:50px 20px 40px;text-align:center}
:where(body.nx) .emblem{width:92px;height:92px;margin:0 auto 20px;display:grid;place-items:center;font-weight:800}
:where(body.nx) .emblem span{font-size:38px}
:where(body.nx) .cname{font-size:12px;font-weight:700;letter-spacing:.28em;text-transform:uppercase}
:where(body.nx) .badge{display:inline-block;margin-top:14px;padding:7px 16px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.22em}
:where(body.nx) h1{margin:18px 0 12px;font-size:clamp(32px,10vw,52px);line-height:1.05;font-weight:900;letter-spacing:.02em}
:where(body.nx) .sub{font-size:15.5px;line-height:1.7;max-width:410px;margin:0 auto 30px}
:where(body.nx) .btn{position:relative;overflow:hidden;display:inline-flex;align-items:center;justify-content:center;gap:12px;width:min(100%,330px);padding:22px 30px;border-radius:20px;font-size:17px;font-weight:900;letter-spacing:.16em;cursor:pointer;transition:transform .28s cubic-bezier(.22,.61,.36,1),filter .28s ease,box-shadow .35s ease;animation:nxglow 4.6s ease-in-out infinite}
:where(body.nx) .btn:active{transform:scale(.96)}
:where(body.nx) .btn::after{content:"";position:absolute;top:0;left:-70%;width:40%;height:100%;background:linear-gradient(100deg,transparent,rgba(255,255,255,.55),transparent);transform:skewX(-20deg);animation:nxshine 5s ease-in-out infinite}
:where(body.nx) .btn svg{width:22px;height:22px}
:where(body.nx) .divider{height:1px;margin:40px auto 26px;width:70%}
:where(body.nx) .feats{display:grid;gap:12px;text-align:left}
:where(body.nx) .feat{display:flex;gap:14px;align-items:flex-start;padding:16px}
:where(body.nx) .feat i{flex:0 0 44px;height:44px;display:grid;place-items:center}
:where(body.nx) .feat b{display:block;font-size:15px;margin-bottom:4px}
:where(body.nx) .feat span{font-size:13px;line-height:1.55}
:where(body.nx) .foot{margin-top:32px;font-size:11px;font-weight:700;letter-spacing:.2em;text-align:center}
@keyframes nxshine{0%,55%{left:-70%}100%{left:130%}}
`;
const NX = {

'royal-purple': `
body{background:#12062b;color:#f3e8ff}
.bg{background:radial-gradient(600px 400px at 50% -60px,rgba(168,85,247,.55),transparent 70%),radial-gradient(420px 320px at 100% 100%,rgba(250,204,21,.18),transparent 70%)}
.emblem{border-radius:28px;background:linear-gradient(145deg,#7e22ce,#4c1d95);border:2px solid #facc15;color:#facc15;box-shadow:0 0 24px rgba(168,85,247,.52)}
.cname{color:#d8b4fe}.badge{background:rgba(250,204,21,.12);border:1px solid #facc15;color:#facc15}
h1{background:linear-gradient(180deg,#fff,#e9d5ff 55%,#c084fc);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#cbb6e8}
.btn{border:2px solid #fde68a;background:linear-gradient(135deg,#a855f7,#7e22ce 60%,#581c87);color:#fff;text-shadow:0 2px 8px rgba(0,0,0,.4)}
.divider{background:linear-gradient(90deg,transparent,#c084fc,transparent)}
.feat{border-radius:20px;background:rgba(168,85,247,.12);border:1px solid rgba(192,132,252,.35)}
.feat i{border-radius:14px;background:rgba(250,204,21,.14);border:1px solid rgba(250,204,21,.45)}.feat i svg{stroke:#facc15}
.feat b{color:#fff}.feat span{color:#c9b3e6}.foot{color:#8b6fb5}
@keyframes nxglow{0%,100%{box-shadow:0 0 13px rgba(168,85,247,.49),0 10px 30px rgba(88,28,135,.6)}50%{box-shadow:0 0 28px rgba(192,132,252,.71),0 10px 36px rgba(88,28,135,.75)}}
`,

'cyber-pink': `
body{background:#0b0220;color:#ffe9f6}
.bg{background:radial-gradient(520px 340px at 0% 0%,rgba(255,0,153,.4),transparent 70%),radial-gradient(520px 360px at 100% 100%,rgba(0,200,255,.35),transparent 70%)}
.emblem{border-radius:50%;border:3px solid #ff2d95;color:#ff2d95;background:rgba(255,45,149,.08);box-shadow:0 0 20px #ff2d95,inset 0 0 13px rgba(255,45,149,.30)}
.cname{color:#22d3ee;text-shadow:0 0 7px #22d3ee}.badge{background:#ff2d95;color:#fff;box-shadow:0 0 13px #ff2d95}
h1{color:#fff;text-shadow:0 0 6px #ff2d95,0 0 20px rgba(255,45,149,.60),0 0 6px #22d3ee}
.sub{color:#f1b6d8}
.btn{border-radius:999px;border:2px solid #fff;background:linear-gradient(90deg,#ff2d95,#a21caf 50%,#22d3ee);color:#fff;text-shadow:0 0 6px rgba(0,0,0,.38)}
.divider{background:linear-gradient(90deg,transparent,#ff2d95,#22d3ee,transparent);box-shadow:0 0 8px #ff2d95}
.feat{border-radius:16px;background:rgba(255,45,149,.07);border:1px solid rgba(255,45,149,.5);box-shadow:0 0 11px rgba(255,45,149,.14)}
.feat i{border-radius:12px;border:1px solid #22d3ee;box-shadow:0 0 7px rgba(34,211,238,.38)}.feat i svg{stroke:#22d3ee}
.feat b{color:#fff}.feat span{color:#e6a9cc}.foot{color:#a2588a}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px #ff2d95,0 0 30px rgba(34,211,238,.34)}50%{box-shadow:0 0 26px #ff2d95,0 0 48px rgba(34,211,238,.60)}}
`,

'ocean-wave': `
body{background:linear-gradient(180deg,#022c3d,#035a73 45%,#0891b2);color:#ecfeff;background-attachment:fixed}
.bg{background:radial-gradient(700px 300px at 50% 110%,rgba(165,243,252,.5),transparent 70%),radial-gradient(400px 260px at 10% 0%,rgba(255,255,255,.18),transparent 70%)}
.emblem{border-radius:50% 50% 50% 8px;background:rgba(255,255,255,.18);border:2px solid rgba(255,255,255,.6);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);box-shadow:0 12px 36px rgba(0,40,60,.5)}
.cname{color:#a5f3fc}.badge{background:rgba(255,255,255,.18);border:1px solid rgba(255,255,255,.5);color:#fff}
h1{color:#fff;text-shadow:0 6px 28px rgba(0,50,70,.6)}
.sub{color:#cffafe}
.btn{border-radius:999px;background:linear-gradient(135deg,#ecfeff,#67e8f9 55%,#22d3ee);color:#064e63}
.divider{background:linear-gradient(90deg,transparent,#a5f3fc,transparent)}
.feat{border-radius:24px;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.35);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.feat i{border-radius:50%;background:rgba(255,255,255,.25)}.feat i svg{stroke:#fff}
.feat b{color:#fff}.feat span{color:#d5f7fb}.foot{color:#a5e4ee}
@keyframes nxglow{0%,100%{box-shadow:0 0 13px rgba(103,232,249,.52),0 12px 28px rgba(0,60,80,.5)}50%{box-shadow:0 0 29px rgba(165,243,252,.75),0 12px 34px rgba(0,60,80,.6)}}
`,

'sunset-glow': `
body{background:linear-gradient(170deg,#1f0a2e 0%,#7c1d6f 35%,#f43f5e 70%,#fb923c 100%);color:#fff7ed;background-attachment:fixed}
.bg{background:radial-gradient(420px 420px at 50% 105%,rgba(253,224,71,.65),transparent 65%)}
.emblem{border-radius:50%;background:radial-gradient(circle at 35% 30%,#fde68a,#fb923c 60%,#e11d48);color:#fff;box-shadow:0 0 30px rgba(251,146,60,.60)}
.cname{color:#fed7aa}.badge{background:rgba(255,255,255,.16);border:1px solid rgba(255,237,213,.6);color:#ffedd5}
h1{color:#fff;text-shadow:0 4px 0 rgba(124,29,111,.55),0 10px 36px rgba(0,0,0,.35)}
.sub{color:#ffe4d0}
.btn{border-radius:999px;background:linear-gradient(135deg,#fde047,#fb923c 50%,#f43f5e);color:#3b0a1e}
.divider{background:linear-gradient(90deg,transparent,#fdba74,transparent)}
.feat{border-radius:22px;background:rgba(31,10,46,.35);border:1px solid rgba(253,186,116,.45)}
.feat i{border-radius:50%;background:linear-gradient(135deg,#fde047,#fb923c)}.feat i svg{stroke:#4a0d2a}
.feat b{color:#fff}.feat span{color:#ffd9bf}.foot{color:#ffd0a8}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(251,146,60,.60),0 12px 30px rgba(120,20,60,.5)}50%{box-shadow:0 0 31px rgba(253,224,71,.71),0 12px 36px rgba(120,20,60,.6)}}
`,

'emerald-luxe': `
body{background:#03130d;color:#e6fff3}
.bg{background:radial-gradient(640px 380px at 50% -80px,rgba(16,185,129,.42),transparent 70%),radial-gradient(420px 300px at 0% 100%,rgba(212,175,55,.14),transparent 70%)}
.emblem{border-radius:24px;background:linear-gradient(145deg,#065f46,#022c22);border:2px solid #d4af37;color:#f0d77a;box-shadow:0 0 23px rgba(16,185,129,.45)}
.cname{color:#6ee7b7}.badge{border:1px solid #d4af37;color:#f0d77a;background:rgba(212,175,55,.08)}
h1{background:linear-gradient(180deg,#f0fff8,#6ee7b7 60%,#10b981);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#9ed9bf}
.btn{border-radius:18px;border:2px solid #f0d77a;background:linear-gradient(135deg,#10b981,#047857 55%,#064e3b);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#d4af37,transparent)}
.feat{border-radius:18px;background:linear-gradient(160deg,rgba(16,185,129,.12),rgba(255,255,255,.02));border:1px solid rgba(16,185,129,.4)}
.feat i{border-radius:13px;background:rgba(212,175,55,.12);border:1px solid rgba(212,175,55,.45)}.feat i svg{stroke:#f0d77a}
.feat b{color:#fff}.feat span{color:#8fc8ae}.foot{color:#4f8a70}
@keyframes nxglow{0%,100%{box-shadow:0 0 13px rgba(16,185,129,.52),0 10px 28px rgba(0,0,0,.5)}50%{box-shadow:0 0 29px rgba(52,211,153,.75),0 10px 34px rgba(0,0,0,.6)}}
`,

'crimson-fire': `
body{background:#0a0000;color:#fff1f1}
.bg{background:radial-gradient(640px 420px at 50% 115%,rgba(239,68,68,.55),transparent 70%),radial-gradient(360px 260px at 90% 0%,rgba(249,115,22,.25),transparent 70%)}
.emblem{border-radius:20px;transform:rotate(45deg);background:linear-gradient(145deg,#dc2626,#7f1d1d);border:2px solid #fb923c;box-shadow:0 0 24px rgba(239,68,68,.60);margin-bottom:32px}
.emblem span{transform:rotate(-45deg);color:#fff}
.cname{color:#fca5a5}.badge{background:#dc2626;color:#fff;box-shadow:0 0 12px rgba(239,68,68,.52)}
h1{color:#fff;text-transform:uppercase;text-shadow:0 0 7px #ef4444,0 0 24px rgba(239,68,68,.60)}
.sub{color:#e5a8a8}
.btn{border-radius:14px;border:2px solid #fdba74;background:linear-gradient(135deg,#f97316,#dc2626 55%,#7f1d1d);color:#fff;text-transform:uppercase}
.divider{background:linear-gradient(90deg,transparent,#ef4444,transparent);box-shadow:0 0 7px #ef4444}
.feat{border-radius:12px;background:rgba(239,68,68,.07);border:1px solid rgba(239,68,68,.4);border-left:4px solid #f97316}
.feat i{border-radius:10px;background:rgba(249,115,22,.15)}.feat i svg{stroke:#fb923c}
.feat b{color:#fff}.feat span{color:#d49a9a}.foot{color:#8a4a4a}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(239,68,68,.60),0 0 30px rgba(249,115,22,.30)}50%{box-shadow:0 0 28px rgba(249,115,22,.75),0 0 54px rgba(239,68,68,.52)}}
`,

'aurora-borealis': `
body{background:#050b1a;color:#eafff6}
.bg{background:radial-gradient(500px 300px at 20% 10%,rgba(52,211,153,.5),transparent 70%),radial-gradient(520px 320px at 85% 20%,rgba(139,92,246,.5),transparent 70%),radial-gradient(500px 300px at 50% 80%,rgba(34,211,238,.28),transparent 70%);animation:nxaur 9s ease-in-out infinite alternate}
.emblem{border-radius:50%;background:conic-gradient(from 0deg,#34d399,#22d3ee,#8b5cf6,#34d399);padding:3px;box-shadow:0 0 26px rgba(52,211,153,.45)}
.emblem span{display:grid;place-items:center;width:100%;height:100%;border-radius:50%;background:#050b1a;color:#6ee7b7}
.cname{color:#6ee7b7}.badge{background:rgba(52,211,153,.12);border:1px solid rgba(52,211,153,.6);color:#a7f3d0}
h1{background:linear-gradient(90deg,#6ee7b7,#67e8f9,#c4b5fd,#6ee7b7);background-size:200% auto;-webkit-background-clip:text;background-clip:text;color:transparent;animation:nxflow 6s linear infinite}
.sub{color:#a6c9c0}
.btn{border-radius:999px;background:linear-gradient(90deg,#34d399,#22d3ee,#8b5cf6,#34d399);background-size:200% auto;color:#04121f;animation:nxglow 4.6s ease-in-out infinite,nxflow 8s linear infinite}
.divider{background:linear-gradient(90deg,transparent,#34d399,#8b5cf6,transparent)}
.feat{border-radius:20px;background:rgba(255,255,255,.04);border:1px solid rgba(110,231,183,.3)}
.feat i{border-radius:50%;background:rgba(52,211,153,.14);border:1px solid rgba(52,211,153,.5)}.feat i svg{stroke:#6ee7b7}
.feat b{color:#fff}.feat span{color:#8db3aa}.foot{color:#4c7f78}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(52,211,153,.52),0 0 30px rgba(139,92,246,.26)}50%{box-shadow:0 0 28px rgba(34,211,238,.71),0 0 48px rgba(139,92,246,.45)}}
@keyframes nxflow{to{background-position:200% center}}
@keyframes nxaur{to{transform:translateY(20px) scale(1.06);opacity:.8}}
`,

'glass-frost': `
body{background:linear-gradient(160deg,#e0f2fe,#f0f9ff 45%,#dbeafe);color:#0f172a;background-attachment:fixed}
.bg{background:radial-gradient(480px 320px at 15% 0%,rgba(56,189,248,.35),transparent 70%),radial-gradient(480px 360px at 100% 100%,rgba(99,102,241,.25),transparent 70%)}
.emblem{border-radius:30px;background:rgba(255,255,255,.7);border:1px solid #fff;color:#0369a1;box-shadow:0 14px 40px rgba(14,116,144,.25)}
.cname{color:#0369a1}.badge{background:rgba(255,255,255,.75);border:1px solid #bae6fd;color:#0369a1}
h1{color:#0c4a6e}
.sub{color:#334e68}
.btn{border-radius:22px;background:linear-gradient(135deg,#38bdf8,#2563eb 60%,#4338ca);color:#fff;border:1px solid rgba(255,255,255,.6)}
.divider{background:linear-gradient(90deg,transparent,#7dd3fc,transparent)}
.feat{border-radius:22px;background:rgba(255,255,255,.65);border:1px solid #fff;-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);box-shadow:0 10px 30px rgba(30,64,175,.1)}
.feat i{border-radius:14px;background:linear-gradient(135deg,#e0f2fe,#c7d2fe)}.feat i svg{stroke:#1d4ed8}
.feat b{color:#0c4a6e}.feat span{color:#4a6076}.foot{color:#6b84a0}
@keyframes nxglow{0%,100%{box-shadow:0 0 12px rgba(56,189,248,.49),0 12px 28px rgba(37,99,235,.35)}50%{box-shadow:0 0 25px rgba(99,102,241,.60),0 12px 34px rgba(37,99,235,.45)}}
`,

'retro-wave': `
body{background:linear-gradient(180deg,#14012e 0%,#3b0764 50%,#9d174d 100%);color:#fdf2ff;background-attachment:fixed}
.bg{background:linear-gradient(transparent 62%,rgba(255,0,200,.0)),repeating-linear-gradient(0deg,rgba(255,80,220,.2) 0 1px,transparent 1px 26px),repeating-linear-gradient(90deg,rgba(255,80,220,.18) 0 1px,transparent 1px 34px);-webkit-mask-image:linear-gradient(transparent 40%,#000);mask-image:linear-gradient(transparent 40%,#000)}
.emblem{border-radius:50%;background:linear-gradient(180deg,#fde047,#fb7185 55%,#c026d3);color:#fff;box-shadow:0 0 30px rgba(251,113,133,.60)}
.cname{color:#f0abfc;letter-spacing:.34em}.badge{border:2px solid #22d3ee;color:#22d3ee;border-radius:6px;box-shadow:0 0 10px rgba(34,211,238,.38)}
h1{font-style:italic;color:#fff;text-shadow:3px 3px 0 #c026d3,6px 6px 0 #22d3ee,0 0 18px rgba(255,255,255,.30)}
.sub{color:#e9c2ee}
.btn{border-radius:8px;font-style:italic;border:3px solid #fff;background:linear-gradient(180deg,#fde047,#fb7185 50%,#c026d3);color:#2e0540;box-shadow:6px 6px 0 #22d3ee}
.divider{background:linear-gradient(90deg,transparent,#f0abfc,#22d3ee,transparent)}
.feat{border-radius:6px;background:rgba(20,1,46,.55);border:2px solid #f0abfc;box-shadow:4px 4px 0 rgba(34,211,238,.7)}
.feat i{border-radius:6px;border:2px solid #22d3ee}.feat i svg{stroke:#22d3ee}
.feat b{color:#fff}.feat span{color:#dfb4ea}.foot{color:#c58ad4}
@keyframes nxglow{0%,100%{box-shadow:6px 6px 0 #22d3ee,0 0 13px rgba(251,113,133,.60)}50%{box-shadow:6px 6px 0 #22d3ee,0 0 30px rgba(253,224,71,.71)}}
`,

'midnight-blue': `
body{background:#050d24;color:#e8eefc}
.bg{background:radial-gradient(640px 380px at 50% -100px,rgba(59,130,246,.45),transparent 70%),radial-gradient(500px 300px at 100% 100%,rgba(148,163,184,.14),transparent 70%)}
.emblem{border-radius:50%;background:linear-gradient(145deg,#1e3a8a,#0b1b4a);border:2px solid #cbd5e1;color:#e2e8f0;box-shadow:0 0 24px rgba(59,130,246,.41)}
.cname{color:#93c5fd}.badge{border:1px solid #94a3b8;color:#e2e8f0;background:rgba(148,163,184,.1)}
h1{background:linear-gradient(180deg,#fff,#cbd5e1 55%,#7f9ad6);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#9fb0d4}
.btn{border-radius:16px;border:2px solid #dbeafe;background:linear-gradient(135deg,#3b82f6,#1d4ed8 55%,#1e3a8a);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#60a5fa,transparent)}
.feat{border-radius:18px;background:linear-gradient(160deg,rgba(59,130,246,.12),rgba(255,255,255,.02));border:1px solid rgba(96,165,250,.35)}
.feat i{border-radius:12px;background:rgba(96,165,250,.14);border:1px solid rgba(147,197,253,.45)}.feat i svg{stroke:#93c5fd}
.feat b{color:#fff}.feat span{color:#8ea2cb}.foot{color:#51648f}
@keyframes nxglow{0%,100%{box-shadow:0 0 13px rgba(59,130,246,.56),0 10px 28px rgba(0,0,0,.5)}50%{box-shadow:0 0 29px rgba(96,165,250,.75),0 10px 34px rgba(0,0,0,.6)}}
`,

'candy-pop': `
body{background:linear-gradient(160deg,#fff1f8,#fef9c3 50%,#e0f7ff);color:#3b1d4a;font-family:'Trebuchet MS','Segoe UI',system-ui,sans-serif;background-attachment:fixed}
.bg{background:radial-gradient(260px 260px at 8% 6%,rgba(244,114,182,.4),transparent 70%),radial-gradient(300px 300px at 95% 40%,rgba(250,204,21,.4),transparent 70%),radial-gradient(300px 300px at 10% 95%,rgba(34,211,238,.35),transparent 70%)}
.emblem{border-radius:50%;background:linear-gradient(135deg,#f472b6,#fb923c);color:#fff;border:5px solid #fff;box-shadow:0 10px 0 rgba(244,114,182,.35),0 16px 34px rgba(244,114,182,.5)}
.cname{color:#be185d}.badge{background:#fff;border:3px solid #f472b6;color:#be185d}
h1{color:#be185d;text-shadow:3px 3px 0 #fde047}
.sub{color:#6b3b79}
.btn{border-radius:999px;border:4px solid #fff;background:linear-gradient(135deg,#f472b6,#fb7185 50%,#fb923c);color:#fff;text-shadow:0 2px 0 rgba(150,20,80,.4)}
.divider{height:6px!important;border-radius:6px;background:repeating-linear-gradient(90deg,#f472b6 0 14px,#fde047 14px 28px,#22d3ee 28px 42px)}
.feat{border-radius:26px;background:#fff;border:3px solid #fbcfe8;box-shadow:0 6px 0 #fbcfe8}
.feat i{border-radius:50%;background:linear-gradient(135deg,#fde047,#fb923c)}.feat i svg{stroke:#7a2e00}
.feat b{color:#9d174d}.feat span{color:#7a5a86}.foot{color:#b07fb8}
@keyframes nxglow{0%,100%{box-shadow:0 8px 0 rgba(190,24,93,.35),0 0 14px rgba(244,114,182,.52)}50%{box-shadow:0 8px 0 rgba(190,24,93,.35),0 0 29px rgba(251,146,60,.68)}}
`,

'mono-bold': `
body{background:#fff;color:#000;font-family:'Arial Black','Helvetica Neue',Arial,sans-serif;background-image:radial-gradient(#00000014 1.2px,transparent 1.2px);background-size:18px 18px}
.bg{display:none}
.emblem{border-radius:0;background:#000;color:#fff;border:4px solid #000;box-shadow:8px 8px 0 #facc15}
.cname{letter-spacing:.4em;font-weight:900}.badge{border-radius:0;background:#facc15;color:#000;border:3px solid #000}
h1{text-transform:uppercase;font-weight:900;letter-spacing:-.01em;line-height:.98}
.sub{color:#222;font-family:'Helvetica Neue',Arial,sans-serif;font-weight:500}
.btn{border-radius:0;background:#facc15;color:#000;border:4px solid #000;box-shadow:8px 8px 0 #000;text-transform:uppercase}
.btn::after{background:linear-gradient(100deg,transparent,rgba(255,255,255,.8),transparent)}
.divider{height:6px!important;background:#000}
.feat{border-radius:0;background:#fff;border:3px solid #000;box-shadow:6px 6px 0 #000}
.feat i{border-radius:0;background:#000}.feat i svg{stroke:#facc15}
.feat b{color:#000;text-transform:uppercase}.feat span{color:#333;font-family:'Helvetica Neue',Arial,sans-serif;font-weight:500}.foot{color:#555}
@keyframes nxglow{0%,100%{box-shadow:8px 8px 0 #000,0 0 0 0 rgba(250,204,21,.9)}50%{box-shadow:8px 8px 0 #000,0 0 0 7px rgba(250,204,21,.00)}}
`,

'zen-garden': `
body{background:linear-gradient(180deg,#f4f1e8,#e6eddc 60%,#d6e2cd);color:#2f3a2b;font-family:Georgia,'Times New Roman',serif;background-attachment:fixed}
.bg{background:radial-gradient(520px 320px at 50% -60px,rgba(134,168,112,.35),transparent 70%),radial-gradient(360px 260px at 100% 100%,rgba(196,170,120,.22),transparent 70%)}
.emblem{border-radius:50%;background:#fbf9f2;border:1px solid #b9c9a8;color:#4d6b3c;box-shadow:0 10px 30px rgba(77,107,60,.18)}
.cname{color:#6b7f5c}.badge{background:rgba(255,255,255,.7);border:1px solid #b9c9a8;color:#4d6b3c;letter-spacing:.2em}
h1{color:#2f4a26;font-weight:600}
.sub{color:#51604a}
.btn{border-radius:999px;background:linear-gradient(135deg,#6f9a58,#4d7a3b);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#a9bf97,transparent)}
.feat{border-radius:22px;background:rgba(255,255,255,.7);border:1px solid #d3dec6;box-shadow:0 8px 24px rgba(77,107,60,.08)}
.feat i{border-radius:50%;background:#e4edd8}.feat i svg{stroke:#4d7a3b}
.feat b{color:#2f4a26}.feat span{color:#5c6b54}.foot{color:#8a9a7d}
@keyframes nxglow{0%,100%{box-shadow:0 0 12px rgba(111,154,88,.3),0 10px 24px rgba(77,107,60,.22)}50%{box-shadow:0 0 20px rgba(111,154,88,.45),0 10px 28px rgba(77,107,60,.28)}}
`,

'blueprint': `
body{background:#0b3a6b;color:#e6f2ff;font-family:'Courier New',ui-monospace,Menlo,monospace}
.bg{background:linear-gradient(rgba(255,255,255,.08) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.08) 1px,transparent 1px),linear-gradient(rgba(255,255,255,.04) 1px,transparent 1px),linear-gradient(90deg,rgba(255,255,255,.04) 1px,transparent 1px);background-size:80px 80px,80px 80px,16px 16px,16px 16px}
.emblem{border-radius:6px;border:2px dashed #bfe0ff;color:#fff;background:rgba(255,255,255,.06)}
.cname{color:#9fd0ff;letter-spacing:.34em}.badge{border-radius:2px;border:1px solid #bfe0ff;color:#bfe0ff;background:transparent}
h1{color:#fff;font-weight:700;text-transform:uppercase;letter-spacing:.06em}
.sub{color:#bcd9f5}
.btn{border-radius:4px;border:2px solid #fff;background:rgba(255,255,255,.1);color:#fff;font-family:inherit}
.divider{background:repeating-linear-gradient(90deg,#bfe0ff 0 8px,transparent 8px 14px)}
.feat{border-radius:4px;background:rgba(255,255,255,.06);border:1px dashed rgba(191,224,255,.6)}
.feat i{border-radius:4px;border:1px solid #bfe0ff}.feat i svg{stroke:#fff}
.feat b{color:#fff;text-transform:uppercase;letter-spacing:.06em}.feat span{color:#a9cdee}.foot{color:#7fa9d4}
@keyframes nxglow{0%,100%{box-shadow:0 0 10px rgba(191,224,255,.25)}50%{box-shadow:0 0 18px rgba(191,224,255,.42)}}
`,

'galaxy-dust': `
body{background:#060414;color:#ece8ff}
.bg{background:radial-gradient(1.5px 1.5px at 12% 18%,#fff,transparent),radial-gradient(1px 1px at 30% 60%,#cbd5ff,transparent),radial-gradient(1.5px 1.5px at 70% 25%,#fff,transparent),radial-gradient(1px 1px at 85% 70%,#e9d5ff,transparent),radial-gradient(1px 1px at 55% 85%,#fff,transparent),radial-gradient(1px 1px at 8% 80%,#cbd5ff,transparent),radial-gradient(600px 380px at 80% 0%,rgba(99,102,241,.32),transparent 70%),radial-gradient(520px 360px at 0% 100%,rgba(192,38,211,.24),transparent 70%)}
.emblem{border-radius:50%;background:radial-gradient(circle at 30% 30%,#a5b4fc,#4338ca 60%,#1e1b4b);color:#fff;box-shadow:0 0 26px rgba(129,140,248,.45)}
.cname{color:#c4b5fd}.badge{background:rgba(129,140,248,.14);border:1px solid rgba(165,180,252,.5);color:#c7d2fe}
h1{background:linear-gradient(180deg,#fff,#c7d2fe 60%,#a78bfa);-webkit-background-clip:text;background-clip:text;color:transparent}
.sub{color:#b4b0d6}
.btn{border-radius:999px;background:linear-gradient(135deg,#6366f1,#8b5cf6 55%,#c026d3);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#818cf8,transparent)}
.feat{border-radius:20px;background:rgba(255,255,255,.04);border:1px solid rgba(165,180,252,.28)}
.feat i{border-radius:50%;background:rgba(129,140,248,.16);border:1px solid rgba(165,180,252,.4)}.feat i svg{stroke:#c7d2fe}
.feat b{color:#fff}.feat span{color:#9c98c4}.foot{color:#5f5b8c}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(129,140,248,.4),0 10px 26px rgba(30,27,75,.6)}50%{box-shadow:0 0 24px rgba(167,139,250,.55),0 10px 30px rgba(30,27,75,.7)}}
`,

'golden-hour': `
body{background:linear-gradient(180deg,#fff8e7,#fde7b0 55%,#f9c97a);color:#4a2f0b;font-family:Georgia,'Times New Roman',serif;background-attachment:fixed}
.bg{background:radial-gradient(500px 360px at 50% 105%,rgba(251,146,60,.4),transparent 70%),radial-gradient(360px 260px at 0% 0%,rgba(255,255,255,.7),transparent 70%)}
.emblem{border-radius:50%;background:linear-gradient(145deg,#fde68a,#f59e0b);color:#5a3200;border:3px solid #fff;box-shadow:0 10px 28px rgba(245,158,11,.35)}
.cname{color:#92580a}.badge{background:rgba(255,255,255,.7);border:1px solid #f1c27a;color:#92580a}
h1{color:#5a3200}
.sub{color:#6f4a1c}
.btn{border-radius:999px;background:linear-gradient(135deg,#f59e0b,#d97706);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#e9b35c,transparent)}
.feat{border-radius:20px;background:rgba(255,255,255,.65);border:1px solid #f4d9a0;box-shadow:0 8px 22px rgba(180,120,20,.1)}
.feat i{border-radius:50%;background:linear-gradient(135deg,#fde68a,#fbbf24)}.feat i svg{stroke:#5a3200}
.feat b{color:#5a3200}.feat span{color:#7a5a2c}.foot{color:#a98250}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(245,158,11,.4),0 10px 24px rgba(180,100,10,.25)}50%{box-shadow:0 0 22px rgba(245,158,11,.55),0 10px 28px rgba(180,100,10,.3)}}
`,

'forest-mist': `
body{background:linear-gradient(180deg,#07150f,#0f2a1d 60%,#143626);color:#e7f5ec;background-attachment:fixed}
.bg{background:radial-gradient(520px 300px at 50% 0%,rgba(110,231,183,.18),transparent 70%),linear-gradient(180deg,transparent 50%,rgba(200,240,220,.06))}
.emblem{border-radius:34% 66% 62% 38%/40% 40% 60% 60%;background:rgba(255,255,255,.08);border:1px solid rgba(167,243,208,.5);color:#a7f3d0;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.cname{color:#86d9b4}.badge{background:rgba(110,231,183,.1);border:1px solid rgba(110,231,183,.4);color:#a7f3d0}
h1{color:#f0fff6}
.sub{color:#a9cfbb}
.btn{border-radius:26px 8px 26px 8px;background:linear-gradient(135deg,#34d399,#059669);color:#032016}
.divider{background:linear-gradient(90deg,transparent,#6ee7b7,transparent)}
.feat{border-radius:24px 8px 24px 8px;background:rgba(255,255,255,.06);border:1px solid rgba(167,243,208,.25);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.feat i{border-radius:50%;background:rgba(110,231,183,.15)}.feat i svg{stroke:#6ee7b7}
.feat b{color:#fff}.feat span{color:#93bda8}.foot{color:#4f7f68}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(52,211,153,.4),0 10px 24px rgba(0,0,0,.45)}50%{box-shadow:0 0 22px rgba(52,211,153,.55),0 10px 28px rgba(0,0,0,.5)}}
`,

'rose-quartz': `
body{background:linear-gradient(160deg,#fff1f3,#ffe4ec 50%,#f5d9f0);color:#4a1d33;background-attachment:fixed}
.bg{background:radial-gradient(420px 300px at 10% 0%,rgba(251,113,133,.25),transparent 70%),radial-gradient(460px 340px at 100% 100%,rgba(192,132,252,.22),transparent 70%)}
.emblem{border-radius:28px;background:linear-gradient(145deg,#fda4af,#f472b6);color:#fff;border:3px solid rgba(255,255,255,.85);box-shadow:0 12px 30px rgba(244,114,182,.35)}
.cname{color:#be185d}.badge{background:rgba(255,255,255,.75);border:1px solid #fbcfe8;color:#be185d}
h1{color:#831843}
.sub{color:#7d4a63}
.btn{border-radius:22px;background:linear-gradient(135deg,#fb7185,#ec4899 60%,#c026d3);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#f9a8d4,transparent)}
.feat{border-radius:22px;background:rgba(255,255,255,.72);border:1px solid #fbcfe8;box-shadow:0 8px 24px rgba(190,24,93,.08)}
.feat i{border-radius:16px;background:linear-gradient(135deg,#ffe4e6,#fbcfe8)}.feat i svg{stroke:#be185d}
.feat b{color:#831843}.feat span{color:#8a5a73}.foot{color:#b8849e}
@keyframes nxglow{0%,100%{box-shadow:0 0 14px rgba(236,72,153,.35),0 10px 24px rgba(190,24,93,.22)}50%{box-shadow:0 0 22px rgba(236,72,153,.5),0 10px 28px rgba(190,24,93,.28)}}
`,

'matrix-code': `
body{background:#000;color:#b6ffcb;font-family:'Courier New',ui-monospace,Menlo,monospace}
.bg{background:repeating-linear-gradient(0deg,rgba(0,255,100,.05) 0 2px,transparent 2px 4px),radial-gradient(600px 400px at 50% 0%,rgba(0,255,100,.12),transparent 70%)}
.emblem{border-radius:4px;border:2px solid #22ff77;color:#22ff77;background:rgba(0,255,100,.06);box-shadow:0 0 16px rgba(34,255,119,.3)}
.cname{color:#22ff77;letter-spacing:.34em}.badge{border-radius:2px;border:1px solid #22ff77;color:#22ff77;background:transparent}
h1{color:#d9ffe6;font-weight:700;text-shadow:0 0 12px rgba(34,255,119,.5)}
.sub{color:#7fd9a0}
.btn{border-radius:4px;border:2px solid #22ff77;background:rgba(0,255,100,.08);color:#22ff77;font-family:inherit}
.divider{background:linear-gradient(90deg,transparent,#22ff77,transparent)}
.feat{border-radius:2px;background:rgba(0,255,100,.04);border:1px solid rgba(34,255,119,.35)}
.feat i{border-radius:2px;border:1px solid rgba(34,255,119,.5)}.feat i svg{stroke:#22ff77}
.feat b{color:#d9ffe6}.feat span{color:#6fc490}.foot{color:#2f8f55}
@keyframes nxglow{0%,100%{box-shadow:0 0 10px rgba(34,255,119,.3)}50%{box-shadow:0 0 18px rgba(34,255,119,.48)}}
`,

'lava-lamp': `
body{background:#1a0b2e;color:#fff}
.bg{background:radial-gradient(340px 340px at 20% 20%,rgba(251,113,133,.55),transparent 70%),radial-gradient(380px 380px at 80% 40%,rgba(249,115,22,.45),transparent 70%),radial-gradient(360px 360px at 40% 90%,rgba(168,85,247,.5),transparent 70%);filter:blur(10px);animation:nxlava 16s ease-in-out infinite alternate}
.emblem{border-radius:50%;background:linear-gradient(145deg,#fb7185,#a855f7);color:#fff;box-shadow:0 0 28px rgba(251,113,133,.4)}
.cname{color:#fbcfe8}.badge{background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.4);color:#fff}
h1{color:#fff;text-shadow:0 6px 28px rgba(26,11,46,.5)}
.sub{color:#eadcf5}
.btn{border-radius:999px;background:linear-gradient(135deg,#fb7185,#f97316 55%,#facc15);color:#2a0a22}
.divider{background:linear-gradient(90deg,transparent,#fda4af,transparent)}
.feat{border-radius:26px;background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.25);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px)}
.feat i{border-radius:50%;background:rgba(255,255,255,.2)}.feat i svg{stroke:#fff}
.feat b{color:#fff}.feat span{color:#e7d6f2}.foot{color:#c9a9de}
@keyframes nxglow{0%,100%{box-shadow:0 0 16px rgba(251,113,133,.4),0 10px 26px rgba(26,11,46,.5)}50%{box-shadow:0 0 26px rgba(249,115,22,.5),0 10px 30px rgba(26,11,46,.55)}}
@keyframes nxlava{to{transform:translate3d(0,-24px,0) scale(1.08)}}
`,

'newsprint': `
body{background:#f3efe6;color:#111;font-family:Georgia,'Times New Roman',serif;background-image:repeating-linear-gradient(0deg,rgba(0,0,0,.025) 0 1px,transparent 1px 3px)}
.bg{display:none}
.emblem{border-radius:0;background:#111;color:#f3efe6}
.cname{letter-spacing:.3em;font-weight:800}.badge{border-radius:0;background:#c1121f;color:#fff;letter-spacing:.18em}
h1{font-weight:900;text-transform:uppercase;line-height:1;border-top:4px double #111;border-bottom:4px double #111;padding:14px 0;letter-spacing:.01em}
.sub{color:#2b2b2b;font-style:italic}
.btn{border-radius:0;background:#c1121f;color:#fff;border:2px solid #111;box-shadow:5px 5px 0 #111;text-transform:uppercase}
.divider{height:3px!important;background:#111}
.feat{border-radius:0;background:transparent;border-bottom:1px solid #111;padding:14px 4px}
.feat i{border-radius:0;background:#111}.feat i svg{stroke:#f3efe6}
.feat b{color:#111;text-transform:uppercase;letter-spacing:.04em}.feat span{color:#333}.foot{color:#555}
@keyframes nxglow{0%,100%{box-shadow:5px 5px 0 #111}50%{box-shadow:7px 7px 0 #111}}
`,

'carbon-steel': `
body{background:#0e0f12;color:#eceff4}
.bg{background:repeating-linear-gradient(45deg,rgba(255,255,255,.025) 0 4px,transparent 4px 8px),radial-gradient(520px 320px at 50% -40px,rgba(251,146,60,.2),transparent 70%)}
.emblem{border-radius:12px;border:2px solid #f97316;background:linear-gradient(145deg,#2a2d34,#15171b);color:#fb923c;box-shadow:0 0 20px rgba(249,115,22,.25)}
.cname{color:#9aa3b2}.badge{border-radius:6px;background:rgba(249,115,22,.12);border:1px solid rgba(249,115,22,.5);color:#fdba74}
h1{background:linear-gradient(180deg,#fff,#cbd2de 60%,#8b94a5);-webkit-background-clip:text;background-clip:text;color:transparent;text-transform:uppercase}
.sub{color:#a1a9b8}
.btn{border-radius:10px;background:linear-gradient(135deg,#fb923c,#ea580c 60%,#9a3412);color:#fff}
.divider{background:linear-gradient(90deg,transparent,#f97316,transparent)}
.feat{border-radius:12px;background:linear-gradient(160deg,#1a1c21,#121317);border:1px solid #2c3038;border-left:3px solid #f97316}
.feat i{border-radius:8px;background:rgba(249,115,22,.12)}.feat i svg{stroke:#fb923c}
.feat b{color:#fff}.feat span{color:#9199a8}.foot{color:#5c6472}
@keyframes nxglow{0%,100%{box-shadow:0 0 12px rgba(249,115,22,.35),0 10px 24px rgba(0,0,0,.5)}50%{box-shadow:0 0 20px rgba(249,115,22,.5),0 10px 28px rgba(0,0,0,.55)}}
`
};

const NX_LIST = [
    { key: 'royal-purple',    name: 'Royal Purple',    tagline: 'Deep violet with glowing gold accents' },
    { key: 'cyber-pink',      name: 'Cyber Pink',      tagline: 'Hot pink and electric blue neon' },
    { key: 'ocean-wave',      name: 'Ocean Wave',      tagline: 'Cool aqua glass with a deep sea glow' },
    { key: 'sunset-glow',     name: 'Sunset Glow',     tagline: 'Warm orange to magenta sunset' },
    { key: 'emerald-luxe',    name: 'Emerald Luxe',    tagline: 'Rich emerald green with gold trim' },
    { key: 'crimson-fire',    name: 'Crimson Fire',    tagline: 'Bold red and black with a fiery button' },
    { key: 'aurora-borealis', name: 'Aurora Borealis', tagline: 'Animated northern lights colors' },
    { key: 'glass-frost',     name: 'Glass Frost',     tagline: 'Light, icy frosted glass' },
    { key: 'retro-wave',      name: 'Retro Wave',      tagline: '80s synthwave grid and chrome text' },
    { key: 'midnight-blue',   name: 'Midnight Blue',   tagline: 'Navy night sky with silver shine' },
    { key: 'candy-pop',       name: 'Candy Pop',       tagline: 'Playful, bright and bubbly' },
    { key: 'mono-bold',       name: 'Mono Bold',       tagline: 'Black, white and yellow, loud and clean' },
    { key: 'zen-garden',      name: 'Zen Garden',      tagline: 'Calm sage green, soft and peaceful' },
    { key: 'blueprint',       name: 'Blueprint',       tagline: 'Technical drawing lines on deep blue' },
    { key: 'galaxy-dust',     name: 'Galaxy Dust',     tagline: 'Starry deep space with a soft cosmic glow' },
    { key: 'golden-hour',     name: 'Golden Hour',     tagline: 'Warm cream and amber, like late sunlight' },
    { key: 'forest-mist',     name: 'Forest Mist',     tagline: 'Dark forest green with misty glass cards' },
    { key: 'rose-quartz',     name: 'Rose Quartz',     tagline: 'Soft pink and lilac, gentle and elegant' },
    { key: 'matrix-code',     name: 'Matrix Code',     tagline: 'Black terminal with green scan lines' },
    { key: 'lava-lamp',       name: 'Lava Lamp',       tagline: 'Slow, smooth drifting color blobs' },
    { key: 'newsprint',       name: 'Newsprint',       tagline: 'Editorial newspaper look, bold and clean' },
    { key: 'carbon-steel',    name: 'Carbon Steel',    tagline: 'Graphite carbon with a hot orange accent' }
];
NX_LIST.forEach(t => LANDING_TEMPLATES.push(t));
Object.keys(NX).forEach(k => { THEMES[k] = NX[k]; });
const NX_KEYS = new Set(NX_LIST.map(t => t.key));

// ONE renderer for everything: the preview iframe, ?preview=1 and the real published page.
//   input: name, logoUrl, button, ... (content)         opts.live: { head, bodyEnd, afterButton } turns the JOIN button into a tracked <button data-join>
function renderLandingTemplate(key, input, opts) {
    const tpl = findTemplate(key);
    if (!tpl) return null;

    const d = Object.assign({}, SAMPLE, input || {});
    const initial = esc((Array.from(String(d.name).trim())[0] || 'G').toUpperCase());

    const live = opts && opts.live ? opts.live : null;
    const logo = safeImg(d.logoUrl);
    const emblem = logo ? `<img src="${esc(logo)}" alt="" referrerpolicy="no-referrer">` : `<span>${initial}</span>`;
    const joinBtn = live
        ? `<button type="button" class="btn" id="heroBtn" data-join><span class="spin"></span><span class="ic">${PLANE}</span><span class="lbl">${esc(d.button)}</span></button>${live.afterButton || ''}<p class="hint" id="hint"></p>`
        : `<a class="btn" href="${esc(safeLink(d.link))}" target="_blank" rel="noopener">${PLANE}<span>${esc(d.button)}</span></a>`;

    const feats = (d.features || []).slice(0, 3).map((f, i) =>
        `<div class="feat"><i>${ICONS[i % ICONS.length]}</i><div><b>${esc(f.title)}</b><span>${esc(f.text)}</span></div></div>`
    ).join('');

    const body = `
<div class="bg"></div>
<main class="wrap">
  <div class="emblem">${emblem}</div>
  <div class="cname">${esc(d.name)}</div>
  <div class="badge">${esc(d.badge)}</div>
  <h1>${esc(d.headline)}</h1>
  <p class="sub">${esc(d.sub)}</p>
  ${joinBtn}
  <div class="divider"></div>
  <div class="feats">${feats}</div>
  <div class="foot">${esc(d.name)} &middot; POWERED BY GDX STORE</div>
</main>`;

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${live ? esc(d.name) : esc(d.headline) + ' - ' + esc(tpl.name)}</title>
${live ? '<meta name="robots" content="noindex">' : ''}
<style>${BASE_CSS}${NX_KEYS.has(key) ? NX_BASE : ''}${THEMES[key]}${RESP_CSS}${live ? LIVE_CSS : ''}</style>
${live && live.head ? live.head : ''}
</head>
<body class="t-${esc(key)}${NX_KEYS.has(key) ? ' nx' : ''}">${body}${live && live.bodyEnd ? live.bodyEnd : ''}</body>
</html>`;
}

module.exports = { LANDING_TEMPLATES, findTemplate, renderLandingTemplate, safeImg };
