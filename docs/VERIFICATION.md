# Verifying OneTill

Test composition and mutation check: [TEST-COMPOSITION.md](TEST-COMPOSITION.md).

Written 25 December 2026. Three levels of proof, cheapest first. A
judge can stop at any level and still have checked something real.

## Level 1: offline, about a minute

Requirements: Node 20 or newer. No keys, no network beyond the
package install.

Canonical install from a clean clone is `npm ci`, exactly the
committed lockfile. Use `npm install` only when changing dependencies.
No local setup: open https://codespaces.new/Godson-droid/onetill in
GitHub Codespaces; the committed `.devcontainer/` provides Node 24,
Rust with the wasm32v1-none target, and runs `npm ci` on create.
A hosted read only snapshot listing all 108 verifier checks is at
https://godson-droid.github.io/onetill/web/verify.html (static list
captured 26 December 2026 and rerun locally at 108 of 108 on 29 December 2026 after newest evidence was added; it does not rerun in the browser).

```bash
npm ci
npm test        # unit, adversarial and property tests
npm run verify  # independent evidence verifier, offline
```

`npm test` runs 3019 JavaScript tests. The contract suite adds 18 tests, for 3037 tests in total. Beyond the original 10, the suite added
25 December 2026 covers the payment inspector, hash chained receipts,
the operator SDK, signed credit webhooks, SEP-7 payment URIs, malformed events, wrong asset and wrong pool
refusals, duplicate customer ID spellings, proof tampering in every
field, a 240 case till attack matrix across 12 attack kinds with zero
false paid, and seeded property runs: every inclusion proof for every
tree size from 1 to 130 self created customer addresses (8,515 proofs), recomputation
against a naive model under 300 shuffled hostile event streams, and
2,000 random till events that pay only on an exact match. Seeds are
fixed, so any failure reproduces exactly.

`npm run verify` runs 108 checks with no network. It confirms the
evidence files match their recorded SHA256 hashes, recomputes the
campaign, judge, test issued USDC epoch, Circle USDC epoch and
security proof Merkle sum roots and matches them against the anchored roots, verifies the selected
159 selected inclusion proofs (100 campaign, 10 judge, 10 final judge, 12 test issued USDC
epoch, 12 Circle USDC epoch and 3 security proof) against those roots, checks the counts and solvency arithmetic agree
with each other, confirms the failed first judge attempt and the
13 December pre period evidence are still preserved and labelled,
and confirms the README carries the same contract IDs, root and
counts as the evidence so a stale surface fails loudly.

Two more offline commands: `npm run cheat` runs the 15 case cheat
panel with a genuine payment control, and
`npm run inspect -- --demo` inspects the kill test transaction from
the evidence pack through the payment proof inspector, checking pool,
asset, amount, customer muxed ID, memo, expiry and duplication, with
hash chained receipts and CSV export for reconciliation. Coverage across all files in the coverage run is 95.89 percent of lines and 81.23 percent
of branches via `npm run coverage`, with the core till and receipt modules at 100 percent of lines and the inspector at 97.11 percent. The count is stated
honestly: 3019 JavaScript test functions plus 18 contract tests, 3037 tests
in total,
executing over 11,000 seeded cases, not thousands of test
functions.

Honest scope: level 1 proves the evidence pack agrees with itself
and with an independent recomputation. It does not re-read the chain.
That is the snapshot layer, labelled as such.

## Level 1b: live chain re-read, added 30 December 2026

`npm run verify-live` is the live layer beside the snapshot. It
re-reads Stellar testnet Horizon for 20 recorded transactions across
the campaign, hardened judge, test issued USDC, Circle USDC and test
issued USDT epochs, the John guardian veto, the Paul watcher
attestation anchor and the John counter and live pilot payments,
checks each is successful at its recorded ledger where one is
recorded, and checks the guardian account still shows thresholds 2
of 3 with the John signer present: 23 of 23 PASS on 30 December
2026. It fails closed: a network or Horizon error is a FAIL with a
non zero exit and wording that live state is unverified, never a
pass and never evidence against the recorded transactions. Testnet
only. `npm run asset-cost` uses the same live re-read to measure per
asset operating cost, docs/MULTI-ASSET-COST.md.

