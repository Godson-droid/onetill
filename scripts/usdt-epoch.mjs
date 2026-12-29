// OneTill fresh USDT epoch: one command, fresh pool on Stellar testnet.
//   NODE_USE_ENV_PROXY=1 node scripts/usdt-epoch.mjs
// Added 29 December 2026. John reported customer demand roughly USDT
// 7 of 10 against USDC 3 of 10 (operator reported, to be measured in
// the trial), so the epoch proof now also runs in a USDT coded asset.
// The asset here is TEST ISSUED USDT from a fresh ephemeral issuer on
// Stellar testnet. It is NOT Tether USDT, carries no Tether backing,
// redemption or freeze terms, and proves only that the pool, credits,
// liabilities, anchored Merkle sum root, solvency, inclusion proofs
// and capped withdrawal run end to end in a second stablecoin coded
// SAC. A native XLM deposit to the same W addresses is shown
// classified wrong asset, never inflating USDT liabilities. Every key
// is ephemeral and generated in this process; no secret is written
// anywhere. Evidence goes to a dated file and never overwrites an
// earlier run. Withdrawal destination is guardian allowlisted first,
// as the hardened contract requires.
import {
  Keypair, Contract, Address, TransactionBuilder, Networks, rpc, Operation,
  Asset, nativeToScVal, scValToNative, xdr, hash, authorizeEntry, SorobanDataBuilder,
} from '@stellar/stellar-sdk';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  wAddress, parseTransferEvent, recomputeSubledger, merkleSumTree, verifyInclusion,
} from '../src/onetill.mjs';
import { ensureWasm, datedEvidencePath } from './run-helpers.mjs';

const RPC = 'https://soroban-testnet.stellar.org';
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const CUSTOMERS = 12;
const WATCHER_DELAY = 12;
const server = new rpc.Server(RPC);
const evidence = {
  date: new Date().toISOString(), network: 'testnet', asset: 'USDT',
  note: 'test issued USDT, not Tether USDT, no Tether backing or redemption. Fresh issuer, fresh SAC, fresh pool, ephemeral keys.',
  watcherDelayLedgers: WATCHER_DELAY,
};
let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
  return ok;
}
mkdirSync('evidence', { recursive: true });
// A failed run still writes dated evidence, labelled FAIL, so negatives
// stay published beside the wins instead of vanishing.
const onFail = err => {
  evidence.result = 'FAIL';
  evidence.error = String((err && err.message) || err);
  const path = datedEvidencePath('usdt-epoch');
  writeFileSync(path, JSON.stringify(evidence, null, 2));
  console.error('USDT EPOCH FAIL, evidence written to', path, evidence.error);
  process.exit(1);
};
process.on('unhandledRejection', onFail);
process.on('uncaughtException', onFail);

