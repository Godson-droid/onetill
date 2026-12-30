# Expected judge transcript, OneTill

Test composition: [TEST-COMPOSITION.md](TEST-COMPOSITION.md).

What a successful `npm run judge` prints, so a judge can compare
their run line by line. Written 26 December 2026 from
`scripts/judge.mjs` and the final judge evidence
`evidence/judge-2026-12-26.json`. Angle brackets are values that
change every run: fresh keys, a fresh pool, fresh transaction hashes
and ledgers. Everything else, including the 14 PASS labels in this
order and the closing `JUDGE PASS`, should match exactly.

Before the command: Node 20 or newer, Rust with the wasm32v1-none
target (or stellar-cli 30 or newer), network access to Stellar
testnet and friendbot. The script creates its own testnet keys under
a local folder on first run and funds them from friendbot; no key
from us is needed and no real money moves. About 2 minutes. No local
setup alternative: open https://codespaces.new/Godson-droid/onetill
in GitHub Codespaces, where the committed `.devcontainer/` provides
Node 24, Rust and `npm ci` on create, then run the same commands.

```bash
npm ci
npm test        # 2973 JavaScript tests pass; contract suite adds 18, 2991 in total
npm run verify  # 108 of 108 checks passed, VERIFY PASS
npm run judge
```

Expected judge output, transaction lines abbreviated:

```text
operator <G... operator public key>
guardian <G... guardian public key>
  tx upload wasm <hash> ledger <n>
  tx deploy pool <hash> ledger <n>
  tx init pool (guardian + watcher delay) <hash> ledger <n>
PASS  fresh pool deployed and initialised  <C... fresh pool contract>
  tx deposit customer 1 <hash> ledger <n>
  ... deposits for customers 2 to 9 ...
  tx deposit customer 10 <hash> ledger <n>
PASS  subledger recomputed from deposit events  10 deposits, 10006105 stroops
  tx propose FALSE root (10x liabilities) <hash> ledger <n>
PASS  false root is pending, not active  activates at ledger <n>
  tx guardian veto <hash> ledger <n>
PASS  guardian vetoed the false root
PASS  activation after veto refused (no pending root)  (simulation panic)
  tx propose true root <hash> ledger <n>
PASS  true root pending with watcher delay  proposed ledger <n>, activates at <n+12>
PASS  activation before watcher delay refused  (simulation panic)
PASS  withdrawal against pending root refused (no active root)  (simulation panic)
  waiting for ledger <n+12> ...
  tx activate root (by guardian) <hash> ledger <n>
PASS  active root matches recomputed Merkle sum root  version 1, liabilities 10006105
PASS  inclusion proofs verify off chain  10/10
  tx withdrawal within cap <hash> ledger <n>
PASS  withdrawal within active cap settled  500000 stroops
PASS  over cap withdrawal refused (cumulative would exceed active liabilities)  (simulation panic)
  tx deploy test issued USDC SAC <hash> ledger <n>
PASS  test issued USDC SAC ready (not Circle USDC)  <C... test issued USDC SAC>
  tx channel USDC trustline <hash> ledger <n>
  tx operator pays channel 100 test USDC <hash> ledger <n>
  tx test USDC deposit to W address customer 42 <hash> ledger <n>
PASS  test USDC deposit attributed by muxed ID from SAC event  muxed id 42, amount 250000000
evidence written to evidence/judge-<date>-<time>.json
{ ...evidence JSON: poolContract, rootHash, totalLiabilities
  "10006105", inclusionProofsVerified 10, usdc.muxedId "42",
  result "PASS"... }
JUDGE PASS
```

Notes a judge should not trip on:

- On a rerun with the same operator key, the test issued USDC SAC
  line reads `test issued USDC SAC already deployed, reusing <C...>`
  and the PASS line ends `(reused from earlier run)`. That is the
  deterministic SAC address being reused, not a failure.
- The USDC in the judge run is test issued by the operator, labelled
  not Circle USDC in the output itself. The official Circle testnet
  USDC epoch is the separate `npm run circle-usdc-epoch` proof.
- Refusals marked `(simulation panic)` are expected: the script
  simulates the forbidden call and checks the contract refuses it.
- If Rust is missing, the script stops before any testnet write and
  prints the exact build command. That first attempt failure is
  environment setup, not a proof failure; install Rust with the
  wasm32v1-none target, or use Codespaces, and rerun.
- Evidence is written to a new dated file and never overwrites
  earlier evidence. Failed attempts stay preserved and labelled FAIL.

Dated reference run: final judge run, 26 December 2026, fresh pool
`CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U`, all 14
checks PASS, evidence `evidence/judge-2026-12-26.json`. External customer
run the same day by one external customer, cold clone, judge PASS on fresh pool
`CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5`, at the
dated counts of 51 tests and verifier 63 of 63 at the time of that
run, before later closures that day raised the current suite to
2973 JavaScript tests plus 18 contract tests, 2991 tests in total, and the verifier to 108 of 108. One external customer, separate from John paid pilot operator, testnet only.
