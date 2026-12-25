// Day one kill test: SAC transfer to a W muxed contract address (CAP-84,
// Protocol 30) on testnet, then parse to_muxed_id from the transfer event.
// Pass = event topic `to` is the underlying C address and event data is
// { amount, to_muxed_id } with the exact ID we encoded.
import {
  Keypair, Contract, Address, TransactionBuilder, Networks, rpc,
  nativeToScVal, scValToNative, encodeMuxedContractAddress, StrKey,
} from '@stellar/stellar-sdk';
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { datedEvidencePath } from './run-helpers.mjs';

const RPC = 'https://soroban-testnet.stellar.org';
const FRIENDBOT = 'https://friendbot.stellar.org';
// Native XLM SAC on testnet (also used as the underlying pooled contract
// stand-in for this kill test only; the real pool contract comes next).
const SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const MUXED_ID = '42001';
const AMOUNT = 10_000_000n; // 1 XLM in stroops

const server = new rpc.Server(RPC);

async function fund(pub) {
  const r = await fetch(`${FRIENDBOT}/?addr=${pub}`);
  if (!r.ok) throw new Error(`friendbot ${r.status}`);
}

mkdirSync('.local', { recursive: true });
let kp;
if (existsSync('.local/kill-test-key.json')) {
  kp = Keypair.fromSecret(JSON.parse(readFileSync('.local/kill-test-key.json', 'utf8')).secret);
} else {
  kp = Keypair.random();
  writeFileSync('.local/kill-test-key.json', JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  await fund(kp.publicKey());
  console.log('funded', kp.publicKey());
}

const w = encodeMuxedContractAddress(SAC, MUXED_ID);
console.log('W address:', w, 'valid:', StrKey.isValidMuxedContract(w));

let account;
for (let i = 0; i < 15; i++) {
  try { account = await server.getAccount(kp.publicKey()); break; }
  catch { await new Promise(r => setTimeout(r, 3000)); }
}
if (!account) throw new Error('account not visible on RPC after retries');
const contract = new Contract(SAC);
let tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
  .addOperation(contract.call(
    'transfer',
    new Address(kp.publicKey()).toScVal(),
    new Address(w).toScVal(),
    nativeToScVal(AMOUNT, { type: 'i128' }),
  ))
  .setTimeout(120)
  .build();

tx = await server.prepareTransaction(tx);
tx.sign(kp);
const sent = await server.sendTransaction(tx);
console.log('sent', sent.hash, sent.status);
if (sent.status === 'ERROR') throw new Error(JSON.stringify(sent.errorResult));

let got;
for (let i = 0; i < 30; i++) {
  await new Promise(r => setTimeout(r, 2000));
  got = await server.getTransaction(sent.hash);
  if (got.status !== 'NOT_FOUND') break;
}
console.log('tx status', got.status, 'ledger', got.ledger);
if (got.status !== 'SUCCESS') throw new Error('tx failed: ' + got.status);

// Parse contract events from result meta.
const events = [];
for (const ev of (got.events?.contractEventsXdr ?? []).flat()) {
  const topics = ev.body.v0.topics.map(t => String(scValToNative(t)));
  const raw = scValToNative(ev.body.v0.data);
  const data = (raw && typeof raw === 'object')
    ? Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, String(v)]))
    : String(raw);
  events.push({ topics, data });
}
console.log(JSON.stringify(events, null, 2));

const transfer = events.find(e => e.topics[0] === 'transfer');
const pass = transfer
  && transfer.topics[2] === SAC
  && transfer.data?.to_muxed_id?.toString() === MUXED_ID
  && transfer.data?.amount?.toString() === AMOUNT.toString();

const evidence = {
  date: new Date().toISOString(), network: 'testnet', sac: SAC,
  wAddress: w, muxedId: MUXED_ID, amountStroops: AMOUNT.toString(),
  from: kp.publicKey(), txHash: sent.hash, ledger: got.ledger,
  events, killTestPass: !!pass,
};
mkdirSync('evidence', { recursive: true });
const evidencePath = datedEvidencePath('kill-test');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(pass ? 'KILL TEST PASS' : 'KILL TEST FAIL');
process.exit(pass ? 0 : 1);
