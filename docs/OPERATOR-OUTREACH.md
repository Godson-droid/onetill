# Operator counter demo

Status 29 December 2026: John Samuel at Bright Counter Stores, Harcourt, Iowa, ran the counter demo on 29 December 2026: fake screenshot stayed NOT PAID, live exact testnet payment flipped PAID, tx a377e5b406d3323a7447d4e9ddcbd2b5fba80cc114093b4abf9d0febdb8afaaa, ledger 6502628, customer 7, 0.2500000 XLM. Pricing reaction: 90 day waiver makes a counter trial low risk and 20 cent cap makes volume fee predictable; main question is whether preventing fake screenshot releases and removing manual reconciliation saves more than 0.25 percent costs. Questions raised: withdrawal control, stablecoins and wallets customers use, refunds and short payments at counter, till speed during a queue. Pilot agreed 29 December 2026: John, Bright Counter Stores, agreed a counter trial 5 to 30 January 2027. Success measures: fake screenshots blocked, exact payments flip PAID under one minute, daily books reconcile, and staff use it without help. He agreed to pay the first month USD 29 after the 90 day platform fee waiver if terms are put in writing and the trial succeeds, then paid USD 29 early on 29 December 2026 before the trial and waiver period. Pilot agreed and terms signed 29 December 2026 by Godson Chinedu and John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29, revenue USD 29. Signed copy: [OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf), SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9. The signed copy supersedes the draft status wording inside its body. John guardian signer demo PASS 29 December 2026 on Stellar testnet: John, Bright Counter Stores, held one guardian signer `GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y`, separate from operator `GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3`, on guardian account `GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH` set 2 of 3, every threshold 2, each signer weight 1, set tx `ff174d028c0dd7327a1972bd4a69e0c1d23c1427ff17389880703de09a2be501` ledger 6505056. Fresh pool `CD47R5CAD6U7VADRO4LVI7SKTEQFQB252Y23FEKGG6HK5AVSIQXD2OLF`, deploy tx `b14f47dd21397d0102f2b7bd44c67d9ae1aa2438dbcc0678cae499f622fafd34` ledger 6505058, init tx `5598952341375eb38e839aa70bed36dd49aafda952fed3f373fc12c8dbf242dd` ledger 6505059, watcher delay 3 ledgers. False root proposed tx `71458d6cb3d9e9238d7fdb27374dce8371f285b7143a71e089430fabae310bdc` ledger 6505060. Veto by operator alone FAILED tx `a30374e7cf222d56b6579b406dcd05374c8569a5bc9ca3588fba184d2b560165` ledger 6505061. Veto by John signer alone FAILED tx `210050cf148959ab6edd315976f030e18c7665338d88791eb9d3bd8cae1c033a` ledger 6505062. Veto by John signer plus Godson Chinedu, the operator side, SUCCESS tx `d9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6` ledger 6505063, pending root killed, activation after veto refused with no pending root. Exact independence: John signer is identified separate from the operator; the second signer in the successful veto was Godson Chinedu himself, the operator side, and the third holder is still unidentified, so independence is partial and a full independent guardian organisation is not claimed. Evidence `evidence/john-guardian-2026-12-29.json`. Stablecoin demand, John answer 29 December 2026: customers ask both, roughly USDT 7 of 10 and USDC 3 of 10, operator reported demand, daily trial record to measure it. Live pilot demo run early 29 December 2026, brought forward from the 5 January 2027 demo date, John Samuel at Bright Counter Stores, Harcourt, Iowa, invoice customer 7, 0.2500000 XLM, pool CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID: fake screenshot NOT PAID blocked; short payment 2,499,999 stroops, one stroop under, QUARANTINED NOT PAID, tx 00524df873269201fec27db12da048ccc333fb5e14d341eec1edde1030502448 ledger 6505137; exact payment 2,500,000 stroops PAID in 11.4 seconds including Friendbot funding, tx 6499f76b67af4a467a4f0de44c1cf32c4f088dea095d04540021b0c8d40521e0 ledger 6505139. Reconciliation: credited 2,500,000 plus quarantined 2,499,999 equals 4,999,999 stroops received, books reconcile for this run, quarantined held for refund handling not counted as a sale. Evidence evidence/john-live-pilot-2026-12-29.json. Product testnet only; off chain pilot payment paid USD 29, revenue USD 29; signed trial 5 to 30 January 2027 still ahead.

One external cold run of the judge path took place on 26 December 2026, separate from John. No cold outreach is authorised by this document.

## Original pre pilot draft Godson sends himself

Current status: John signed terms 29 Dec 2026 and paid USD 29 early; broader pricing remains untested.

Hello [name], I built OneTill for operators who take stablecoin
payments across many customers or counters. Each customer gets a
deposit address, staff see PAID only on an exact on chain match, and
the books can be recomputed against a public liability root.

Can I show you at your counter for 30 minutes? I will run a fake
screenshot first, it stays NOT PAID, then a live testnet payment flips
PAID. Testnet only, no customer mainnet money, no commitment in this original outreach draft. If useful, pricing
to test is USD 29 monthly plus 0.25 percent capped at 20 cents per
deposit, first 90 days platform fee waived for early operators.

## Counter demo protocol

Record only with permission: operator name and business, date, who ran
it, fake result, live exact result, questions, pricing reaction, next
step. Label pilot only if operator agrees a real counter trial with
dates and success measure. Label paid only on payment or signed paid
terms. Otherwise it is a counter demo, nothing more.

Signed written trial terms, the guardian ask for Godson to send himself, and the audit and mainnet gate plan: [TRIAL-TERMS.md](TRIAL-TERMS.md). Signed 29 December 2026, signed copy [OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf](OneTill_John_Counter_Trial_Terms_Signed_and_Dated_29_Dec_2026.pdf), SHA256 e58b31ba24f596baaff1f88d748095c960f6d2ed91da86e48f1cea040fba65b9, paid USD 29, revenue USD 29.


## Paid pilot revenue, 29 December 2026

Paid pilot update 29 December 2026: John Samuel, Bright Counter Stores, Harcourt, Iowa, paid USD 29 first month, completed 29 December 2026 14:30 WAT, NGN 39,137.99 received via Kuda, amount sent USD 29.00, status Completed. Revenue USD 29. Redacted receipt evidence/john-paid-pilot-receipt-redacted-2026-12-29.jpg SHA256 783fc122c16fb34dab2d97409e77c09849b2f433e37f463d5b3f677383d7a9ca; original receipt SHA256 26d1d42e983e368aaa0fec2144f12411f3dd8d730130dd9a3d5acc5088034310, account details redacted in public copy. Product remains Stellar testnet; payment was off chain bank transfer, not mainnet.
