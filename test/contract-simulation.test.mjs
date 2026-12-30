// Contract simulation attack tests, added 30 December 2026.
//
// These run the JavaScript simulation in src/contract-sim.mjs, which
// mirrors contracts/onetill-pool/src/lib.rs rule for rule. They are
// NOT Soroban execution and do not replace the 18 Rust contract
// tests; they add attack sequences the Rust suite does not enumerate,
// in a suite that runs without a Rust toolchain. Counted as
// JavaScript tests, labelled simulation wherever totals are stated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PoolSim, WITHDRAW_WINDOW_LEDGERS } from '../src/contract-sim.mjs';

const OP = 'OPERATOR', GU = 'GUARDIAN', TOK = 'TOKEN', ROOT = 'ab'.repeat(32);
function fresh({ pooled = 1_000_000n, delay = 12 } = {}) {
  const p = new PoolSim({ ledger: 1000 });
  p.init({ caller: OP, guardianCaller: GU, operator: OP, token: TOK, guardian: GU, watcherDelay: delay });
  if (pooled > 0n) p.deposit(TOK, pooled);
  return p;
}
function active(p, liabilities = 1_000_000n) {
  p.anchorRoot({ caller: OP, root: ROOT, liabilities, customers: 10, snapshotLedger: p.ledger });
  p.advance(p.watcherDelay);
  p.activateRoot();
  return p;
}
const throws = (fn, msg) => assert.throws(fn, new RegExp(msg));

// ---- init attacks ----
test('sim init: second init refused', () => {
  const p = fresh();
  throws(() => p.init({ caller: OP, guardianCaller: GU, operator: OP, token: TOK, guardian: GU, watcherDelay: 12 }), 'already initialised');
});
test('sim init: guardian equal to operator refused', () => {
  const p = new PoolSim();
  throws(() => p.init({ caller: OP, guardianCaller: OP, operator: OP, token: TOK, guardian: OP, watcherDelay: 12 }), 'guardian must differ');
});
test('sim init: token equal to pool or operator refused', () => {
  for (const token of ['POOL', OP, GU]) {
    const p = new PoolSim();
    throws(() => p.init({ caller: OP, guardianCaller: GU, operator: OP, token, guardian: GU, watcherDelay: 12 }), 'separate contract');
  }
});
test('sim init: watcher delay below minimum refused', () => {
  const p = new PoolSim();
  throws(() => p.init({ caller: OP, guardianCaller: GU, operator: OP, token: TOK, guardian: GU, watcherDelay: 11 }), 'below minimum');
});
test('sim init: watcher delay above maximum refused', () => {
  const p = new PoolSim();
  throws(() => p.init({ caller: OP, guardianCaller: GU, operator: OP, token: TOK, guardian: GU, watcherDelay: 172801 }), 'above maximum');
});
test('sim init: missing guardian consent refused, front run cannot name a guardian', () => {
  const p = new PoolSim();
  throws(() => p.init({ caller: OP, guardianCaller: 'STRANGER', operator: OP, token: TOK, guardian: GU, watcherDelay: 12 }), 'guardian authorisation');
  assert.equal(p.initialised, false);
});
test('sim init: config getters expose operator guardian token delay for pre publish check', () => {
  assert.deepEqual(fresh().config(), { operator: OP, guardian: GU, token: TOK, watcherDelay: 12, paused: false });
});