## Level 2: contract tests

Requirements: Rust with the wasm32v1-none target for the release
build. Contract tests run on the host target. For the Wasm build,
stellar-cli 30 or newer is preferred: Soroban SDK 30 refuses a plain
cargo build unless stellar-cli metadata is present. With Rust only,
stamp the metadata version the SDK was built against, as the judge
script does automatically.

```bash
cd contracts/onetill-pool
cargo test
stellar contract build
# or, Rust only:
STELLAR_CLI_VERSION=30.0.1 cargo build --release --target wasm32v1-none
```

18 contract tests cover the watcher delay, guardian veto, authorisation
boundaries, initialisation refusals, root proposal refusals,
reproposal restarting the delay, and the cumulative withdrawal cap
across root versions. The release profile enables overflow checks.

## Level 3: live testnet judge run

Before the command: this level needs Rust with the wasm32v1-none
target (or stellar-cli 30 or newer), it creates its own testnet keys
under a local folder on first run and funds them from friendbot, so
no key from us is needed, and it takes about 2 minutes. Requirements:
Node 20 or newer and network access to Stellar testnet and friendbot. If the contract wasm is not built yet,
the script builds it, using stellar-cli when present and otherwise
stamping the SDK metadata version so Rust alone still builds; if
Rust is missing it stops before any testnet write and prints the
exact build command. Clean clone testing on 25 December 2026 found
and fixed the case where the SDK refused a plain cargo build.

```bash
npm run judge
npm run security-proof
```

What success prints, all 14 PASS lines in order plus the closing
`JUDGE PASS`, is written out in `docs/EXPECTED-JUDGE-TRANSCRIPT.md`
so a judge can compare their run line by line.

The security proof deploys a fresh pool naming a guardian account
set to 2 of 3 multisig, proves the operator alone and one guardian
signer alone cannot veto a false root while two guardian signers
can, quarantines one stroop short and one stroop over deposits with
the till NOT PAID, activates the true root from the guardian
account with two signatures, and refunds the quarantined short
payment to the payer, recognised as REFUNDED. Evidence is written
to a new dated file; failed attempts are preserved and labelled.

This deploys a fresh pool and checks live: deposits to W addresses
recomputed from events, a false root proposed then vetoed by the
guardian, early activation refused, the true root activated after
the watcher delay, inclusion proofs, a withdrawal inside the active
cap, an over cap withdrawal refused, and a test issued USDC deposit
attributed by muxed ID. Evidence is written to a new dated file in
the evidence folder. Reruns never overwrite earlier evidence.

The full campaign is heavier: 100 self created customer addresses and 200 deposits.

```bash
node scripts/campaign.mjs
node scripts/kill-test.mjs
```

## Evidence index

Freshest first. Every count below is self created testnet customer
addresses, zero external customer addresses in those campaigns; OneTill has one external customer, from the external customer run below, separate from John paid pilot revenue USD 29.

29 December 2026:

- `evidence/judge-2026-12-29-152646.json`: hardened fresh judge PASS, pool CAEA3S2J7DMSUOLPIU5SWUISZU6YX767DO4LP62FTQMGPRH5Y7P5TUEU, watcher delay 12 ledgers, inclusion proofs 10 of 10.
- `evidence/judge-2026-12-29.json`: earlier judge PASS, pool CBODTFJFCDTNKETC4DUQ5DEA55TGVXUIPB7RIW3JQJ3JMZPZOCRGKNB4, inclusion proofs 10 of 10.
- `evidence/john-guardian-2026-12-29.json`: identified guardian signers John Samuel and Godson Chinedu, the operator side, operator alone and John alone veto FAIL, John plus Godson SUCCESS, third holder unidentified, independence partial.
- `evidence/john-live-pilot-2026-12-29.json`: fake NOT PAID, short QUARANTINED, exact PAID in 11.4 seconds, credited plus quarantined equals received.
- `evidence/john-paid-pilot-2026-12-29.json`: John paid USD 29 early, revenue USD 29, off chain bank transfer, product testnet.

