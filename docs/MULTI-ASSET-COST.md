# Multi asset operating cost, measured

OneTill runs one pool contract per asset, not one pool holding every
asset. Each asset therefore carries its own pool deploy, init,
subledger, liability root, watcher delay and guardian decision. This
page measures what that costs on chain, per asset, from the recorded
epoch transactions. Rerun it any time with `npm run asset-cost`,
which re-reads fee_charged from Horizon and fails closed on any
network error.

Measured 30 December 2026 from Stellar testnet Horizon, latest ledger
6518604 at measurement, base fee 100 stroops, base reserve 5,000,000
stroops (0.5 XLM). Fees below are fee_charged in stroops, read live
from the recorded transactions, not estimates.

| Asset pool | Setup | 18 deposits | Per deposit | Anchor | Activate | Withdrawal | Lifecycle total |
|---|---:|---:|---:|---:|---:|---:|---:|
| XLM, hardened judge pool CAEA3S2J…TUEU | deploy 21,187, init 99,078 | not in judge evidence set | not measured here | 54,119 | 4,308 | 8,644 | 187,336 stroops, 0.0187336 XLM, deposits excluded |
| Test issued USDC, not Circle, pool CAFCWUVU…WGCH4KGURKTNGZICUMFW3G | SAC deploy 50,521, issuance 100, pool deploy 14,878, init 38,010 | 216,426 | 12,023 | 26,221 | 3,633 | 8,636 | 358,425 stroops, 0.0358425 XLM |
| Circle testnet USDC, pool CA5PAGIF…FB | DEX acquisition 100, pool deploy 14,878, init 47,910 | 216,429 | 12,023 | 26,221 | 3,633 | 8,636 | 317,807 stroops, 0.0317807 XLM |
| Test issued USDT, not Tether, pool CDS5RATB…5LU | SAC deploy 88,053, issuance 100, pool deploy 23,123, init 110,017 | 292,119 | 16,228 | 60,615 | 4,323 | 8,870 | 587,220 stroops, 0.058722 XLM |

Reading the table honestly:

- The marginal cost of adding an asset is one more row: a pool
  deploy and init, then the same per deposit, anchor, activate and
  withdrawal fees. There is no per customer contract cost; customer
  W addresses are derived, not deployed.
- A classic issued asset also needs trustlines. At the measured base
  reserve, each trustline locks 0.5 XLM of reserve on the holding
  account, and a new account needs 1 XLM minimum balance. The payer
  needs the asset trustline to pay, the operator needs it to receive
  a withdrawal, as the preserved first attempt failure showed.
  Circle USDC and any real USDT variant carry their issuer trustline;
  test issued assets carry the ephemeral issuer trustline and prove
  the path only.
- USDT demand path: John reported customers ask roughly USDT 7 of 10
  against USDC 3 of 10, operator reported and to be measured in the
  trial. The USDT coded epoch above proves deposits, wrong asset
  refusal, root, proofs, solvency and capped withdrawal in a USDT
  coded asset. It is test issued USDT from a fresh ephemeral issuer,
  not Tether USDT, with no Tether backing or redemption, and whether
  a real USDT variant is available and lawful for the operator on
  Stellar remains an external question, stated in
  docs/REGULATORY-READINESS.md.
- Testnet fees are not mainnet prices. Soroban resource fees, rent
  for contract instance and code TTL extension, and surge pricing
  move with network load and protocol config. These numbers prove
  the shape and order of magnitude of per asset cost and give a
  rerunnable measurement; a mainnet quote needs mainnet measurement
  at deployment time and is not claimed here.
- Watcher and guardian operation per asset is off chain cost: one
  watcher quorum decision and one guardian veto window per root per
  asset. The activation gate refuses unwatched roots, so operating
  N assets means N watched roots, stated plainly.
