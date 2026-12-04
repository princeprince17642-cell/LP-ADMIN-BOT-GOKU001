# Payments (manual UPI + USDT BEP20)

No UPI gateway is integrated (manual verification only). TRC20 is not offered.

## Built-in details (no Railway variables needed)
UPI QR image `assets/upi-qr.png` (UPI ID `ashadevi82928@nyes`, payee Asha Devi), USDT BEP20 wallet `0x427512D7174cb199c29fcFffC5AaeD3d5012aEdd`,
1 USDT = Rs 100, deposits Rs 100 to Rs 5,000 (1 to 50 USDT). Both methods work out of the box.
USDT is **manual approval** (admin: Account > Manage Deposits) unless `BSC_RPC_URL` (free public BSC node, recommended) or `BLOCKCHAIN_EXPLORER_API_KEY` (Etherscan V2 key; BNB Smart Chain needs a PAID Etherscan plan) is set, then it verifies on-chain and approves automatically.
UPI is always manual (no gateway).

## Optional environment variables (override the built-ins)
`UPI_ID`, `UPI_PAYEE_NAME`, `UPI_QR_IMAGE_URL`, `USDT_BEP20_WALLET_ADDRESS`, `USDT_BEP20_TOKEN_CONTRACT`, `USDT_INR_RATE`,
`BSC_RPC_URL`, `PAY_MIN_INR`, `PAY_MAX_INR` (old `DEPOSIT_MIN_INR` / `DEPOSIT_MAX_INR` are ignored), `BLOCKCHAIN_EXPLORER_API_KEY`,
`UPI_PAY_WINDOW_MIN`, `BEP20_PAY_WINDOW_MIN`, `BEP20_MIN_CONFIRMATIONS`, `USDT_BEP20_DECIMALS`, `USDT_AMOUNT_TOLERANCE`, `PAYMENT_PROOF_MAX_BYTES`, `UPI_GATEWAY_WEBHOOK_SECRET`.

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

## Admin approval
Admin > Account > Manage Deposits > open a deposit. **APPROVE** is shown for both `pending` (user has not sent a UTR/TXID) and `verifying` deposits, next to **REJECT**.
For a pending deposit the admin may type the UTR/TXID (validated, must be unique: the same UTR/TXID can never credit two deposits). Approving with no reference asks for an extra confirmation and is audited as `approved_without_reference`.
A deposit is credited once, ever (row lock + unique ledger index); a second tap or replay returns "already approved".
