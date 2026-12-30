# Frontier upgrade, 29 December 2026

Architecture narrative: [ARCHITECTURE.md](ARCHITECTURE.md).

Six rival strengths, joined into the merchant book instead of copied as
separate demos. Code: `src/frontier.mjs`. Proof: `npm run frontier-proof`,
evidence `evidence/frontier-2026-12-29.json`, PASS. Counts: 2991 tests
(2973 JavaScript plus 18 contract), verifier 108 of 108.

| Rival strength | OneTill closure |
|---|---|
| Corridor exact landing payment link | Quote solves the send amount so net landing equals the invoice exactly after percentage fee, flat fee and FX, naming any residual returned to the payer. One stroop short or over stays NOT PAID, expired quote refused. 100 of 100 quotes exact in proof |
| Inlet passkey signup and relayer | Device key answers a one time challenge, no seed phrase in the till flow. Relayer sponsors the fee only for an exact unexpired invoice under its cap, replay refused. Authorisation layer only, no WebAuthn attestation claimed |
| ClearExit no wallet page and heartbeat robots | Signed hash chained heartbeat beats. A gap, stale beat, broken chain or bad signature raises the alarm instead of trusting a dead keeper |
| Postdated non bouncing cheques | Face value locked in escrow at issue, an underfunded cheque is refused at issue, early cashing pays face minus a stated daily discount, maturity settles at face |
| NoSignal offline QR slips | Signed QR slip carries its own balance hold, verified with zero network. Replay, overspend and expiry refused offline, reconciled on reconnect through the outage proof outbox |
| Doorbell on arrival rules | Every credited deposit runs quarantine on wrong asset, percentage splits, sweep above a threshold and notify, in order, and the actions always sum to the deposit |

What this does not claim: mainnet, an anchor or bank payout, a custody
provider, a licence, or distinct guardian holders beyond John Samuel
and Paul as already named (guardian watcher; Paul is the correct watcher name, confirmed by Godson Chinedu 30 December 2026; the signed attestation text reads Pax and is published unedited because editing signed text would break the signature, docs/GUARDIAN-WATCHER.md), a separate record from John Samuel and his verification email. Product remains Stellar testnet only. John
Samuel paid USD 29 early for the pilot, verification
paulican98@gmail.com, evidence docs/PAID-PILOT-EVIDENCE.md. The 100
address campaign stays self created testnet customer addresses with
zero external customer addresses in that campaign, separate from the
one external customer cold run and from John Samuel.