26 December 2026:

- `evidence/security-2026-12-26-073129.json`: guardian 2 of 3
  multisig, wrong amount quarantine and refund proof, fresh pool
  CDEJ7CE7V24FF6OKUXW5R5PNUS2UR3W6VD4KXOGEJR4QUGPXVOHM4SCW, veto
  threshold pattern, activation threshold pattern, short and over
  deposits quarantined, refund recognised REFUNDED, inclusion
  proofs 3 of 3, PASS. Four earlier attempts the same day are
  preserved and labelled FAIL.
- External customer run, cold clone by one external customer,
  separate from John paid pilot, testnet only: clone, `npm ci`, 51 tests pass,
  cheat panel 15 of 15 refused, inspector demo verdict PAID,
  verifier 63 of 63, contract tests 8 of 8, `npm run judge` PASS on
  fresh pool CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5
  (deploy transaction prefix 81f502). Dated counts: 51 tests and verifier 63 of 63 were the counts at the time of that run on 26 December 2026, before later closures raised the current suite to 3019 JavaScript tests plus 18 contract tests, 3037 tests in total, and the verifier to 108 of 108.

- `evidence/judge-2026-12-26.json`: final judge run, fresh pool
  CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U, all 14
  checks PASS, guardian veto, watcher delay, inclusion proofs 10 of
  10, withdrawal settled, over cap refused, test issued USDC
  attributed to muxed ID 42.

25 December 2026:

- `evidence/judge-2026-12-25.json`: live rerun of the judge path
  against the hardened contract, fresh pool
  CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4, all 14
  checks PASS in about two minutes.
- `evidence/circle-usdc-epoch-2026-12-25.json`: Circle USDC epoch,
  official Circle Stellar testnet issuer
  GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5, SAC
  CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA, acquired
  on the testnet DEX by path payment because the Circle faucet is a
  web captcha flow with no API, pool
  CA5PAGIFV7XLPZ3SSH2566LFDO6G5SPIYTY6YEZ37UQKGXPW4POOUEFB,
  18 deposits to 12 self created customer addresses credited exactly,
  wrong asset and replay refusals, root anchored and activated,
  inclusion proofs 12 of 12, pooled balance equal to liabilities,
  withdrawal inside the cap settled and over cap refused, PASS.
  Testnet USDC only, no real world value.
- `evidence/usdc-epoch-2026-12-25.json`: fresh USDC epoch, test
  issued USDC (not Circle USDC), pool
  CAFCWUVULEF5JDP2PJ5AY6IQAAAWWKLWW7KGCH4KGURKTNGZICUMFW3G,
  18 deposits to 12 self created customer addresses credited exactly,
  wrong asset and replay refusals, root anchored and activated,
  inclusion proofs 12 of 12, pooled balance equal to liabilities,
  withdrawal inside the cap settled and over cap refused, PASS.
- `evidence/usdc-epoch-2026-12-25-firstattempt.json`: FAIL,
  preserved. The first run stopped at the withdrawal step because
  the operator account had no USDC trustline.

14 December 2026, scored proof run inside the submission period:

- `evidence/campaign.json`: 100 self created customer W addresses,
  200 deposits credited exactly 201392800 stroops, 201 replay
  duplicates refused, root anchored and activated, inclusion proofs
  108 of 108, solvent, one withdrawal settled, one false root
  rejected, 60 till attacks with zero false paid.
- `evidence/judge.json`: fresh pool judge run, PASS, guardian veto,
  watcher delay, inclusion proofs 10 of 10, test USDC attributed to
  muxed ID 42.
- `evidence/kill-test.json`: SAC transfer to a W address with muxed
  ID 42001 read back from the transfer event.
- `evidence/judge-2026-12-14-firstattempt.json`: FAIL. Redeploying
  the existing test USDC SAC hit an ExistingValue error. The script
  now reuses the deterministic SAC address on rerun.

