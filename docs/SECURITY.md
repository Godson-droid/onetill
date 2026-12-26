# OneTill security model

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
customer ID, and an expired invoice all stay not paid. Measured:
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

Withdrawal beyond liabilities. Cumulative withdrawals can never exceed
the active root total liabilities, enforced on chain with checked
arithmetic. The cap is cumulative across root versions, so a later
root grants only the difference and a smaller root grants nothing
back. Per customer caps are enforced against the recomputed subledger
before the operator calls withdraw.

Pool initialisation front running. The named operator must authorise
its own appointment, the guardian must differ from the operator, and
the watcher delay must be positive. These checks landed in source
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

Unwatched false root. If nobody recomputes during the watcher delay
and the guardian does not act, a false root activates. The delay and
veto narrow operator trust; they do not abolish it. A production
deployment needs independent watchers and a guardian the operator
does not control. In the testnet proof both keys are ours, which is
stated plainly rather than dressed up.

Guardian abuse. The guardian can veto every proposed root and freeze
liability updates. It cannot move funds or set liabilities itself.

Key compromise. A compromised operator key can withdraw up to the
active liabilities cap. A compromised guardian key can block roots.
Neither key is protected by this code; production key custody is an
operations decision outside this build.

Asset and network risk. Proof is testnet only, in native XLM, a test
issued USDC asset that is not Circle USDC, and official Circle
Stellar testnet USDC acquired on the testnet DEX. Testnet USDC has no
real world value. Customers must hold
or receive a Stellar asset. Mainnet fees, trustlines, asset issuer
risk and SAC behaviour under load are unmeasured.

Privacy. Deposit events and the anchored root are public. Anyone who
learns a customer ID can verify that balance. Customer IDs must be
treated as public identifiers, never as secrets.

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

There are no external users, no customer pilot and no revenue. Every
count in the proof comes from our own testnet runs, labelled as such.

## Mainnet readiness, in order

None of this is claimed done. Before real money: independent watchers
recomputing every proposed root during the watcher delay; a guardian
held outside the operator, multisig, so veto power cannot be captured
by the operator alone; operator key in managed custody with
withdrawal limits and rotation; external audit of the contract and
the recomputation code; measured mainnet fees, trustline behaviour
and SAC behaviour under load; and Nigerian regulatory advice before
holding customer balances. Until then OneTill is testnet proof with
zero customers, zero users and zero revenue, and operator custody
remains the central trust assumption, made visible rather than
removed.
