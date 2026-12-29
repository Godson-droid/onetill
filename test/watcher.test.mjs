// Watcher closure tests, 29 December 2026. The watcher recomputes from
// authenticated input, compares root, liabilities, count and snapshot,
// signs its decision, and only a quorum of distinct authorised keys
// with zero veto votes may allow a root. Guardian policy mechanics and
// identity claims are tested separately: John Samuel is the one
// identified signer, every other holder stays unidentified without
// supplied evidence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StrKey } from '@stellar/stellar-sdk';
import { merkleSumTree } from '../src/onetill.mjs';
import {
  JOHN_SAMUEL_GUARDIAN_SIGNER, attestationPayload, canonicalJson,
  createRpcWatcherSource, evaluateWatcherInput, evaluateWatcherQuorum,
  generateWatcherKeys, runWatcherOnce, signAttestation, verifyAttestation,
  verifyGuardianPolicy, watcherIdFromPublicKey,
} from '../src/watcher.mjs';

const POOL = StrKey.encodeContract(Buffer.alloc(32, 7));
const TOKEN = StrKey.encodeContract(Buffer.alloc(32, 9));
const OPERATOR = 'GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3';
const GUARDIAN = 'GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH';
const THIRD_SIGNER = 'GD6NUUN2DJ4YRCE42YJ4UZZPL7UZKCHJNLPNI7TPEB23ZXFF2O5ZGWSP';

function deposit(id, amount, ledger, n) {
  return {
    txHash: `tx${n}`, eventIndex: 0, contractId: TOKEN,
    from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    to: POOL, asset: 'native', amount: String(amount), muxedId: String(id), ledger,
  };
}
function baseInput(overrides = {}) {
  const events = [deposit(7, 500, 90, 1), deposit(8, 250, 91, 2), deposit(7, 50, 92, 3)];
  const tree = merkleSumTree(new Map([['7', 550n], ['8', 250n]]));
  return {
    network: 'testnet', poolContractId: POOL, tokenContractId: TOKEN,
    asset: 'native', knownIds: ['7', '8'], events,
    proposed: {
      rootHash: tree.rootHash, totalLiabilitiesStroops: '800',
      customerCount: 2, snapshotLedger: 100,
      proposedAtLedger: 101, activatesAtLedger: 113,
    },
    observedAtLedger: 105,
    previousSnapshotLedger: 80,
    poolCreatedLedger: 50,
    watcherDelayLedgers: 12,
    source: {
      kind: 'authenticated_input', authenticated: true, complete: true,
      coverage: { fromLedger: 50, toLedger: 105 }, fetchedAtLedger: 105,
    },
    ...overrides,
  };
}
function guardianPolicy(overrides = {}) {
  return {
    operator: OPERATOR, guardianAccount: GUARDIAN,
    thresholds: { low: 2, medium: 2, high: 2 },
    signers: [
      { key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 1 },
      { key: GUARDIAN, weight: 1 },
      { key: THIRD_SIGNER, weight: 1 },
    ],
    ...overrides,
  };
}

test('watcher recomputes subledger and root and allows an exact fresh match', () => {
  const d = evaluateWatcherInput(baseInput());
  assert.equal(d.decision, 'NO_VETO');
  assert.equal(d.veto, false);
  assert.deepEqual(d.reasons, []);
  assert.equal(d.recomputed.totalLiabilitiesStroops, '800');
  assert.equal(d.recomputed.customerCount, 2);
  assert.deepEqual(d.recomputed.credits, [
    { customerId: '7', balanceStroops: '550' },
    { customerId: '8', balanceStroops: '250' },
  ]);
  assert.equal(d.independence.distinctPeopleClaimed, false);
});

