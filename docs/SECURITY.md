# OneTill security model

Updated 30 December 2026: watcher quorum activation gate and
withdrawal timelock, with the contract layer limit stated plainly.


Canonical status 29 December 2026: one external cold run of the judge path took place on 26 December 2026, separate from John Samuel. John Samuel, male, of Bright Counter Stores, Harcourt, Iowa, is the operator counter demo, guardian signer and paid pilot operator. Terms signed 29 December 2026 for trial 5 to 30 January 2027. The signed pricing schedule said USD 29 for the first paid month after a 90 day waiver if the trial succeeded; John paid USD 29 early on 29 December 2026, before the trial and waiver period, recorded as first month paid early. Revenue USD 29, paid pilot. Product Stellar testnet only; payment off chain bank transfer, not mainnet. Counterparty identity recorded 29 December 2026: John Samuel, male, of Bright Counter Stores, Harcourt, Iowa. The public receipt remains redacted, so John Samuel statement: I, John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29 on 29 December 2026 for the OneTill pilot. Signed John Samuel. Verification email paulican98@gmail.com. Fresh audit report docs/AUDIT-2026-12-29.md.
Written 25 December 2026. This page states what OneTill defends, what
it does not defend, and where the remaining trust sits. The short
version: accountability, not trustlessness.

## Assets and actors

Assets: pooled customer funds in one Soroban pool contract, the
customer subledger derived from deposit events, the anchored Merkle
sum root of liabilities, and the staff till decision.

Actors: the operator who runs the pool and signs withdrawals, the
guardian who can veto a proposed root, customers who deposit to their
own W address, staff who read the till screen, watchers who recompute
the subledger, and attackers who fake payment alerts, replay events,
or send deposits designed to confuse attribution.

## What is defended, and how

Fake transfer alert at the till, and forged proof after it. The
payment proof inspector checks a presented transaction against pool,
asset, amount, customer muxed ID, memo, expiry and duplication, names
the exact failure, and recognises a refund instead of calling it
payment. Receipts append to a hash chained log; editing, deleting or
reordering history breaks verification at the exact entry, and a
transaction already receipted as paid returns duplicate. The screen flips to paid only on an
exact on chain match of pool, asset, amount, customer and unexpired
invoice, with the transaction hash never seen before. A screenshot, a
partial payment, an overpayment, a split payment, a replay, a payment
to a staff wallet, a payment to a different pool carrying the same
customer ID, and an expired invoice all stay NOT PAID. Measured:
60 till attacks with zero false paid in the 14 December 2026 campaign,
and 240 attack cases across 12 kinds with zero false paid in the
offline test suite added 25 December 2026.

Replayed or duplicated deposit events. Recomputation is idempotent on
transaction hash plus event index, so ingesting the same event twice
credits once. Measured: 201 replayed duplicates refused in the
14 December 2026 campaign.

Wrong asset inflation. Recomputation can pin the anchored asset, so a
second asset sent to the same W addresses is refused and counted
instead of inflating liabilities in the anchored asset.

Unknown or malformed attribution. Deposits to a plain address classify
as unallocated and never credit a customer. Unknown customer IDs,
non positive amounts, out of range IDs and malformed events are
refused and counted, and none of them can crash the recomputation.

Omitted customers and false liabilities. The Merkle sum root commits
to every customer balance and to the total at once. Omitting a
customer changes the root and the total, tampering with any proof
field fails verification, and any watcher can recompute the root from
public deposit events and compare it with the anchored root.

False root activation. A proposed root sits pending through a watcher
delay measured in ledgers. During that window the guardian, a
separate key from the operator, can veto it. A pending root grants no
withdrawal headroom. Activation after the delay needs no operator
cooperation, so a watched and unvetoed root cannot be held back.

Guardian capture by one key. The guardian is a classic Stellar
account, so it can be set to multisig thresholds natively. Proven
live 26 December 2026 on pool
CDEJ7CE7V24FF6OKUXW5R5PNUS2UR3W6VD4KXOGEJR4QUGPXVOHM4SCW: guardian
account 2 of 3, master weight 1, two added signers weight 1, every
threshold 2, read back from Horizon. A false root was proposed; a
veto authorised by the operator alone failed on chain because the
operator is not a guardian signer, a veto authorised by one
guardian signer failed below threshold, and a veto authorised by
two guardian signers succeeded and killed the pending root.
Activation submitted from the guardian account also failed with one
signature and succeeded with two after the watcher delay.
Activation after the delay remains callable by anyone by design;
the guardian proof is that veto power cannot be exercised by the
operator or by any single guardian key. All three signer keys are
ours in this testnet proof, so this proves the mechanism, not an
independent guardian organisation. Evidence
evidence/security-2026-12-26-073129.json, with four failed attempts
the same day preserved and labelled FAIL while the multisig auth
signing was being built.

