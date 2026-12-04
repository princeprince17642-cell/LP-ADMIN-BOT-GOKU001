# /start message + your own buttons (admin only)

**Setup (once):** Railway → Variables → `ADMIN_TELEGRAM_ID=<your id>`, then redeploy.

## Set the message
1. In a private chat with the bot, send the message you want people to see on /start (text, photo, video, formatting...).
2. **Reply to it with `/set`**, and write your buttons on the lines after `/set`:

```
/set
Open Store | https://example.com
Channel | t.me/mychannel && Support | @mysupport
```

- One line = one row. `&&` puts several buttons in the same row.
- Link can be `https://...`, `t.me/...`, `@username`, or the word `dashboard` (opens the Mini App).
- Button labels are shown in **bold** automatically. Start a label with `~` to keep it plain.
- **No button is added automatically.** Only the buttons you write are sent. If you want the old dashboard button, add `Open Dashboard | dashboard`.

## Other commands
- `/set your text` (+ button lines) - set a plain text message directly.
- `/buttons <lines>` - change only the buttons, keep the message.
- `/nobuttons` - remove all buttons (/start sends only your message).
- `/reset` - back to the built-in welcome (that one keeps its Open Dashboard button).

The bot shows a preview before saving; if Telegram rejects something nothing is saved.
Security is unchanged: only the admin id, only in a private chat, only with Telegram's secret header.

## Automatic buttons + menu button (update)
- If the message you reply to with `/set` already has buttons (for example you forwarded it from another bot or channel), those **link / Mini App buttons are copied automatically** - no extra typing. Callback buttons are skipped (they only work in the bot that made them). Buttons typed after `/set` override the copied ones.
- **Menu button** (the button next to the message bar): `/menu Open Store | https://your-link.com` (or `| dashboard`). Link must be https. `/nomenu` resets it.
