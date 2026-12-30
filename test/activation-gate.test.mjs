// Activation gate and withdrawal timelock tests, 30 December 2026.
// The unwatched solvent false root is refused at the operator and
// watcher script layer: no quorum attestation, no activation. Silence
// is a refusal. The contract layer limit is asserted too, so the gate
// can never be described as on chain attestation enforcement.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StrKey } from '@stellar/stellar-sdk';
import { merkleSumTree } from '../src/onetill.mjs';
import {
  authorizeRootActivation, authorizeWithdrawal, evaluateWatcherInput,
  generateWatcherKeys, signAttestation,
} from '../src/watcher.mjs';

const POOL = StrKey.encodeContract(Buffer.alloc(32, 7));
const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 9));

function deposit(id, amount, ledger, n) {
  return {
    txHash: `tx${n}`, eventIndex: 0, contractId: TOKEN,
    from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    to: POOL, asset: 'native', amount: String(amount),
    muxedId: String(id), ledger,
  };
}
function decision() {
  const tree = merkleSumTree(new Map([['7', 550n], ['8', 250n]]));
  return evaluateWatcherInput({
    network: 'testnet', poolContractId: POOL, tokenContractId: TOKEN,
    asset: 'native', knownIds: ['7', '8'],
    events: [deposit(7, 500, 90, 1), deposit(8, 250, 91, 2), deposit(7, 50, 92, 3)],
    proposed: {
      rootHash: tree.rootHash, totalLiabilitiesStroops: '800',
      customerCount: 2, snapshotLedger: 100,
      proposedAtLedger: 101, activatesAtLedger: 113,
    },
    observedAtLedger: 105, previousSnapshotLedger: 80, poolCreatedLedger: 50,
    watcherDelayLedgers: 12,
    source: {
      kind: 'authenticated_input', authenticated: true, complete: true,
      coverage: { fromLedger: 50, toLedger: 105 }, fetchedAtLedger: 105,
    },
  });
}
function setup() {
  const d = decision();
  assert.equal(d.decision, 'NO_VETO');
  const w1 = generateWatcherKeys();
  const w2 = generateWatcherKeys();
  const operator = generateWatcherKeys();
  const quorum = {
    threshold: 2,
    authorizedWatcherIds: [w1.watcherId, w2.watcherId],
    operatorWatcherId: operator.watcherId,
  };
  const attestations = [
    signAttestation(d, w1.privateKeyPem),
    signAttestation(d, w2.privateKeyPem),
  ];
  return { d, w1, w2, operator, quorum, attestations };
}

test('activation refused with no watcher attestation at all', () => {
  const { d, quorum } = setup();
  const gate = authorizeRootActivation({
    attestations: [], quorum, decision: d, currentLedger: 113,
  });
  assert.equal(gate.ok, false);
  assert.equal(gate.decision, 'REFUSE_ACTIVATION');
  assert.ok(gate.reasons.includes('no_watcher_attestations'));
});

test('activation refused below quorum, one watcher is not enough', () => {
  const { d, quorum, attestations } = setup();
  const gate = authorizeRootActivation({
    attestations: [attestations[0]], quorum, decision: d, currentLedger: 113,
  });
  assert.equal(gate.ok, false);
  assert.ok(gate.reasons.includes('watcher_quorum_not_met'));
});

test('activation succeeds with quorum after the watcher delay', () => {
  const { d, quorum, attestations } = setup();
  const gate = authorizeRootActivation({
    attestations, quorum, decision: d, currentLedger: 113,
    expiresAtLedger: 200,
  });
  assert.equal(gate.ok, true);
  assert.equal(gate.decision, 'ACTIVATE');
  assert.equal(gate.action, 'SUBMIT_ACTIVATE_ROOT');
  assert.deepEqual(gate.reasons, []);
});

