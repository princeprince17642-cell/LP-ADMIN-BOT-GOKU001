# Change the bot's /start message from Telegram (admin only)

**Setup (once):** in Railway → Variables set `ADMIN_TELEGRAM_ID=8343576029` (the same variable the dashboard already uses for admin features) and redeploy.
On start the server re-registers the Telegram webhook with a secret token (derived from `BOT_TOKEN`; or set your own `TELEGRAM_WEBHOOK_SECRET`, 16–256 chars `A-Za-z0-9_-`).

**Use it (in a private chat with the bot, from account 8343576029):**
1. Send the bot the message you want people to see on /start (text, photo, video, formatting, emoji — anything).
2. **Reply to that message with `/set`.** The bot confirms and shows a preview.
Now every user who sends /start gets a copy of that message, and the **🚀 Open Dashboard** button is attached automatically (same button as before).
- `/set your text here` — sets a plain-text message directly.
- `/reset` — back to the original welcome.
- Edit your original message in the chat and the /start reply updates (it is copied live). If you delete that message, /start falls back to the default welcome.

**Security:** anyone else sending /set or /reset gets no reaction; admin commands work only in a private chat, only from the admin id, and only when the request carries Telegram's secret header (so a forged request to the webhook URL cannot change the message).
**Data:** one new table `bot_settings` (created with `CREATE TABLE IF NOT EXISTS`, nothing existing is modified).
**Limits:** photo albums (multi-photo groups) are not supported — use a single message. Not tested against live Telegram (no bot token here): after deploying to staging, send /start, then do the steps above.
