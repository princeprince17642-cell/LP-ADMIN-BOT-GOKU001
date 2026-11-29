'use strict';
// Admin-controlled /start message for the main bot.
//   Admin (ADMIN_TELEGRAM_ID, private chat only) sends the bot any message (text, photo, video, formatted...),
//   then REPLIES to that message with /set  -> that message becomes the reply everyone gets on /start.
//   /reset restores the built-in welcome. Everyone else's /start is unchanged (same "Open Dashboard" button is always attached).
// Security: admin commands are accepted ONLY when (a) the sender id equals ADMIN_TELEGRAM_ID, (b) it is a private chat, and
//   (c) the request carries Telegram's webhook secret header (set via setWebhook secret_token) - a forged POST to the webhook URL cannot change anything.
const crypto = require('crypto');
const SETTING_KEY = 'start_message';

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

    async function sendCustom(chatId, cfg) {
        const kb = dashboardKeyboard(webAppUrl);
        let r;
        if (cfg.kind === 'text') r = await tg('sendMessage', { chat_id: chatId, text: cfg.text, reply_markup: kb });
        else r = await tg('copyMessage', { chat_id: chatId, from_chat_id: cfg.chatId, message_id: cfg.messageId, reply_markup: kb });
        return !!(r && r.ok);
    }

    async function onStart(chatId) {
        let cfg = null;
        try { cfg = await getSetting(SETTING_KEY); } catch (e) { log('start_setting_read_failed', e.message); }
        if (cfg && (cfg.kind === 'text' || cfg.kind === 'copy')) {
            try { if (await sendCustom(chatId, cfg)) return 'start-custom'; } catch (e) { log('start_custom_failed', e.message); }
            log('start_custom_unavailable_using_default', cfg.kind);   // e.g. the saved source message was deleted
        }
        await sendDefault(chatId);
        return 'start-default';
    }

    async function onAdmin(m, cmd) {
        const chatId = m.chat.id;
        if (cmd.name === 'reset') {
            await delSetting(SETTING_KEY);
            await tg('sendMessage', { chat_id: chatId, text: '✅ /start message reset to the default welcome.' });
            return 'reset';
        }
        // /set
        const replied = m.reply_to_message;
        if (replied && replied.message_id) {
            await setSetting(SETTING_KEY, { kind: 'copy', chatId: replied.chat ? replied.chat.id : chatId, messageId: replied.message_id, savedAt: new Date().toISOString() });
            await tg('sendMessage', { chat_id: chatId, text: '✅ Saved. This message is now your /start reply (the Open Dashboard button is added automatically). Preview below:' });
            await sendCustom(chatId, { kind: 'copy', chatId: replied.chat ? replied.chat.id : chatId, messageId: replied.message_id });
            return 'set-saved';
        }
        if (cmd.arg) {
            await setSetting(SETTING_KEY, { kind: 'text', text: cmd.arg.slice(0, 4000), savedAt: new Date().toISOString() });
            await tg('sendMessage', { chat_id: chatId, text: '✅ Saved. Preview below:' });
            await sendCustom(chatId, { kind: 'text', text: cmd.arg.slice(0, 4000) });
            return 'set-saved-text';
        }
        await tg('sendMessage', { chat_id: chatId, text: 'To change the /start message:\n1) send me the message you want (text, photo, video, formatting all work)\n2) reply to that message with /set\n\nSend /reset to go back to the default welcome.' });
        return 'set-help';
    }

    return async function handleUpdate(update, ctx) {
        const m = update && update.message;
        if (!m || !m.chat || !m.from) return 'ignored';
        const cmd = parseCommand(m.text || m.caption || '');
        if (!cmd) return 'ignored';
        if (cmd.name === 'start') return onStart(m.chat.id);
        if (cmd.name === 'set' || cmd.name === 'reset') {
            const isAdmin = adminId && String(m.from.id) === adminId && m.chat.type === 'private';
            if (!isAdmin) return 'ignored';                              // non-admins get no reaction at all
            if (!(ctx && ctx.secretOk)) { log('admin_command_rejected_no_secret', cmd.name); return 'rejected-no-secret'; }
            return onAdmin(m, cmd);
        }
        return 'ignored';
    };
}

module.exports = { SETTING_KEY, webhookSecret, secretMatches, parseCommand, defaultPayload, dashboardKeyboard, createHandler };
