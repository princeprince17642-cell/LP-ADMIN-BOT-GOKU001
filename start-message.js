'use strict';
// Admin-controlled /start message for the main bot.
//   Admin (ADMIN_TELEGRAM_ID, private chat only) sends the bot any message (text, photo, video, formatted...),
//   then REPLIES to that message with /set  -> that message becomes the reply everyone gets on /start.
//   /reset restores the built-in welcome. NO button is added automatically to your custom message: only the buttons YOU define
//   (in /set or /buttons, one "Label | link" per line) are attached. The built-in default welcome (when nothing is set) keeps its Open Dashboard button.
// Security: admin commands are accepted ONLY when (a) the sender id equals ADMIN_TELEGRAM_ID, (b) it is a private chat, and
//   (c) the request carries Telegram's webhook secret header (set via setWebhook secret_token) - a forged POST to the webhook URL cannot change anything.
const crypto = require('crypto');
const SETTING_KEY = 'start_message';
const MENU_KEY = 'menu_button';

function webhookSecret(botToken, override) {
    if (override && /^[A-Za-z0-9_-]{16,256}$/.test(override)) return override;
    return crypto.createHmac('sha256', String(botToken || '')).update('admin-bot-webhook-v1').digest('hex');
}
function secretMatches(header, expected) {
    if (!header || !expected) return false;
    const a = crypto.createHash('sha256').update(String(header)).digest();
    const b = crypto.createHash('sha256').update(String(expected)).digest();
    return crypto.timingSafeEqual(a, b);
}
function parseCommand(text) {
    const m = /^\/([A-Za-z0-9_]+)(?:@[A-Za-z0-9_]+)?(?:\s+([\s\S]*))?$/.exec(String(text || '').trim());
    return m ? { name: m[1].toLowerCase(), arg: (m[2] || '').trim() } : null;
}