// ---- root proposal attacks ----
test('sim anchor: negative liabilities refused', () => {
  throws(() => fresh().anchorRoot({ caller: OP, root: ROOT, liabilities: -1n, customers: 1, snapshotLedger: 1000 }), 'negative liabilities');
});
test('sim anchor: liabilities without customers refused', () => {
  throws(() => fresh().anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 0, snapshotLedger: 1000 }), 'without customers');
});
test('sim anchor: zero root refused', () => {
  throws(() => fresh().anchorRoot({ caller: OP, root: '00'.repeat(32), liabilities: 1n, customers: 1, snapshotLedger: 1000 }), 'must not be zero');
});
test('sim anchor: future snapshot refused', () => {
  throws(() => fresh().anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1001 }), 'in the future');
});
test('sim anchor: stale snapshot refused beyond one watcher delay', () => {
  const p = fresh(); p.advance(13);
  throws(() => p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 }), 'too stale');
});
test('sim anchor: snapshot not advancing past active root refused', () => {
  const p = active(fresh());
  throws(() => p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 }), 'does not advance');
});
test('sim anchor: replacement pending root must advance past pending snapshot', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  throws(() => p.anchorRoot({ caller: OP, root: 'cd'.repeat(32), liabilities: 1n, customers: 1, snapshotLedger: 1000 }), 'past pending');
});
test('sim anchor: insolvent root refused at proposal, not only activation', () => {
  throws(() => fresh({ pooled: 100n }).anchorRoot({ caller: OP, root: ROOT, liabilities: 101n, customers: 1, snapshotLedger: 1000 }), 'insolvent at proposal');
});
test('sim anchor: liabilities below cumulative withdrawals refused', () => {
  const p = active(fresh());
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
  p.advance(1);
  throws(() => p.anchorRoot({ caller: OP, root: ROOT, liabilities: 99_999n, customers: 1, snapshotLedger: p.ledger }), 'below cumulative withdrawals');
});
test('sim anchor: non operator cannot propose a root', () => {
  throws(() => fresh().anchorRoot({ caller: GU, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 }), 'operator authorisation');
});

// ---- activation and veto attacks ----
test('sim activate: early activation refused inside watcher delay', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  p.advance(11);
  throws(() => p.activateRoot(), 'delay not elapsed');
});
test('sim activate: expired pending root refused', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  p.advance(12 + 721);
  throws(() => p.activateRoot(), 'expired');
});
test('sim activate: root insolvent by activation time refused', () => {
  const p = fresh();
  active(p, 500_000n); // surplus 500,000 above net liabilities
  p.advance(1);
  p.anchorRoot({ caller: OP, root: 'cd'.repeat(32), liabilities: 1_000_000n, customers: 10, snapshotLedger: p.ledger });
  p.refund({ caller: OP, guardianCaller: GU, to: 'PAYER', amount: 500_000n }); // pooled falls to 500,000
  p.advance(12);
  throws(() => p.activateRoot(), 'insolvent against pooled');
});
test('sim veto: guardian veto kills pending root and activation then refuses', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  p.vetoRoot({ caller: GU });
  p.advance(12);
  throws(() => p.activateRoot(), 'no pending root');
});
test('sim veto: operator cannot veto, only guardian', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  throws(() => p.vetoRoot({ caller: OP }), 'guardian authorisation');
  assert.ok(p.pending);
});
test('sim veto: veto with no pending root refused', () => {
  throws(() => fresh().vetoRoot({ caller: GU }), 'no pending root');
});
test('sim pending root grants no withdrawal headroom before activation', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1_000_000n, customers: 10, snapshotLedger: 1000 });
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 1n }), 'no active root');
});
test('sim reproposing replaces pending root and restarts the delay', () => {
  const p = fresh();
  p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: 1000 });
  p.advance(11);
  p.anchorRoot({ caller: OP, root: 'cd'.repeat(32), liabilities: 2n, customers: 1, snapshotLedger: p.ledger });
  p.advance(11); // 22 ledgers after first proposal, 11 after replacement
  throws(() => p.activateRoot(), 'delay not elapsed');
  p.advance(1);
  assert.equal(p.activateRoot(), 1);
  assert.equal(p.active.liabilities, 2n);
});

