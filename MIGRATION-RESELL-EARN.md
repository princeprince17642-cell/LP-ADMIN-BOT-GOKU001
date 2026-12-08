# Resell & Earn: backup, migration plan, rollback

## 1. Backup BEFORE deploying (do this first)
```
pg_dump "$DATABASE_URL" --format=custom --file=gdx-before-resell-earn-$(date +%F).dump
```
Keep the previous deployed code (`BACKUP-before-resell-earn.zip` in this delivery is the project exactly as it was before this change).

## 2. What the migration does (automatic at server start, `earn.initSchema`)
Only **new** objects are created (`CREATE TABLE/INDEX IF NOT EXISTS`). **No existing table, column, row, index or constraint is altered, dropped or rewritten.**
New tables: `referral_codes`, `referral_orders`, `referral_commissions`, `referral_adjustments`, `referral_balances`, `referral_withdrawals`, `referral_audit` (+ one append-only trigger on `referral_audit`).
After the tables exist, every existing user is given a unique referral code (`backfillCodes`); new users get theirs on first login.
It is idempotent: restarting the server repeats nothing harmful.

Existing code paths touched (all additive):
* `POST /api/projects` accepts an optional `referralCode`. **Without a code the purchase runs exactly as before and never touches a referral table.**
* `createPaidProject` / `refundPaidProject` take an optional referral argument (attribution row inside the same transaction; cancel on refund).
* `ensureUser` (server.js) creates the user's referral code, best effort (a failure never blocks login).
* `CREDIT_TYPES` was already extended in the admin-center update (`admin_credit`).

## 3. Rollback
Redeploy the previous code. The new tables are ignored by it. To remove them completely (this deletes all referral data):
```
DROP TABLE referral_withdrawals, referral_adjustments, referral_commissions, referral_orders, referral_balances, referral_codes, referral_audit CASCADE;
```
Wallet balances, orders and transactions are never modified by this feature, so nothing else needs undoing.

## 4. Money flow (the separation guarantees)
| | Deposit wallet | Resell & Earn |
|---|---|---|
| Tables | `users.balance`, `transactions`, `deposits` | `referral_balances` + 4 ledgers |
| Source | deposits, gift codes, refunds | commissions credited after a verified, completed purchase (+ audited admin adjustments) |
| Withdrawable | **never** | yes, min ₹500, whole rupees, admin approval |
| Code that touches it | existing code only | `earn.js` only (tests assert it never references the wallet tables) |

Database-level guards: `CHECK (earned + adjusted - reserved - withdrawn >= 0)`, `CHECK (amount >= 500 AND whole rupees)`, `CHECK method IN (upi, usdt_bep20, usdt_trc20)`, `UNIQUE(order_id)` on `referral_orders` and `referral_commissions`, `UNIQUE(user_id, idempotency_key)` on withdrawals, `CHECK (buyer_id <> referrer_id)`, append-only audit trigger.

## 5. Lifecycle
1. Buyer enters a code in Create Landing Page → `POST /api/earn/validate-code` (creates nothing).
2. Purchase: price ₹1,299, order saved, `referral_orders` row `pending` (same DB transaction as the wallet debit).
3. Bot webhook connected = purchase final → `confirmCommission` credits ₹200 to the referrer (`referral_commissions` + `referral_balances.earned_total`). If the bot cannot be connected, the purchase is refunded and the referral row is `cancelled`; no commission exists.
4. If the server stops between 2 and 3, `reconcilePending` (every 5 min, and a button in the admin Overview) settles it from the real order/page state.
5. Withdrawal: request reserves funds → admin Approve → admin Mark paid (reference required) / or Reject (reason required, funds return).
