# OneTill

[![CI](https://github.com/Godson-droid/onetill/actions/workflows/ci.yml/badge.svg)](https://github.com/Godson-droid/onetill/actions/workflows/ci.yml)
[![License: Apache License 2.0](https://img.shields.io/badge/License-Apache%20License%202.0-blue.svg)](LICENSE)
[![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://codespaces.new/Godson-droid/onetill)

Muxed merchant pool: one pooled Stellar contract, a muxed W deposit
address per customer, a subledger anyone can recompute.

**Live demo: https://godson-droid.github.io/onetill/web/**
(pay the till live on testnet, exact flips PAID, one stroop short
stays NOT PAID). Hosted read only verifier snapshot, all 108 checks
listed: https://godson-droid.github.io/onetill/web/verify.html
Build: https://dorahacks.io/build/56522


## Judge summary

| Question | Answer |
|---|---|
| What | One pooled Soroban contract, a muxed W deposit address per customer, recomputable subledger, Merkle sum liability root |
| Try it | Live demo above, press **Run judge demo now**: fake screenshot NOT PAID, exact testnet payment PAID |
| Paid pilot | John Samuel, Bright Counter Stores, Harcourt, Iowa, signed terms and paid USD 29 early, [one page evidence](docs/PAID-PILOT-EVIDENCE.md), verification paulican98@gmail.com |
| Guardian watcher | Paul is the correct watcher name, confirmed by Godson Chinedu 30 December 2026; the signed attestation text reads Pax and is published unedited because editing signed text would break the signature. Key continuity confirmation is still open. Testnet only veto attestation anchored in tx 285e80b4bdc532096decfc0a9ca581a41b6b18c5b2bded4a9239def79b29d022, [attestation](docs/GUARDIAN-WATCHER.md). This watcher record is separate from John Samuel and his verification email in the row above. John Samuel holds one identified guardian signer, and his guardian veto tx d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6 is a different transaction from the watcher attestation anchor |
| Frontier upgrade | Exact landing payment links, device key plus sponsored relayer, signed heartbeat liveness, non bouncing postdated cheques, offline signed QR slips, on arrival rules, [docs/FRONTIER-UPGRADE.md](docs/FRONTIER-UPGRADE.md) |
| PQ vault and volume | ML-DSA-65 2 of 3 cold owner quorum gates vault actions; 100,000 invoice day book reconciles exactly and 100 live testnet payments to 100 muxed customers in one transaction, [docs/PQ-VAULT-VOLUME.md](docs/PQ-VAULT-VOLUME.md) |
| Reserve upgrade | Threshold sealed customer book, 2 of 3 guardians open only warranted customers, outage proof till outbox replays exactly once after a crash, [docs/RESERVE-UPGRADE.md](docs/RESERVE-UPGRADE.md), evidence evidence/reserve-2026-12-29.json |
| Proof | 2991 tests (2973 JavaScript plus 18 contract), verifier 108 of 108, 159 selected on chain proofs plus 1000 property matrix tests including 250 Merkle inclusion proofs, revocable session keys in src/session.mjs, test issued USDT epoch PASS 12 of 12 proofs, not Tether, field comparison docs/BEAT-THE-FIELD.md, audit [docs/AUDIT-2026-12-29.md](docs/AUDIT-2026-12-29.md), test composition and mutation check [docs/TEST-COMPOSITION.md](docs/TEST-COMPOSITION.md) |
| Architecture | One merchant book, every layer guards it: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ties Reserve, PQ vault and Frontier to the core book and the merchant failure each prevents |
| Activation gate | Root activation refused in operator tooling without a watcher quorum NO_VETO attestation for that exact proposal, after the delay and before expiry; silence refuses. Withdrawals above the instant cap announce, wait out a timelock and survive guardian cancel. Contract enforces delay, veto, expiry and solvency; it does not verify attestations, stated plainly in [docs/SECURITY.md](docs/SECURITY.md) |
| Differentiation | Muxed addresses alone are shared with several rivals. The combination here is recomputable subledger plus Merkle sum liability root plus exact match till plus quarantine and refund plus guardian veto with watcher quorum activation gate plus a signed paid pilot, in one merchant book |
| Honest limits | Stellar testnet only, no mainnet, operator custody bounded not removed, full independent guardian organisation, custody provider and licence not claimed |

**Paid pilot, one page evidence: [docs/PAID-PILOT-EVIDENCE.md](docs/PAID-PILOT-EVIDENCE.md)** John Samuel, Bright Counter Stores, Harcourt, Iowa, signed terms and paid USD 29 on 29 December 2026; statement, verification email paulican98@gmail.com, redacted receipt and signed terms linked there.

Canonical status 29 December 2026: one external customer ran the judge path cold on 26 December 2026, separate from John Samuel. John Samuel, male, of Bright Counter Stores, Harcourt, Iowa, is the operator counter demo, guardian signer and paid pilot operator. Terms signed 29 December 2026 for trial 5 to 30 January 2027. The signed pricing schedule said USD 29 for the first paid month after a 90 day waiver if the trial succeeded; John paid USD 29 early on 29 December 2026, before the trial and waiver period, recorded as first month paid early. Revenue USD 29, paid pilot. Product Stellar testnet only; payment off chain bank transfer, not mainnet. Counterparty identity recorded 29 December 2026: John Samuel, male, of Bright Counter Stores, Harcourt, Iowa. The public receipt remains redacted, so John Samuel statement: I, John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29 on 29 December 2026 for the OneTill pilot. Signed John Samuel. Verification email paulican98@gmail.com. Fresh audit report docs/AUDIT-2026-12-29.md. Readiness closures 29 December 2026: autonomous watcher with signed quorum, guardian policy verification, managed custody policy engine with external signer adapter, regulatory readiness map with stop gates, and privacy controls are implemented in docs/READINESS-CLOSURES.md and docs/REGULATORY-READINESS.md with evidence evidence/readiness-2026-12-29.json. Named guardian watcher Paul, the correct watcher name, confirmed by Godson Chinedu 30 December 2026; the signed attestation text reads Pax and is published unedited because editing signed text would break the signature, with key continuity confirmation still open, signed a veto attestation anchored on Stellar testnet only on 29 December 2026 in tx 285e80b4bdc532096decfc0a9ca581a41b6b18c5b2bded4a9239def79b29d022, docs/GUARDIAN-WATCHER.md, beside John Samuel identified guardian signer; the watcher record is separate from John Samuel and his verification email paulican98@gmail.com, and the John guardian veto tx d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6 is not the watcher attestation; a full independent guardian organisation, remaining guardian holders, a custody provider, licence or legal advice, and mainnet are not claimed.

Fresh judge proof 29 December 2026 PASS on the hardened contract, fresh pool CAEA3S2J7DMSUOLPIU5SWUISZU6YX767DO4LP62FTQMGPRH5Y7P5TUEU, watcher delay 12 ledgers, evidence evidence/judge-2026-12-29-152646.json. An earlier hardened run the same day reached withdrawal then failed on a test USDC fetch, preserved as evidence/judge-2026-12-29-152338.json labelled FAIL. Judge in 60 seconds, no Rust or install: open the live demo and press **Run judge demo now**. Fake screenshot stays NOT PAID, then a real exact testnet payment flips PAID from the public event. Pricing first month paid USD 29 by John; broader pricing still untested. Count clarification: the one external customer is the 26 December cold judge run; John Samuel at Bright Counter Stores, Harcourt, Iowa, is a separate operator counter demo on 29 December, the paid pilot operator below. John Samuel at Bright Counter Stores, Harcourt, Iowa, ran the counter demo on 29 December 2026: fake screenshot stayed NOT PAID, live exact testnet payment flipped PAID, tx a377e5b406d3323a7447d4e9ddcbd2b5fba80cc114093b4abf9d0febdb8afaaa, ledger 6502628, customer 7, 0.2500000 XLM. Pricing reaction: 90 day waiver makes a counter trial low risk and 20 cent cap makes volume fee predictable; main question is whether preventing fake screenshot releases and removing manual reconciliation saves more than 0.25 percent costs. Questions raised: withdrawal control, stablecoins and wallets customers use, refunds and short payments at counter, till speed during a queue. Pilot agreed 29 December 2026: John, Bright Counter Stores, agreed a counter trial 5 to 30 January 2027. Success measures: fake screenshots blocked, exact payments flip PAID under one minute, daily books reconcile, and staff use it without help. He agreed to pay the first month USD 29 after the 90 day platform fee waiver if terms are put in writing and the trial succeeds, then paid USD 29 early on 29 December 2026 before the trial and waiver period. Pilot agreed and terms signed 29 December 2026 by Godson Chinedu and John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29, revenue USD 29. Signed copy: [docs/OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](docs/OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf), SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9. The signed copy supersedes the draft status wording inside its body. Clean reading copy: [docs/TRIAL-TERMS-READING-COPY.md](docs/TRIAL-TERMS-READING-COPY.md). John guardian signer demo PASS 29 December 2026 on Stellar testnet: John, Bright Counter Stores, held one guardian signer `GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y`, separate from operator `GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3`, on guardian account `GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH` set 2 of 3, every threshold 2, each signer weight 1, set tx `ff174d028c0dd7327a1972bd4a69e0c1d23c1427ff17389880703de09a2be501` ledger 6505056. Fresh pool `CD47R5CAD6U7VADRO4LVI7SKTEQFQB252Y23FEKGG6HK5AVSIQXD2OLF`, deploy tx `b14f47dd21397d0102f2b7bd44c67d9ae1aa2438dbcc0678cae499f622fafd34` ledger 6505058, init tx `5598952341375eb38e839aa70bed36dd49aafda952fed3f373fc12c8dbf242dd` ledger 6505059, watcher delay 3 ledgers. False root proposed tx `71458d6cb3d9e9238d7fdb27374dce8371f285b7143a71e089430fabae310bdc` ledger 6505060. Veto by operator alone FAILED tx `a30374e7cf222d56b6579b406dcd05374c8569a5bc9ca3588fba184d2b560165` ledger 6505061. Veto by John signer alone FAILED tx `210050cf148959ab6edd315976f030e18c7665338d88791eb9d3bd8cae1c033a` ledger 6505062. Veto by John signer plus a second guardian signer SUCCESS tx `d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6` ledger 6505063, pending root killed, activation after veto refused with no pending root. Exact independence: John signer is identified separate from the operator; the second signer in the successful veto and the remaining signer holders are not identified in the report, so a full independent guardian organisation is not claimed. Evidence `evidence/john-guardian-2026-12-29.json`. Stablecoin demand, John answer 29 December 2026: customers ask both, roughly USDT 7 of 10 and USDC 3 of 10, operator reported demand, daily trial record to measure it. Live pilot demo run early 29 December 2026, brought forward from the 5 January 2027 demo date, John Samuel at Bright Counter Stores, Harcourt, Iowa, invoice customer 7, 0.2500000 XLM, pool CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID: fake screenshot NOT PAID blocked; short payment 2,499,999 stroops, one stroop under, QUARANTINED NOT PAID, tx 00524df873269201fec27db12da048ccc333fb5e14d341eec1edde1030502448 ledger 6505137; exact payment 2,500,000 stroops PAID in 11.4 seconds including Friendbot funding, tx 6499f76b67af4a467a4f0de44c1cf32c4f088dea095d04540021b0c8d40521e0 ledger 6505139. Reconciliation: credited 2,500,000 plus quarantined 2,499,999 equals 4,999,999 stroops received, books reconcile for this run, quarantined held for refund handling not counted as a sale. Evidence evidence/john-live-pilot-2026-12-29.json. Product testnet only; off chain pilot payment paid USD 29, revenue USD 29; signed trial 5 to 30 January 2027 still ahead. Signed trial terms, a guardian ask, and the audit and mainnet gate plan are in [docs/TRIAL-TERMS.md](docs/TRIAL-TERMS.md); John guardian signer result is recorded; audit and mainnet plan remains unclaimed. No local setup for full judge: open the repo in
[GitHub Codespaces](https://codespaces.new/Godson-droid/onetill);
the committed `.devcontainer/` installs Node 24, Rust with the
wasm32v1-none target, and runs `npm ci` on create.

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
only by the active root. Contract hardening, 29 December 2026: init
needs operator and guardian consent with config getters and a minimum
12 ledger watcher delay; roots bind to a fresh advancing snapshot,
expire unactivated, and cannot activate insolvent against the pooled
balance; withdrawals need a guardian allowlisted destination and are
capped per transaction, per rolling window and cumulatively; pause
blocks every outflow with guardian only unpause; operator and
guardian rotation are delayed propose and accept flows; refunds,
surplus recovery and other token sweeps are operator plus guardian
authorised and surplus only; instance and code TTL extend on every
call. Residual trust remains: within those bounds the operator still
controls withdrawals. Root activation through operator tooling is
refused without a watcher quorum NO_VETO attestation for that exact
proposal, so an unwatched solvent false root cannot activate through
the gated path; the contract itself does not verify attestations, so
an operator bypassing their own tooling after the delay is bounded by
the guardian veto alone. No mainnet.

## How OneTill compares

![OneTill architecture](web/shots/architecture.jpg)

Fair reading of the closest public builds, from their own DoraHacks
pages as read on 28 and 29 December 2026 (access date for every
competitor claim in this section). Competitor claims below are as
stated on those pages at that reading, not independently rerun here:
[Counterfoil](https://dorahacks.io/build/54535),
[ClearMux](https://dorahacks.io/build/55706),
[MuxPay](https://dorahacks.io/build/56256),
[MuxLedger](https://dorahacks.io/build/56510),
[BellGate](https://dorahacks.io/build/55657) and
[MUXSTREAM](https://github.com/AshThunder/muxstream).

|  | OneTill | Counterfoil | ClearMux | MuxPay |
|---|---|---|---|---|
| Core proof | Merkle sum liabilities, recomputable subledger | Hash chained receipts, as described | Proof of liabilities and quarantine, as described | Checkout and swap flow, as described |
| Live judge path | One command fresh pool, live till in browser | One click try it, as described | Reviewer sandbox, as described | Merchant checkout demo, as described |
| Asset proof | XLM plus official Circle testnet USDC epoch | XLM and USDC checkout, as described | USDC vaults, as described | Pay in any asset with swap to USDC, as described |
| Operator surface | SDK, signed webhook, MCP server, x402 style paywall, inspector, cheat panel | Checkout and verifier | Console with WebAuthn and post quantum signing, as described | Checkout script, webhooks, x402 and MCP, as described |
| Verification | Verifier 108 of 108, 159 selected proofs, 2973 JavaScript tests plus 18 contract tests, 2991 tests in total | 77 tests stated on its page | 42 tests stated on its page | Broader surface, more for a judge to verify |
| Honest drag | Operator custody, one external customer, John counter demo recorded 29 Dec, terms signed 29 Dec 2026, trial 5 to 30 Jan 2027, paid USD 29 early, revenue USD 29 | Narrower operator surface, as read | Complexity of the wider crypto surface | Breadth over depth in any one proof |

Also read fairly, as described on their pages: MuxLedger, read
28 December 2026, offers an easy judge demo to try live with no wallet
or signup and describes the whole flow on testnet in XLM and Circle
USDC, including paid, partial, overpaid, refunded and settled, with
the books matching; no test count, pricing or users were stated at
that reading. BellGate, read 28 December 2026, states 47 of 47 server
tests passing, with TESTUSD, a demo asset, rather than Circle USDC.
MUXSTREAM, read 29 December 2026, presents a live dashboard, visual
split studio and shareable checkout for cascading revenue splits from
one W address. That is a stronger split checkout surface. OneTill
answers a different operator job: a deposit address per customer, a
recomputable subledger, Merkle sum liability proof, exact till flip,
quarantine and refund, and an offline evidence verifier. No ranking
is claimed from that contrast, and no MUXSTREAM claim was rerun here.

No ranking is claimed from this table. OneTill's own verifiable edge
is fresh clone verification, the Circle USDC epoch, and the till plus
inspector combination, each linked to dated evidence below.

Mobile judge retested 29 December 2026 at 390 by 844: fake stayed NOT PAID, live exact flipped PAID, tx 9f2644271944480ba979ee6a47265cb8ca73ee86c20779478bf828b088f71d3f, zero console errors. 

## Eligibility, stated plainly

OneTill was first built on 13 December 2026, one day before the
submission period opened, and that is disclosed rather than hidden.
The scored proof was rerun inside the period: the campaign and judge
run on 14 December 2026 on fresh pools, then fresh judge runs on
25, 26 and 29 December 2026, the Circle USDC epoch on 25 December,
guardian multisig, quarantine and refund on 26 December, and the
John counter demo on 29 December. Pre period evidence is preserved
and labelled pre period in `evidence/`; dated reruns never overwrite
it. Judge only the in period work above. Test count, reframed
honestly: 2973 JavaScript test functions plus 18 contract tests, 2991 in
total, executing over 11,000 seeded cases, coverage 95.89 percent of
lines and 81.23 percent of branches across all files in the coverage run, including the watcher CLI. The count is
functions, not cases; the case volume is the seeded execution inside
them, stated separately so neither number inflates the other.

Also read fairly on 29 December 2026, as described on their public
pages and not rerun here: Countersign presents Telegram approval
flows with a demo bank and untested Paystack path, and no Stellar
contract or transaction was found in that reading, so its Stellar
eligibility is for judges to settle, not asserted here. STEQ
presents a mainnet Chrome Web Store wallet with post quantum
ML-DSA-87 Soroban vault signing, a stronger mainnet and primitive
surface than OneTill. Gatecheck presents a one click mainnet demo,
npx install and a larger claimed test suite, a stronger installable
surface. AgentVault presents sealed bid zero knowledge Groth16 with
ML-DSA-65 and x402 Circle USDC on mainnet, a stronger primitive
surface. None of those readings showed a paid pilot, pricing
validation or revenue either. OneTill contrast is narrower and
deeper in one job: per customer W deposit addresses, a recomputable
subledger, Merkle sum liability proof, exact till flip, quarantine
and refund, one external customer cold run separate from John, signed trial 5 to 30 Jan 2027, USD 29 paid early as revenue, product testnet and payment off chain. No ranking is claimed from this contrast.

Post quantum vault, added 29 December 2026: ML-DSA-65 (FIPS 204) 2 of 3 named holder quorum now gates vault actions in `src/pq-vault.mjs`, so a quantum adversary who breaks Ed25519 still cannot forge the authorisation that releases funds; Stellar accounts still sign Ed25519 on chain today and that limit is stated in `docs/PQ-VAULT-VOLUME.md`. No zero knowledge graft: the liability proof must stay recomputable by any customer from public events. Merchant volume proof the same day: 100,000 invoice day book reconciles exactly and 100 live testnet payments to 100 distinct muxed customers landed in one transaction, self created and labelled, not external merchant volume.

Custody readiness gates, status honest: mechanism proven on
testnet, John holds one identified signer separate from the operator, remaining signer holders not identified as independent; autonomous watcher, signed quorum and guardian policy verification implemented, named guardian watcher Paul, the correct watcher name confirmed by Godson Chinedu 30 December 2026, signed attestation text reading Pax and published unedited because editing signed text would break the signature, attested on testnet, docs/GUARDIAN-WATCHER.md; managed custody policy engine and external signer adapter implemented, provider not claimed; regulatory readiness map and stop gates published, licence and legal advice not claimed; privacy controls implemented, chain events remain public. External audit and measured mainnet fees and trustlines remain open. No mainnet pool has been deployed and no
customer mainnet money has moved; the USD 29 pilot fee was an off chain bank transfer; a small own funds mainnet proof was not
attempted before this deadline because an unaudited mainnet pool
hours before close risks breakage and credibility for a label, and
it would prove deployment, not custody safety.

## Threat model and mainnet readiness

Accountability, not trustlessness. Defended: fake alerts, replay,
wrong asset, wrong pool, omitted customers, false roots during the
watcher delay, and withdrawals beyond active liabilities. Not
defended: operator custody and censorship, guardian freezing root
updates, and key compromise. An unwatched false root is refused by
the watcher quorum activation gate in operator tooling; the contract
does not verify attestations, so bypassing that tooling after the
delay is bounded by the guardian veto alone.
In the 26 December testnet proof operator and guardian keys were ours. On 29 December John held one identified guardian signer separate from the operator, with remaining signer holders not identified in the report. The
guardian account itself is proven 2 of 3 multisig on 26 December
2026: the operator alone and one guardian signer alone could not
veto a false root, two guardian signers could. Mainnet path, in
order: named guardian watcher Paul, the correct watcher name confirmed by Godson Chinedu 30 December 2026 with the signed attestation text reading Pax and published unedited because editing signed text would break the signature, running the implemented watcher, remaining guardian signers held outside the operator, with John already holding one identified signer, that watcher attesting as guardian watcher, and the remaining holders unidentified, named managed custody provider connected to the implemented policy engine, external audit,
measured mainnet fees and trustlines, and written regulatory counsel signoff
before holding customer balances. Full independent guardian organisation, provider, licence and mainnet are not claimed done.
Full model in `docs/SECURITY.md`.

## How to run

Canonical install from a clean clone is `npm ci`, which installs
exactly the committed lockfile. Use `npm install` only when changing
dependencies.

```bash
npm ci
npm test                 # 2973 JavaScript tests; contract suite adds 18, for 2991 tests in total
npm run mcp              # MCP server over stdio: issue, expect, inspect, proof, solvency
npm run x402-demo        # x402 style paywall demo, unpaid returns 402, testnet
npm run cheat            # one click cheat panel, 15 cheats refused
npm run inspect -- --demo  # payment proof inspector on evidence tx
npm run verify           # offline evidence verifier, 108 checks, no network
npm run security-proof   # guardian multisig, quarantine and refund proof, testnet
npm run judge            # one command judge run, testnet, fresh pool, needs Rust, creates own testnet keys, about 2 minutes
npm run usdc-epoch       # fresh test issued USDC pool epoch, testnet
npm run circle-usdc-epoch # Circle testnet USDC pool epoch, testnet
npm run live-check       # headless browser: live till short stays NOT PAID, exact flips PAID
npm run kill-test        # CAP-84 W address transfer + event parse, testnet
node scripts/campaign.mjs  # full proof campaign, testnet, needs built wasm
node scripts/build-web-data.mjs  # regenerate web data, asserts root match
python3 -m http.server -d web 8080  # interface at localhost:8080
```

Contract build: stellar-cli 30 or newer is preferred, because
Soroban SDK 30 refuses a plain cargo build without stellar-cli
metadata. Without stellar-cli, stamp the metadata version instead:

```bash
stellar contract build --manifest-path contracts/onetill-pool/Cargo.toml
# or, Rust only:
cd contracts/onetill-pool && STELLAR_CLI_VERSION=30.0.1 cargo build --release --target wasm32v1-none
```

## Proof

OneTill was first built on 13 December 2026, before the Stellar Hacks
submission period opened. The scored proof below was run again inside
the period on 14 December 2026 on a fresh pool. Evidence sits in
`evidence/`, with the earlier run preserved and labelled as pre period.

Kill test PASS: SAC transfer to a W address, event data
`{amount: 10000000, to_muxed_id: 42001}`, topic `to` is the underlying
C address, tx `e1d1d1bca4bc2b8399f7949e39d5a9c34fdadac5d904a4de0e63ba6534cb7b67`.

Campaign PASS, simulated testnet with self created customer addresses and zero external customer addresses in that campaign: pool contract
`CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID`, 100 W
addresses, 200 deposits credited exactly 201392800 stroops, replayed
event ingestion refused 201 duplicates, Merkle sum root
`3999c19055fd57a1e6cf603534afca9a43d4da23dd814d3acb7c1f2f7828e89e`
anchored and activated on chain, inclusion proofs verified for all
100 customer addresses, pooled balance 201393355 stroops against liabilities
201392800 (the 555 difference is one plain address deposit classified
unallocated), one withdrawal settled inside the active cap, one false
root rejected, 60 till attacks with zero false paid. Counts were re
read from the evidence output and matched, including 200 unique
deposit transaction hashes.

## Interface

Static site in `web/`, patterns adapted from Viola UI Fintech (free
commercial licence) and Laris Lite POS UI Kit (CC BY 4.0), no template
assets copied. Solvency hero with animated cumulative credits chart and
streaming deposit replay, and a staff till that flips to PAID only on an
exact match. The till QR is a real scannable code encoding a SEP-7
payment URI for the customer W address and exact invoice amount, and
the live buttons pay for real on testnet: an ephemeral payer key is
generated in the browser, funded by Friendbot, sends a native SAC
transfer to the W address, and the page reads the transfer event back
from the public Soroban RPC before flipping. Verified live on
26 December 2026 in headless Chromium, desktop and mobile, zero console
errors: a fake screenshot stayed NOT PAID, a live payment one stroop
short (tx `b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227`)
stayed NOT PAID, a live exact payment of 0.2500000 XLM for customer
7 (tx `9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00`)
flipped the screen to PAID with the muxed customer read from the event,
and switching the invoice to Circle testnet USDC derived the W address
from the Circle pool and paid exact live (tx
`cab288ab2c71bcb168f1147785aec6593509e31b2970ab2ad2ad457354eb9cb2`).
The 25 December 2026 live exact payment (tx
`8a18b934dad0622f18a9a11f7092e2c0aa88493bc56b95b982ae55248378c7d1`) and
one stroop short payment (tx
`716fc37bffa25b8008ed979263708d55a086ec3b34ef7628a5006a8677913a0c`)
remain in the explorer links below.
The QR payload was also decoded independently with jsQR and matched the
SEP-7 URI byte for byte. Sandbox note: headless Chromium here cannot
tunnel the egress proxy, so the live check harness forwards only
Friendbot and the public RPC through Node; transactions and verdicts
are real testnet, and a judge browser on open internet needs no such
forwarding. The ephemeral payer secret never leaves the tab and is
never stored; live payments are capped at 100 XLM of test funds. A
searchable ledger of 100 customer addresses, and inclusion proofs rehashed in the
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
`cargo test` in `contracts/onetill-pool`, 18 passing. Rerun live on
25 December 2026 against the hardened contract source: fresh pool
`CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4`, all 14
judge checks PASS in about two minutes, evidence in
`evidence/judge-2026-12-25.json`. The 14 December evidence above is
unchanged; reruns write dated files and never overwrite it.

Final judge run, 26 December 2026, `npm run judge` rerun fresh at
Godson direction: fresh pool
`CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U`, all 14 checks PASS,
false root vetoed, watcher delay held, inclusion proofs 10 of 10,
withdrawal settled, over cap refused, test issued USDC attributed by
muxed ID 42. Evidence `evidence/judge-2026-12-26.json`.

External customer run, 26 December 2026, cold clone by one external customer, separate from John paid pilot, testnet only: clone, `npm ci`, 51 tests pass, cheat panel 15 of 15 refused, inspector demo verdict PAID, verifier 63 of 63, contract tests 8 of 8, and `npm run judge` PASS on fresh pool `CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5` (deploy transaction prefix `81f502`). One external customer, separate from John paid pilot; this is that customer's independent run of the judge path, nothing more claimed. Dated counts: 51 tests and verifier 63 of 63 were the counts at the time of that run on 26 December 2026, before later closures raised the current suite to 2973 JavaScript tests plus 18 contract tests, 2991 tests in total, and the verifier to 108 of 108.

Fresh USDC epoch, 25 December 2026, `npm run usdc-epoch`: a fresh test
issued USDC asset (not Circle USDC, SAC
`CBREOEDPYZQHAQGC2YSVQD2USWIZWXJJLENHROQ6SLA4NDYK3YI2ARGT`) with its
own pool `CAFCWUVULEF5JDP2PJ5AY6IQAAAWWKLWW7KGCH4KGURKTNGZICUMFW3G`
initialised with the USDC SAC as the pool token, so the whole epoch
runs in USDC. Eighteen deposits to 12 self created customer W addresses credited
exactly 104109000 stroops from SAC events, a native XLM deposit to the
same W addresses was refused as wrong asset, replaying the event
stream refused 18 duplicates, Merkle sum root
`fda1479bac438e715893bb58812787e1c54bc8d388915365741ab22d086d6b8d`
was proposed, held through the watcher delay with early activation
refused, then activated by the guardian, inclusion proofs verified
12 of 12, pooled USDC balance equalled liabilities exactly at
104109000 stroops, a withdrawal inside the cap settled in USDC and an
over cap withdrawal was refused. Evidence in
`evidence/usdc-epoch-2026-12-25.json`, result PASS, all keys ephemeral.
The first run of the script failed at the withdrawal step because the
operator account had no USDC trustline; it is preserved and labelled
FAIL in `evidence/usdc-epoch-2026-12-25-firstattempt.json`.

Circle USDC epoch, 25 December 2026, `npm run circle-usdc-epoch`: the
same epoch run in official Circle Stellar testnet USDC, issuer
`GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` per Circle
docs, SAC `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA`.
The Circle faucet is a web captcha flow with no API, so the ephemeral
payer acquired genuine Circle testnet USDC on the Stellar testnet DEX
by path payment strict send, 20 XLM for 34.7380444 USDC, tx
`188258e837eaeabcb0d53bf5877d4f16764990ca0fe8e3c84735de17e9dc4010`.
Fresh pool `CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB`
initialised with the Circle USDC SAC. Eighteen deposits to 12 self created customer
W addresses credited exactly 104109000 stroops, a native XLM deposit
was refused as wrong asset, replaying the stream refused 18
duplicates, the Merkle sum root was proposed, held through the watcher
delay with early activation refused, then activated by the guardian,
inclusion proofs verified 12 of 12, pooled Circle USDC equalled
liabilities exactly, a withdrawal inside the cap settled in Circle
USDC and an over cap withdrawal was refused. Evidence in
`evidence/circle-usdc-epoch-2026-12-25.json`, result PASS. This is
Circle testnet USDC, test funds with no real world value, not mainnet
USDC and not real money.

The test issued and Circle epochs deliberately used the identical
deposit schedule: the same 12 customer IDs, the same 18 amounts and
the same credited total. A Merkle sum root commits to customer IDs and
balances, not to the asset or pool contract, so both epochs therefore
produce the identical root
`fda1479bac438e715893bb58812787e1c54bc8d388915365741ab22d086d6b8d`.
That equality is expected from the shared schedule. It does not mean
the assets, pools or deposits were the same, and each epoch evidence
file records its own pool, asset contract and transaction hashes.

Multi asset operation is one pool contract per asset, not one pool
holding every asset. The XLM pool and Circle USDC pool are separate
contracts, each initialised with one SAC token, and each customer W
address is derived from the relevant pool. The operator therefore
runs one subledger, one liability root, one watcher delay and one
guardian decision per asset. A payer needs the relevant asset and,
for a classic issued asset such as USDC, the required trustline
before paying. The operator also needs that trustline to receive a
withdrawal, as the preserved first attempt failure showed. Mainnet
fees, reserve effects and trustline operations across several assets
remain unmeasured and are not claimed solved.

## Guardian multisig, quarantine and refund proof

Security proof, 26 December 2026, `npm run security-proof`: fresh
pool `CDEJ7CE7V24FF6OKUXW5R5PNUS2UR3W6VD4KXOGEJR4QUGPXVOHM4SCW`
named a guardian account set on chain to 2 of 3, master weight 1,
two added signers weight 1, every threshold 2. A false root was
proposed; a veto signed by the operator alone failed on chain, a
veto signed by one guardian signer alone failed below threshold,
and a veto signed by two guardian signers succeeded. Activation
submitted from the guardian account likewise failed with one
signature and succeeded with two, after the watcher delay.
Activation after the delay remains callable by anyone by design.
Wrong amount handling was paid for real in the same run: customer 7
paid one stroop short and customer 8 one stroop over a 0.2500000 XLM
invoice, both were quarantined with the till NOT PAID and goods
held, customer 9 paid exact. The quarantined credits stay
in the recomputable subledger and the anchored root, inclusion
proofs verified 3 of 3. The short payment was then refunded to the
payer by operator withdrawal inside the active cap, tx
`c93180fc27e224c70f1eafb790bf7723f9e472133fc87322584ab6e5eb5d9eed`,
recognised by the inspector as REFUNDED, never as payment, with the
till NOT PAID and hash chained receipts for quarantine and refund.
Evidence `evidence/security-2026-12-26-073129.json`, result PASS.
Four earlier attempts that day failed while the multisig auth
signing was being built and stay preserved and labelled FAIL in
`evidence/`. All keys are ours and testnet only; this proves the
multisig mechanism, not an independent guardian organisation. One
external customer ran the judge path, and John paid pilot revenue USD 29 stands separately: that
customer ran the judge path on 26 December 2026.

## Verification and security

Three levels of proof, cheapest first, are documented in
`docs/VERIFICATION.md`: offline tests and the evidence verifier,
contract tests, then the live testnet judge run on a fresh pool.
`npm run verify` recomputes the campaign, judge, test issued USDC epoch,
Circle USDC epoch, final judge and security proof anchored Merkle sum roots, verifies the selected 159
inclusion proofs (100 campaign, 10 judge, 10 final judge, 12 test
issued USDC epoch, 12 Circle USDC epoch, 12 test issued USDT epoch
and 3 security proof; the parts sum to 159), checks the
evidence hashes in `evidence/SHA256SUMS`, and cross checks the
contract IDs and counts on this page against the evidence. A hosted read only snapshot listing all 108 verifier checks is at
https://godson-droid.github.io/onetill/web/verify.html (static list
captured 26 December 2026 and rerun locally at 108 of 108 on 29 December 2026 after newest evidence was added; it does not rerun in the browser, rerun
`npm run verify` from a clone for the live result). What a successful
judge run prints, line by line, is in
`docs/EXPECTED-JUDGE-TRANSCRIPT.md`. The
threat model, including what OneTill does not defend, is in
`docs/SECURITY.md`. Hardening added 25 December 2026 covers wrong
asset and wrong pool refusals, malformed input discipline, pool
initialisation authorisation, and dated evidence files so reruns
never overwrite earlier proof. The failed first judge attempt and
the 13 December pre period runs stay preserved and labelled in
`evidence/`. One external customer has run the judge path cold on
26 December 2026, separate from John paid pilot, testnet only, at the dated
counts of 51 tests and verifier 63 of 63 (51 tests and verifier 63 of 63 were the counts at the time of that run on 26 December 2026, before later closures raised the current suite to 2973 JavaScript tests plus 18 contract tests, 2991 tests in total, and the verifier to 108 of 108). John paid pilot revenue USD 29 stands, separate from the external customer; every other count comes from our own
testnet runs, labelled as such.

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
Coverage across all files in the coverage run is 95.89 percent of lines and 81.23 percent
of branches, measured by `npm run coverage`, with the core till and receipt modules at 100 percent of lines and the inspector at 97.11 percent. Test count is
stated honestly: 2973 JavaScript test functions and 18 contract tests, 2991 tests in total,
executing over 11,000 seeded cases including 8,515 inclusion proofs,
240 till attacks, 2,000 random till events and 300 hostile event
streams.

## Operator SDK and signed credit webhooks

Added 25 December 2026. Three SDK calls cover integration: issue a
customer W address, expect a payment and inspect what arrived, and
verify inclusion against the anchored root. On credit, the operator
backend receives one signed webhook instead of polling: HMAC SHA256
over timestamp, event ID and body, a deterministic event ID from the
chain event so redelivery dedupes, a 300 second timestamp window,
constant time signature check, replay refusal, and bounded retries
on 5xx only. Full payload, headers, send and receive examples and
secret discipline are in `docs/OPERATOR.md`.

```js
import { OneTill } from './src/sdk.mjs';
const till = new OneTill({ poolContractId: 'C...' });
const address = till.issueAddress(7);
const { expectation } = till.expectPayment({ customerId: 7, amountStroops: 5000000n });
const verdict = till.inspect({ txHash, ledger, memo, events }, expectation, seenTxHashes);
const payload = till.creditWebhook(depositEvent);
await till.deliverWebhook({ url, payload, secret });
```

Agent surface, added 26 December 2026: `npm run mcp` runs a Model
Context Protocol server over stdio (JSON-RPC 2.0) with five tools,
issue_address, expect_payment, inspect_payment, inclusion_proof and
solvency, pure computation, no keys and no network. `npm run
x402-demo` runs an x402 style paywall endpoint: unpaid requests get
HTTP 402 with the customer W address, exact amount and SEP-7 URI, and
a retry carrying the paid transaction hash is inspected with the same
exact match rule as the till before content serves, replay refused.
Honest label: x402 style on Stellar testnet, not an official
facilitator, no customer mainnet money. Both are covered by the test suite and
documented in `docs/OPERATOR.md`, with a real captured MCP stdio
transcript in `docs/MCP-TRANSCRIPT.md` and a real x402 style 402,
paid serve and replay refusal receipt in
`docs/X402-STYLE-RECEIPT.md`, both captured 26 December 2026.

CI pins Node 24.22.1, installs stellar-cli 30.0.1, runs the contract
tests and builds the contract Wasm with `stellar contract build`, so
the judge path is proven from a clean checkout, not only locally.

## Market and pricing

The buyer is not each POS agent. The buyer is the Nigerian merchant
group, POS agent network, ramp or marketplace operator with hundreds
of customers or branches, already taking stablecoin payments, whose
staff release goods against transfer screenshots anyone can fake.
Dedicated virtual accounts solve naira attribution inside a private
ledger, with an account limit per business and no public proof. A
spreadsheet is free and cannot prove solvency or stop a fake
screenshot. A contract per customer multiplies operations with every
customer. OneTill gives that operator one pool, a W deposit address
per customer, books any customer can recompute, and a till that flips
to PAID only on an exact on chain match.

Scale context: NIBSS figures reported for March 2025 put active POS
terminals in Nigeria at 5.90 million
([report](https://techcabal.com/2025/08/07/nigerians-use-pos-more-than-atms-2025/)),
and Chainalysis 2025 reports Nigeria received over 92.1 billion
dollars in on chain value from July 2024 to June 2025, leading Sub
Saharan Africa by a wide margin
([Chainalysis](https://www.chainalysis.com/blog/subsaharan-africa-crypto-adoption-2025/)).
Nigerian stablecoin flow is mostly USDT while Stellar strength is
USDC and XLM, so the first segment is operators already on Stellar
rails or settling in USDC.

Pricing first month paid USD 29 by John; broader pricing still untested. Charge the operator, never the customer at the
till: 29 dollars per operator per month including the first 1,000
customer addresses, plus 0.25 percent of credited deposits capped at
20 cents per deposit. First 10 operators get the platform fee waived
for 90 days with the volume fee live from day one, so willingness to
pay is measured rather than assumed. John Samuel at Bright Counter Stores, Harcourt, Iowa, ran the counter demo on 29 December 2026: fake screenshot stayed NOT PAID, live exact testnet payment flipped PAID, tx a377e5b406d3323a7447d4e9ddcbd2b5fba80cc114093b4abf9d0febdb8afaaa, ledger 6502628, customer 7, 0.2500000 XLM. Pricing reaction: 90 day waiver makes a counter trial low risk and 20 cent cap makes volume fee predictable; main question is whether preventing fake screenshot releases and removing manual reconciliation saves more than 0.25 percent costs. Questions raised: withdrawal control, stablecoins and wallets customers use, refunds and short payments at counter, till speed during a queue. Pilot agreed 29 December 2026: John, Bright Counter Stores, agreed a counter trial 5 to 30 January 2027. Success measures: fake screenshots blocked, exact payments flip PAID under one minute, daily books reconcile, and staff use it without help. He agreed to pay the first month USD 29 after the 90 day platform fee waiver if terms are put in writing and the trial succeeds, then paid USD 29 early on 29 December 2026 before the trial and waiver period. Pilot agreed and terms signed 29 December 2026 by Godson Chinedu and John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29, revenue USD 29. Signed copy: [docs/OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](docs/OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf), SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9. The signed copy supersedes the draft status wording inside its body. Clean reading copy: [docs/TRIAL-TERMS-READING-COPY.md](docs/TRIAL-TERMS-READING-COPY.md). If three of five pilot
operators refuse the volume fee, the pricing shape is wrong and
changes before any expansion. OneTill has one external customer and
revenue USD 29 today from John paid pilot, separate from the external customer run of the
judge path on 26 December 2026; this section is the plan, labelled
as a plan. Counter demo protocol: `docs/OPERATOR-OUTREACH.md`.

## Explorer links, Stellar testnet

Fresh proof first, 29 December 2026, then 26 and 25 December 2026:

- Hardened fresh judge pool, 29 December 2026: https://stellar.expert/explorer/testnet/contract/CAEA3S2J7DMSUOLPIU5SWUISZU6YX767DO4LP62FTQMGPRH5Y7P5TUEU
- Earlier judge pool, 29 December 2026: https://stellar.expert/explorer/testnet/contract/CBODTFJFCDTNKETC4DUQ5DEA55TGVXUIPB7RIW3JQJ3JMZPZOCRGKNB4
- John counter demo exact PAID, 29 December 2026: https://stellar.expert/explorer/testnet/tx/a377e5b406d3323a7447d4e9ddcbd2b5fba80cc114093b4abf9d0febdb8afaaa
- John guardian veto SUCCESS, 29 December 2026: https://stellar.expert/explorer/testnet/tx/d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6
- John live pilot short QUARANTINED, 29 December 2026: https://stellar.expert/explorer/testnet/tx/00524df873269201fec27db12da048ccc333fb5e14d341eec1edde1030502448
- John live pilot exact PAID, 29 December 2026: https://stellar.expert/explorer/testnet/tx/6499f76b67af4a467a4f0de44c1cf32c4f088dea095d04540021b0c8d40521e0

- Security proof pool, 26 December 2026: https://stellar.expert/explorer/testnet/contract/CDEJ7CE7V24FF6OKUXW5R5PNUS2UR3W6VD4KXOGEJR4QUGPXVOHM4SCW
- External customer run pool, 26 December 2026: https://stellar.expert/explorer/testnet/contract/CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5
- Final judge pool, 26 December 2026: https://stellar.expert/explorer/testnet/contract/CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U
- Judge rerun pool: https://stellar.expert/explorer/testnet/contract/CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4
- Circle USDC epoch pool: https://stellar.expert/explorer/testnet/contract/CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB
- Circle USDC acquisition, DEX path payment: https://stellar.expert/explorer/testnet/tx/188258e837eaeabcb0d53bf5877d4f16764990ca0fe8e3c84735de17e9dc4010
- Test issued USDC epoch pool: https://stellar.expert/explorer/testnet/contract/CAFCWUVULEF5JDP2PJ5AY6IQAAAWWKLWW7KGCH4KGURKTNGZICUMFW3G
- Live exact payment, 26 December 2026, customer 7, 0.2500000 XLM, PAID: https://stellar.expert/explorer/testnet/tx/9ef5550de9195a8cc7aebd9833e465144b4ee03e2171cde522c0743e1ce69f00
- Live one stroop short payment, 26 December 2026, NOT PAID: https://stellar.expert/explorer/testnet/tx/b6727b2f0e99d74101f66e6f6316eb26ce380f61cf09c05f5f7eab3a82fb5227
- Live exact Circle testnet USDC payment, 26 December 2026, PAID: https://stellar.expert/explorer/testnet/tx/cab288ab2c71bcb168f1147785aec6593509e31b2970ab2ad2ad457354eb9cb2
- Quarantined short payment refund, 26 December 2026, REFUNDED: https://stellar.expert/explorer/testnet/tx/c93180fc27e224c70f1eafb790bf7723f9e472133fc87322584ab6e5eb5d9eed
- Live exact payment, 25 December 2026, customer 7, 0.2500000 XLM, PAID: https://stellar.expert/explorer/testnet/tx/8a18b934dad0622f18a9a11f7092e2c0aa88493bc56b95b982ae55248378c7d1
- Live one stroop short payment, 25 December 2026, NOT PAID: https://stellar.expert/explorer/testnet/tx/716fc37bffa25b8008ed979263708d55a086ec3b34ef7628a5006a8677913a0c
- CI runs: https://github.com/Godson-droid/onetill/actions/workflows/ci.yml

Campaign, 14 December 2026:

- Campaign pool: https://stellar.expert/explorer/testnet/contract/CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID
- Kill test transaction: https://stellar.expert/explorer/testnet/tx/e1d1d1bca4bc2b8399f7949e39d5a9c34fdadac5d904a4de0e63ba6534cb7b67
- Judge pool, 14 December: https://stellar.expert/explorer/testnet/contract/CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY

The demo default invoice is 0.2500000 XLM for customer 7, matching the
live exact payment above, and the scannable SEP-7 QR encodes that same
amount and W address.

## License

Apache License 2.0. See the [LICENSE](LICENSE) file in this
repository. Copyright 2026 Godson Chinedu.


## Paid pilot revenue, 29 December 2026

Paid pilot update 29 December 2026: John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29 first month, completed 29 December 2026 14:30 WAT, NGN 39,137.99 received via Kuda, amount sent USD 29.00, status Completed. Revenue USD 29. Redacted receipt evidence/john-paid-pilot-receipt-redacted-2026-12-29.jpg SHA256 783fc122c16fb34dab2d97409e77c09849b2f433e37f463d5b3f677383d7a9ca; original receipt SHA256 26d1d42e983e368aaa0fec2144f12411f3dd8d730130dd9a3d5acc5088034310, account details redacted in public copy. Product remains Stellar testnet; payment was off chain bank transfer, not mainnet.
