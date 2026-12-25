# OneTill

One pooled Stellar contract, a deposit address per customer, and a
subledger anyone can recompute.

A Nigerian merchant group, POS agent network, ramp or marketplace
operator must give hundreds of customers or branches deposit addresses,
but cannot deploy and manage a contract per customer. Today those
balances live in a private spreadsheet customers have to trust.

OneTill uses muxed contract addresses (CAP-84, Protocol 30): one Soroban
pool contract, a distinct W address per customer. A deposit by SAC
transfer to a W address credits the pool and reports the customer ID in
the transfer event. Anyone can recompute every customer credit from
public deposit events, verify the anchored Merkle sum root of
liabilities matches that recomputation, and detect insolvency or omitted
customers. The staff till screen flips to paid only on an exact on chain
match of asset, amount, customer and unexpired invoice, which kills the
fake transfer alert inside the till.

## Honest limits

This is accountability, not trustlessness. Balances are pooled, not
segregated on chain. The operator controls withdrawals and can censor
them. What changes is that credits, liabilities and solvency become
publicly recomputable instead of a private database. Testnet proof only.
Customers must hold or receive a Stellar asset. Root anchoring is
guarded: a proposed root sits pending for a watcher delay in ledgers
and a guardian can veto it before activation; withdrawals are capped
only by the active root.

## How to run

```bash
npm install
npm test                 # 37 unit, adversarial and property tests
npm run cheat            # one click cheat panel, 15 cheats refused
npm run inspect -- --demo  # payment proof inspector on evidence tx
npm run verify           # offline evidence verifier, 41 checks, no network
npm run judge            # one command judge run, testnet, fresh pool
npm run kill-test        # CAP-84 W address transfer + event parse, testnet
node scripts/campaign.mjs  # full proof campaign, testnet, needs built wasm
node scripts/build-web-data.mjs  # regenerate web data, asserts root match
python3 -m http.server -d web 8080  # interface at localhost:8080
```

Contract build:

```bash
cd contracts/onetill-pool
cargo build --release --target wasm32v1-none
```

## Proof

OneTill was first built on 13 December 2026, before the Stellar Hacks
submission period opened. The scored proof below was run again inside
the period on 14 December 2026 on a fresh pool. Evidence sits in
`evidence/`, with the earlier run preserved and labelled as pre period.

Kill test PASS: SAC transfer to a W address, event data
`{amount: 10000000, to_muxed_id: 42001}`, topic `to` is the underlying
C address, tx `e1d1d1bca4bc2b8399f7949e39d5a9c34fdadac5d904a4de0e63ba6534cb7b67`.

Campaign PASS: pool contract
`CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID`, 100 W
addresses, 200 deposits credited exactly 201392800 stroops, replayed
event ingestion refused 201 duplicates, Merkle sum root
`3999c19055fd57a1e6cf603534afca9a43d4da23dd814d3acb7c1f2f7828e89e`
anchored and activated on chain, inclusion proofs verified for all
100 customers, pooled balance 201393355 stroops against liabilities
201392800 (the 555 difference is one plain address deposit classified
unallocated), one withdrawal settled inside the active cap, one false
root rejected, 60 till attacks with zero false paid. Counts were re
read from the evidence output and matched, including 200 unique
deposit transaction hashes.

## Interface

Static site in `web/`, patterns adapted from Viola UI Fintech (free
commercial licence) and Laris Lite POS UI Kit (CC BY 4.0), no template
assets copied. Solvency hero with animated cumulative credits chart and
streaming deposit replay, staff till that flips to PAID only on an exact
match (fake screenshot, partial, replay and wrong asset stay NOT PAID),
searchable 100 customer ledger, and inclusion proofs rehashed in the
browser against the anchored root. The data generator refuses to build
the page if the recomputed root differs from the anchored root.
Screenshots `web/shots/desktop.png` and `web/shots/mobile.png`, captured
with `scripts/screenshot.mjs`, zero console errors on both viewports.

## Judge run and USDC path

