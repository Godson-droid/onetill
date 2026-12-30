# OneTill architecture: one merchant book, every layer guards it

OneTill is one product: a merchant deposit book that customers and
judges can recompute. One pooled Soroban contract holds the funds, a
muxed W deposit address per customer attributes every deposit on
chain, the subledger is recomputed from public transfer events, a
Merkle sum root anchors total liabilities, and the staff till flips
PAID only on an exact on chain match. Every later layer exists
because a named merchant failure attacks that book. Nothing here is a
separate product.

## The book and the failures around it

| Layer | Merchant failure it prevents | How it composes with the book |
|---|---|---|
| Muxed W address per customer, recomputable subledger | Operator spreadsheet says one balance, customer says another, nobody can settle it | Every credit derives from public transfer events, so the book is recomputed, not trusted |
| Merkle sum liability root, watcher delay, guardian veto | Operator anchors liabilities lower than the book, omitting customers, then withdraws against the gap | Root must match recomputation, sit pending through the delay, and survive guardian veto before it can cap withdrawals |
| Watcher quorum activation gate, src/watcher.mjs | Nobody watches during the delay and a solvent false root activates unwatched | Activation is refused at the operator tooling layer unless distinct authorised watcher keys attested NO_VETO for that exact proposal; silence refuses. The contract enforces delay veto expiry and solvency, it does not verify attestations, and that limit is stated in SECURITY.md |
| Exact match till, quarantine and refund | Fake transfer screenshot releases goods; short payment argued at the counter | Till flips only on exact asset amount customer and unexpired invoice; short and over payments quarantine visibly in the same subledger for top up or refund |
| Reserve threshold sealed book | Staff or a leaked database exposes every customer balance; one insider reads the whole book | Balances seal under a key split 2 of 3; a scoped opening reveals only warranted customers, so privacy does not break recomputation of totals |
| Outage proof till outbox | Network or till crash mid queue loses or double applies payments | Hash chained offline outbox replays exactly once into the same book after a crash; tampered snapshot refuses whole |
| PQ vault quorum | One compromised operator key releases withdrawals or rotates guardians; future quantum forgery of the authorisation layer | ML-DSA-65 2 of 3 named holders gate withdrawal release root activation rotation and pause over a canonical payload. Stellar accounts still sign Ed25519 on chain; this is the authorisation layer, labelled as such |
| Withdrawal timelock and guardian cancel | Large withdrawal leaves before anyone notices | Above the instant cap, withdrawal must be announced, wait out the timelock, and survive a guardian cancel window, on top of contract allowlist and caps |
| Frontier exact landing links | Cross border or fee bearing payment lands short and the till correctly refuses, stranding a paying customer | Send amount is solved so net landing equals the invoice exactly; one stroop short or over still stays NOT PAID |
| Frontier device key and relayer | Customer or staff seed phrase handling at the counter; fee friction stops small payments | Device key challenge signup with sponsored fees only for exact unexpired invoices under cap, replay refused |
| Frontier heartbeat liveness | Keeper or watcher dies silently and roots activate unwatched | Signed hash chained heartbeat; gap stale chain break or bad signature alarms instead of trusting a dead keeper |
| Frontier postdated cheques | Cheque bounces after goods release | Face value locked in escrow at issue, underfunded cheque refused, early cash at a stated discount, maturity settles at face into the book |
| Frontier offline QR slips | No network at the counter, payment cannot be verified | Signed slips verify offline with replay overspend and expiry refusal, then settle into the same subledger when the network returns |
| Frontier on arrival rules | Wrong asset or unsplit deposit sits unallocated while staff reconcile by hand | Quarantine splits sweep and notify rules act on arrival and always sum to the deposit |
| Session keys | Staff device or agent needs bounded access without the operator key | Revocable scoped grants with expiry caps and replay refusal; value moving permissions stay narrow |
| Volume proof | Book that works for ten customers collapses at operator scale | 100,000 invoice day book reconciles exactly and 100 live testnet payments to 100 muxed customers land in one transaction, self created and labelled |

## How a deposit flows through the layers

Customer pays their W address. The transfer event credits the pool
and names the customer ID. The till matches asset amount customer and
expiry exactly, or the payment quarantines. The subledger recomputes
from events, the operator proposes a Merkle sum root, watchers
recompute and attest during the delay, the activation gate refuses
without quorum, guardians can veto, and only then does the root cap
withdrawals. Withdrawals above the instant cap announce, wait, and
survive guardian cancel. Reserve sealing, session keys, device keys
and offline slips all read or write this same book; none keeps a
second set of balances.

## What is not claimed

Stellar testnet only, no mainnet. Operator custody is bounded, not
removed. The contract does not verify watcher attestations; the
activation gate is enforced in operator tooling, so an operator who
bypasses their own tooling after the delay is bounded by the guardian
veto alone. Full independent guardian organisation, named custody
provider and licence are not claimed; external audit by Philip is published, no firm or credentials claimed. John Samuel
paid pilot evidence is in PAID-PILOT-EVIDENCE.md; test composition
and the mutation check are in TEST-COMPOSITION.md.
