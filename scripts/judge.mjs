// OneTill judge quickstart: one command, fresh pool on Stellar testnet.
//   NODE_USE_ENV_PROXY=1 node scripts/judge.mjs
// Proves end to end: W address deposits, guardian veto of a false root,
// watcher delay (early activation refused, pending root grants no
// withdrawal headroom), activation by a non operator, Merkle sum
// inclusion proofs recomputed off chain, withdrawal inside the active
// cap, over cap withdrawal refused, and a test issued USDC SAC deposit
// attributed by muxed ID. Expected refusals are checked by simulation
// (the contract panics); everything else is a real submitted tx.
// Accountability, not trustlessness: the operator still controls
// withdrawals, capped by the active anchored liabilities.
import {
  Keypair, Contract, Address, TransactionBuilder, Networks, rpc, Operation,
  Asset, nativeToScVal, scValToNative, xdr, hash, authorizeEntry, SorobanDataBuilder,
} from '@stellar/stellar-sdk';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  wAddress, parseTransferEvent, recomputeSubledger, merkleSumTree, verifyInclusion,
} from '../src/onetill.mjs';
import { ensureWasm, datedEvidencePath } from './run-helpers.mjs';

const RPC = 'https://soroban-testnet.stellar.org';
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const CUSTOMERS = 10;
const WATCHER_DELAY = 12; // ledgers
const server = new rpc.Server(RPC);
const evidence = { date: new Date().toISOString(), network: 'testnet', watcherDelayLedgers: WATCHER_DELAY };
let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
  return ok;
}

mkdirSync('.local', { recursive: true });
mkdirSync('evidence', { recursive: true });
async function loadKey(file) {
  let kp;
  if (existsSync(file)) {
    kp = Keypair.fromSecret(JSON.parse(readFileSync(file, 'utf8')).secret);
  } else {
    kp = Keypair.random();
    writeFileSync(file, JSON.stringify({ secret: kp.secret() }), { mode: 0o600 });
  }
  try { await server.getAccount(kp.publicKey()); } catch {
    const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
    if (!r.ok) throw new Error(`friendbot failed for ${file}`);
  }
  return kp;
}
const operator = await loadKey('.local/operator-key.json');
const guardian = await loadKey('.local/guardian-key.json');
evidence.operator = operator.publicKey();
evidence.guardian = guardian.publicKey();
console.log('operator', operator.publicKey());
console.log('guardian', guardian.publicKey());

async function buildTx(ops, signer) {
  let account;
  for (let i = 0; i < 15; i++) {
    try { account = await server.getAccount(signer.publicKey()); break; }
    catch { await new Promise(r => setTimeout(r, 3000)); }
  }
  let tx = new TransactionBuilder(account, { fee: '1000000', networkPassphrase: Networks.TESTNET });
  for (const op of ops) tx.addOperation(op);
  return tx.setTimeout(180).build();
}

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

