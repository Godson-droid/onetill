# OneTill Reserve upgrade, 29 December 2026

Architecture narrative: [ARCHITECTURE.md](ARCHITECTURE.md).

The merchant book, sealed by guardians and survivable offline. This
upgrade takes the two strongest rival ideas, threshold opening of
confidential records and outage proof settlement recovery, and puts
them where OneTill already leads: the operator's customer book.

## Threshold sealed customer book, src/reserve.mjs

Customer balances are encrypted with AES 256 GCM under a random key.
The key is split 2 of 3 with Shamir secret sharing over GF(256)
among three named holders. No single holder, operator included, can
open the book. A scoped opening names the customers it may reveal, a
reason and an expiry; every other customer stays sealed even when two
shares are present. Each opening returns an audit hash binding the
book commitment, the holders, the scope and the revealed records.
Tampered shares fail their checksum; shares from strangers, expired
warrants and single shares are refused.

Proof, evidence/reserve-2026-12-29.json, regenerate with
`npm run reserve-proof`: 100 customer records sealed, all three
holder pairs open exactly the one warranted customer and leave 99
sealed, a single share is refused. Holders in the proof are John
Samuel, Paul (guardian watcher; Paul is the correct watcher name, confirmed by Godson Chinedu 30 December 2026; the signed attestation text reads Pax and is published unedited because editing signed text would break the signature, see GUARDIAN-WATCHER.md) and Operator as named roles; share custody in a live
deployment is each holder's own key store, and a full independent
guardian organisation is still not claimed.

## Outage proof till, src/outbox.mjs

A counter cannot stop because the network did. Invoices, payments
and refunds append to a hash chained outbox while offline. The
snapshot survives a crash; recovery replays it into the books
exactly once per event id, however many times recovery runs.
Duplicates are refused at append, and a tampered, reordered or
truncated snapshot is refused whole rather than partially applied.

Proof, same evidence file: 100 offline payment events appended,
snapshot restored, recovery applied 100 exactly once and a second
recovery applied 0, books reconcile per customer and asset.

## Counts after this upgrade

1651 tests in total, 1633 JavaScript plus 18 contract, including
480 new reserve and outbox property cases. Verifier 103 of 103 at that point on 29 December 2026.
Counts after this upgrade on 29 December 2026; later upgrades the same
day raised the current suite to 3037 tests (3019 JavaScript plus 18
contract) and the verifier to 108 of 108.
Coverage at that point on 29 December 2026 was 95.68 percent lines and 81.92 percent branches across all
files in the coverage run. Stellar testnet only, no mainnet,
operator custody bounded not removed, chain events remain public;
the seal protects the operator's off chain book, not the chain.

Current coverage, measured 29 December 2026 at the Frontier state: 95.89 percent of lines and 81.23 percent of branches, the one current figure stated in README and docs/VERIFICATION.md. Earlier figures above are dated history.