// ---- custom buttons -------------------------------------------------------------------------------------------------
// Admin syntax (one button per line, "&&" puts several buttons on the same row):
//   Open Store | https://example.com
//   Channel | t.me/mychannel && Support | @mysupport
//   Open Dashboard | dashboard          <- opens the Mini App (the old automatic button), only if YOU add it
// Labels are shown in bold automatically (Telegram cannot bold button text, so bold Unicode letters are used).
// Start a label with ~ to keep it plain.
function boldText(str) {
    let out = '';
    for (const ch of String(str)) {
        const c = ch.codePointAt(0);
        if (c >= 65 && c <= 90) out += String.fromCodePoint(0x1D5D4 + (c - 65));        // A-Z
        else if (c >= 97 && c <= 122) out += String.fromCodePoint(0x1D5EE + (c - 97));  // a-z
        else if (c >= 48 && c <= 57) out += String.fromCodePoint(0x1D7EC + (c - 48));   // 0-9
        else out += ch;
    }
    return out;
}
const STYLE_ALIASES = { blue: 'primary', primary: 'primary', green: 'success', success: 'success', red: 'danger', danger: 'danger' };
function normalizeStyle(v) { return STYLE_ALIASES[String(v || '').trim().toLowerCase()] || null; }
function normalizeUrl(raw) {
    let u = String(raw || '').trim();
    if (!u) return null;
    if (/^dashboard$/i.test(u)) return { dashboard: true };
    let forced = null;
    if (/^link:/i.test(u)) { forced = 'link'; u = u.slice(5).trim(); }           // link:https://x.com  -> plain link
    else if (/^app:/i.test(u)) { forced = 'app'; u = u.slice(4).trim(); }        // app:https://x.com   -> Mini App
    if (/^@[A-Za-z0-9_]{4,}$/.test(u)) return { url: 'https://t.me/' + u.slice(1) };
    if (/^(t\.me|telegram\.me)\//i.test(u)) u = 'https://' + u;
    if (/^tg:\/\/\S+$/i.test(u)) return { url: u };
    if (!/^https?:\/\/[^\s]+\.[^\s]+$/i.test(u)) return null;
    const isTelegramLink = /^https?:\/\/(t|telegram)\.me\//i.test(u);
    // your own https website opens as a real Mini App (Start dialog + Mini App icon) unless you force link:
    if (/^https:\/\//i.test(u) && !isTelegramLink && forced !== 'link') return { webapp: u };
    if (forced === 'app') return null;                                             // app: needs https and not a t.me link
    return { url: u };
}
// -> { rows: [[{text,url|dashboard}]], rest: [non-button lines], errors: [string] }
function parseButtons(src) {
    const rows = [], rest = [], errors = [];
    let count = 0;
    for (const lineRaw of String(src || '').split(/\r?\n/)) {
        const line = lineRaw.trim();
        if (!line) { rest.push(lineRaw); continue; }
        if (line.indexOf('|') === -1) { rest.push(lineRaw); continue; }
        const row = [];
        for (const part of line.split('&&')) {
            const seg = part.split('|').map(x => x.trim());          // Label | link | optional colour (blue/green/red) | optional emoji id (digits)
            let label = seg[0] || '';
            const target = seg.length >= 2 ? normalizeUrl(seg[1]) : null;
            let style = null, icon = null, extraOk = seg.length <= 4;
            for (const x of seg.slice(2)) {
                if (normalizeStyle(x) && !style) style = normalizeStyle(x);
                else if (/^\d{5,30}$/.test(x) && !icon) icon = x;
                else extraOk = false;
            }
            if (!label || !target || !extraOk) { errors.push(line); row.length = 0; break; }
            if (label.startsWith('~')) label = label.slice(1).trim();
            else label = boldText(label.replace(/^\*\*(.+)\*\*$/, '$1'));
            row.push(Object.assign({ text: label.slice(0, 60) }, target, style ? { style } : {}, icon ? { icon } : {}));
            count++;
        }
        if (row.length) rows.push(row.slice(0, 4));
    }
    if (count > 24) errors.push('too many buttons (max 24)');
    return { rows: rows.slice(0, 12), rest, errors };
}
// Buttons that are already attached to the message the admin replies to (e.g. a message forwarded from another bot/channel).
// Only link and Mini App buttons are kept: callback buttons only work inside the bot that created them, so they would be dead here.
function extractMarkup(markup) {
    const rows = []; let kept = 0, skipped = 0;
    const src = markup && Array.isArray(markup.inline_keyboard) ? markup.inline_keyboard : [];
    for (const r of src) {
        const row = [];
        for (const b of r) {
            if (b && b.text && b.url) { row.push(Object.assign({ text: String(b.text), url: b.url }, normalizeStyle(b.style) ? { style: normalizeStyle(b.style) } : {}, b.icon_custom_emoji_id ? { icon: String(b.icon_custom_emoji_id) } : {})); kept++; }
            else if (b && b.text && b.web_app && b.web_app.url) { row.push(Object.assign({ text: String(b.text), webapp: b.web_app.url }, normalizeStyle(b.style) ? { style: normalizeStyle(b.style) } : {}, b.icon_custom_emoji_id ? { icon: String(b.icon_custom_emoji_id) } : {})); kept++; }
            else skipped++;
        }
        if (row.length) rows.push(row);
    }
    return { rows, kept, skipped };
}
function buildMarkup(buttons, webAppUrl) {
    if (!Array.isArray(buttons) || !buttons.length) return undefined;
    const kb = buttons.map(row => row.map(b => {
        const o = b.dashboard ? { text: b.text, web_app: { url: webAppUrl } }
            : (b.webapp ? { text: b.text, web_app: { url: b.webapp } } : { text: b.text, url: b.url });
        if (b.icon) o.icon_custom_emoji_id = b.icon;    // emoji shown on the left of the label
        if (b.style) o.style = b.style;                  // same colour as the original button (blue / green / red)
        return o;
    }));
    return { inline_keyboard: kb };
}
function dashboardKeyboard(webAppUrl) {
    return { inline_keyboard: [[{ text: '🚀 Open Dashboard', web_app: { url: webAppUrl } }]] };
}
function defaultPayload(chatId, webAppUrl) {
    return {
        chat_id: chatId,
        text: '⚡ *Welcome to GOKU AGENCY STORE* \n\nClick the button below to open your high-end dashboard:',
        parse_mode: 'Markdown',
        reply_markup: dashboardKeyboard(webAppUrl)
    };
}

// deps: tg(method, payload)->Promise<{ok,...}>, getSetting(key), setSetting(key,value), delSetting(key), adminId, webAppUrl, log
function createHandler(deps) {
    const { tg, getSetting, setSetting, delSetting, webAppUrl } = deps;
    const adminId = String(deps.adminId || '').trim();
    const log = deps.log || function () {};

    async function sendDefault(chatId) { await tg('sendMessage', defaultPayload(chatId, webAppUrl)); }

    // Sends the admin's message with ONLY the admin's own buttons (nothing is added automatically). Returns Telegram's response.
    async function sendCustom(chatId, cfg) {
        const kb = buildMarkup(cfg.buttons, webAppUrl);
        const extra = kb ? { reply_markup: kb } : {};
        if (cfg.kind === 'text') return tg('sendMessage', Object.assign({ chat_id: chatId, text: cfg.text }, extra));
        return tg('copyMessage', Object.assign({ chat_id: chatId, from_chat_id: cfg.chatId, message_id: cfg.messageId }, extra));
    }

    async function onStart(chatId) {
        let cfg = null;
        try { cfg = await getSetting(SETTING_KEY); } catch (e) { log('start_setting_read_failed', e.message); }
        if (cfg && (cfg.kind === 'text' || cfg.kind === 'copy')) {
            try { const r = await sendCustom(chatId, cfg); if (r && r.ok) return 'start-custom'; } catch (e) { log('start_custom_failed', e.message); }
            log('start_custom_unavailable_using_default', cfg.kind);   // e.g. the saved source message was deleted
        }
        await sendDefault(chatId);
        return 'start-default';
    }

    const FORMAT_HELP = 'Button format - one button per line:\nOpen Store | https://example.com\nChannel | t.me/mychannel && Support | @mysupport   (two buttons in one row)\nOpen Dashboard | dashboard   (opens the Mini App)\nColour (optional 3rd part): Open Store | dashboard | green   (blue / green / red)\nIcon on the left (optional last part): Open Panel | dashboard | green | <emoji id from /emojiid>';
    function fail(chatId, r) { return tg('sendMessage', { chat_id: chatId, text: '❌ Telegram rejected it: ' + ((r && r.description) || 'unknown error') + '\nNothing was saved.' }); }

    async function onAdmin(m, cmd) {
        const chatId = m.chat.id;
        if (cmd.name === 'reset') {
            await delSetting(SETTING_KEY);
            await tg('sendMessage', { chat_id: chatId, text: '✅ /start message reset to the default welcome.' });
            return 'reset';
        }
        if (cmd.name === 'nobuttons' || cmd.name === 'buttons') {
            const cur = await getSetting(SETTING_KEY);
            if (!cur || (cur.kind !== 'text' && cur.kind !== 'copy')) {
                await tg('sendMessage', { chat_id: chatId, text: 'First set your /start message (reply to a message with /set), then add buttons.' });
                return 'buttons-no-message';
            }
            let buttons = [];
            if (cmd.name === 'buttons') {
                const p = parseButtons(cmd.arg);
                if (p.errors.length || !p.rows.length) {
                    await tg('sendMessage', { chat_id: chatId, text: '❌ ' + (p.errors.length ? 'Could not read: ' + p.errors.join(' / ') : 'No buttons found.') + '\n\n' + FORMAT_HELP });
                    return 'buttons-invalid';
                }
                buttons = p.rows;
            }
            const next = Object.assign({}, cur, { buttons, savedAt: new Date().toISOString() });
            const r = await sendCustom(chatId, next);
            if (!(r && r.ok)) { await fail(chatId, r); return 'buttons-rejected'; }
            await setSetting(SETTING_KEY, next);
            await tg('sendMessage', { chat_id: chatId, text: buttons.length ? '✅ Buttons saved (preview above).' : '✅ Buttons removed - /start now sends only your message.' });
            return buttons.length ? 'buttons-saved' : 'buttons-cleared';
        }
        if (cmd.name === 'emojiid') {
            const found = [];
            const scan = (msg) => {
                if (!msg) return;
                const txt = msg.text || msg.caption || '';
                for (const e of (msg.entities || msg.caption_entities || [])) {
                    if (e.type === 'custom_emoji' && e.custom_emoji_id) {
                        // offsets are in UTF-16 units, same as JS string indexes
                        found.push((txt.substr(e.offset, e.length) || '•') + '  ' + e.custom_emoji_id);
                    }
                }
            };
            scan(m.reply_to_message); scan(m);
            await tg('sendMessage', { chat_id: chatId, text: found.length
                ? 'Custom emoji IDs (copy the number into a button as the last part):\n\n' + found.join('\n') + '\n\nExample:\nOpen Panel | dashboard | green | ' + found[0].split('  ')[1]
                : 'No premium/custom emoji found. Send me a message that contains the animated (custom) emoji you want, then reply to it with /emojiid.' });
            return 'emojiid';
        }
        if (cmd.name === 'link') {
            let uname = '';
            try { const me = await tg('getMe', {}); uname = me && me.ok && me.result && me.result.username ? me.result.username : ''; } catch (e) { log('getme_failed', e.message); }
            await tg('sendMessage', { chat_id: chatId, text: 'Your links:\n\n🏪 Dashboard / Store (Mini App): ' + webAppUrl + '\n🤖 Bot link: ' + (uname ? 'https://t.me/' + uname : '(could not read bot username)') + '\n\nShare the bot link with people. To open your store from a button you do not need any link: write "| dashboard" (or just /menu Open Store).' });
            return 'link';
        }
        if (cmd.name === 'nomenu') {
            const r = await tg('setChatMenuButton', { menu_button: { type: 'default' } });
            if (!(r && r.ok)) { await fail(chatId, r); return 'menu-rejected'; }
            await delSetting(MENU_KEY);
            await tg('sendMessage', { chat_id: chatId, text: '✅ Menu button (next to the message bar) reset to default.' });
            return 'menu-cleared';
        }
        if (cmd.name === 'menu') {
            const i = cmd.arg.lastIndexOf('|');
            // No link given -> the button opens your own main dashboard (Mini App)
            let label = (i === -1 ? cmd.arg : cmd.arg.slice(0, i)).trim();
            const target = i === -1 ? { dashboard: true } : normalizeUrl(cmd.arg.slice(i + 1));
            const url = target && (target.dashboard ? webAppUrl : (target.webapp || target.url));
            if (!label || !url || !/^https:\/\//i.test(url)) {
                await tg('sendMessage', { chat_id: chatId, text: 'Menu button = the button next to the message bar.\\nUse:\\n/menu Open Store | https://your-store-link.com\\n/menu Open Store   (no link needed - opens your own main dashboard)\\n\\nThe link must be https:// and opens inside Telegram as a Mini App/web page (t.me links do not work here).\\n/nomenu - back to default' });
                return 'menu-help';
            }
            label = label.startsWith('~') ? label.slice(1).trim() : boldText(label.replace(/^\*\*(.+)\*\*$/, '$1'));
            label = Array.from(label).slice(0, 32).join('');
            const r = await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: label, web_app: { url } } });
            if (!(r && r.ok)) { await fail(chatId, r); return 'menu-rejected'; }
            await setSetting(MENU_KEY, { text: label, url, savedAt: new Date().toISOString() });
            await tg('sendMessage', { chat_id: chatId, text: '✅ Menu button set to "' + label + '" for all users. (Users may need to reopen the chat to see it.)' });
            return 'menu-saved';
        }
        // /set  (reply to a message, or "/set text...", optionally followed by button lines)
        const replied = m.reply_to_message;
        if (replied && replied.message_id) {
            const p = parseButtons(cmd.arg);
            if (p.errors.length || p.rest.some(l => l.trim())) {
                const bad = p.errors.concat(p.rest.filter(l => l.trim()));
                await tg('sendMessage', { chat_id: chatId, text: '❌ Could not read: ' + bad.join(' / ') + '\n\n' + FORMAT_HELP });
                return 'set-invalid';
            }
            const cap = extractMarkup(replied.reply_markup);
            const buttons = p.rows.length ? p.rows : cap.rows;     // lines typed after /set win; otherwise the message's own buttons are copied automatically
            const cfg = { kind: 'copy', chatId: replied.chat ? replied.chat.id : chatId, messageId: replied.message_id, buttons, savedAt: new Date().toISOString() };
            const r = await sendCustom(chatId, cfg);
            if (!(r && r.ok)) { await fail(chatId, r); return 'set-rejected'; }
            await setSetting(SETTING_KEY, cfg);
            let note = '✅ Saved. This message (preview above) is now your /start reply';
            if (p.rows.length) note += ' with the buttons you typed.';
            else if (cap.kept) note += ' with its ' + cap.kept + ' button(s) copied automatically.';
            else note += ' with no buttons (the message had none). Add some with /buttons.';
            if (!p.rows.length && cap.skipped) note += '\n⚠️ ' + cap.skipped + ' button(s) were skipped: they only work inside the bot that made them. Re-add them with /buttons.';
            await tg('sendMessage', { chat_id: chatId, text: note });
            return 'set-saved';
        }
        if (cmd.arg) {
            const p = parseButtons(cmd.arg);
            if (p.errors.length) {
                await tg('sendMessage', { chat_id: chatId, text: '❌ Could not read: ' + p.errors.join(' / ') + '\n\n' + FORMAT_HELP });
                return 'set-invalid';
            }
            const text = p.rest.join('\n').trim().slice(0, 4000);
            if (!text) { await tg('sendMessage', { chat_id: chatId, text: 'Please also write the message text.' }); return 'set-help'; }
            const cfg = { kind: 'text', text, buttons: p.rows, savedAt: new Date().toISOString() };
            const r = await sendCustom(chatId, cfg);
            if (!(r && r.ok)) { await fail(chatId, r); return 'set-rejected'; }
            await setSetting(SETTING_KEY, cfg);
            await tg('sendMessage', { chat_id: chatId, text: '✅ Saved (preview above).' });
            return 'set-saved-text';
        }
        await tg('sendMessage', { chat_id: chatId, text: 'To change the /start message:\n1) send me the message you want (text, photo, video, formatting all work)\n2) reply to that message with /set  - add your buttons on the lines after /set\n\n' + FORMAT_HELP + '\n\nButtons already on your message (e.g. forwarded from another bot) are copied automatically.\n/menu Open Store | https://link - button next to the message bar (/nomenu removes it)\n/buttons <lines> - change only the buttons\n/nobuttons - remove buttons\n/reset - back to the default welcome' });
        return 'set-help';
    }

    return async function handleUpdate(update, ctx) {
        const m = update && update.message;
        if (!m || !m.chat || !m.from) return 'ignored';
        const cmd = parseCommand(m.text || m.caption || '');
        if (!cmd) return 'ignored';
        if (cmd.name === 'start') return onStart(m.chat.id);
        if (cmd.name === 'set' || cmd.name === 'reset' || cmd.name === 'buttons' || cmd.name === 'nobuttons' || cmd.name === 'menu' || cmd.name === 'nomenu' || cmd.name === 'link' || cmd.name === 'emojiid') {
            const isAdmin = adminId && String(m.from.id) === adminId && m.chat.type === 'private';
            if (!isAdmin) return 'ignored';                              // non-admins get no reaction at all
            if (!(ctx && ctx.secretOk)) { log('admin_command_rejected_no_secret', cmd.name); return 'rejected-no-secret'; }
            return onAdmin(m, cmd);
        }
        return 'ignored';
    };
}

module.exports = { normalizeStyle, extractMarkup, parseButtons, buildMarkup, boldText, SETTING_KEY, webhookSecret, secretMatches, parseCommand, defaultPayload, dashboardKeyboard, createHandler };