Wrong amount at the till. A deposit that is the right pool,
customer and asset but the wrong amount is real money in the pool,
so it is quarantined at invoice level rather than ignored or
accepted. The inspector returns PARTIAL_PAYMENT or OVERPAYMENT with
disposition QUARANTINED, the exact shortfall or excess in stroops,
and an action: hold goods for operator review, then top up or
refund a short payment, refund the excess or credit it on an
overpayment. The till matcher stays NOT PAID and lists the
quarantined deposit; a later exact payment can still pay the
invoice while the held amount stays listed for the refund decision.
The credit remains in the recomputable subledger and the anchored
root throughout, so quarantine never hides money. Proven live
26 December 2026 in the security proof above: one stroop short and
one stroop over a 0.2500000 XLM invoice both quarantined with the
till NOT PAID, exact payment paid.

Refund presented as payment. A refund is a transfer out of the
pool, and the inspector recognises it as REFUNDED with disposition
REFUNDED, never as payment, however exact the amount looks; the
till stays NOT PAID. The refund path itself is now a governed refund to the payer,
operator plus guardian authorised and capped at surplus above net
liabilities, receipted
in the hash chained log with its disposition. Proven live
26 December 2026: the quarantined short payment was refunded to
the payer, tx
c93180fc27e224c70f1eafb790bf7723f9e472133fc87322584ab6e5eb5d9eed,
inspector verdict REFUNDED, till NOT PAID, receipt chain verified
across the quarantine and refund entries.

Withdrawal beyond liabilities and operator drain. Withdrawals are
bounded four ways on chain, hardened 29 December 2026: destination
must be guardian allowlisted, at most one tenth of active liabilities
per transaction, at most one quarter per rolling window of 17,280
ledgers, and cumulative withdrawals never above the active root total
liabilities, with checked arithmetic. The cumulative cap survives root
versions, so a later root grants only the difference and a smaller
root grants nothing back. Draining the pool takes many windows with an
event trail each time, and the guardian can pause or deallowlist at
any point. Per customer caps are enforced against the recomputed
subledger before the operator calls withdraw.

Pool initialisation front running. Init requires operator AND
guardian consent, the guardian must differ from the operator, the
token must be a separate contract, and the watcher delay must be at
least 12 ledgers. Config getters expose operator, guardian, token,
delay and paused state, so a misconfigured or front run pool is
detectable before deposit addresses are published. Roots are bound to
a fresh advancing snapshot ledger, pending roots expire, and insolvent
roots cannot activate against the pooled balance. Instance and code
TTL are extended on every call and by a public extend_ttl. Pause
blocks every outflow and only the guardian unpauses. Operator and
guardian rotation are delayed propose and accept flows with cancel
windows. Refunds, surplus recovery and other token sweeps are
operator plus guardian authorised and surplus only where the pool
token is concerned. These checks landed in source
with unit tests on 25 December 2026 and were proven live the same
day: a fresh judge run deployed the hardened contract to pool
CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4 and passed
all 14 checks. The pools deployed on 14 December 2026 run the
earlier code, which already had the watcher delay, guardian veto and
cumulative cap.

## What is not defended

Operator custody. Balances are pooled, not segregated on chain. The
operator controls withdrawals and can censor or delay them. OneTill
makes that visible against recomputed credits; it does not remove it.

Unwatched false root, closed at the operator tooling layer
30 December 2026. The autonomous watcher in src/watcher.mjs
recomputes during the watcher delay and signs attestations, and
authorizeRootActivation refuses to submit activation without a quorum
of distinct authorised keys attesting NO_VETO for that exact
proposal, after the delay and before expiry. No attestation, below
quorum, any veto vote, an operator key vote, or a stale allow all
refuse; silence is a refusal, not consent. Withdrawals above the
instant cap likewise announce, wait out a timelock, and refuse on a
guardian cancel inside the window. Honest layer limit: the deployed
contract enforces delay, guardian veto, expiry and solvency on chain
but does not verify watcher attestations, so an operator who bypasses
their own gated tooling and calls activate_root directly after the
delay is bounded by the guardian veto alone. Independent watcher and
guardian holders remain the external input that makes the quorum
independent in fact, not only in keys. Named guardian watcher Paul signed a veto attestation anchored on testnet 29 December 2026, docs/GUARDIAN-WATCHER.md; a full independent guardian organisation is not claimed.

Guardian abuse. The guardian can veto every proposed root and freeze
liability updates. It cannot move funds or set liabilities itself.

