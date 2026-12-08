# Resell & Earn (GDX STORE)

**Rule of the system:** deposit money (`users.balance`, `deposits`, `transactions`, Account tab) and Resell & Earn money (`earn_*` tables, Earn tab) never mix.
`earn.js` never writes `users.balance`. Withdrawable = commissions + adjustments - pending/approved withdrawals.

## Fixed amounts (no percentage, no EARN_COMMISSION_PERCENT)
Landing page Rs 1,499. With a valid referral code the buyer pays Rs 1,299 (fixed Rs 200 off) and the referrer earns a fixed Rs 200.

## How a referral works
* The buyer enters a code **on each purchase** (field on the BUY NOW form). Existing customers can use it on any new landing page purchase.
* One code per purchase (`order_referrals.order_id` is the primary key). A code can be used on many purchases and by many buyers.
* Refused: own code, unknown code, reciprocal swapping (A used B's code, then B tries A's), more than 3 uses of the same code by one buyer in 24 h.
* The discount is computed server-side inside the same locked transaction that charges the wallet. The paid amount (Rs 1,299) is what is recorded and what is refunded if the bot connection fails.
* The Rs 200 commission is credited only after the purchase fully succeeds (paid + bot connected). A sweeper credits any verified purchase older than 3 minutes that missed it. One commission per order, ever.

## Ledgers (append-only; database triggers block UPDATE/DELETE)
| Ledger | Table |
|---|---|
| Deposits | `deposits`, `transactions` (existing) |
| Commissions | `earn_commissions` |
| Adjustments | `earn_adjustments` (reversal, liability_offset) |
| Withdrawals | `earn_withdrawals` (CHECK >= 500; only pending -> approved/rejected) |
| Reversal records | `earn_reversals` |
| Audit | `earn_audit`, `order_referrals` |

## Withdrawals
UPI, USDT BEP20, USDT TRC20 (address checked: 0x... / Tron base58check). Minimum Rs 500. Admin sees network + full address, pays manually, then approves. Nothing is paid automatically. Rejection needs a reason and returns reserved funds.

## Refunds / reversals
A reversal takes back what is still in available earnings (adjustment row). Any part already withdrawn or reserved becomes an **open liability** (`earn_reversals`): the user's withdrawals are paused, admin cannot approve their pending requests, and the balance never goes negative. Admin resolves it with a note: `offset` (from available earnings), `recovered_manually`, or `waived`. Deposit balances are never touched.

## Admin API
`GET /api/admin/earn/withdrawals`, `POST .../withdrawals/:id/approve|reject`, `POST /api/admin/earn/commissions/:id/reverse`, `GET /api/admin/earn/liabilities`, `POST .../liabilities/:id/resolve`, `GET /api/admin/earn/users/:id`. The same panels are in the Earn tab for the admin.

## Config
`EARN_WITHDRAW_RATE_PER_MIN` (default 6). Nothing else.

## Tests
`DATABASE_URL=postgres://.../scratch_test npm run test:earn` - real server + real PostgreSQL + `tests/fake-net.js` (local Telegram/Meta). **Resets the public schema of that database.**
`python3 tests/ui-render.py OUTDIR` renders the real screens (Playwright/Chromium) - screenshots are in `tests/screenshots/`.