`npm run judge` deploys a fresh pool on testnet and checks, live:
deposits to W addresses recomputed from events, a false root proposed
then vetoed by the guardian, the true root held pending through the
watcher delay then activated, inclusion proofs, a withdrawal within
the active cap, and a test issued USDC asset (not Circle USDC) whose
SAC transfer to a W address is attributed by muxed ID from the event.
Evidence in `evidence/judge.json` from the in period run on
14 December 2026: pool
`CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY`, watcher
delay 3 ledgers, guardian veto tx
`02b1b6ba25bb6cb3c697ef84a0c0fe2341570dae820e8a92c0e9d5241f56775c`,
USDC SAC `CDTD6MNOKIAL64IJ6MMNQ4AHCWLHVGU6D3OA74IPG4JO2VFIVHM4KZIE`
reused from the earlier run, deposit attributed to muxed ID 42,
result PASS. The first in period judge attempt failed when redeploying
that existing SAC and is preserved in
`evidence/judge-2026-12-14-firstattempt.json`; the script now reuses
the deterministic SAC address on rerun. Contract unit tests:
`cargo test` in `contracts/onetill-pool`, 8 passing. Rerun live on
25 December 2026 against the hardened contract source: fresh pool
`CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4`, all 14
judge checks PASS in about two minutes, evidence in
`evidence/judge-2026-12-25.json`. The 14 December evidence above is
unchanged; reruns write dated files and never overwrite it.

## Verification and security

Three levels of proof, cheapest first, are documented in
`docs/VERIFICATION.md`: offline tests and the evidence verifier,
contract tests, then the live testnet judge run on a fresh pool.
`npm run verify` recomputes both anchored Merkle sum roots from the
deposit schedules, verifies all 110 inclusion proofs, checks the
evidence hashes in `evidence/SHA256SUMS`, and cross checks the
contract IDs and counts on this page against the evidence. The
threat model, including what OneTill does not defend, is in
`docs/SECURITY.md`. Hardening added 25 December 2026 covers wrong
asset and wrong pool refusals, malformed input discipline, pool
initialisation authorisation, and dated evidence files so reruns
never overwrite earlier proof. The failed first judge attempt and
the 13 December pre period runs stay preserved and labelled in
`evidence/`. There are no external users and no revenue; every count
comes from our own testnet runs, labelled as such.

## Payment proof inspector and cheat panel

Added 25 December 2026. Paste a transaction hash and state what was
expected; the inspector checks pool, asset, amount, customer muxed
ID, memo, expiry and duplication, and recognises a refund instead of
calling it payment. Verdicts name the exact failure: partial payment,
overpayment, wrong asset, wrong customer, wrong pool, memo mismatch,
expired, duplicate, refunded, or paid. An explicit tolerance can be
set by the merchant; exact is the default. Inspected payments append
to a hash chained receipt log, so editing, deleting or reordering
receipt history breaks verification at the exact entry, a transaction
already receipted as paid returns duplicate instead of paying twice,
and the log exports to CSV for reconciliation.

```bash
npm run inspect -- --demo
npm run inspect -- --tx <hash> --pool <C address> --customer 7 --amount 5000000 --asset native --log receipts.jsonl
npm run cheat
```

The cheat panel runs 15 cheats against the real matcher and
inspector, replay, partial, overpayment, wrong asset, wrong
customer, wrong pool, expired, plain wallet, fake screenshot, split
payment, memo mismatch, refund presented as payment, empty
transaction, double pay and edited receipt log, with a genuine exact
payment as control. All 15 are refused and the control pays.
Coverage on the core modules is 100 percent of lines and 92.83
percent of branches, measured by `npm run coverage`. Test count is
stated honestly: 37 JavaScript test functions and 8 contract tests,
executing over 11,000 seeded cases including 8,515 inclusion proofs,
240 till attacks, 2,000 random till events and 300 hostile event
streams.

## Licence

Apache 2.0. See `LICENSE`. Copyright 2026 Godson Chinedu.
