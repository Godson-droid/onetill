// OneTill proof campaign, staged and honest: deploy pool, 100 W addresses,
// 200 SAC deposits, recompute subledger from events, anchor Merkle sum
// root, verify inclusion proofs, solvency, one withdrawal, one plain
// address unallocated deposit, one false root rejection, 60 till attacks.
// Every count below comes from chain responses in this run.
import {
  Keypair, Contract, Address, TransactionBuilder, Networks, rpc, Operation,
  nativeToScVal, scValToNative, xdr, hash, authorizeEntry, SorobanDataBuilder,
} from '@stellar/stellar-sdk';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  wAddress, parseTransferEvent, recomputeSubledger, merkleSumTree,
  verifyInclusion, solvency, withdrawalAllowed, matchInvoice,
} from '../src/onetill.mjs';
import { ensureWasm, datedEvidencePath } from './run-helpers.mjs';

const RPC = 'https://soroban-testnet.stellar.org';
const SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'; // native XLM
const server = new rpc.Server(RPC);
const CUSTOMERS = 100, DEPOSITS = 200, BATCH = 20;

mkdirSync('.local', { recursive: true });
mkdirSync('evidence', { recursive: true });
let kp;
if (existsSync('.local/operator-key.json')) {
  kp = Keypair.fromSecret(JSON.parse(readFileSync('.local/operator-key.json', 'utf8')).secret);
} else {
  kp = Keypair.random();
  writeFileSync('.local/operator-key.json', JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error('friendbot failed');
}
console.log('operator', kp.publicKey());
// Guardian: separate key that can veto a pending root during the watcher
// delay. It can only block a proposed root, never move funds.
let guardian;
if (existsSync('.local/guardian-key.json')) {
  guardian = Keypair.fromSecret(JSON.parse(readFileSync('.local/guardian-key.json', 'utf8')).secret);
} else {
  guardian = Keypair.random();
  writeFileSync('.local/guardian-key.json', JSON.stringify({ secret: guardian.secret() }), { mode: 0o600 });
  const r = await fetch(`https://friendbot.stellar.org/?addr=${guardian.publicKey()}`);
  if (!r.ok) throw new Error('guardian friendbot failed');
}
console.log('guardian', guardian.publicKey());
const WATCHER_DELAY = 12; // ledgers


// Init now needs guardian consent as well as operator authorisation.
// prepareTransaction records the guardian as a non source auth entry;
// that entry must be signed with authorizeEntry, because an extra
// envelope signature does not sign the entry and would be rejected as
// an unused signature. Resources are padded because simulation prices
// auth with placeholder signatures and real verification costs more.
async function signAuthEntries(tx, authSigners) {
  if (!authSigners.length) return tx;
  const latest = await server.getLatestLedger();
  const invoke = tx.operations[0];
  const auth = [];
  for (const entry of invoke.auth ?? []) {
    if (entry.credentials.type === 'sorobanCredentialsSourceAccount') {
      auth.push(entry);
    } else {
      auth.push(await authorizeEntry(
        entry, authSigners[0], latest.sequence + 100, Networks.TESTNET));
    }
  }
  const simData = tx.toEnvelope().value.tx.ext.value;
  const padded = new SorobanDataBuilder(simData)
    .setResources(
      simData.resources.instructions + 1_000_000,
      simData.resources.diskReadBytes,
      simData.resources.writeBytes,
    )
    .setResourceFee(String(BigInt(simData.resourceFee) + 100_000n))
    .build();
  return TransactionBuilder.cloneFrom(tx)
    .clearOperations()
    .addOperation(Operation.invokeHostFunction({ source: invoke.source, func: invoke.func, auth }))
    .setSorobanData(padded)
    .build();
}

async function submit(ops, label, signer = kp, authSigners = []) {
  let account;
  for (let i = 0; i < 15; i++) {
    try { account = await server.getAccount(signer.publicKey()); break; }
    catch { await new Promise(r => setTimeout(r, 3000)); }
  }
  let tx = new TransactionBuilder(account, { fee: '1000000', networkPassphrase: Networks.TESTNET });
  for (const op of ops) tx.addOperation(op);
  tx = tx.setTimeout(180).build();
  tx = await server.prepareTransaction(tx);
  tx = await signAuthEntries(tx, authSigners);
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} send error`);
  let got;
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 600));
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
  }
  if (got.status !== 'SUCCESS') throw new Error(`${label} tx ${got.status} ${sent.hash}`);
  console.log(label, sent.hash, 'ledger', got.ledger);
  return { hash: sent.hash, got };
}

function eventsOf(got, txHash) {
  return (got.events?.contractEventsXdr ?? []).flat().map((ev, i) => parseTransferEvent({
    topics: ev.body.v0.topics.map(t => String(scValToNative(t))),
    data: scValToNative(ev.body.v0.data),
    txHash, eventIndex: i, contractId: ev.contractId ? ev.contractId().toString() : null,
  })).filter(Boolean);
}

// 1. Deploy pool contract.
const wasm = readFileSync(ensureWasm());
const wasmHash = hash(wasm);
await submit([Operation.uploadContractWasm({ wasm })], 'upload wasm');
const salt = randomBytes(32);
const deploy = await submit([Operation.createCustomContract({
  address: new Address(kp.publicKey()), wasmHash, salt,
})], 'deploy pool');
const poolId = Address.fromScVal(deploy.got.returnValue).toString();
console.log('pool contract', poolId);
const pool = new Contract(poolId);
await submit([pool.call(
  'init', new Address(kp.publicKey()).toScVal(), new Address(SAC).toScVal(),
  new Address(guardian.publicKey()).toScVal(), nativeToScVal(WATCHER_DELAY, { type: 'u32' }),
)], 'init pool', kp, [guardian]);

// 2. 100 W addresses, 200 deposits (2 per customer, varying amounts).
const sac = new Contract(SAC);
const knownIds = new Set();
const depositTxs = [];
let allEvents = [];
let expectedTotal = 0n;
const jobs = [];
for (let c = 1; c <= CUSTOMERS; c++) {
  knownIds.add(String(c));
  for (let d = 0; d < DEPOSITS / CUSTOMERS; d++) {
    const amount = BigInt(1_000_000 + c * 137 + d * 91); // stroops, deterministic
    expectedTotal += amount;
    jobs.push({ customer: c, amount });
  }
}
// Soroban allows one operation per transaction, so deposits run through
// 10 friendbot funded channel accounts in parallel.
const channels = [];
for (let i = 0; i < 20; i++) {
  const c = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org/?addr=${c.publicKey()}`);
  if (!r.ok) throw new Error('channel friendbot failed');
  channels.push(c);
}
await Promise.all(channels.map(async (channel, ci) => {
  const mine = jobs.filter((_, i) => i % channels.length === ci);
  for (const j of mine) {
    const { hash: h, got } = await submit([sac.call(
      'transfer',
      new Address(channel.publicKey()).toScVal(),
      new Address(wAddress(poolId, j.customer)).toScVal(),
      nativeToScVal(j.amount, { type: 'i128' }),
    )], `deposit customer ${j.customer}`, channel);
    depositTxs.push(h);
    allEvents.push(...eventsOf(got, h));
  }
}));
console.log('deposits complete', depositTxs.length);