// ---- withdrawal attacks ----
test('sim withdraw: non allowlisted destination refused', () => {
  const p = active(fresh());
  throws(() => p.withdraw({ caller: OP, to: 'ATTACKER', amount: 1n }), 'not allowlisted');
});
test('sim withdraw: per transaction cap is one tenth of liabilities', () => {
  const p = active(fresh());
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 100_001n }), 'per transaction cap');
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
});
test('sim withdraw: window cap is one quarter across split transactions', () => {
  const p = active(fresh());
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
  p.withdraw({ caller: OP, to: OP, amount: 50_000n }); // window total 250,000
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 1n }), 'window cap');
});
test('sim withdraw: cumulative cap holds across windows and root versions', () => {
  const p = active(fresh());
  for (let w = 0; w < 4; w++) {
    p.withdraw({ caller: OP, to: OP, amount: 100_000n });
    p.withdraw({ caller: OP, to: OP, amount: 100_000n });
    p.withdraw({ caller: OP, to: OP, amount: 50_000n });
    p.advance(WITHDRAW_WINDOW_LEDGERS);
  }
  assert.equal(p.totalWithdrawn, 1_000_000n);
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 1n }), 'exceeds anchored liabilities');
});
test('sim withdraw: zero and negative amounts refused', () => {
  const p = active(fresh());
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 0n }), 'must be positive');
  throws(() => p.withdraw({ caller: OP, to: OP, amount: -5n }), 'must be positive');
});
test('sim withdraw: guardian and stranger cannot withdraw, operator only', () => {
  const p = active(fresh());
  throws(() => p.withdraw({ caller: GU, to: OP, amount: 1n }), 'operator authorisation');
  throws(() => p.withdraw({ caller: 'STRANGER', to: OP, amount: 1n }), 'operator authorisation');
});
test('sim withdraw: guardian deallowlisting cuts a destination immediately', () => {
  const p = active(fresh());
  p.addAllowlist({ caller: GU, to: 'DEST' });
  p.withdraw({ caller: OP, to: 'DEST', amount: 1n });
  p.removeAllowlist({ caller: GU, to: 'DEST' });
  throws(() => p.withdraw({ caller: OP, to: 'DEST', amount: 1n }), 'not allowlisted');
  throws(() => p.addAllowlist({ caller: OP, to: 'DEST' }), 'guardian authorisation');
});
test('sim withdraw: window resets only after the full window ledgers', () => {
  const p = active(fresh());
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
  p.withdraw({ caller: OP, to: OP, amount: 100_000n });
  p.withdraw({ caller: OP, to: OP, amount: 50_000n });
  // Window started at init ledger 1000; activation advanced 12.
  p.advance(WITHDRAW_WINDOW_LEDGERS - 13);
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 1n }), 'window cap');
  p.advance(1);
  p.withdraw({ caller: OP, to: OP, amount: 1n });
});

// ---- pause and rotation attacks ----
test('sim pause: freezes withdrawals anchor and activation, veto still works', () => {
  const p = active(fresh());
  p.advance(1);
  p.anchorRoot({ caller: OP, root: 'cd'.repeat(32), liabilities: 1_000_000n, customers: 10, snapshotLedger: p.ledger });
  p.pause({ caller: GU });
  throws(() => p.withdraw({ caller: OP, to: OP, amount: 1n }), 'pool paused');
  p.advance(12);
  throws(() => p.activateRoot(), 'pool paused');
  p.vetoRoot({ caller: GU }); // veto is never frozen
  assert.equal(p.pending, null);
  throws(() => p.anchorRoot({ caller: OP, root: ROOT, liabilities: 1n, customers: 1, snapshotLedger: p.ledger }), 'pool paused');
});
test('sim pause: stranger cannot pause and operator cannot unpause', () => {
  const p = fresh();
  throws(() => p.pause({ caller: 'STRANGER' }), 'only operator or guardian');
  p.pause({ caller: OP });
  throws(() => p.unpause({ caller: OP }), 'guardian authorisation');
  p.unpause({ caller: GU });
  assert.equal(p.paused, false);
});
test('sim rotation: operator accept early refused and guardian cancel kills it', () => {
  const p = fresh();
  p.proposeOperator({ caller: GU, newOperator: 'NEWOP' });
  throws(() => p.acceptOperator({ caller: 'NEWOP' }), 'delay not elapsed');
  p.cancelOperatorRotation({ caller: GU });
  p.advance(12);
  throws(() => p.acceptOperator({ caller: 'NEWOP' }), 'no pending operator');
  assert.equal(p.operator, OP);
});
test('sim rotation: rogue guardian replacement is cancellable by old guardian', () => {
  const p = fresh();
  p.proposeGuardian({ caller: OP, newGuardian: 'ROGUE' });
  p.cancelGuardianRotation({ caller: GU });
  p.advance(12);
  throws(() => p.acceptGuardian({ caller: 'ROGUE' }), 'no pending guardian');
  p.proposeGuardian({ caller: OP, newGuardian: 'NEWGU' });
  p.advance(12);
  p.acceptGuardian({ caller: 'NEWGU' });
  assert.equal(p.guardian, 'NEWGU');
});
test('sim rotation: rotated out operator loses allowlist and withdrawal rights', () => {
  const p = active(fresh());
  p.proposeOperator({ caller: GU, newOperator: 'NEWOP' });
  p.advance(12);
  p.acceptOperator({ caller: 'NEWOP' });
  assert.equal(p.allowlist.has(OP), false);
  throws(() => p.withdraw({ caller: OP, to: 'NEWOP', amount: 1n }), 'operator authorisation');
  throws(() => p.withdraw({ caller: 'NEWOP', to: OP, amount: 1n }), 'not allowlisted');
  p.withdraw({ caller: 'NEWOP', to: 'NEWOP', amount: 1n });
});