async function funded(label) {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot failed for ${label}`);
  for (let i = 0; i < 20; i++) {
    try { await server.getAccount(kp.publicKey()); return kp; }
    catch { await new Promise(res => setTimeout(res, 2000)); }
  }
  throw new Error(`account never appeared for ${label}`);
}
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

async function submit(ops, label, signer, authSigners = []) {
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
async function refused(op, label, signer) {
  const tx = await buildTx([op], signer);
  const sim = await server.simulateTransaction(tx);
  const isErr = rpc.Api.isSimulationError(sim);
  check(label, isErr, isErr ? '(simulation panic)' : '(simulation unexpectedly succeeded)');
  return isErr;
}
async function view(op, signer) {
  const tx = await buildTx([op], signer);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`view failed: ${sim.error}`);
  return scValToNative(sim.result.retval);
}
function transferEvents(got, txHash) {
  return (got.events?.contractEventsXdr ?? []).flat().map((ev, i) => parseTransferEvent({
    topics: ev.body.v0.topics.map(t => String(scValToNative(t))),
    data: scValToNative(ev.body.v0.data),
    txHash, eventIndex: i, contractId: ev.contractId ? String(typeof ev.contractId === 'function' ? ev.contractId() : ev.contractId) : null,
  })).filter(Boolean);
}

const [operator, guardian, issuer, payer] = await Promise.all([
  funded('operator'), funded('guardian'), funded('issuer'), funded('payer'),
]);
evidence.operator = operator.publicKey();
evidence.guardian = guardian.publicKey();
evidence.issuer = issuer.publicKey();
evidence.payer = payer.publicKey();
console.log('operator', operator.publicKey(), '\nguardian', guardian.publicKey(),
  '\nissuer', issuer.publicKey(), '\npayer', payer.publicKey());

// 1. Fresh test issued USDT: SAC deploy, payer trustline, issuance.
const usdt = new Asset('USDT', issuer.publicKey());
const usdtSacId = usdt.contractId(Networks.TESTNET);
const sacDeploy = await submit([Operation.createStellarAssetContract({ asset: usdt })],
  'deploy fresh test USDT SAC', issuer);
evidence.usdtSac = usdtSacId;
evidence.usdtSacDeployTx = sacDeploy.hash;
check('fresh test issued USDT SAC deployed (not Tether USDT)', true, usdtSacId);
await submitClassic([Operation.changeTrust({ asset: usdt })], 'payer USDT trustline', payer);
const issuance = await submitClassic([Operation.payment({
  destination: payer.publicKey(), asset: usdt, amount: '1000',
})], 'issuer pays payer 1000 test USDT', issuer);
evidence.issuanceTx = issuance.hash;

// 2. Fresh pool initialised with the USDT SAC as its token.
const wasm = readFileSync(ensureWasm());
await submit([Operation.uploadContractWasm({ wasm })], 'upload wasm', operator);
const deploy = await submit([Operation.createCustomContract({
  address: new Address(operator.publicKey()), wasmHash: hash(wasm), salt: randomBytes(32),
})], 'deploy USDT pool', operator);
const poolId = Address.fromScVal(deploy.got.returnValue).toString();
evidence.poolContract = poolId;
evidence.deployTx = deploy.hash;
const pool = new Contract(poolId);
const init = await submit([pool.call(
  'init',
  new Address(operator.publicKey()).toScVal(),
  new Address(usdtSacId).toScVal(),
  new Address(guardian.publicKey()).toScVal(),
  nativeToScVal(WATCHER_DELAY, { type: 'u32' }),
)], 'init pool with USDT SAC token', operator, [guardian]);
evidence.initTx = init.hash;
check('fresh USDT pool deployed and initialised', true, poolId);

// 3. USDT deposits to 12 customer W addresses, customer 1..6 twice.
//    Deterministic schedule so the offline verifier can recompute the
//    root from the evidence credits alone.
const usdtSac = new Contract(usdtSacId);
const knownIds = new Set();
const events = [];
const schedule = [];
let expectedTotal = 0n;
for (let c = 1; c <= CUSTOMERS; c++) {
  knownIds.add(String(c));
  const rounds = c <= 6 ? 2 : 1;
  for (let round = 0; round < rounds; round++) {
    const amount = BigInt(5_000_000 + c * 137_000 + round * 91_000); // stroops, 7 decimals
    expectedTotal += amount;
    const dep = await submit([usdtSac.call(
      'transfer',
      new Address(payer.publicKey()).toScVal(),
      new Address(wAddress(poolId, c)).toScVal(),
      nativeToScVal(amount, { type: 'i128' }),
    )], `USDT deposit customer ${c} round ${round + 1}`, payer);
    schedule.push({ customer: c, amountStroops: amount.toString(), txHash: dep.hash });
    events.push(...transferEvents(dep.got, dep.hash));
  }
}
evidence.depositSchedule = schedule;
evidence.depositTxs = schedule.map(s => s.txHash);

// 4. A native XLM deposit to a USDT pool W address must be classified
//    wrong asset and never inflate USDT liabilities.
const nativeSac = new Contract(NATIVE_SAC);
const wrong = await submit([nativeSac.call(
  'transfer',
  new Address(payer.publicKey()).toScVal(),
  new Address(wAddress(poolId, 3)).toScVal(),
  nativeToScVal(777_000n, { type: 'i128' }),
)], 'native XLM deposit to USDT pool W address (must not credit)', payer);
evidence.wrongAssetTx = wrong.hash;
const wrongEvents = transferEvents(wrong.got, wrong.hash);

const assetTopic = `USDT:${issuer.publicKey()}`;
const { credits, report } = recomputeSubledger([...events, ...wrongEvents], {
  poolContractId: poolId, knownIds, asset: assetTopic,
});
const creditedTotal = [...credits.values()].reduce((a, b) => a + b, 0n);
check('USDT subledger recomputed from SAC events, native deposit refused as wrong asset',
  report.credited === schedule.length && report.wrongAsset === 1 && creditedTotal === expectedTotal,
  `${report.credited} credited, ${creditedTotal} stroops, wrongAsset ${report.wrongAsset}`);
evidence.creditedReport = report;
evidence.creditedTotal = creditedTotal.toString();
evidence.expectedTotal = expectedTotal.toString();
evidence.credits = Object.fromEntries([...credits.entries()].map(([k, v]) => [k, v.toString()]));

// Replay the whole event stream: every deposit must refuse as duplicate.
const replay = recomputeSubledger([...events, ...events], {
  poolContractId: poolId, knownIds, asset: assetTopic,
});
check('replayed USDT event stream credits once, duplicates refused',
  replay.report.credited === schedule.length && replay.report.duplicates === schedule.length,
  `${replay.report.duplicates} duplicates refused`);
evidence.replayDuplicatesRefused = replay.report.duplicates;

// 5. Epoch root: propose, watcher delay, guardian activates, proofs.
const tree = merkleSumTree(credits);
evidence.customers = CUSTOMERS;
evidence.totalLiabilities = tree.totalLiabilities.toString();
evidence.rootHash = tree.rootHash;
const snapshotLedger = (await server.getLatestLedger()).sequence;
const anchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from(tree.rootHash, 'hex')),
  nativeToScVal(tree.totalLiabilities, { type: 'i128' }),
  nativeToScVal(CUSTOMERS, { type: 'u32' }),
  nativeToScVal(snapshotLedger, { type: 'u32' }),
)], 'propose USDT epoch root', operator);
evidence.anchorTx = anchor.hash;
evidence.snapshotLedger = snapshotLedger;
const activatesAt = Number(scValToNative(anchor.got.returnValue));
evidence.activatesAtLedger = activatesAt;
check('USDT epoch root pending with watcher delay',
  activatesAt === anchor.got.ledger + WATCHER_DELAY,
  `proposed ledger ${anchor.got.ledger}, activates at ${activatesAt}`);
await refused(pool.call('activate_root'), 'early activation refused', guardian);
for (let i = 0; i < 90; i++) {
  const latest = await server.getLatestLedger();
  if (latest.sequence >= activatesAt) break;
  await new Promise(r => setTimeout(r, 2000));
}
const activation = await submit([pool.call('activate_root')], 'activate USDT epoch root (by guardian)', guardian);
evidence.activateTx = activation.hash;
const active = await view(pool.call('root'), operator);
check('active root matches recomputed USDT Merkle sum root',
  Buffer.from(active[0]).toString('hex') === tree.rootHash
    && active[1] === tree.totalLiabilities && active[3] === 1,
  `version ${active[3]}, liabilities ${active[1]} stroops`);
let proofsOk = 0;
for (const id of knownIds) {
  if (verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities)) proofsOk++;
}
check('USDT inclusion proofs verify for every customer', proofsOk === CUSTOMERS, `${proofsOk}/${CUSTOMERS}`);
evidence.inclusionProofsVerified = proofsOk;

// 6. Solvency in USDT: pooled balance view reads the USDT SAC balance.
const pooled = await view(pool.call('pooled_balance'), operator);
check('pooled USDT balance equals liabilities exactly (solvent, zero surplus)',
  pooled === tree.totalLiabilities, `pooled ${pooled}, liabilities ${tree.totalLiabilities}`);
evidence.pooledBalance = pooled.toString();
evidence.solvent = pooled >= tree.totalLiabilities;

// 7. Withdrawal inside the USDT cap settles in USDT; over cap refused.
//    The operator needs a USDT trustline first or the SAC transfer to a
//    classic account is refused on chain. Found by the first run of
//    this script on 25 December 2026, which failed at exactly this step.
await submitClassic([Operation.changeTrust({ asset: usdt })], 'operator USDT trustline', operator);
const allow = await submit([pool.call(
  'add_allowlist', new Address(operator.publicKey()).toScVal(),
)], 'guardian allowlists operator withdrawal destination', guardian);
evidence.allowlistTx = allow.hash;
const wAmount = 1_000_000n; // 0.1000000 USDT
const withdrawal = await submit([pool.call(
  'withdraw', new Address(operator.publicKey()).toScVal(), nativeToScVal(wAmount, { type: 'i128' }),
)], 'USDT withdrawal within cap', operator);
evidence.withdrawalTx = withdrawal.hash;
evidence.withdrawalAmount = wAmount.toString();
const pooledAfter = await view(pool.call('pooled_balance'), operator);
check('USDT withdrawal settled, pooled balance fell by exactly the amount',
  pooledAfter === pooled - wAmount, `pooled after ${pooledAfter}`);
evidence.pooledBalanceAfterWithdrawal = pooledAfter.toString();
await refused(
  pool.call('withdraw', new Address(operator.publicKey()).toScVal(),
    nativeToScVal(tree.totalLiabilities, { type: 'i128' })),
  'over cap USDT withdrawal refused', operator);

evidence.result = failures === 0 ? 'PASS' : 'FAIL';
const evidencePath = datedEvidencePath('usdt-epoch');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(JSON.stringify(evidence, null, 2));
console.log(failures === 0 ? 'USDT EPOCH PASS' : `USDT EPOCH FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
