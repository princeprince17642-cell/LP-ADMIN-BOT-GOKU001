# Payments (manual UPI + USDT BEP20)

No UPI gateway is integrated (manual verification only). TRC20 is not offered.

## Environment variables (Railway)
| Variable | Needed for | Notes |
|---|---|---|
| `UPI_ID` | UPI | e.g. `name@bank`. Without it UPI is disabled and the admin sees a warning |
| `UPI_PAY_WINDOW_MIN` / `BEP20_PAY_WINDOW_MIN` | optional | payment timers, defaults 10 / 30 minutes |
| `UPI_GATEWAY_WEBHOOK_SECRET` | future | enables the signed-webhook receiver (see README 7b) |
| `UPI_PAYEE_NAME` | UPI (optional) | shown in the UPI app |
| `USDT_BEP20_WALLET_ADDRESS` | USDT | your receiving wallet (`0x` + 40 hex) |
| `USDT_BEP20_TOKEN_CONTRACT` | USDT | official USDT BEP20 contract; **you must supply and double-check it** |
| `BLOCKCHAIN_EXPLORER_API_KEY` | USDT | Etherscan API V2 key (works for BNB Smart Chain, chainid 56) |
| `USDT_INR_RATE` | USDT | INR per 1 USDT, e.g. `90`. You set it; nothing is guessed |
| `BEP20_MIN_CONFIRMATIONS` | optional | default 15 |
| `USDT_BEP20_DECIMALS` | optional | default 18 |
| `USDT_AMOUNT_TOLERANCE` | optional | default 0 (exact match) |
| `DEPOSIT_MIN_INR` / `DEPOSIT_MAX_INR` | optional | defaults 10 / 100000 |
| `PAYMENT_PROOF_MAX_BYTES` | optional | default 3 MB (max 5 MB) |
| `BLOCKCHAIN_EXPLORER_API_URL` | optional | default `https://api.etherscan.io/v2/api` |

`SUPPORT_URL` is no longer read: the support link is fixed to https://t.me/iamgoku007.

## Database (additive, runs automatically on start, never deletes/rewrites data)
New columns on `deposits` and `transactions.deposit_id`; new tables `deposit_proofs`, `admin_audit_log`;
unique indexes: one credit per deposit, one UTR/TXID per live/approved deposit, unique open USDT amount.
Existing rows keep working (`method` NULL = legacy deposit). Stored statuses stay `pending / completed / failed`, plus new `verifying`.

## How USDT is matched
Each USDT deposit gets a unique exact amount (cent-rounded up + 0.0001..0.0099). The transaction must pay exactly that amount,
in the configured token, to the configured wallet, on BSC, after the deposit was created, with enough confirmations.
Any other amount is rejected automatically (this stops someone claiming another person's public transfer).

## Tests
`npm test` (unit, mocked DB/explorer/Telegram). `python3 tests/e2e-deposit.py` (real Chromium, needs playwright).
Neither talks to a real database, explorer or Telegram.
