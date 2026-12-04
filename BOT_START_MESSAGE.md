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
- No link? Just write `/menu Open Store` - the button opens your own main dashboard (same as `| dashboard`).
- **Colours:** if the message you reply to has coloured buttons (blue / green / red), the same colour is kept automatically. For typed buttons add a 3rd part: `Open Store | dashboard | green` (blue, green or red). Needs a recent Telegram app (Feb 2026+); older apps show plain buttons. The menu button next to the message bar cannot be coloured (Telegram does not allow it).
- `/link` - shows your dashboard/store link and your bot link.

## Mini App buttons + icons on the left (update)
- A normal `https://` website written in a button (`Fake Websites | https://site.com`) now opens as a real **Mini App** (Start dialog + Mini App icon), like big bots do. `t.me/...` and `@name` stay normal link buttons (arrow icon). Force a plain link with `link:https://x.com`.
- **Icon on the left of a button** (custom emoji): `/emojiid` (reply to a message containing the animated emoji) gives its number, then add it as the last part: `Open Panel | dashboard | green | 5368324170671202286`.
  Telegram only allows this if the **owner account of the bot has Telegram Premium** (or the bot has a Fragment username). If not allowed, Telegram rejects it, the bot shows the error and saves nothing.
- The Mini App icon on the menu button (next to the message bar) is automatic with `/menu`.
