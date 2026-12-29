# John counter trial terms, guardian ask, audit and mainnet plan

Status 29 December 2026: signed. Godson Chinedu and John, Bright
Counter Stores, signed and dated the counter trial terms on
29 December 2026. Pilot 5 to 30 January 2027. Not paid, zero
revenue yet. Signed copy:
[OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf),
SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9. The signed copy supersedes the draft status wording
inside its body. Nothing here is a paid pilot, an audit, an
independent guardian, or a mainnet deployment.

## Written trial terms, signed 29 December 2026

Parties: Godson Chinedu, operator of OneTill, and John, Bright
Counter Stores. Trial period 5 to 30 January 2027 at the Bright
Counter Stores counter. Testnet only during the trial, no real money,
no customer balances held.

Scope: staff present a OneTill invoice with a customer deposit
address. A fake screenshot or any claim without a matching on chain
deposit stays NOT PAID and goods are not released. An exact testnet
payment to the correct pool and muxed customer address, correct
asset, exact amount, flips the till PAID. Short or wrong payments are
quarantined or rejected under the documented rules, never released
against.

Success measures, agreed 29 December 2026: fake screenshots blocked;
exact payments flip PAID under one minute; daily books reconcile
against the recomputable subledger and liability root; staff use it
without help by the end of the trial. Each day records payments
presented, fake or short claims blocked, time to PAID, reconciliation
result, staff questions, and which stablecoins and wallets customers
actually asked to use, including USDT demand if any. That demand
record is evidence to collect during the trial, not a claim made now.

Pricing if the trial succeeds: platform fee waived for the first 90
days for early operators, volume fee 0.25 percent of credited
deposits capped at 20 cents per deposit, then USD 29 for the first
paid month after the waiver. Payment is due only if these terms are
signed and the trial meets the success measures. Either side may end
the trial at any time with notice to the other. No exclusivity, no
minimum volume, no real money handling until the audit and mainnet
gates below close and separate written terms cover custody,
withdrawals, refunds and regulatory responsibility.

Signature lines, signed and dated 29 December 2026 in the signed copy:

Godson Chinedu, OneTill operator: signed  Date: 29 December 2026

John, Bright Counter Stores: signed  Date: 29 December 2026

## Guardian ask, draft for Godson to send himself

Hello [name], OneTill pools merchant deposits in one Soroban
contract with a muxed deposit address per customer and a liability
root anyone can recompute. The operator proposes each root, a watcher
delay runs, and a guardian account can veto a false root before it
activates. The guardian is a 2 of 3 multisig. The mechanism is
proven on testnet, including a false root veto that needed two
guardian signers while one signer and the operator alone failed. All
signer keys are currently ours, so the independence claim is open.

Will you hold one guardian signer key, outside our control, and veto
any proposed root you cannot recompute from public deposit events
during the watcher delay? Testnet first, no real money, no custody of
customer funds, veto only, you cannot move funds alone. We will
publish the guardian address, the recomputation steps, and every veto
with transaction hashes. If you agree, we record your name or
organisation, the date, and the signer address, and only then claim
an independent guardian signer.

Status: draft ask prepared 29 December 2026. No guardian has been
asked through this document, none has agreed, and no independent
guardian is claimed.

## Audit and mainnet plan, gates in order

None of this is claimed done. No mainnet deployment and no real money
until every gate closes in order.

1. Independent watchers recompute every proposed root during the
   watcher delay, from public deposit events, and publish their
   result before activation.
2. Independent guardian signers outside operator control hold the
   2 of 3 veto, per the ask above, with signer addresses published.
3. Managed custody for the operator key, withdrawal limits, contract
   pause and operator rotation, which the current contract does not
   have.
4. External audit of the pool contract and the recomputation code,
   scope and report published, findings fixed and retested.
5. Measured mainnet fees, trustline behaviour and SAC behaviour under
   load, for each asset offered, including whether customers actually
   use USDT or USDC, measured in the John trial rather than assumed.
6. Nigerian regulatory advice before holding customer balances,
   covering custody, refunds, short payments and withdrawal control,
   the questions John raised at the counter demo.
7. Only then a capped mainnet pilot under separate signed terms, with
   published pool and guardian addresses, daily reconciliation, and a
   stop rule if books do not reconcile.

A small own funds mainnet proof before these gates would prove
deployment only, not custody safety, so it is not claimed and was
deliberately not attempted before the 29 December 2026 deadline.
