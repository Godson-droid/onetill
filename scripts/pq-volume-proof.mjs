import { writeFileSync } from 'node:fs';
import { Keypair, Horizon, TransactionBuilder, Networks, Operation, Asset, MuxedAccount, Account } from '@stellar/stellar-sdk';
import { generatePqHolder, signPqAction, verifyPqQuorum } from '../src/pq-vault.mjs';
import { reconcileVolume, merchantDay } from '../src/volume.mjs';

// ML-DSA-65 quorum proof. Keys are ephemeral proof keys generated for
// this run and labelled as such; named holders hold their own keys in
// deployment. No private key is written to evidence.
const holders = ['John Samuel', 'Paul', 'Operator'].map(generatePqHolder);
const registry = holders.map(({ holder, publicKeySpki, fingerprint }) => ({ holder, publicKeySpki, fingerprint }));
const action = { kind: 'withdrawal_release', network: 'testnet',
  pool: 'CAEA3S2J7DMSUOLPIU5SWUISZU6YX767DO4LP62FTQMGPRH5Y7P5TUEU',
  amountStroops: '2500000', destination: 'Bright Counter Stores till',
  nonce: 'pq-proof-2026-12-29', expiresAt: '2027-01-01T00:00:00Z' };
const seen = new Set();
const quorum = verifyPqQuorum(registry, action,
  [signPqAction(holders[0], action), signPqAction(holders[1], action)], seen,
  Date.parse('2026-12-29T20:00:00Z'));
let singleRefused = false;
try { verifyPqQuorum(registry, { ...action, nonce: 'pq-proof-single' },
  [signPqAction(holders[0], { ...action, nonce: 'pq-proof-single' })], new Set(),
  Date.parse('2026-12-29T20:00:00Z')); } catch { singleRefused = true; }

// Merchant volume at scale, deterministic day book.
const t0 = Date.now();
const day = merchantDay(100000);
const volume = reconcileVolume(day.invoices, day.payments);
const volumeMs = Date.now() - t0;

// Live testnet volume: one transaction, 100 payment operations to 100
// distinct muxed customer destinations of one merchant account.
// Self-created testnet volume, labelled; not external merchant volume.
const server = new Horizon.Server('https://horizon-testnet.stellar.org');
const payer = Keypair.random(); const merchant = Keypair.random();
for (const kp of [payer, merchant]) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error('friendbot failed');
}
const account = await server.loadAccount(payer.publicKey());
let builder = new TransactionBuilder(account, { fee: '10000', networkPassphrase: Networks.TESTNET });
let liveTotal = 0n;
for (let j = 0; j < 100; j++) {
  const muxed = new MuxedAccount(new Account(merchant.publicKey(), '0'), String(j + 1));
  const stroops = 100000 + j * 137;
  liveTotal += BigInt(stroops);
  builder = builder.addOperation(Operation.payment({
    destination: muxed.accountId(), asset: Asset.native(),
    amount: (stroops / 10000000).toFixed(7) }));
}
const tx = builder.setTimeout(120).build();
tx.sign(payer);
const submitted = await server.submitTransaction(tx);
const ops = await server.operations().forTransaction(submitted.hash).limit(200).call();
const muxedIds = new Set(ops.records.map(o => o.to_muxed_id).filter(Boolean));

const evidence = {
  date: '2026-12-29', network: 'Stellar testnet only, no mainnet',
  pqVault: { algorithm: 'ML-DSA-65 (FIPS 204)', threshold: '2 of 3',
    holders: registry.map(r => ({ holder: r.holder, fingerprint: r.fingerprint })),
    keys: 'ephemeral proof keys generated for this run, private keys not stored',
    quorumHolders: quorum.holders, payloadHash: quorum.payloadHash, singleHolderRefused: singleRefused },
  volume: { invoices: volume.invoices, paid: volume.paid, quarantined: volume.quarantined,
    fakeRefused: volume.fakeRefused, replayRefused: volume.replayRefused,
    booksBalance: volume.booksBalance, creditedStroops: volume.creditedStroops,
    reconcileMs: volumeMs, label: 'deterministic merchant day book, self-created' },
  liveTestnetVolume: { txHash: submitted.hash, ledger: submitted.ledger,
    operations: ops.records.length, distinctMuxedCustomers: muxedIds.size,
    totalStroops: liveTotal.toString(), merchantAccount: merchant.publicKey(),
    label: 'self-created live testnet volume, not external merchant volume' },
};
writeFileSync('evidence/pq-volume-2026-12-29.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