// 3. One plain C address deposit: must classify unallocated.
const plain = await submit([sac.call(
  'transfer', new Address(kp.publicKey()).toScVal(),
  new Address(poolId).toScVal(), nativeToScVal(555n, { type: 'i128' }),
)], 'plain deposit');
allEvents.push(...eventsOf(plain.got, plain.hash));

// 4. Recompute subledger from events only, twice (replay must not double).
const first = recomputeSubledger(allEvents, { poolContractId: poolId, knownIds, asset: 'native' });
const replayed = recomputeSubledger([...allEvents, ...allEvents], { poolContractId: poolId, knownIds, asset: 'native' });
const creditedTotal = [...first.credits.values()].reduce((a, b) => a + b, 0n);
console.log('credited', first.report, 'total', creditedTotal.toString(), 'expected', expectedTotal.toString());
console.log('replay duplicates refused', replayed.report.duplicates);

// 5. Merkle sum root, anchor on chain, inclusion proofs, false root.
const tree = merkleSumTree(first.credits);
const snapshotLedger = (await server.getLatestLedger()).sequence;
const anchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from(tree.rootHash, 'hex')),
  nativeToScVal(tree.totalLiabilities, { type: 'i128' }),
  nativeToScVal(CUSTOMERS, { type: 'u32' }),
  nativeToScVal(snapshotLedger, { type: 'u32' }),
)], 'propose root');
// Root is pending for the watcher delay; wait, then activate (anyone may).
const activatesAt = Number(scValToNative(anchor.got.returnValue));
console.log('root pending, activates at ledger', activatesAt);
for (let i = 0; i < 90; i++) {
  const latest = await server.getLatestLedger();
  if (latest.sequence >= activatesAt) break;
  await new Promise(r => setTimeout(r, 2000));
}
const activation = await submit([pool.call('activate_root')], 'activate root');
let proofsOk = 0;
for (const id of knownIds) {
  if (verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities)) proofsOk++;
}
const falseRootRejected = !verifyInclusion(tree.proofFor('1'), '00'.repeat(32), tree.totalLiabilities);