Key compromise. A compromised operator key is bounded by the
allowlist, per transaction and window caps, and the guardian can
pause, deallowlist and rotate the operator out through the delayed
rotation flow. A compromised guardian key can block roots and pause;
the operator can propose a replacement guardian, cancellable by the
old guardian inside the delay. Production key custody remains an
operations decision outside this build.

Asset and network risk. Proof is testnet only, in native XLM, a test
issued USDC asset that is not Circle USDC, and official Circle
Stellar testnet USDC acquired on the testnet DEX. Testnet USDC has no
real world value. Customers must hold
or receive a Stellar asset. Mainnet fees, trustlines, asset issuer
risk and SAC behaviour under load are unmeasured.

Privacy. Deposit events and the anchored root are public. Epoch
pseudonyms, salted commitments, selective disclosure, minimisation,
redaction and retention controls protect off chain records. Chain
events remain public and cannot be erased; customer IDs and pseudonyms
must be treated as public identifiers, never as secrets.

## Input discipline

Every value that can move a balance is range checked before use.
Amounts must be positive i128 stroops, customer IDs must fit u64,
balances must not be negative, duplicate customer IDs under different
spellings are refused, and the liability total must fit i128 because
that is what the contract anchors. Malformed inclusion proofs return
false instead of throwing, so hostile input cannot silence a verifier.
The contract builds with overflow checks enabled and uses checked
addition on the withdrawal total.

## Known negatives, published beside the wins

The first in period judge attempt on 14 December 2026 failed when
redeploying an existing test USDC SAC hit an ExistingValue error. It
is preserved in the evidence folder, labelled FAIL, and the script
now reuses the deterministic SAC address on rerun.

The contract still uses the deprecated events publish API in the
Soroban SDK, which produces compiler warnings. Event topics and data
are unchanged from the deployed proof, and migrating the event format
without a fresh live run would trade a warning for an unproven
change, so it stays until the next deployment.

One external cold run of the judge path took place on 26 December 2026
(at the dated counts of 51 tests and verifier 63 of 63; 51 tests and verifier 63 of 63 were the counts at the time of that run on 26 December 2026, before later closures raised the current suite to 3019 JavaScript tests plus 18 contract tests, 3037 tests in total, and the verifier to 108 of 108),
testnet only. John paid pilot revenue USD 29 is recorded below; the external cold run is separate from John. Every other count in the proof comes from our own testnet
runs, labelled as such.

## Owner key compromise runbook

Written 26 December 2026. Owner here means the operator key, the
only key that can propose roots and withdraw, and each guardian
signer key. This is an operations runbook, not a claim that
compromise is defended by the contract: a compromised operator key
is bounded by the allowlist and caps until the guardian pauses,
deallowlists and rotates it out through the contract pause and
delayed operator rotation functions added 29 December 2026.

Detect. Watchers recompute every proposed root during the watcher
delay and alarm on any root that does not match recomputation, any
withdrawal that does not match a receipted customer instruction,
and any pending root proposed outside the normal anchoring cadence.
The guardian signers hold a standing instruction: veto first, ask
after, on any root a watcher cannot recompute.

Contain, operator key. One, guardian vetoes any pending root with
two signer signatures so no new liability cap can activate. Two,
stop issuing new deposit addresses and tell staff the till is
closed; deposits to existing W addresses still credit the pool and
stay recomputable, but no goods release against them. Three, if a
false root is already active, the withdrawal cap is that root total
and cannot be lowered by veto; the remaining defence is speed,
moving the pooled balance by legitimate withdrawal to a fresh pool
under a new operator key before the attacker drains to the cap,
with the move receipted and announced; pause and rotation usually
make this unnecessary. Four, deploy a fresh pool
with a new operator key and the same 2 of 3 guardian, re-anchor the
recomputed subledger there, and only then reopen the till.

Contain, guardian signer. One compromised signer cannot veto or
activate alone under the 2 of 3 threshold, which is the point of
the threshold. The other two signers rotate the compromised signer
out with a set options transaction signed by two remaining
signers, then verify thresholds and signers read back on chain
before trusting the account again. Two compromised guardian
signers can freeze root updates by vetoing everything; they cannot
move funds. Recovery then is a fresh pool naming a new guardian,
as above.

Afterwards. Publish what happened with transaction hashes, which
roots were vetoed, what was withdrawn and by whom as far as the
chain shows, and the new pool and guardian addresses. Rotate every
secret that shared a machine with the compromised key, including
the webhook secret. Do not reuse the compromised key for anything,
including testnet proof, so its later transactions are never
confused with legitimate ones.

## Mainnet readiness, in order

