# Test composition and mutation check

3037 tests in total: 3019 JavaScript plus 18 contract. The JavaScript
count grew on 29 December 2026 because property matrix suites were
added that day. Volume alone proves little, so this page states what
each block actually proves, how to rerun it, and the mutation check
that breaks core invariants on purpose.

Counts below are the per file test counts from `node --test` on
30 December 2026. Rerun everything with `npm test`, one file with
`node --test test/<file>`, the evidence verifier with
`npm run verify` (108 of 108 snapshot), the live Horizon re-read
with `npm run verify-live` (23 of 23 on 30 December 2026, fail
closed on network error), per asset cost with `npm run asset-cost`,
and the mutation check with
`npm run mutation-check`.

| Block | Tests | What it proves |
|---|---:|---|
| Property matrix, test/property-matrix.test.mjs | 1000 | 250 Merkle inclusion proofs verify and tampered claims refuse, 250 exact short and over invoice matches, 250 subledger recomputations, 250 W address derivations, each over generated cases rather than hand picked examples |
| Frontier, test/frontier.test.mjs | 721 | Exact landing quotes settle only at the exact landed amount, device key challenge and relayer replay refusal, heartbeat chain gaps and stale beats alarm, postdated cheques cannot bounce, offline QR slips verify with zero network and refuse replay and overspend, on arrival rules sum to the deposit |
| PQ vault and volume, test/pq-vault-volume.test.mjs | 608 | ML-DSA-65 2 of 3 quorum gates vault actions, single holder duplicate forged expired and replay signatures refuse, 100,000 invoice day book reconciles exactly |
| Reserve and outbox, test/reserve-outbox.test.mjs | 482 | Threshold sealed customer book opens only warranted customers with 2 of 3 shares, single share refuses, offline outbox replays exactly once after a crash and refuses a tampered snapshot whole |
| Session keys, test/session.test.mjs | 34 | Revocable scoped session keys expire, respect caps and permissions, refuse replay and revoked grants |
| Watcher, test/watcher.test.mjs | 27 | Watcher recomputes subledger and root from authenticated input, vetoes on any mismatch stale or incomplete source, quorum needs distinct authorised keys with zero veto votes, guardian policy mechanics and holder identity rules |
| Activation gate, test/activation-gate.test.mjs | 11 | Root activation refused with no attestation, below quorum, before the delay, after expiry, on any veto vote, and for operator key votes; succeeds with quorum after the delay. Withdrawal timelock and guardian cancel window refuse early and cancelled withdrawals |
| Adversarial, test/adversarial.test.mjs | 19 | Hostile inputs against the till, subledger and proof paths refuse rather than flip paid or verify |
| Custody and privacy, test/custody-privacy.test.mjs | 18 | Managed custody policy approvals, initiator cannot approve, caps expiry and nonce replay refuse, epoch pseudonyms and salted commitments |
| Core, test/onetill.test.mjs | 10 | W addresses, subledger recomputation, Merkle sum tree, inclusion, solvency, exact match till |
| Operator, test/operator.test.mjs | 10 | Operator surface behaviour and defaults |
| Hardening 29 Dec, test/hardening-2026-12-29.test.mjs | 9 | Contract hardening closures from the 29 December audit |
| Inspector, test/inspector.test.mjs | 8 | Payment inspector reads events and refuses malformed input |
| Surface, test/surface.test.mjs | 7 | Public surface consistency checks |
| Security, test/security.test.mjs | 5 | Security proof panel refusals |
| SEP-7, test/sep7.test.mjs | 4 | Payment URI construction and parsing |
| Contract simulation, test/contract-simulation.test.mjs | 46 | Attack sequences against a JavaScript simulation of the pool contract rules in src/contract-sim.mjs: init consent and delay bounds, stale future and non advancing snapshots, insolvent proposal and activation, veto, allowlist, per transaction window and cumulative caps, pause, delayed rotation, surplus only refund and sweep refusal, plus USDT epoch evidence labelling. Simulation, not Soroban execution, counted as JavaScript tests |
| Contract, contracts/onetill-pool | 18 | Soroban pool: watcher delay, guardian veto, expiry, insolvent root refusal, allowlisted capped withdrawals, pause, delayed rotation |

The property matrix, Frontier, PQ and Reserve blocks are generated
case suites. Each case still asserts a named invariant, and the
mutation check below is the guard against cases that assert nothing.

## Mutation check, 30 December 2026

`npm run mutation-check` copies src/onetill.mjs, applies one
deliberate break at a time, and runs invariant probes against the real
module and the mutant. A mutation is caught when the probe holds on
the real module and fails on the mutant. Result on 30 December 2026:
19 of 19 mutations caught, none uncaught. Widened 30 December 2026 from the first six.

| Mutation | Probe that catches it |
|---|---|
| Exact amount check removed, short and over payments pay | One stroop short and one stroop over stay NOT PAID |
| Replay registry check removed | A seen deposit cannot pay a second invoice |
| Inclusion verification always returns true | Tampered balance claim refuses, genuine claim verifies |
| Inclusion sum comparison dropped, root hash only | Wrong total liabilities refuses |
| Solvency always solvent | Liabilities above pooled balance report insolvent |
| Withdrawal cap removed | Withdrawal above recomputed credit minus prior withdrawals refuses |
| Wrong customer, wrong asset or wrong pool till check removed | Each mismatched deposit stays NOT PAID |
| Expiry or issued at bound removed | Expired and pre invoice deposits stay NOT PAID |
| Invoice binding or unbound refusal removed | Mismatched binding and unbound invoices refuse |
| Subledger dedupe removed | Duplicate event credits once |
| Subledger wrong asset or unknown ID check removed | Wrong asset and unknown ID credit nothing |
| Debit excess check removed | Debit above credit refused, balance unchanged |
| Positive amount check removed | Zero transfer does not parse, zero withdrawal refuses |
| Duplicate customer ID check removed in Merkle tree | Two spellings of one ID refuse rather than double count |

Honest scope: nineteen hand chosen mutations on the core module, not a
full mutation score over the whole codebase. It shows the core
invariants are actually asserted, not that every line is.