async function submit(ops, label, signer = operator, authSigners = []) {
  let tx = await buildTx(ops, signer);
  tx = await server.prepareTransaction(tx);
  tx = await signAuthEntries(tx, authSigners);
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} send error ${JSON.stringify(sent.errorResult)}`);
  let got;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 600));
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
  }
  if (got.status !== 'SUCCESS') throw new Error(`${label} tx ${got.status} ${sent.hash}`);
  console.log(`  tx ${label} ${sent.hash} ledger ${got.ledger}`);
  return { hash: sent.hash, got };
}
// Classic (non Soroban) ops: no simulation, submit as built.
async function submitClassic(ops, label, signer) {
  const tx = await buildTx(ops, signer);
  tx.sign(signer);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`${label} send error`);
  let got;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 600));
    got = await server.getTransaction(sent.hash);
    if (got.status !== 'NOT_FOUND') break;
  }
  if (got.status !== 'SUCCESS') throw new Error(`${label} tx ${got.status} ${sent.hash}`);
  console.log(`  tx ${label} ${sent.hash} ledger ${got.ledger}`);
  return { hash: sent.hash, got };
}
// Simulate a call that must be refused by a contract panic.
async function refused(op, label, signer = operator) {
  const tx = await buildTx([op], signer);
  const sim = await server.simulateTransaction(tx);
  const isErr = rpc.Api.isSimulationError(sim);
  check(label, isErr, isErr ? '(simulation panic)' : '(simulation unexpectedly succeeded)');
  return isErr;
}
async function view(op, signer = operator) {
  const tx = await buildTx([op], signer);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`view failed: ${sim.error}`);
  return scValToNative(sim.result.retval);
}
function transferEvents(got, txHash) {
  return (got.events?.contractEventsXdr ?? []).flat().map((ev, i) => parseTransferEvent({
    topics: ev.body.v0.topics.map(t => String(scValToNative(t))),
    data: scValToNative(ev.body.v0.data),
    txHash, eventIndex: i, contractId: ev.contractId ? ev.contractId().toString() : null,
  })).filter(Boolean);
}

// 1. Fresh pool with guardian and watcher delay.
const wasm = readFileSync(ensureWasm());
await submit([Operation.uploadContractWasm({ wasm })], 'upload wasm');
const deploy = await submit([Operation.createCustomContract({
  address: new Address(operator.publicKey()), wasmHash: hash(wasm), salt: randomBytes(32),
})], 'deploy pool');
const poolId = Address.fromScVal(deploy.got.returnValue).toString();
evidence.poolContract = poolId;
evidence.deployTx = deploy.hash;
const pool = new Contract(poolId);
const init = await submit([pool.call(
  'init',
  new Address(operator.publicKey()).toScVal(),
  new Address(NATIVE_SAC).toScVal(),
  new Address(guardian.publicKey()).toScVal(),
  nativeToScVal(WATCHER_DELAY, { type: 'u32' }),
)], 'init pool (guardian + watcher delay)', operator, [guardian]);
evidence.initTx = init.hash;
check('fresh pool deployed and initialised', true, poolId);

// 2. Deposits from the operator to 10 customer W addresses (native SAC).
const sac = new Contract(NATIVE_SAC);
const knownIds = new Set();
const events = [];
let expectedTotal = 0n;
for (let c = 1; c <= CUSTOMERS; c++) {
  knownIds.add(String(c));
  const amount = BigInt(1_000_000 + c * 111);
  expectedTotal += amount;
  const dep = await submit([sac.call(
    'transfer',
    new Address(operator.publicKey()).toScVal(),
    new Address(wAddress(poolId, c)).toScVal(),
    nativeToScVal(amount, { type: 'i128' }),
  )], `deposit customer ${c}`);
  events.push(...transferEvents(dep.got, dep.hash));
}
const { credits, report } = recomputeSubledger(events, { poolContractId: poolId, knownIds, asset: 'native' });
const creditedTotal = [...credits.values()].reduce((a, b) => a + b, 0n);
check('subledger recomputed from deposit events', report.credited === CUSTOMERS && creditedTotal === expectedTotal,
  `${report.credited} deposits, ${creditedTotal} stroops`);
const tree = merkleSumTree(credits);
evidence.customers = CUSTOMERS;
evidence.totalLiabilities = tree.totalLiabilities.toString();
evidence.rootHash = tree.rootHash;

// 3. Guardian veto demo: operator proposes a false root inflating
//    liabilities tenfold; guardian vetoes; activation is then impossible.
const falseSnapshotLedger = (await server.getLatestLedger()).sequence;
const falseAnchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from('aa'.repeat(32), 'hex')),
  nativeToScVal(tree.totalLiabilities * 10n, { type: 'i128' }),
  nativeToScVal(CUSTOMERS, { type: 'u32' }),
  nativeToScVal(falseSnapshotLedger, { type: 'u32' }),
)], 'propose FALSE root (10x liabilities)');
evidence.falseRootProposeTx = falseAnchor.hash;
evidence.falseSnapshotLedger = falseSnapshotLedger;
const pendingFalse = await view(pool.call('pending_root'));
check('false root is pending, not active', pendingFalse !== null && pendingFalse[1] === tree.totalLiabilities * 10n,
  `activates at ledger ${pendingFalse?.[3]}`);
const veto = await submit([pool.call('veto_root')], 'guardian veto', guardian);
evidence.guardianVetoTx = veto.hash;
check('guardian vetoed the false root', (await view(pool.call('pending_root'))) === null);
await refused(pool.call('activate_root'), 'activation after veto refused (no pending root)', guardian);

// 4. True root: pending during the delay, no withdrawal headroom, early
//    activation refused, then anyone activates after the delay.
const snapshotLedger = (await server.getLatestLedger()).sequence;
const anchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from(tree.rootHash, 'hex')),
  nativeToScVal(tree.totalLiabilities, { type: 'i128' }),
  nativeToScVal(CUSTOMERS, { type: 'u32' }),
  nativeToScVal(snapshotLedger, { type: 'u32' }),
)], 'propose true root');
evidence.trueRootProposeTx = anchor.hash;
evidence.snapshotLedger = snapshotLedger;
const activatesAt = Number(scValToNative(anchor.got.returnValue));
evidence.activatesAtLedger = activatesAt;
check('true root pending with watcher delay', activatesAt === anchor.got.ledger + WATCHER_DELAY,
  `proposed ledger ${anchor.got.ledger}, activates at ${activatesAt}`);
await refused(pool.call('activate_root'), 'activation before watcher delay refused', guardian);
await refused(
  pool.call('withdraw', new Address(operator.publicKey()).toScVal(), nativeToScVal(1n, { type: 'i128' })),
  'withdrawal against pending root refused (no active root)');
console.log(`  waiting for ledger ${activatesAt} ...`);
for (let i = 0; i < 90; i++) {
  const latest = await server.getLatestLedger();
  if (latest.sequence >= activatesAt) break;
  await new Promise(r => setTimeout(r, 2000));
}
// Guardian (not the operator) activates: activation needs no operator.
const activation = await submit([pool.call('activate_root')], 'activate root (by guardian)', guardian);
evidence.activateTx = activation.hash;
const active = await view(pool.call('root'));
check('active root matches recomputed Merkle sum root',
  Buffer.from(active[0]).toString('hex') === tree.rootHash && active[1] === tree.totalLiabilities && active[3] === 1,
  `version ${active[3]}, liabilities ${active[1]}`);
let proofsOk = 0;
for (const id of knownIds) {
  if (verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities)) proofsOk++;
}
check('inclusion proofs verify off chain', proofsOk === CUSTOMERS, `${proofsOk}/${CUSTOMERS}`);
evidence.inclusionProofsVerified = proofsOk;

// 5. Withdrawal inside the active cap; over cap refused.
const wAmount = 500_000n;
const withdrawal = await submit([pool.call(
  'withdraw', new Address(operator.publicKey()).toScVal(), nativeToScVal(wAmount, { type: 'i128' }),
)], 'withdrawal within cap');
evidence.withdrawalTx = withdrawal.hash;
evidence.withdrawalAmount = wAmount.toString();
check('withdrawal within active cap settled', true, `${wAmount} stroops`);
await refused(
  pool.call('withdraw', new Address(operator.publicKey()).toScVal(),
    nativeToScVal(tree.totalLiabilities, { type: 'i128' })),
  'over cap withdrawal refused (cumulative would exceed active liabilities)');

// 6. Test issued USDC path. This is a testnet asset with code USDC issued
//    by the operator for this demo. It is NOT Circle USDC.
try {
  const usdc = new Asset('USDC', operator.publicKey());
  // The SAC address is deterministic per asset and issuer, so a second
  // judge run with the same operator key finds it already deployed
  // (HostError ExistingValue). Reuse it instead of failing the rerun.
  const usdcSacId = usdc.contractId(Networks.TESTNET);
  let sacDeployTx = null;
  try {
    const sacDeploy = await submit([Operation.createStellarAssetContract({ asset: usdc })],
      'deploy test issued USDC SAC');
    sacDeployTx = sacDeploy.hash;
  } catch (e) {
    if (!String(e.message ?? e).includes('ExistingValue')) throw e;
    console.log('  test issued USDC SAC already deployed, reusing', usdcSacId);
  }
  evidence.usdc = { note: 'test issued USDC, not Circle USDC', issuer: operator.publicKey(), sac: usdcSacId, sacDeployTx, sacReused: sacDeployTx === null };
  check('test issued USDC SAC ready (not Circle USDC)', true,
    `${usdcSacId}${sacDeployTx === null ? ' (reused from earlier run)' : ''}`);
  const channel = Keypair.random();
  const fb = await fetch(`https://friendbot.stellar.org/?addr=${channel.publicKey()}`);
  if (!fb.ok) throw new Error('channel friendbot failed');
  await submitClassic([Operation.changeTrust({ asset: usdc })], 'channel USDC trustline', channel);
  const pay = await submitClassic([Operation.payment({
    destination: channel.publicKey(), asset: usdc, amount: '100',
  })], 'operator pays channel 100 test USDC', operator);
  evidence.usdc.channel = channel.publicKey();
  evidence.usdc.channelPaymentTx = pay.hash;
  const usdcSac = new Contract(usdcSacId);
  const usdcAmount = 25_0000000n; // 25.0000000 test USDC
  const dep = await submit([usdcSac.call(
    'transfer',
    new Address(channel.publicKey()).toScVal(),
    new Address(wAddress(poolId, 42)).toScVal(),
    nativeToScVal(usdcAmount, { type: 'i128' }),
  )], 'test USDC deposit to W address customer 42', channel);
  evidence.usdc.depositTx = dep.hash;
  const evs = transferEvents(dep.got, dep.hash).filter(e => e.to === poolId);
  const attributed = evs.find(e => e.muxedId === 42n && e.amount === usdcAmount);
  check('test USDC deposit attributed by muxed ID from SAC event', !!attributed,
    attributed ? `muxed id ${attributed.muxedId}, amount ${attributed.amount}` : 'no matching event');
  evidence.usdc.muxedId = attributed ? attributed.muxedId.toString() : null;
} catch (e) {
  check('test issued USDC path', false, String(e.message ?? e));
  evidence.usdcError = String(e.message ?? e);
}

evidence.result = failures === 0 ? 'PASS' : 'FAIL';
const evidencePath = datedEvidencePath('judge');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(JSON.stringify(evidence, null, 2));
console.log(failures === 0 ? 'JUDGE PASS' : `JUDGE FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