test('watcher excludes post snapshot events and debits from the recomputation', () => {
  const input = baseInput();
  input.events = [...input.events, deposit(7, 999, 104, 9)];
  input.debits = [{ customerId: '7', amount: '999', ledger: 104, txHash: 'late', eventIndex: 0 }];
  const d = evaluateWatcherInput(input);
  assert.equal(d.decision, 'NO_VETO');
  assert.equal(d.recomputed.watcherReport.postSnapshotEvents, 1);
  assert.equal(d.recomputed.watcherReport.postSnapshotDebits, 1);
});

test('watcher accepts raw transfer contract events and ignores non transfers', () => {
  const input = baseInput();
  input.events = [
    { topics: ['transfer', 'GABC', POOL, 'native'], data: { amount: 550n, to_muxed_id: 7n }, txHash: 'r1', eventIndex: 0, contractId: TOKEN, ledger: 90 },
    { topics: ['transfer', 'GABC', POOL, 'native'], data: { amount: 250n, to_muxed_id: 8n }, txHash: 'r2', eventIndex: 0, contractId: TOKEN, ledger: 91 },
    { topics: ['approve', 'GABC', POOL, 'native'], data: 1n, txHash: 'r3', eventIndex: 0, contractId: TOKEN, ledger: 92 },
  ];
  const d = evaluateWatcherInput(input);
  assert.equal(d.decision, 'NO_VETO');
  assert.equal(d.recomputed.watcherReport.nonTransferEvents, 1);
});

test('watcher nets debits and pool outflows before comparing liabilities', () => {
  const input = baseInput();
  input.events = [...input.events, {
    txHash: 'out1', eventIndex: 0, contractId: TOKEN, from: POOL,
    to: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF',
    asset: 'native', amount: '50', muxedId: '7', ledger: 95,
  }];
  const tree = merkleSumTree(new Map([['7', 500n], ['8', 250n]]));
  input.proposed = { ...input.proposed, rootHash: tree.rootHash, totalLiabilitiesStroops: '750' };
  const d = evaluateWatcherInput(input);
  assert.equal(d.decision, 'NO_VETO');
  assert.equal(d.recomputed.report.poolOutflow, 1);
});

test('watcher vetoes root, liabilities and customer count mismatches separately', () => {
  const badRoot = baseInput();
  badRoot.proposed = { ...badRoot.proposed, rootHash: '00'.repeat(32) };
  assert.ok(evaluateWatcherInput(badRoot).reasons.includes('root_mismatch'));
  const badLiab = baseInput();
  badLiab.proposed = { ...badLiab.proposed, totalLiabilitiesStroops: '8000' };
  const d2 = evaluateWatcherInput(badLiab);
  assert.equal(d2.decision, 'VETO');
  assert.ok(d2.reasons.includes('liabilities_mismatch'));
  const badCount = baseInput();
  badCount.proposed = { ...badCount.proposed, customerCount: 100 };
  assert.ok(evaluateWatcherInput(badCount).reasons.includes('customer_count_mismatch'));
});

test('watcher fails closed on stale, future and non advancing snapshots', () => {
  const stale = baseInput({ observedAtLedger: 500 });
  stale.source = { ...stale.source, coverage: { fromLedger: 50, toLedger: 500 }, fetchedAtLedger: 500 };
  stale.proposed = { ...stale.proposed, proposedAtLedger: 101, activatesAtLedger: 1000 };
  delete stale.watcherDelayLedgers;
  assert.ok(evaluateWatcherInput(stale).reasons.includes('stale_snapshot'));
  const future = baseInput({ observedAtLedger: 99 });
  assert.ok(evaluateWatcherInput(future).reasons.includes('snapshot_in_future'));
  const replay = baseInput({ previousSnapshotLedger: 100 });
  assert.ok(evaluateWatcherInput(replay).reasons.includes('snapshot_not_advancing'));
  const closed = baseInput({ observedAtLedger: 113 });
  closed.source = { ...closed.source, coverage: { fromLedger: 50, toLedger: 113 }, fetchedAtLedger: 113 };
  assert.ok(evaluateWatcherInput(closed).reasons.includes('veto_window_closed'));
});