13 December 2026, negatives and earlier work, preserved and labelled:

- `evidence/campaign-2026-12-13-preperiod.json`,
  `evidence/judge-2026-12-13-preperiod.json` and
  `evidence/kill-test-2026-12-13-preperiod.json`: runs before the
  submission period opened. OneTill was first built that day; the
  scored numbers come from the 14 December rerun.

- `evidence/SHA256SUMS`: SHA256 hash of every evidence file above,
  checked by `npm run verify`.

## Reproducibility notes

JavaScript dependencies are pinned by the committed lockfile; use
`npm ci` for an exact install. The Soroban SDK version is pinned in
the contract manifest and its lockfile is committed. Property tests
use fixed seeds. Deposit schedules in the proof scripts are
deterministic, which is what lets the offline verifier recompute the
anchored roots. Contract IDs, transaction hashes and counts in the
README are cross checked against the evidence by the verifier.

What is not reproducible from a clone: the exact 14 December 2026
chain state, friendbot funding, and testnet ledger timing. That is
why the judge run deploys a fresh pool instead of asking anyone to
trust the old one.


## John guardian signer proof, 29 December 2026
John guardian signer demo PASS 29 December 2026 on Stellar testnet: John, Bright Counter Stores, held one guardian signer `GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y`, separate from operator `GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3`, on guardian account `GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH` set 2 of 3, every threshold 2, each signer weight 1, set tx `ff174d028c0dd7327a1972bd4a69e0c1d23c1427ff17389880703de09a2be501` ledger 6505056. Fresh pool `CD47R5CAD6U7VADRO4LVI7SKTEQFQB252Y23FEKGG6HK5AVSIQXD2OLF`, deploy tx `b14f47dd21397d0102f2b7bd44c67d9ae1aa2438dbcc0678cae499f622fafd34` ledger 6505058, init tx `5598952341375eb38e839aa70bed36dd49aafda952fed3f373fc12c8dbf242dd` ledger 6505059, watcher delay 3 ledgers. False root proposed tx `71458d6cb3d9e9238d7fdb27374dce8371f285b7143a71e089430fabae310bdc` ledger 6505060. Veto by operator alone FAILED tx `a30374e7cf222d56b6579b406dcd05374c8569a5bc9ca3588fba184d2b560165` ledger 6505061. Veto by John signer alone FAILED tx `210050cf148959ab6edd315976f030e18c7665338d88791eb9d3bd8cae1c033a` ledger 6505062. Veto by John signer plus Godson Chinedu, the operator side, SUCCESS tx `d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6` ledger 6505063, pending root killed, activation after veto refused with no pending root. Exact independence: John signer is identified separate from the operator; the second signer in the successful veto was Godson Chinedu himself, the operator side, and the third holder is still unidentified, so independence is partial and a full independent guardian organisation is not claimed. Evidence `evidence/john-guardian-2026-12-29.json`. Stablecoin demand, John answer 29 December 2026: customers ask both, roughly USDT 7 of 10 and USDC 3 of 10, operator reported demand, daily trial record to measure it.

Hardening 29 December 2026: invoice binding is the default. An invoice
or expectation with no issued at ledger lower bound and no invoice ID
or memo binding is refused as unbound unless the caller explicitly
opts out, and a paid transaction is consumed in the caller supplied
seen registry, which may be a Set or a plain array. Recomputation
refuses unknown customer IDs by default, enforces the expected token
contract when configured and otherwise pins the first contract ID in
the stream so a spoofed contract cannot mix credits in, consumes
dedupe keys only after validation so a wrong pool or wrong asset
entry cannot suppress a genuine deposit, and nets liabilities by
default: attributed transfers out of the pool debit the customer, and
withdrawals, refunds and fees passed as debits net idempotently, with
gross and net totals reported. The inspector returns INVALID for all
malformed events instead of throwing, and a refund candidate cannot
mask a genuine payment later in the same transaction. Newest evidence
is in the SHA256SUMS manifest and checked by the verifier, which remains
a consistency checker that does not re read the chain.