test('activation refused before delay and after expiry even with quorum', () => {
  const { d, quorum, attestations } = setup();
  const early = authorizeRootActivation({
    attestations, quorum, decision: d, currentLedger: 112,
  });
  assert.equal(early.ok, false);
  assert.ok(early.reasons.includes('watcher_delay_not_elapsed'));
  const late = authorizeRootActivation({
    attestations, quorum, decision: d, currentLedger: 201,
    expiresAtLedger: 200,
  });
  assert.equal(late.ok, false);
  assert.ok(late.reasons.includes('proposal_expired'));
});

test('operator alone cannot bypass: operator key vote never counts', () => {
  const { d, quorum, attestations, operator } = setup();
  const operatorVote = signAttestation(d, operator.privateKeyPem);
  const onlyOperator = authorizeRootActivation({
    attestations: [operatorVote, operatorVote], quorum, decision: d,
    currentLedger: 113,
  });
  assert.equal(onlyOperator.ok, false);
  const oneWatcherPlusOperator = authorizeRootActivation({
    attestations: [attestations[0], operatorVote], quorum, decision: d,
    currentLedger: 113,
  });
  assert.equal(oneWatcherPlusOperator.ok, false);
});

test('one valid veto vote holds activation against an allow quorum', () => {
  const { d, quorum, attestations, w1 } = setup();
  const vetoDecision = { ...d, decision: 'VETO', veto: true, reasons: ['root_mismatch'] };
  const veto = signAttestation(vetoDecision, w1.privateKeyPem);
  const gate = authorizeRootActivation({
    attestations: [...attestations, veto], quorum, decision: d,
    currentLedger: 113,
  });
  assert.equal(gate.ok, false);
});

test('gate labels its layer honestly, contract does not verify attestations', () => {
  const { d, quorum, attestations } = setup();
  const gate = authorizeRootActivation({
    attestations, quorum, decision: d, currentLedger: 113,
  });
  assert.equal(gate.layer, 'operator_watcher_script_gate');
  assert.equal(gate.contractEnforcesAttestations, false);
});

test('withdrawal at or below instant cap proceeds when allowlisted', () => {
  const w = authorizeWithdrawal({
    amountStroops: '1000', instantCapStroops: '1000', currentLedger: 50,
    destinationAllowlisted: true,
  });
  assert.equal(w.ok, true);
  assert.equal(w.aboveInstantCap, false);
});

test('withdrawal above cap refused until timelock elapses', () => {
  const early = authorizeWithdrawal({
    amountStroops: '5000', instantCapStroops: '1000',
    announcedAtLedger: 50, timelockLedgers: 100, currentLedger: 149,
    destinationAllowlisted: true,
  });
  assert.equal(early.ok, false);
  assert.ok(early.reasons.includes('timelock_not_elapsed'));
  assert.equal(early.releaseAtLedger, 150);
  const released = authorizeWithdrawal({
    amountStroops: '5000', instantCapStroops: '1000',
    announcedAtLedger: 50, timelockLedgers: 100, currentLedger: 150,
    destinationAllowlisted: true,
  });
  assert.equal(released.ok, true);
});

test('guardian cancel inside the window refuses the withdrawal', () => {
  const w = authorizeWithdrawal({
    amountStroops: '5000', instantCapStroops: '1000',
    announcedAtLedger: 50, timelockLedgers: 100, currentLedger: 500,
    destinationAllowlisted: true, guardianCancelled: true,
  });
  assert.equal(w.ok, false);
  assert.ok(w.reasons.includes('guardian_cancelled_in_window'));
});

test('unannounced or non allowlisted withdrawal refused', () => {
  const unannounced = authorizeWithdrawal({
    amountStroops: '5000', instantCapStroops: '1000', currentLedger: 500,
    destinationAllowlisted: true,
  });
  assert.equal(unannounced.ok, false);
  assert.ok(unannounced.reasons.includes('withdrawal_not_announced'));
  const notAllowlisted = authorizeWithdrawal({
    amountStroops: '10', instantCapStroops: '1000', currentLedger: 500,
    destinationAllowlisted: false,
  });
  assert.equal(notAllowlisted.ok, false);
  assert.ok(notAllowlisted.reasons.includes('destination_not_allowlisted'));
});