test('watcher fails closed on unauthenticated, incomplete or short coverage', () => {
  const unauth = baseInput();
  unauth.source = { ...unauth.source, authenticated: false };
  assert.ok(evaluateWatcherInput(unauth).reasons.includes('unauthenticated_source'));
  const incomplete = baseInput();
  incomplete.source = { ...incomplete.source, complete: false };
  assert.ok(evaluateWatcherInput(incomplete).reasons.includes('incomplete_source'));
  const short = baseInput();
  short.source = { ...short.source, coverage: { fromLedger: 50, toLedger: 99 } };
  assert.ok(evaluateWatcherInput(short).reasons.includes('coverage_ends_before_snapshot'));
  const lateStart = baseInput();
  lateStart.source = { ...lateStart.source, coverage: { fromLedger: 60, toLedger: 105 } };
  assert.ok(evaluateWatcherInput(lateStart).reasons.includes('coverage_starts_after_pool_creation'));
  const noSource = baseInput({ source: undefined });
  assert.equal(evaluateWatcherInput(noSource).decision, 'VETO');
});

test('watcher vetoes refused stream entries instead of silently dropping them', () => {
  const unknown = baseInput();
  unknown.events = [...unknown.events, deposit(99, 10, 93, 4)];
  assert.ok(evaluateWatcherInput(unknown).reasons.includes('unknown_customer_events_refused'));
  const wrongAsset = baseInput();
  wrongAsset.events = [...wrongAsset.events, { ...deposit(7, 10, 93, 5), asset: 'USDC' }];
  assert.ok(evaluateWatcherInput(wrongAsset).reasons.includes('wrong_asset_events_refused'));
  const wrongToken = baseInput();
  wrongToken.events = [...wrongToken.events,
    { ...deposit(7, 10, 93, 6), contractId: StrKey.encodeContract(Buffer.alloc(32, 3)) }];
  assert.ok(evaluateWatcherInput(wrongToken).reasons.includes('wrong_token_contract_events_refused'));
  const noLedger = baseInput();
  noLedger.events = [...noLedger.events, { ...deposit(7, 10, 93, 7), ledger: undefined }];
  assert.ok(evaluateWatcherInput(noLedger).reasons.includes('missing_event_ledger'));
  const excessDebit = baseInput({
    debits: [{ customerId: '7', amount: '99999', ledger: 95, txHash: 'd1', eventIndex: 0 }],
  });
  assert.ok(evaluateWatcherInput(excessDebit).reasons.includes('invalid_debits_refused'));
});

test('watcher tolerates duplicates and plain deposits with warnings only', () => {
  const input = baseInput();
  input.events = [...input.events, input.events[0], {
    txHash: 'plain', eventIndex: 0, contractId: TOKEN, from: 'GABC', to: POOL,
    asset: 'native', amount: '5', muxedId: null, ledger: 94,
  }];
  const d = evaluateWatcherInput(input);
  assert.equal(d.decision, 'NO_VETO');
  assert.ok(d.warnings.includes('duplicate_events_ignored'));
  assert.ok(d.warnings.includes('unallocated_plain_deposits_present'));
});

test('watcher never throws on hostile input and always vetoes it', () => {
  for (const hostile of [null, undefined, 42, 'x', [], { events: 'no' },
    { proposed: { rootHash: 1 }, events: [null, { topics: ['transfer'] }] }]) {
    const d = evaluateWatcherInput(hostile);
    assert.equal(d.decision, 'VETO');
    assert.equal(d.veto, true);
    assert.ok(d.reasons.length > 0);
  }
  const empty = baseInput({ events: [] });
  assert.ok(evaluateWatcherInput(empty).reasons.includes('empty_subledger'));
  const mainnet = baseInput({ network: 'mainnet' });
  assert.ok(evaluateWatcherInput(mainnet).reasons.includes('unsupported_network'));
});