// ---- surplus, refund and sweep attacks ----
test('sim surplus: no surplus before first root, pre root deposits are not recoverable', () => {
  const p = fresh();
  assert.equal(p.surplus(), 0n);
  throws(() => p.refund({ caller: OP, guardianCaller: GU, to: 'PAYER', amount: 1n }), 'exceeds surplus');
  throws(() => p.recoverSurplus({ caller: OP, guardianCaller: GU, to: OP, amount: 1n }), 'exceeds surplus');
});
test('sim refund: above surplus refused, exact surplus settles', () => {
  const p = fresh();
  active(p, 999_445n); // surplus 555
  throws(() => p.refund({ caller: OP, guardianCaller: GU, to: 'PAYER', amount: 556n }), 'exceeds surplus');
  p.refund({ caller: OP, guardianCaller: GU, to: 'PAYER', amount: 555n });
  assert.equal(p.pooled(), 999_445n);
});
test('sim refund: needs operator plus guardian, either alone refused', () => {
  const p = fresh();
  active(p, 999_445n);
  throws(() => p.refund({ caller: OP, guardianCaller: OP, to: 'PAYER', amount: 1n }), 'guardian authorisation');
  throws(() => p.refund({ caller: GU, guardianCaller: GU, to: 'PAYER', amount: 1n }), 'operator authorisation');
});
test('sim recover surplus: non allowlisted destination refused even within surplus', () => {
  const p = fresh();
  active(p, 999_445n);
  throws(() => p.recoverSurplus({ caller: OP, guardianCaller: GU, to: 'ATTACKER', amount: 1n }), 'not allowlisted');
});
test('sim sweep: pool token can never be swept as an other token', () => {
  const p = active(fresh());
  throws(() => p.sweepToken({ caller: OP, guardianCaller: GU, token: TOK, to: OP, amount: 1n }), 'cannot be swept');
});
test('sim sweep: other token sweeps only with both authorisations to allowlist', () => {
  const p = active(fresh());
  p.deposit('OTHER', 500n);
  throws(() => p.sweepToken({ caller: OP, guardianCaller: OP, token: 'OTHER', to: OP, amount: 1n }), 'guardian authorisation');
  throws(() => p.sweepToken({ caller: OP, guardianCaller: GU, token: 'OTHER', to: 'ATTACKER', amount: 1n }), 'not allowlisted');
  p.sweepToken({ caller: OP, guardianCaller: GU, token: 'OTHER', to: OP, amount: 500n });
  assert.equal(p.pooled('OTHER'), 0n);
  assert.equal(p.pooled(TOK), 1_000_000n);
});

// ---- USDT demand path evidence, labelled exactly ----
test('usdt epoch evidence: test issued not Tether, proofs 12 of 12, PASS', () => {
  const e = JSON.parse(readFileSync('evidence/usdt-epoch-2026-12-29.json', 'utf8'));
  assert.match(e.note, /not Tether/);
  assert.equal(e.result, 'PASS');
  assert.equal(e.inclusionProofsVerified, 12);
  assert.equal(e.customers, 12);
});
test('usdt epoch evidence: wrong asset refused and solvency arithmetic exact', () => {
  const e = JSON.parse(readFileSync('evidence/usdt-epoch-2026-12-29.json', 'utf8'));
  assert.equal(e.creditedReport.wrongAsset, 1);
  assert.equal(e.creditedReport.credited, 18);
  assert.equal(e.replayDuplicatesRefused, 18);
  assert.equal(BigInt(e.pooledBalance), BigInt(e.totalLiabilities));
  assert.equal(BigInt(e.pooledBalanceAfterWithdrawal),
    BigInt(e.pooledBalance) - BigInt(e.withdrawalAmount));
  assert.equal(e.solvent, true);
});
