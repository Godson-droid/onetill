# OneTill PQ Vault and merchant volume, 29 December 2026

Architecture narrative: [ARCHITECTURE.md](ARCHITECTURE.md).

Testnet only. No mainnet. John Samuel paid USD 29 pilot preserved,
verification paulican98@gmail.com.

## ML-DSA-65 vault quorum

`src/pq-vault.mjs` implements ML-DSA-65 (FIPS 204, post quantum
signatures) as the cold owner authorisation gate in front of vault
actions: withdrawal release, root activation, guardian rotation,
pause and unpause execute only with 2 of 3 ML-DSA-65 signatures from
distinct named holders (John Samuel, Paul, Operator; Paul is the guardian watcher; Paul is the correct watcher name, confirmed by Godson Chinedu 30 December 2026; the signed attestation text reads Pax and is published unedited because editing signed text would break the signature, see GUARDIAN-WATCHER.md) over a
canonical payload binding kind, network, pool, amount, destination,
nonce and expiry. Single holder, duplicate holder, forged signature,
expired action and replayed nonce are all refused; mainnet is refused
in this deployment. Stellar accounts still sign Ed25519 on chain
today, so this is the authorisation layer a quantum adversary who
breaks Ed25519 still cannot forge, not a claim that Stellar itself
verifies ML-DSA. Proof keys in the evidence run are ephemeral and
labelled; private keys were not stored.

## Merchant volume

`src/volume.mjs` reconciles a merchant day at scale: exact payments
flip PAID, short payments quarantine, fake screenshots with no chain
record are refused, replays are refused, and credited plus
quarantined equals received exactly. Deterministic day book proof:
100,000 invoices, 80,000 paid, 10,000 quarantined, 10,000 fake
refused, 10,000 replay refused, books balance, reconciled in about
0.3 seconds. Self created, labelled.

Live testnet volume proof: one Stellar testnet transaction with 100
payment operations to 100 distinct muxed customer destinations of one
merchant account, tx
a11be26fe94082ada5c3ae538e8a301606ec7b3ccd03db9de66f1e69ce840861,
ledger 6509771, total 10,678,150 stroops. Self created live testnet
volume, not external merchant volume.

Evidence: `evidence/pq-volume-2026-12-29.json`, rerun
`npm run pq-volume-proof`. Counts: 3037 tests (3019 JavaScript plus
18 contract), verifier 108 of 108, coverage measured 29 December 2026, 95.89 percent lines and
81.23 percent branches.