test('signed attestation verifies and binds pool snapshot and proposed root', () => {
  const keys = generateWatcherKeys();
  assert.equal(keys.watcherId, watcherIdFromPublicKey(keys.publicKeyPem));
  assert.equal(keys.watcherId, watcherIdFromPublicKey(keys.publicKeyRawHex));
  const decision = evaluateWatcherInput(baseInput());
  const att = signAttestation(decision, keys.privateKeyPem);
  assert.equal(att.watcherId, keys.watcherId);
  assert.equal(verifyAttestation(att, { decision, currentLedger: 105 }).ok, true);
  const payload = attestationPayload(decision);
  assert.equal(payload.proposedRootHash, payload.recomputedRootHash);
  assert.equal(canonicalJson({ b: 1, a: [2n] }), '{"a":["2"],"b":1}');
});

test('tampered attestation, wrong watcher id and inconsistent allow fail verification', () => {
  const keys = generateWatcherKeys();
  const other = generateWatcherKeys();
  const decision = evaluateWatcherInput(baseInput());
  const att = signAttestation(decision, keys.privateKeyPem);
  const tampered = structuredClone(att);
  tampered.payload.proposedCustomerCount = 999;
  assert.ok(verifyAttestation(tampered).reasons.includes('invalid_signature'));
  const wrongId = { ...att, watcherId: other.watcherId };
  assert.ok(verifyAttestation(wrongId).reasons.includes('watcher_id_mismatch'));
  const forgedAllow = signAttestation({
    decision: 'NO_VETO', veto: false, reasons: [], network: 'testnet',
    poolContractId: POOL, snapshotLedger: 100, observedAtLedger: 105,
    proposed: { rootHash: 'aa'.repeat(32), totalLiabilitiesStroops: '1', customerCount: 1 },
    recomputed: { rootHash: 'bb'.repeat(32), totalLiabilitiesStroops: '1', customerCount: 1 },
    source: { authenticated: true, complete: true },
  }, keys.privateKeyPem);
  assert.ok(verifyAttestation(forgedAllow).reasons.includes('allow_root_mismatch'));
  assert.throws(() => signAttestation(decision, 'not a key'));
});

test('quorum needs two distinct authorised keys and counts duplicates once', () => {
  const a = generateWatcherKeys(); const b = generateWatcherKeys();
  const decision = evaluateWatcherInput(baseInput());
  const attA = signAttestation(decision, a.privateKeyPem);
  const attB = signAttestation(decision, b.privateKeyPem);
  const opts = { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId], decision, currentLedger: 105 };
  const one = evaluateWatcherQuorum([attA, attA], opts);
  assert.equal(one.decision, 'HOLD');
  assert.equal(one.allowVotes, 1);
  assert.equal(one.veto, true);
  const two = evaluateWatcherQuorum([attA, attB], opts);
  assert.equal(two.decision, 'NO_VETO');
  assert.equal(two.quorumMet, true);
  assert.equal(two.independence.distinctKeys, 2);
  assert.equal(two.independence.distinctPeopleClaimed, false);
});

test('one valid veto holds a root against an allow quorum, two vetoes veto it', () => {
  const a = generateWatcherKeys(); const b = generateWatcherKeys(); const c = generateWatcherKeys();
  const good = evaluateWatcherInput(baseInput());
  const badInput = baseInput();
  badInput.proposed = { ...badInput.proposed, rootHash: '00'.repeat(32) };
  const bad = evaluateWatcherInput(badInput);
  // Same binding as the good decision is required, so sign the veto
  // against the good proposal with a mismatch reason recorded.
  const vetoDecision = { ...good, decision: 'VETO', veto: true, ok: false, reasons: ['root_mismatch'] };
  const opts = {
    threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId, c.watcherId],
    decision: good, currentLedger: 105,
  };
  const held = evaluateWatcherQuorum([
    signAttestation(good, a.privateKeyPem),
    signAttestation(good, b.privateKeyPem),
    signAttestation(vetoDecision, c.privateKeyPem),
  ], opts);
  assert.equal(held.decision, 'HOLD');
  assert.equal(held.vetoVotes, 1);
  const vetoed = evaluateWatcherQuorum([
    signAttestation(vetoDecision, a.privateKeyPem),
    signAttestation(vetoDecision, b.privateKeyPem),
  ], opts);
  assert.equal(vetoed.decision, 'VETO');
  assert.equal(vetoed.vetoQuorumMet, true);
  assert.equal(bad.decision, 'VETO');
});