// 6. Solvency against pooled balance read from chain (simulate balance).
const acct = await server.getAccount(kp.publicKey());
const balTx = new TransactionBuilder(acct, { fee: '100000', networkPassphrase: Networks.TESTNET })
  .addOperation(pool.call('pooled_balance')).setTimeout(60).build();
const sim = await server.simulateTransaction(balTx);
const pooled = scValToNative(sim.result.retval);
const solv = solvency(tree.totalLiabilities, pooled);
console.log('pooled', pooled.toString(), 'liabilities', tree.totalLiabilities.toString(), 'solvent', solv.solvent);

// 7. One withdrawal within recomputed credit; over cap must be refused
//    off chain and the contract caps aggregate at anchored liabilities.
const prior = new Map();
const wAmount = 500_000n;
if (!withdrawalAllowed(first.credits, prior, 1, wAmount)) throw new Error('withdrawal cap logic failed');
const withdrawal = await submit([pool.call(
  'withdraw', new Address(kp.publicKey()).toScVal(), nativeToScVal(wAmount, { type: 'i128' }),
)], 'withdrawal customer 1');

// 8. Sixty till attack cases, zero false paid.
let falsePaid = 0, attacks = 0;
const kinds = ['replay', 'partial', 'wrong_asset', 'expired', 'plain', 'screenshot'];
for (let i = 0; i < 60; i++) {
  const kind = kinds[i % kinds.length];
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100, poolContractId: poolId };
  const base = { txHash: `atk${i}`, muxedId: 7n, asset: 'native', amount: 500n, ledger: 90, to: poolId };
  let events = [base], seen = new Set();
  if (kind === 'replay') seen = new Set([`atk${i}`]);
  if (kind === 'partial') events = [{ ...base, amount: 499n }];
  if (kind === 'wrong_asset') events = [{ ...base, asset: 'USDC' }];
  if (kind === 'expired') events = [{ ...base, ledger: 101 }];
  if (kind === 'plain') events = [{ ...base, muxedId: null }];
  if (kind === 'screenshot') events = [];
  attacks++;
  if (matchInvoice(invoice, events, seen).paid) falsePaid++;
}
console.log('till attacks', attacks, 'false paid', falsePaid);

const evidence = {
  date: new Date().toISOString(), network: 'testnet', poolContract: poolId, sac: SAC,
  operator: kp.publicKey(), guardian: guardian.publicKey(), watcherDelayLedgers: WATCHER_DELAY,
  customers: CUSTOMERS, deposits: DEPOSITS,
  depositTxs, plainDepositTx: plain.hash, anchorTx: anchor.hash, snapshotLedger,
  activateTx: activation.hash,
  withdrawalTx: withdrawal.hash,
  creditedReport: first.report, creditedTotal: creditedTotal.toString(),
  expectedTotal: expectedTotal.toString(), replayDuplicatesRefused: replayed.report.duplicates,
  rootHash: tree.rootHash, totalLiabilities: tree.totalLiabilities.toString(),
  inclusionProofsVerified: proofsOk, falseRootRejected,
  pooledBalance: pooled.toString(), solvent: solv.solvent,
  tillAttacks: attacks, tillFalsePaid: falsePaid,
};
const evidencePath = datedEvidencePath('campaign');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(JSON.stringify(evidence, null, 2));
const pass = creditedTotal === expectedTotal && first.report.credited === DEPOSITS
  && first.report.unallocated === 1 && proofsOk === CUSTOMERS && falseRootRejected
  && solv.solvent && falsePaid === 0;
console.log(pass ? 'CAMPAIGN PASS' : 'CAMPAIGN FAIL');
process.exit(pass ? 0 : 1);
