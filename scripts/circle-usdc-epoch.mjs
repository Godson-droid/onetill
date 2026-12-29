// OneTill Circle USDC epoch: one command, fresh pool on Stellar testnet.
//   NODE_USE_ENV_PROXY=1 node scripts/circle-usdc-epoch.mjs
// Added 25 December 2026. Uses the official Circle Stellar testnet
// USDC asset: issuer GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5
// per Circle docs https://developers.circle.com/stablecoins/quickstarts/transfer-usdc-stellar
// SAC CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA (derived
// from the asset and asserted in script). The Circle faucet is a web
// captcha flow with no API, so the ephemeral payer acquires genuine
// Circle testnet USDC on the Stellar testnet DEX by path payment
// strict send from Friendbot XLM; the acquisition tx and received
// amount are recorded in evidence. This is testnet USDC with no real
// world value, labelled as such everywhere. Fresh pool initialised
// with the Circle USDC SAC; deposits, credits, liabilities, anchored
// Merkle sum root, solvency, inclusion proofs and withdrawal all run
// in Circle USDC end to end. Every key ephemeral; no secret written.
// Evidence dated, never overwrites earlier runs.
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
  date: new Date().toISOString(), network: 'testnet', asset: 'USDC',
  note: 'Circle testnet USDC, official issuer, test funds with no real world value. Acquired on Stellar testnet DEX by path payment because Circle faucet is web captcha with no API. Fresh pool, ephemeral keys.',
  circleIssuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5',
  circleDocs: 'https://developers.circle.com/stablecoins/quickstarts/transfer-usdc-stellar',
  acquisition: 'Stellar testnet DEX path payment strict send, XLM to Circle USDC',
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
process.on('unhandledRejection', err => {
  evidence.result = 'FAIL';
  evidence.error = String((err && err.message) || err);
  const path = datedEvidencePath('circle-usdc-epoch');
  writeFileSync(path, JSON.stringify(evidence, null, 2));
  console.error('CIRCLE USDC EPOCH FAIL, evidence written to', path, evidence.error);
  process.exit(1);
});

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
    txHash, eventIndex: i, contractId: ev.contractId ? ev.contractId().toString() : null,
  })).filter(Boolean);
}

const [operator, guardian, payer] = await Promise.all([
  funded('operator'), funded('guardian'), funded('payer'),
]);
evidence.operator = operator.publicKey();
evidence.guardian = guardian.publicKey();
evidence.issuer = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5';
evidence.payer = payer.publicKey();
console.log('operator', operator.publicKey(), '\nguardian', guardian.publicKey(),
  '\ncircle issuer', evidence.issuer, '\npayer', payer.publicKey());

// 1. Circle testnet USDC: trustline, then acquire on testnet DEX.
const usdc = new Asset('USDC', evidence.issuer);
const usdcSacId = usdc.contractId(Networks.TESTNET);
evidence.usdcSac = usdcSacId;
check('Circle USDC SAC derived from official issuer matches known SAC',
  usdcSacId === 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', usdcSacId);
await submitClassic([Operation.changeTrust({ asset: usdc })], 'payer Circle USDC trustline', payer);
const acquisition = await submitClassic([Operation.pathPaymentStrictSend({
  sendAsset: Asset.native(), sendAmount: '20',
  destination: payer.publicKey(), destAsset: usdc, destMin: '15', path: [],
})], 'DEX path payment 20 XLM to Circle USDC', payer);
evidence.acquisitionTx = acquisition.hash;
evidence.acquisitionSendXlm = '20';
// Read payer Circle USDC balance from Horizon classic account via RPC account? Use Horizon.
{
  const r = await fetch(`https://horizon-testnet.stellar.org/accounts/${payer.publicKey()}`);
  const acct = await r.json();
  const bal = (acct.balances || []).find(b => b.asset_code === 'USDC' && b.asset_issuer === evidence.issuer);
  evidence.payerCircleUsdcBalance = bal ? bal.balance : null;
  check('payer holds Circle testnet USDC after DEX acquisition',
    !!bal && Number(bal.balance) >= 15, bal ? bal.balance : 'none');
}

// 2. Fresh pool initialised with the USDC SAC as its token.
const wasm = readFileSync(ensureWasm());
await submit([Operation.uploadContractWasm({ wasm })], 'upload wasm', operator);
const deploy = await submit([Operation.createCustomContract({
  address: new Address(operator.publicKey()), wasmHash: hash(wasm), salt: randomBytes(32),
})], 'deploy USDC pool', operator);
const poolId = Address.fromScVal(deploy.got.returnValue).toString();
evidence.poolContract = poolId;
evidence.deployTx = deploy.hash;
const pool = new Contract(poolId);
const init = await submit([pool.call(
  'init',
  new Address(operator.publicKey()).toScVal(),
  new Address(usdcSacId).toScVal(),
  new Address(guardian.publicKey()).toScVal(),
  nativeToScVal(WATCHER_DELAY, { type: 'u32' }),
)], 'init pool with USDC SAC token', operator, [guardian]);
evidence.initTx = init.hash;
check('fresh USDC pool deployed and initialised', true, poolId);

// 3. USDC deposits to 12 customer W addresses, customer 1..6 twice.
//    Deterministic schedule so the offline verifier can recompute the
//    root from the evidence credits alone.
const usdcSac = new Contract(usdcSacId);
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
    const dep = await submit([usdcSac.call(
      'transfer',
      new Address(payer.publicKey()).toScVal(),
      new Address(wAddress(poolId, c)).toScVal(),
      nativeToScVal(amount, { type: 'i128' }),
    )], `USDC deposit customer ${c} round ${round + 1}`, payer);
    schedule.push({ customer: c, amountStroops: amount.toString(), txHash: dep.hash });
    events.push(...transferEvents(dep.got, dep.hash));
  }
}
evidence.depositSchedule = schedule;
evidence.depositTxs = schedule.map(s => s.txHash);