test('quorum rejects threshold one, operator keys, unauthorised and conflicting keys', () => {
  const a = generateWatcherKeys(); const b = generateWatcherKeys(); const op = generateWatcherKeys();
  const decision = evaluateWatcherInput(baseInput());
  const attA = signAttestation(decision, a.privateKeyPem);
  const attB = signAttestation(decision, b.privateKeyPem);
  const low = evaluateWatcherQuorum([attA, attB], {
    threshold: 1, authorizedWatcherIds: [a.watcherId, b.watcherId], decision,
  });
  assert.equal(low.decision, 'HOLD');
  assert.ok(low.reasons.includes('invalid_quorum_threshold'));
  const withOperator = evaluateWatcherQuorum([attA, signAttestation(decision, op.privateKeyPem)], {
    threshold: 2, authorizedWatcherIds: [a.watcherId, op.watcherId],
    operatorWatcherId: op.watcherId, decision,
  });
  assert.equal(withOperator.decision, 'HOLD');
  assert.ok(withOperator.reasons.includes('operator_in_authorized_watchers'));
  const unauthorised = evaluateWatcherQuorum([attA, attB], {
    threshold: 2, authorizedWatcherIds: [a.watcherId, op.watcherId], decision,
  });
  assert.equal(unauthorised.decision, 'HOLD');
  assert.equal(unauthorised.allowVotes, 1);
  const vetoDecision = { ...decision, decision: 'VETO', veto: true, reasons: ['stale_snapshot'] };
  const conflict = evaluateWatcherQuorum(
    [attA, signAttestation(vetoDecision, a.privateKeyPem), attB],
    { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId], decision });
  assert.equal(conflict.decision, 'HOLD');
  assert.deepEqual(conflict.conflictingWatchers, [a.watcherId]);
});

test('quorum does not combine attestations for different proposals or stale allows', () => {
  const a = generateWatcherKeys(); const b = generateWatcherKeys();
  const decision = evaluateWatcherInput(baseInput());
  const otherInput = baseInput({ previousSnapshotLedger: 90 });
  otherInput.proposed = { ...otherInput.proposed, snapshotLedger: 99 };
  const otherDecision = { ...decision, snapshotLedger: 99,
    proposed: { ...decision.proposed, snapshotLedger: 99 } };
  const mixed = evaluateWatcherQuorum([
    signAttestation(decision, a.privateKeyPem),
    signAttestation(otherDecision, b.privateKeyPem),
  ], { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId], decision, currentLedger: 105 });
  assert.equal(mixed.decision, 'HOLD');
  assert.equal(mixed.allowVotes, 1);
  const stale = evaluateWatcherQuorum([
    signAttestation(decision, a.privateKeyPem),
    signAttestation(decision, b.privateKeyPem),
  ], { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId], decision, currentLedger: 1000 });
  assert.equal(stale.decision, 'HOLD');
  assert.equal(stale.allowVotes, 0);
});