Implemented 29 December 2026: autonomous watcher with signed quorum,
guardian policy verification, managed custody policy engine with
external signer adapter, regulatory readiness map with stop gates, and
privacy controls. Before real money, external facts still required:
named watcher holders, remaining guardian signers held outside the
operator, named custody provider, external audit, measured mainnet
fees and trustlines, and written regulatory counsel signoff with any
required licence or licensed partner. Identified guardian signers are John Samuel and Godson Chinedu, the
operator side; the third holder is still unidentified, so independence
is partial. Until then OneTill is testnet proof with
one external cold run separate from John, John paid pilot revenue USD 29, and operator custody
remains the central trust assumption, made visible rather than
removed.

## Custody readiness gates and deliberate absences

Gate status, 29 December 2026: guardian 2 of 3 mechanism proven,
identified signers John Samuel and Godson Chinedu, third holder unidentified, independence partial, full
independence not claimed; autonomous watcher and signed quorum
implemented, distinct holders not claimed; managed custody policy
engine implemented, provider not claimed; regulatory readiness and
privacy controls published, licence and legal advice not claimed;
external audit by Philip published 29 December 2026 with no firm or credentials claimed, further independent audit and measured mainnet behaviour open. No mainnet deployment; product testnet, off chain pilot payment received, pilot agreed with John, Bright Counter Stores, 5 to 30 January 2027, terms signed 29 December 2026, paid USD 29, revenue USD 29. Signed trial terms, guardian ask and the ordered audit and mainnet gates are in [TRIAL-TERMS.md](TRIAL-TERMS.md); signed copy [OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf), SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9, supersedes draft status wording inside its body. A small own funds mainnet proof was deliberately not
attempted before the deadline: unaudited, it would prove deployment
only and risk a broken or misleading mainnet claim. John guardian signer demo PASS 29 December 2026 on Stellar testnet: John, Bright Counter Stores, held one guardian signer `GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y`, separate from operator `GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3`, on guardian account `GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH` set 2 of 3, every threshold 2, each signer weight 1, set tx `ff174d028c0dd7327a1972bd4a69e0c1d23c1427ff17389880703de09a2be501` ledger 6505056. Fresh pool `CD47R5CAD6U7VADRO4LVI7SKTEQFQB252Y23FEKGG6HK5AVSIQXD2OLF`, deploy tx `b14f47dd21397d0102f2b7bd44c67d9ae1aa2438dbcc0678cae499f622fafd34` ledger 6505058, init tx `5598952341375eb38e839aa70bed36dd49aafda952fed3f373fc12c8dbf242dd` ledger 6505059, watcher delay 3 ledgers. False root proposed tx `71458d6cb3d9e9238d7fdb27374dce8371f285b7143a71e089430fabae310bdc` ledger 6505060. Veto by operator alone FAILED tx `a30374e7cf222d56b6579b406dcd05374c8569a5bc9ca3588fba184d2b560165` ledger 6505061. Veto by John signer alone FAILED tx `210050cf148959ab6edd315976f030e18c7665338d88791eb9d3bd8cae1c033a` ledger 6505062. Veto by John signer plus Godson Chinedu, the operator side, SUCCESS tx `d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6` ledger 6505063, pending root killed, activation after veto refused with no pending root. Exact independence: John signer is identified separate from the operator; the second signer in the successful veto was Godson Chinedu himself, the operator side, and the third holder is still unidentified, so independence is partial and a full independent guardian organisation is not claimed. Evidence `evidence/john-guardian-2026-12-29.json`. Stablecoin demand, John answer 29 December 2026: customers ask both, roughly USDT 7 of 10 and USDC 3 of 10, operator reported demand, daily trial record to measure it.

Zero knowledge absence is deliberate: liabilities must stay publicly
recomputable from deposit events, so hiding the subledger behind a
prover would weaken the core claim; off chain privacy controls are implemented and chain visibility remains public. Post quantum absence is deliberate: custody, guardians and
audit are the live risks, and ML-DSA signing before those close is
breadth over the actual trust gap.


## Paid pilot revenue, 29 December 2026

Paid pilot update 29 December 2026: John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29 first month, completed 29 December 2026 14:30 WAT, NGN 39,137.99 received via Kuda, amount sent USD 29.00, status Completed. Revenue USD 29. Redacted receipt evidence/john-paid-pilot-receipt-redacted-2026-12-29.jpg SHA256 783fc122c16fb34dab2d97409e77c09849b2f433e37f463d5b3f677383d7a9ca; original receipt SHA256 26d1d42e983e368aaa0fec2144f12411f3dd8d730130dd9a3d5acc5088034310, account details redacted in public copy. Product remains Stellar testnet; payment was off chain bank transfer, not mainnet.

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