// 4. A native XLM deposit to a USDC pool W address must be classified
//    wrong asset and never inflate USDC liabilities.
const nativeSac = new Contract(NATIVE_SAC);
const wrong = await submit([nativeSac.call(
  'transfer',
  new Address(payer.publicKey()).toScVal(),
  new Address(wAddress(poolId, 3)).toScVal(),
  nativeToScVal(777_000n, { type: 'i128' }),
)], 'native XLM deposit to USDC pool W address (must not credit)', payer);
evidence.wrongAssetTx = wrong.hash;
const wrongEvents = transferEvents(wrong.got, wrong.hash);

const assetTopic = `USDC:${evidence.issuer}`;
const { credits, report } = recomputeSubledger([...events, ...wrongEvents], {
  poolContractId: poolId, knownIds, asset: assetTopic,
});
const creditedTotal = [...credits.values()].reduce((a, b) => a + b, 0n);
check('USDC subledger recomputed from SAC events, native deposit refused as wrong asset',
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
check('replayed USDC event stream credits once, duplicates refused',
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
)], 'propose USDC epoch root', operator);
evidence.anchorTx = anchor.hash;
evidence.snapshotLedger = snapshotLedger;
const activatesAt = Number(scValToNative(anchor.got.returnValue));
evidence.activatesAtLedger = activatesAt;
check('USDC epoch root pending with watcher delay',
  activatesAt === anchor.got.ledger + WATCHER_DELAY,
  `proposed ledger ${anchor.got.ledger}, activates at ${activatesAt}`);
await refused(pool.call('activate_root'), 'early activation refused', guardian);
for (let i = 0; i < 90; i++) {
  const latest = await server.getLatestLedger();
  if (latest.sequence >= activatesAt) break;
  await new Promise(r => setTimeout(r, 2000));
}
const activation = await submit([pool.call('activate_root')], 'activate USDC epoch root (by guardian)', guardian);
evidence.activateTx = activation.hash;
const active = await view(pool.call('root'), operator);
check('active root matches recomputed USDC Merkle sum root',
  Buffer.from(active[0]).toString('hex') === tree.rootHash
    && active[1] === tree.totalLiabilities && active[3] === 1,
  `version ${active[3]}, liabilities ${active[1]} stroops`);
let proofsOk = 0;
for (const id of knownIds) {
  if (verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities)) proofsOk++;
}
check('USDC inclusion proofs verify for every customer', proofsOk === CUSTOMERS, `${proofsOk}/${CUSTOMERS}`);
evidence.inclusionProofsVerified = proofsOk;

// 6. Solvency in USDC: pooled balance view reads the USDC SAC balance.
const pooled = await view(pool.call('pooled_balance'), operator);
check('pooled USDC balance equals liabilities exactly (solvent, zero surplus)',
  pooled === tree.totalLiabilities, `pooled ${pooled}, liabilities ${tree.totalLiabilities}`);
evidence.pooledBalance = pooled.toString();
evidence.solvent = pooled >= tree.totalLiabilities;

// 7. Withdrawal inside the USDC cap settles in USDC; over cap refused.
//    The operator needs a USDC trustline first or the SAC transfer to a
//    classic account is refused on chain. Found by the first run of
//    this script on 25 December 2026, which failed at exactly this step.
await submitClassic([Operation.changeTrust({ asset: usdc })], 'operator USDC trustline', operator);
const wAmount = 1_000_000n; // 0.1000000 USDC
const withdrawal = await submit([pool.call(
  'withdraw', new Address(operator.publicKey()).toScVal(), nativeToScVal(wAmount, { type: 'i128' }),
)], 'USDC withdrawal within cap', operator);
evidence.withdrawalTx = withdrawal.hash;
evidence.withdrawalAmount = wAmount.toString();
const pooledAfter = await view(pool.call('pooled_balance'), operator);
check('USDC withdrawal settled, pooled balance fell by exactly the amount',
  pooledAfter === pooled - wAmount, `pooled after ${pooledAfter}`);
evidence.pooledBalanceAfterWithdrawal = pooledAfter.toString();
await refused(
  pool.call('withdraw', new Address(operator.publicKey()).toScVal(),
    nativeToScVal(tree.totalLiabilities, { type: 'i128' })),
  'over cap USDC withdrawal refused', operator);

evidence.result = failures === 0 ? 'PASS' : 'FAIL';
const evidencePath = datedEvidencePath('circle-usdc-epoch');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(JSON.stringify(evidence, null, 2));
console.log(failures === 0 ? 'CIRCLE USDC EPOCH PASS' : `CIRCLE USDC EPOCH FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