test('quorum claims distinct people only with holder evidence for every counted key', () => {
  const a = generateWatcherKeys(); const b = generateWatcherKeys();
  const decision = evaluateWatcherInput(baseInput());
  const atts = [signAttestation(decision, a.privateKeyPem),
    signAttestation(decision, b.privateKeyPem)];
  const evidenced = evaluateWatcherQuorum(atts, {
    threshold: 2, decision, currentLedger: 105,
    authorizedWatcherIds: [
      { watcherId: a.watcherId, holder: 'Holder A', holderEvidence: 'signed statement A' },
      { watcherId: b.watcherId, holder: 'Holder B', holderEvidence: 'signed statement B' },
    ],
  });
  assert.equal(evidenced.decision, 'NO_VETO');
  assert.equal(evidenced.independence.distinctPeopleClaimed, true);
  const sameHolder = evaluateWatcherQuorum(atts, {
    threshold: 2, decision, currentLedger: 105,
    authorizedWatcherIds: [
      { watcherId: a.watcherId, holder: 'Same Holder', holderEvidence: 'statement A' },
      { watcherId: b.watcherId, holder: 'Same Holder', holderEvidence: 'statement B' },
    ],
  });
  assert.equal(sameHolder.independence.distinctPeopleClaimed, false);
  assert.equal(sameHolder.independence.distinctIdentifiedHolders, 1);
});

test('guardian policy passes mechanics and identifies only John Samuel', () => {
  const result = verifyGuardianPolicy(guardianPolicy());
  assert.equal(result.ok, true);
  assert.equal(result.threshold, 2);
  assert.equal(result.distinctSigners, 3);
  assert.equal(result.operatorCanVetoAlone, false);
  assert.equal(result.singleSignerCanVeto, false);
  assert.deepEqual(result.identifiedSigners.map(s => s.holder), ['John Samuel']);
  assert.equal(result.identifiedSigners[0].key, JOHN_SAMUEL_GUARDIAN_SIGNER);
  assert.equal(result.identifiedSigners[0].independence, 'identified_separate_from_operator');
  assert.deepEqual(result.unidentifiedSignerKeys.sort(), [GUARDIAN, THIRD_SIGNER].sort());
  assert.equal(result.independence.fullIndependentGuardianClaimed, false);
});

test('guardian policy rejects low threshold, operator signer, duplicates and heavy signer', () => {
  const low = verifyGuardianPolicy(guardianPolicy({ thresholds: { low: 1, medium: 2, high: 2 } }));
  assert.equal(low.ok, false);
  assert.ok(low.reasons.includes('guardian_threshold_below_two'));
  const opSigner = guardianPolicy();
  opSigner.signers = [...opSigner.signers.slice(0, 2), { key: OPERATOR, weight: 1 }];
  assert.ok(verifyGuardianPolicy(opSigner).reasons.includes('operator_is_guardian_signer'));
  const dup = guardianPolicy();
  dup.signers = [dup.signers[0], dup.signers[0], dup.signers[1]];
  assert.ok(verifyGuardianPolicy(dup).reasons.includes('duplicate_guardian_signer'));
  const heavy = guardianPolicy();
  heavy.signers = [{ key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 2 },
    { key: GUARDIAN, weight: 1 }, { key: THIRD_SIGNER, weight: 1 }];
  const heavyResult = verifyGuardianPolicy(heavy);
  assert.equal(heavyResult.ok, false);
  assert.ok(heavyResult.reasons.includes('single_signer_can_veto'));
  const sameGuardian = verifyGuardianPolicy(guardianPolicy({ guardianAccount: OPERATOR }));
  assert.ok(sameGuardian.reasons.includes('guardian_equals_operator'));
  assert.equal(verifyGuardianPolicy(null).ok, false);
  assert.equal(verifyGuardianPolicy({}).ok, false);
});

