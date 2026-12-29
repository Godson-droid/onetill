// OneTill security proof, 26 December 2026: guardian multisig,
// wrong amount quarantine and refund path, live on Stellar testnet.
//   NODE_USE_ENV_PROXY=1 node scripts/security-proof.mjs
//
// The guardian is a classic Stellar account set to 2 of 3: master key
// weight 1, two added signers weight 1, every threshold 2. The pool
// names that account as guardian, so veto_root authorisation must
// collect two guardian signatures. This script proves, with real
// submitted transactions, that the operator alone cannot veto, one
// guardian signer alone cannot veto, two guardian signers can, and
// activation submitted from the guardian account also needs two
// signatures. It also pays a one stroop short invoice and a one
// stroop over invoice into the pool, shows both quarantined with the
// till NOT PAID, anchors the true root, refunds the quarantined short
// payment back to the payer, and shows the refund recognised as
// REFUNDED, never as payment, with hash chained receipts throughout.
//
// Honest scope: all keys are ours and testnet only. This proves the
// multisig mechanism and the quarantine and refund handling. It does
// not prove an independent guardian organisation, and activation
// after the watcher delay remains callable by anyone by design; the
// guardian submitted activation here proves the account threshold,
// not an activation monopoly.
import {
  Keypair, Contract, Address, TransactionBuilder, Networks, rpc, Operation,
  nativeToScVal, scValToNative, xdr, hash, authorizeEntry, StrKey, SorobanDataBuilder,
} from '@stellar/stellar-sdk';
import { writeFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import {
  wAddress, parseTransferEvent, recomputeSubledger, merkleSumTree,
  verifyInclusion, matchInvoice,
} from '../src/onetill.mjs';
import { inspectPayment } from '../src/inspector.mjs';
import { appendReceipt, verifyReceiptLog } from '../src/receipt-log.mjs';
import { ensureWasm, datedEvidencePath } from './run-helpers.mjs';

const RPC = 'https://soroban-testnet.stellar.org';
const HORIZON = 'https://horizon-testnet.stellar.org';
const NATIVE_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const WATCHER_DELAY = 12;
const INVOICE = 2_500_000n; // 0.2500000 XLM
const server = new rpc.Server(RPC);
const evidence = {
  date: new Date().toISOString(), network: 'testnet',
  note: 'guardian 2 of 3 multisig, wrong amount quarantine and refund proof; all keys ours, testnet only, one external customer separate from John paid pilot revenue USD 29',
  watcherDelayLedgers: WATCHER_DELAY,
};
let failures = 0;
function check(label, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
  return ok;
}

mkdirSync('evidence', { recursive: true });
const operator = Keypair.random();
const guardianMaster = Keypair.random();
const guardianSigner2 = Keypair.random();
const guardianSigner3 = Keypair.random();
const payer = Keypair.random();
evidence.operator = operator.publicKey();
evidence.guardian = {
  account: guardianMaster.publicKey(),
  signers: [guardianMaster.publicKey(), guardianSigner2.publicKey(), guardianSigner3.publicKey()],
  threshold: 2, of: 3,
};
evidence.payer = payer.publicKey();
console.log('operator', operator.publicKey());
console.log('guardian 2 of 3 account', guardianMaster.publicKey());

async function friendbot(kp, label) {
  const r = await fetch(`https://friendbot.stellar.org/?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error(`friendbot failed for ${label}`);
}
for (const [kp, label] of [
  [operator, 'operator'], [guardianMaster, 'guardian'],
  [guardianSigner2, 'guardian signer 2'], [guardianSigner3, 'guardian signer 3'],
  [payer, 'payer'],
]) await friendbot(kp, label);

async function buildTx(ops, signer) {
  let account;
  for (let i = 0; i < 15; i++) {
    try { account = await server.getAccount(signer.publicKey()); break; }
    catch { await new Promise(r => setTimeout(r, 3000)); }
  }
  if (!account) throw new Error(`account not found ${signer.publicKey()}`);
  let tx = new TransactionBuilder(account, { fee: '1000000', networkPassphrase: Networks.TESTNET });
  for (const op of ops) tx.addOperation(op);
  return tx.setTimeout(180).build();
}
async function waitTx(hashHex) {
  let got;
  for (let i = 0; i < 60; i++) {
    await new Promise(r => setTimeout(r, 600));
    got = await server.getTransaction(hashHex);
    if (got.status !== 'NOT_FOUND') break;
  }
  return got;
}
// Submit a prepared Soroban tx signed by the given envelope signers.
// Returns {hash, got} and never throws on an on chain failure, so
// expected refusals can be recorded with their real tx hash.
async function submitPrepared(tx, label, envelopeSigners) {
  tx.sign(...envelopeSigners);
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') {
    console.log(`  tx ${label} send ERROR ${sent.hash}`, JSON.stringify(sent.errorResult ?? sent).slice(0, 500));
    return { hash: sent.hash, got: { status: 'ERROR' } };
  }
  const got = await waitTx(sent.hash);
  console.log(`  tx ${label} ${sent.hash} ${got.status} ledger ${got.ledger ?? ''}`);
  return { hash: sent.hash, got };
}

// Init now needs guardian consent as well as operator authorisation.
// prepareTransaction records the guardian as a non source auth entry;
// that entry must be signed with authorizeEntry, because an extra
// envelope signature does not sign the entry and would be rejected as
// an unused signature. The guardian account is 2 of 3, so the entry
// carries two guardian signatures in one vec, as in vetoAttempt below.
// Resources are padded because simulation prices auth with placeholder
// signatures and real verification costs more.
async function signAuthEntries(tx, authSigners) {
  if (!authSigners.length) return tx;
  const latest = await server.getLatestLedger();
  const invoke = tx.operations[0];
  const signAll = (preimage, payload) => ({
    signatureScVal: xdr.ScVal.scvVec([...authSigners]
      .sort((a, b) => Buffer.compare(
        StrKey.decodeEd25519PublicKey(a.publicKey()),
        StrKey.decodeEd25519PublicKey(b.publicKey()),
      ))
      .map(signer => nativeToScVal(
        {
          public_key: StrKey.decodeEd25519PublicKey(signer.publicKey()),
          signature: signer.sign(payload),
        },
        { type: { public_key: ['symbol', null], signature: ['symbol', null] } },
      ))),
  });
  const auth = [];
  for (const entry of invoke.auth ?? []) {
    if (entry.credentials.type === 'sorobanCredentialsSourceAccount') {
      auth.push(entry);
    } else {
      auth.push(await authorizeEntry(
        entry, signAll, latest.sequence + 100, Networks.TESTNET));
    }
  }
  const simData = tx.toEnvelope().value.tx.ext.value;
  const padded = new SorobanDataBuilder(simData)
    .setResources(
      simData.resources.instructions + 3_000_000,
      simData.resources.diskReadBytes,
      simData.resources.writeBytes,
    )
    .setResourceFee(String(BigInt(simData.resourceFee) + 300_000n))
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
  const r = await submitPrepared(tx, label, [signer]);
  if (r.got.status !== 'SUCCESS') throw new Error(`${label} tx ${r.got.status} ${r.hash}`);
  return r;
}
async function submitClassic(ops, label, signer) {
  const tx = await buildTx(ops, signer);
  const r = await submitPrepared(tx, label, [signer]);
  if (r.got.status !== 'SUCCESS') throw new Error(`${label} tx ${r.got.status} ${r.hash}`);
  return r;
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
// Build a veto_root tx whose guardian auth entry is signed by exactly
// the given keys. The operator is the fee paying source account, so
// the only thing being tested is the guardian authorisation itself.
async function vetoAttempt(pool, authSigners, label) {
  const tx = await buildTx([pool.call('veto_root')], operator);
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`veto simulation failed: ${sim.error}`);
  const latest = await server.getLatestLedger();
  // authorizeEntry replaces the top level signature on each call, so
  // a multisig entry must carry every signature in one vec. The
  // callback form writes that vec verbatim: one map per signer, each
  // signing the same auth payload.
  const signAll = (preimage, payload) => ({
    signatureScVal: xdr.ScVal.scvVec([...authSigners]
      .sort((a, b) => Buffer.compare(
        StrKey.decodeEd25519PublicKey(a.publicKey()),
        StrKey.decodeEd25519PublicKey(b.publicKey()),
      ))
      .map(signer => nativeToScVal(
      {
        public_key: StrKey.decodeEd25519PublicKey(signer.publicKey()),
        signature: signer.sign(payload),
      },
      { type: { public_key: ['symbol', null], signature: ['symbol', null] } },
    ))),
  });
  const auth = await Promise.all(sim.result.auth.map(entry => authorizeEntry(
    entry, signAll, latest.sequence + 100, Networks.TESTNET,
  )));
  const invoke = tx.operations[0];
  // Simulation prices auth with placeholder signatures. Verifying two
  // real guardian signatures costs more instructions than simulated,
  // and the first live attempt failed on exactly that, so pad the
  // instruction budget and resource fee before submitting.
  const simData = sim.transactionData.build();
  const padded = new SorobanDataBuilder(simData)
    .setResources(
      simData.resources.instructions + 3_000_000,
      simData.resources.diskReadBytes,
      simData.resources.writeBytes,
    )
    .setResourceFee(String(BigInt(sim.minResourceFee) + 300_000n))
    .build();
  const assembled = rpc.assembleTransaction(tx, sim)
    .clearOperations()
    .addOperation(Operation.invokeHostFunction({ source: invoke.source, func: invoke.func, auth }))
    .setSorobanData(padded)
    .build();
  const built = TransactionBuilder.cloneFrom(assembled, {
    fee: String(BigInt(assembled.fee) + 400_000n),
  }).setSorobanData(padded).build();
  return submitPrepared(built, label, [operator]);
}

// 1. Guardian account becomes 2 of 3 before it is named guardian.
const setOptions = await submitClassic([
  Operation.setOptions({
    masterWeight: 1, lowThreshold: 2, medThreshold: 2, highThreshold: 2,
    signer: { ed25519PublicKey: guardianSigner2.publicKey(), weight: 1 },
  }),
  Operation.setOptions({
    signer: { ed25519PublicKey: guardianSigner3.publicKey(), weight: 1 },
  }),
], 'guardian set 2 of 3 thresholds and signers', guardianMaster);
evidence.guardianSetOptionsTx = setOptions.hash;
const horizonAccount = await (await fetch(`${HORIZON}/accounts/${guardianMaster.publicKey()}`)).json();
evidence.guardianThresholds = horizonAccount.thresholds;
evidence.guardianSignersOnChain = (horizonAccount.signers ?? [])
  .map(s => ({ key: s.key, weight: s.weight })).sort((a, b) => a.key.localeCompare(b.key));
check('guardian account is 2 of 3 on chain',
  horizonAccount.thresholds.low_threshold === 2
  && horizonAccount.thresholds.med_threshold === 2
  && horizonAccount.thresholds.high_threshold === 2
  && evidence.guardianSignersOnChain.length === 3
  && evidence.guardianSignersOnChain.every(s => s.weight === 1),
  JSON.stringify(horizonAccount.thresholds));

// 2. Fresh pool naming the multisig guardian.
const wasm = (await import('node:fs')).readFileSync(ensureWasm());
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
  new Address(guardianMaster.publicKey()).toScVal(),
  nativeToScVal(WATCHER_DELAY, { type: 'u32' }),
)], 'init pool (multisig guardian)', operator, [guardianSigner2, guardianSigner3]);
evidence.initTx = init.hash;
check('fresh pool deployed with multisig guardian', true, poolId);

// 3. Wrong amount and exact deposits from the payer.
// Customer 7 pays one stroop short, customer 8 one stroop over,
// customer 9 exact. All three are real credits in the subledger;
// only the exact one pays its invoice.
const sac = new Contract(NATIVE_SAC);
const plan = [
  { customerId: 7, amount: INVOICE - 1n, label: 'short' },
  { customerId: 8, amount: INVOICE + 1n, label: 'over' },
  { customerId: 9, amount: INVOICE, label: 'exact' },
];
const events = [];
let receipts = [];
evidence.deposits = [];
for (const step of plan) {
  const dep = await submit([sac.call(
    'transfer',
    new Address(payer.publicKey()).toScVal(),
    new Address(wAddress(poolId, step.customerId)).toScVal(),
    nativeToScVal(step.amount, { type: 'i128' }),
  )], `deposit customer ${step.customerId} ${step.label}`, payer);
  const depEvents = transferEvents(dep.got, dep.hash);
  events.push(...depEvents);
  const expectation = {
    poolContractId: poolId, customerId: step.customerId,
    amount: INVOICE, asset: 'native', issuedAtLedger: dep.got.ledger,
  };
  const inspected = inspectPayment(
    { txHash: dep.hash, ledger: dep.got.ledger, events: depEvents }, expectation,
  );
  const till = matchInvoice(
    { ...expectation, expiresAtLedger: dep.got.ledger + 100 },
    depEvents.map(e => ({ ...e, ledger: dep.got.ledger })), new Set(),
  );
  receipts = appendReceipt(receipts, {
    txHash: dep.hash, verdict: inspected.verdict, customerId: step.customerId,
    amount: step.amount, asset: 'native', disposition: inspected.disposition,
    action: inspected.action, deltaStroops: inspected.quarantine?.deltaStroops ?? null,
  });
  evidence.deposits.push({
    customerId: step.customerId, label: step.label,
    invoiceStroops: INVOICE.toString(), amountStroops: step.amount.toString(),
    txHash: dep.hash, ledger: dep.got.ledger,
    verdict: inspected.verdict, paid: inspected.paid,
    disposition: inspected.disposition, action: inspected.action,
    quarantine: inspected.quarantine,
    tillPaid: till.paid, tillDisposition: till.disposition,
  });
  console.log(`  customer ${step.customerId} ${step.label}: ${inspected.verdict} ${inspected.disposition}`);
}
const short = evidence.deposits[0];
const over = evidence.deposits[1];
const exact = evidence.deposits[2];
check('one stroop short quarantined, till NOT PAID',
  short.verdict === 'PARTIAL_PAYMENT' && short.paid === false
  && short.disposition === 'QUARANTINED' && short.tillPaid === false
  && short.quarantine.shortfallStroops === '1');
check('one stroop over quarantined, till NOT PAID',
  over.verdict === 'OVERPAYMENT' && over.paid === false
  && over.disposition === 'QUARANTINED' && over.tillPaid === false
  && over.quarantine.excessStroops === '1');
check('exact deposit pays', exact.verdict === 'PAID' && exact.paid === true && exact.tillPaid === true);

const knownIds = new Set(plan.map(s => String(s.customerId)));
const { credits, report } = recomputeSubledger(events, { poolContractId: poolId, knownIds, asset: 'native' });
const tree = merkleSumTree(credits);
evidence.credits = Object.fromEntries([...credits.entries()].map(([k, v]) => [k, v.toString()]));
evidence.creditedReport = report;
evidence.totalLiabilities = tree.totalLiabilities.toString();
evidence.rootHash = tree.rootHash;
check('quarantined credits stay in the recomputable subledger',
  report.credited === 3 && tree.totalLiabilities === INVOICE * 3n,
  `${report.credited} deposits, liabilities ${tree.totalLiabilities}`);

// 4. False root, then the veto threshold proof.
const falseSnapshotLedger = (await server.getLatestLedger()).sequence;
const falseAnchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from('bb'.repeat(32), 'hex')),
  nativeToScVal(tree.totalLiabilities * 10n, { type: 'i128' }),
  nativeToScVal(plan.length, { type: 'u32' }),
  nativeToScVal(falseSnapshotLedger, { type: 'u32' }),
)], 'propose FALSE root (10x liabilities)');
evidence.falseRootProposeTx = falseAnchor.hash;
evidence.falseSnapshotLedger = falseSnapshotLedger;
evidence.vetoAttempts = [];
for (const [label, signers] of [
  ['operator alone', [operator]],
  ['one guardian signer alone', [guardianSigner2]],
  ['two guardian signers', [guardianSigner2, guardianSigner3]],
]) {
  const attempt = await vetoAttempt(pool, signers, `veto attempt: ${label}`);
  const pending = await view(pool.call('pending_root'));
  evidence.vetoAttempts.push({
    label, authSigners: signers.map(s => s.publicKey()),
    txHash: attempt.hash, status: attempt.got.status,
    pendingRootAfter: pending !== null,
  });
  console.log(`  veto ${label}: ${attempt.got.status}, pending after: ${pending !== null}`);
}
check('operator alone cannot veto',
  evidence.vetoAttempts[0].status !== 'SUCCESS' && evidence.vetoAttempts[0].pendingRootAfter === true);
check('one guardian signer alone cannot veto',
  evidence.vetoAttempts[1].status !== 'SUCCESS' && evidence.vetoAttempts[1].pendingRootAfter === true);
check('two guardian signers veto the false root',
  evidence.vetoAttempts[2].status === 'SUCCESS' && evidence.vetoAttempts[2].pendingRootAfter === false);

// 5. True root, watcher delay, activation from the guardian account.
const snapshotLedger = (await server.getLatestLedger()).sequence;
const anchor = await submit([pool.call(
  'anchor_root',
  xdr.ScVal.scvBytes(Buffer.from(tree.rootHash, 'hex')),
  nativeToScVal(tree.totalLiabilities, { type: 'i128' }),
  nativeToScVal(plan.length, { type: 'u32' }),
  nativeToScVal(snapshotLedger, { type: 'u32' }),
)], 'propose true root');
evidence.trueRootProposeTx = anchor.hash;
evidence.snapshotLedger = snapshotLedger;
const activatesAt = Number(scValToNative(anchor.got.returnValue));
evidence.activatesAtLedger = activatesAt;
check('true root pending with watcher delay', activatesAt === anchor.got.ledger + WATCHER_DELAY,
  `proposed ledger ${anchor.got.ledger}, activates at ${activatesAt}`);
for (let i = 0; i < 90; i++) {
  const latest = await server.getLatestLedger();
  if (latest.sequence >= activatesAt) break;
  await new Promise(r => setTimeout(r, 2000));
}
// Activation submitted from the guardian account itself: the envelope
// must meet the account threshold, so one signature is refused by the
// network and two signatures activate. Activation after the delay is
// permissionless by design; this proves the guardian threshold.
evidence.activationAttempts = [];
for (const [label, signers] of [
  ['one guardian signer alone', [guardianSigner2]],
  ['two guardian signers', [guardianSigner2, guardianSigner3]],
]) {
  let tx = await buildTx([pool.call('activate_root')], guardianMaster);
  tx = await server.prepareTransaction(tx);
  const attempt = await submitPrepared(tx, `activate attempt: ${label}`, signers);
  evidence.activationAttempts.push({
    label, envelopeSigners: signers.map(s => s.publicKey()),
    txHash: attempt.hash, status: attempt.got.status,
  });
}
check('one guardian signer alone cannot submit activation',
  evidence.activationAttempts[0].status !== 'SUCCESS');
check('two guardian signers activate the true root',
  evidence.activationAttempts[1].status === 'SUCCESS');
const active = await view(pool.call('root'));
check('active root matches recomputed root',
  Buffer.from(active[0]).toString('hex') === tree.rootHash
  && active[1] === tree.totalLiabilities && active[3] === 1);
let proofsOk = 0;
for (const id of knownIds) {
  if (verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities)) proofsOk++;
}
evidence.inclusionProofsVerified = proofsOk;
check('inclusion proofs verify', proofsOk === plan.length, `${proofsOk}/${plan.length}`);

// 6. Refund path: the quarantined short payment goes back to the
// payer through the pool refund call, capped to surplus only, which
// fits the quarantined short payment. Refund needs operator and
// guardian authorisation: the operator is the tx source and the
// guardian auth entry carries two guardian signatures, as at init.
// The refund transaction must be recognised as REFUNDED and must not
// pay any invoice at the till.
const refundAmount = INVOICE - 1n;
const refund = await submit([pool.call(
  'refund',
  new Address(payer.publicKey()).toScVal(),
  nativeToScVal(refundAmount, { type: 'i128' }),
)], 'refund quarantined short payment to payer', operator,
[guardianSigner2, guardianSigner3]);
const refundEvents = transferEvents(refund.got, refund.hash);
const refundInspected = inspectPayment(
  { txHash: refund.hash, ledger: refund.got.ledger, events: refundEvents },
  { poolContractId: poolId, customerId: 7, amount: refundAmount, asset: 'native', issuedAtLedger: refund.got.ledger },
);
const refundTill = matchInvoice(
  { poolContractId: poolId, customerId: 7, amount: refundAmount, asset: 'native', issuedAtLedger: refund.got.ledger },
  refundEvents, new Set(),
);
receipts = appendReceipt(receipts, {
  txHash: refund.hash, verdict: refundInspected.verdict, customerId: 7,
  amount: refundAmount, asset: 'native', disposition: refundInspected.disposition,
  action: refundInspected.action,
});
evidence.refund = {
  method: 'refund', amountStroops: refundAmount.toString(), to: payer.publicKey(),
  txHash: refund.hash, ledger: refund.got.ledger,
  verdict: refundInspected.verdict, paid: refundInspected.paid,
  disposition: refundInspected.disposition, action: refundInspected.action,
  tillPaid: refundTill.paid, tillDisposition: refundTill.disposition,
  events: refundEvents.map(e => ({
    from: e.from, to: e.to, asset: e.asset,
    amount: e.amount.toString(), muxedId: e.muxedId?.toString() ?? null,
  })),
};
check('refund recognised as REFUNDED, never payment',
  refundInspected.verdict === 'REFUNDED' && refundInspected.paid === false
  && refundInspected.disposition === 'REFUNDED');
check('refund does not pay at the till', refundTill.paid === false);
const chain = verifyReceiptLog(receipts);
evidence.receipts = receipts;
evidence.receiptChainOk = chain.ok;
evidence.receiptHeadHash = chain.headHash;
check('receipt chain verifies with quarantine and refund entries',
  chain.ok === true && receipts.length === 4
  && receipts[0].disposition === 'QUARANTINED'
  && receipts[3].disposition === 'REFUNDED');

evidence.result = failures === 0 ? 'PASS' : 'FAIL';
const evidencePath = datedEvidencePath('security');
writeFileSync(evidencePath, JSON.stringify(evidence, null, 2));
console.log('evidence written to', evidencePath);
console.log(failures === 0 ? 'SECURITY PASS' : `SECURITY FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
