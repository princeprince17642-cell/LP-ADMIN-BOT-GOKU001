# Changes: deposit limits, admin approve, 10 new landing themes

1. Deposit limits: Rs 100 minimum, Rs 5,000 maximum for UPI-QR and USDT BEP20 (1 to 50 USDT at 1 USDT = Rs 100). Presets updated (UPI 100/500/1000/2000/3000/5000, USDT 1/5/10/20/30/50). If `PAY_MIN_INR` / `PAY_MAX_INR` are set on Railway they override these defaults, so delete or change them there.
2. Admin: APPROVE button now also appears on PENDING deposits (before, only REJECT showed until the user sent a UTR/TXID). Optional UTR/TXID box (duplicate-protected), extra confirmation if none is entered, audit trail. Status notice on the admin payments page shows whether UPI/USDT are manual or automatic.
3. Automatic approval: UPI is manual (no gateway exists in this project). USDT BEP20 is automatic only when `BSC_RPC_URL` (new, free) or a paid-plan `BLOCKCHAIN_EXPLORER_API_KEY` is set. See PAYMENTS.md.
4. Landing pages: 10 new designs (Zen Garden, Blueprint, Galaxy Dust, Golden Hour, Forest Mist, Rose Quartz, Matrix Code, Lava Lamp, Newsprint, Carbon Steel) = 26 total. Glow of the existing 12 extra designs reduced (~40% smaller radius, ~25% dimmer) and the button pulse slowed (2.4s to 4.6s) for a smoother look.
5. Tests: unit 69/69 (mocked), browser e2e 10/10 (mocked backend, real Chromium). NOT run: real PostgreSQL, real Telegram, real blockchain node.