test('guardian holder names without evidence are never counted independent', () => {
  const claimed = guardianPolicy();
  claimed.signers = [
    { key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 1, holder: 'John Samuel' },
    { key: GUARDIAN, weight: 1, holder: 'Claimed Person' },
    { key: THIRD_SIGNER, weight: 1, holder: 'Another Claim' },
  ];
  const result = verifyGuardianPolicy(claimed);
  assert.equal(result.ok, true);
  assert.equal(result.identifiedSigners.length, 1);
  assert.equal(result.independence.fullIndependentGuardianClaimed, false);
  assert.ok(result.warnings.includes('signer_holder_claim_without_evidence_not_counted'));
  const evidenced = guardianPolicy();
  evidenced.signers = [
    { key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 1 },
    { key: GUARDIAN, weight: 1, holder: 'Holder Two', holderEvidence: 'signed statement two' },
    { key: THIRD_SIGNER, weight: 1, holder: 'Holder Three', holderEvidence: { source: 'signed statement three' } },
  ];
  const full = verifyGuardianPolicy(evidenced);
  assert.equal(full.independence.fullIndependentGuardianClaimed, true);
  assert.equal(full.independence.distinctIdentifiedHolders, 3);
  const wrongJohn = guardianPolicy();
  wrongJohn.signers = [{ key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 1, holder: 'Not John' },
    ...wrongJohn.signers.slice(1)];
  assert.ok(verifyGuardianPolicy(wrongJohn).reasons.includes('identified_signer_holder_mismatch'));
});

test('watcher evaluation vetoes when an attached guardian policy is invalid', () => {
  const input = baseInput({ guardianPolicy: guardianPolicy({ thresholds: { low: 1, medium: 1, high: 1 } }) });
  const d = evaluateWatcherInput(input);
  assert.equal(d.decision, 'VETO');
  assert.ok(d.reasons.includes('guardian_policy_invalid'));
  const good = evaluateWatcherInput(baseInput({ guardianPolicy: guardianPolicy() }));
  assert.equal(good.decision, 'NO_VETO');
  assert.equal(good.guardianPolicy.identifiedSigners[0].holder, 'John Samuel');
});

test('injected RPC source runs one autonomous pass with signing and quorum', async () => {
  const input = baseInput();
  const a = generateWatcherKeys(); const b = generateWatcherKeys();
  const source = createRpcWatcherSource({
    authenticated: true, complete: true, endpoint: 'injected test source',
    fetchLatestLedger: async () => input.observedAtLedger,
    fetchProposedRoot: async () => input.proposed,
    fetchEvents: async () => ({
      events: input.events, complete: true,
      coverage: { fromLedger: 50, toLedger: 105 }, fetchedAtLedger: 105,
    }),
  });
  const config = { ...input };
  delete config.events; delete config.proposed; delete config.observedAtLedger; delete config.source;
  const otherAtt = signAttestation(evaluateWatcherInput(input), b.privateKeyPem);
  const result = await runWatcherOnce({
    source, config, privateKeyPem: a.privateKeyPem,
    attestations: [otherAtt],
    quorum: { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId] },
  });
  assert.equal(result.decision.decision, 'NO_VETO');
  assert.equal(result.attestation.watcherId, a.watcherId);
  assert.equal(result.quorum.decision, 'NO_VETO');
});

test('RPC source failure and unauthenticated RPC source fail closed with signed veto', async () => {
  const keys = generateWatcherKeys();
  const broken = createRpcWatcherSource({
    authenticated: true,
    fetchLatestLedger: async () => { throw new Error('rpc down'); },
    fetchProposedRoot: async () => ({}),
    fetchEvents: async () => [],
  });
  const failed = await runWatcherOnce({ source: broken, privateKeyPem: keys.privateKeyPem });
  assert.equal(failed.decision.decision, 'VETO');
  assert.deepEqual(failed.decision.reasons, ['source_unavailable']);
  assert.equal(verifyAttestation(failed.attestation).ok, true);
  const input = baseInput();
  const unauth = createRpcWatcherSource({
    authenticated: false, complete: true,
    fetchInput: async () => ({
      ...input,
      source: { kind: 'injected_rpc', authenticated: false, complete: true,
        coverage: { fromLedger: 50, toLedger: 105 } },
    }),
  });
  const result = await runWatcherOnce({ source: unauth });
  assert.equal(result.decision.decision, 'VETO');
  assert.ok(result.decision.reasons.includes('unauthenticated_source'));
  const noSource = await runWatcherOnce({});
  assert.equal(noSource.decision.decision, 'VETO');
});

