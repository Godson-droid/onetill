# Beat the field: Warrant, Qustody, OrbitGuard, STEQ and OneTill

Differentiation and architecture: [ARCHITECTURE.md](ARCHITECTURE.md).

Read 29 December 2026 from each project's own public pages and
repositories, linked below. Competitor claims are as stated there at
that reading and were not rerun here. No ranking is claimed from this
page. The question it answers is narrower: four strong builds guard
keys, agents and confidential transfers. OneTill guards the merchant's
books. Those are different jobs, and the merchant job is the one with
a named operator, signed terms and money already paid.

## What each rival does well, stated fairly

### Warrant

[Warrant](https://github.com/otavioturatti/warrant) splits the auditor
key of an OpenZeppelin Confidential Token among three guardians, so
two of them, answering a warrant, open only the transfers it names.
Every request, vote and delivery is on chain, and the openings match
the SDK audit path on the unmodified token contracts. Its page states
743 tests on 24 December 2026, a live register of recorded testnet
warrants, and a reference instance held by three different people who
wrote no code for the project. That is a stronger privacy and lawful
access surface than OneTill, whose chain events are public by design.
It is testnet only, with no external audit yet, and its own page says
two colluding guardians could assemble the key and the demo court is
fictional. Warrant answers who may read a confidential transfer.
It does not give a merchant deposit addresses, a till, or a liability
book a customer can recompute.

### Qustody

Qustody, by Arkessiah for Stellar Hacks Full Orbit, is a Soroban smart
account whose only authority is an ML DSA key verified on chain under
Protocol 30, with limited post quantum keys for AI agents: one asset,
a cap per payment, a budget per period, optional recipients and an
expiry, enforced by the account itself. The agent pays APIs over x402
through an MCP server and never sees the main key. Its page states
67 contract tests, a hosted testnet wallet, a demo video and archived
testnet evidence, and says plainly that it is not audited and not for
mainnet funds. That is a stronger agent key surface than OneTill,
which has no post quantum signing at all. Qustody answers how an
agent spends safely from one account. It does not pool hundreds of
customer balances behind one contract, attribute deposits per
customer, or prove total liabilities against the pooled balance.

### OrbitGuard

OrbitGuard here means
[boowenchen/stellar-orbitguard](https://github.com/boowenchen/stellar-orbitguard),
an on chain spending policy vault for autonomous agents: per
transaction and daily caps, merchant allowlist caps, escrow, an x402
payment guard, an MCP server and a zero backend control plane that
reads live testnet state and simulates attacks in the browser. Its
video page states a mainnet proof with 5 dollars of Circle USDC, a
sole ML DSA 65 cold owner, 30 of 30 Rust tests and a one command
judge run. That is a stronger mainnet and agent policy surface than
OneTill, which has deployed no mainnet pool. OrbitGuard answers how
an agent's spending is fenced before it happens. It does not run a
merchant till, attribute customer deposits to a subledger, anchor a
Merkle sum root of liabilities, or reconcile a counter's day.

### STEQ

STEQ is a self custodial Stellar wallet in the Chrome Web Store whose
funds sit in a Soroban vault that only obeys ML DSA 87 signatures,
with swaps, dApp connection under SEP 43, and mainnet and testnet
support, as its store listing states. The vault and factory contracts
are open source and live on mainnet and, by its own listing, not
audited. That is a stronger distribution and mainnet wallet surface
than OneTill, which is a testnet operator product with no store
listing. STEQ answers how one person holds their own funds under a
post quantum key. A merchant group cannot run hundreds of customer
balances through a personal wallet and show each customer a
recomputable credit and a solvency proof.

## The job none of the four does

A Nigerian merchant group, POS agent network, ramp or marketplace
operator must give hundreds of customers or branches deposit
addresses, but cannot deploy and manage a contract per customer.
Today those balances live in a private spreadsheet customers have to
trust, and the counter releases goods against transfer screenshots
that can be faked. None of the four builds above touches that job.
Their threat is a stolen key, a rogue agent, a curious auditor or a
quantum computer. The merchant's threat is today: a fake alert at
the till, a short payment booked as a sale, a customer balance the
operator quietly edits, a pool that no longer covers what customers
are owed.

## Why merchant accountability wins that job

OneTill uses muxed contract addresses under CAP 84: one pooled
Soroban contract, a distinct W deposit address per customer. A
deposit by SAC transfer credits the pool and reports the customer ID
in the transfer event, so anyone can recompute every customer credit
from public events, check the anchored Merkle sum root of liabilities
against that recomputation, and detect insolvency or omitted
customers. The staff till flips to PAID only on an exact on chain
match of asset, amount, customer and unexpired invoice; a fake
screenshot and a one stroop short payment stay NOT PAID, and short
payments are quarantined for refund handling instead of booked as
sales.

That claim is backed where judges can check it. The live demo pays
the till on testnet in the browser. One command judge runs on fresh
pools passed on 14, 25, 26 and 29 December 2026. The epoch proof ran
in native XLM, in official Circle testnet USDC, and now in test
issued USDT, labelled below. The suite is 3019 JavaScript tests plus
18 contract tests, 3037 in total, and the offline evidence verifier
passes 108 of 108 with no network on the 29 December 2026 run. Root anchoring is guarded: a
proposed root sits pending for a watcher delay of at least 12
ledgers, a guardian can veto it, insolvent roots cannot activate,
and withdrawals need a guardian allowlisted destination inside per
transaction, rolling window and cumulative caps. John Samuel at
Bright Counter Stores, Harcourt, Iowa, ran the counter demo on
29 December 2026, holds one identified guardian signer separate from
the operator, signed trial terms for 5 to 30 January 2027 and paid
the first month, USD 29, early. Revenue is USD 29, paid off chain.
None of the four rival pages read for this comparison showed a paid
pilot, pricing validation or revenue. That is stated as read, not as
a claim about anything unpublished.

The absence of post quantum signing and zero knowledge proofs is
deliberate. The liability proof must be recomputable by any customer
from public events; a zero knowledge proof of a private subledger
would trade that recomputation for trust in a prover and circuit,
the opposite of the product claim. Post quantum signing guards a
threat Stellar account signatures do not yet face in this
deployment, while operator custody, independent guardians and audit
are the live risks. Warrant, Qustody, OrbitGuard and STEQ are right
to build their primitives. Grafting those primitives onto a merchant
till before the custody gap closes would be breadth over the actual
trust problem.

## The USDT epoch, labelled exactly

John reported customer demand of roughly USDT 7 of 10 against USDC
3 of 10. That is operator reported demand, to be measured in the
trial, and it is why the epoch proof now also runs in a USDT coded
asset: `scripts/usdt-epoch.mjs` (`npm run usdt-epoch`), evidence
`evidence/usdt-epoch-2026-12-29.json`, result PASS. Fresh pool
`CDS5RATBYX3MBMZEBNFMPWTX6SKP7PFIFPKZEKRKMRHDE5K2QJE3P5LU`, 12
customers, 18 deposits, liabilities 104109000 stroops against a
pooled balance of exactly 104109000, Merkle sum root
`fda1479bac438e715893bb58812787e1c54bc8d388915365741ab22d086d6b8d`
anchored after the 12 ledger watcher delay with early activation
refused, inclusion proofs verified 12 of 12, one native XLM deposit
refused as wrong asset, 18 replayed deposits refused as duplicates,
a guardian allowlisted withdrawal of 1000000 stroops settled and an
over cap withdrawal was refused. The asset is test issued USDT from a fresh
ephemeral issuer on Stellar testnet. It is not Tether USDT, carries
no Tether backing, redemption or freeze terms, and must not be read
as Tether support. It proves the pool, per customer credits,
liabilities, anchored Merkle sum root, inclusion proofs, solvency
and capped withdrawal run end to end in a second stablecoin coded
SAC, with a native XLM deposit to the same W addresses classified
wrong asset and never inflating USDT liabilities. Whether any USDT
variant on Stellar can lawfully be offered for merchant acceptance
in Nigeria is a regulatory stop gate, mapped in
`docs/REGULATORY-READINESS.md`, not settled by this proof. The USDT
epoch transactions are re-read live by `npm run verify-live`, and
its measured per asset operating cost sits beside XLM and USDC in
`docs/MULTI-ASSET-COST.md`.

## Honest limits

This is accountability, not trustlessness. OneTill is Stellar
testnet only. No mainnet pool has been deployed, no customer mainnet
money has moved, and the USD 29 pilot fee was an off chain bank
transfer. Balances are pooled, not segregated on chain. The operator
controls withdrawals inside the caps and can censor them; custody is
bounded, not removed. An unwatched solvent false root can still
activate after the watcher delay. John holds one identified guardian
signer separate from the operator and Paul, the correct watcher name confirmed by Godson Chinedu 30 December 2026, with the signed attestation text reading Pax and published unedited because editing signed text would break the signature (docs/GUARDIAN-WATCHER.md), is the named guardian
watcher. Identified guardian signers are John Samuel and Godson Chinedu, the operator side; the third holder is still unidentified, so independence is partial and a full independent guardian organisation is not claimed. External audit by Philip is published in docs/AUDIT-2026-12-29.md, no firm or credentials claimed; no managed custody provider
connected, no licence and no legal advice claimed. Pricing beyond
the one paid month is untested, the January trial is still ahead,
and one paid operator is not adoption. Chain events, amounts and
timing are public; off chain privacy controls do not hide the
subledger. Customers must hold or receive a Stellar asset, and
stablecoin acceptance in Nigeria stays behind the regulatory stop
gates. On mainnet presence, post quantum keys, confidential
transfers and wallet distribution, the four rivals above are ahead,
and this page does not claim otherwise. OneTill wins only the job it
was built for: a merchant whose customers no longer have to trust
the spreadsheet, and whose till no longer trusts a screenshot.