function runCli(args, stdin) {
  return spawnSync(process.execPath, ['scripts/watcher.mjs', ...args], {
    input: stdin, encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname,
  });
}

test('CLI --once reads JSON from stdin, writes JSON out and exits zero on NO_VETO', () => {
  const run = runCli(['--once'], JSON.stringify(baseInput()));
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.equal(out.finalDecision, 'NO_VETO');
  assert.equal(out.networkMode, 'offline_no_network');
  assert.equal(out.decision.recomputed.customerCount, 2);
  assert.equal(out.attestation, null);
});

test('CLI --once exits one on mismatch and two on malformed JSON or network flags', () => {
  const bad = baseInput();
  bad.proposed = { ...bad.proposed, totalLiabilitiesStroops: '1' };
  const mismatch = runCli(['--once'], JSON.stringify(bad));
  assert.equal(mismatch.status, 1);
  assert.equal(JSON.parse(mismatch.stdout).finalDecision, 'VETO');
  const malformed = runCli(['--once'], '{not json');
  assert.equal(malformed.status, 2);
  assert.deepEqual(JSON.parse(malformed.stdout).reasons, ['invalid_json_input']);
  const network = runCli(['--once', '--rpc-url', 'https://example.invalid'], '{}');
  assert.equal(network.status, 2);
  assert.match(JSON.parse(network.stdout).detail, /no network|not enabled/);
  const noOnce = runCli([], '{}');
  assert.equal(noOnce.status, 2);
});

test('CLI envelope combines signing quorum and guardian policy without echoing the key', () => {
  const dir = mkdtempSync(join(tmpdir(), 'onetill-watcher-'));
  const a = generateWatcherKeys(); const b = generateWatcherKeys();
  const input = baseInput();
  const otherAtt = signAttestation(evaluateWatcherInput(input), b.privateKeyPem);
  const envelope = {
    evaluation: input,
    attestations: [otherAtt],
    quorum: { threshold: 2, authorizedWatcherIds: [a.watcherId, b.watcherId] },
    guardianPolicy: guardianPolicy(),
  };
  const inputPath = join(dir, 'input.json');
  const outputPath = join(dir, 'output.json');
  const keyPath = join(dir, 'watcher-key.pem');
  writeFileSync(inputPath, JSON.stringify(envelope));
  writeFileSync(keyPath, a.privateKeyPem, { mode: 0o600 });
  const run = runCli(['--once', '--input', inputPath, '--output', outputPath,
    '--private-key-file', keyPath]);
  assert.equal(run.status, 0, run.stderr);
  const out = JSON.parse(run.stdout);
  assert.equal(out.finalDecision, 'NO_VETO');
  assert.equal(out.attestation.watcherId, a.watcherId);
  assert.equal(out.quorum.decision, 'NO_VETO');
  assert.equal(out.guardianPolicy.identifiedSigners[0].holder, 'John Samuel');
  assert.equal(out.guardianPolicy.independence.fullIndependentGuardianClaimed, false);
  assert.ok(!run.stdout.includes('PRIVATE KEY'));
  assert.deepEqual(JSON.parse(readFileSync(outputPath, 'utf8')), out);
});

test('CLI --generate-key emits a usable Ed25519 watcher key pair', () => {
  const run = runCli(['--generate-key']);
  assert.equal(run.status, 0, run.stderr);
  const keys = JSON.parse(run.stdout);
  assert.equal(keys.algorithm, 'Ed25519');
  assert.equal(keys.watcherId, watcherIdFromPublicKey(keys.publicKeyPem));
  const att = signAttestation(evaluateWatcherInput(baseInput()), keys.privateKeyPem);
  assert.equal(verifyAttestation(att).ok, true);
});
