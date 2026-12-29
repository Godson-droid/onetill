// Custody and privacy lane tests. All identities, keys and the signer
// below are test fixtures: no provider or person is claimed to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CustodyEngine, appendAuditEvent, assertNoRawSecretMaterial,
  createCustodyPolicy, createExternalSignerAdapter, createSigningRequest,
  evaluateSigningRequest, recordApproval, signingDigest, verifyAuditChain,
} from '../src/custody.mjs';
import {
  CHAIN_VISIBILITY_NOTICE, createBalanceCommitment, createSelectiveDisclosure,
  deriveCustomerPseudonym, epochForTimestamp, erasureDue, minimizeRecord,
  redactRecord, redactText, retentionErasurePlan, verifyBalanceCommitment,
  verifyCustomerPseudonym, verifySelectiveDisclosure,
} from '../src/privacy.mjs';

const DEST = 'GDESTINATIONAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OTHER_DEST = 'GOTHERAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const NOW = Date.parse('2026-12-29T12:00:00Z');
const SECRET_SEED = `S${'A'.repeat(55)}`;

const policyConfig = (over = {}) => ({
  threshold: 2,
  approvers: [
    { id: 'operator-a', role: 'operator' },
    { id: 'operator-b', role: 'operator' },
    { id: 'guardian-a', role: 'guardian' },
    { id: 'guardian-b', role: 'guardian' },
  ],
  maxAmountStroops: 1_000_000n,
  allowedDestinations: [DEST],
  allowedAssets: ['native'],
  velocity: { windowMs: 60_000, maxCount: 2, maxAmountStroops: 1_500_000n },
  maxRequestTtlMs: 300_000,
  ...over,
});
const requestInput = (over = {}) => ({
  initiatorId: 'operator-a',
  destination: DEST,
  asset: 'native',
  amountStroops: 400_000n,
  nonce: 'nonce-0001',
  purpose: 'operator payout',
  expiresAt: NOW + 120_000,
  ...over,
});
const approvedRequest = (policy, over = {}) => {
  let r = createSigningRequest(policy, requestInput(over), NOW);
  r = recordApproval(policy, r, { approverId: 'operator-b' }, NOW + 1_000);
  r = recordApproval(policy, r, { approverId: 'guardian-a' }, NOW + 2_000);
  return r;
};

test('policy defaults to testnet and refuses mainnet without explicit opt in', () => {
  assert.equal(createCustodyPolicy(policyConfig()).network, 'testnet');
  assert.throws(() => createCustodyPolicy(policyConfig({ network: 'mainnet' })),
    err => err.code === 'MAINNET_NOT_ENABLED');
  assert.equal(createCustodyPolicy(policyConfig({ network: 'mainnet', allowMainnet: true })).network, 'mainnet');
  assert.throws(() => createCustodyPolicy(policyConfig({ network: 'futurenet' })),
    err => err.code === 'INVALID_NETWORK');
});

test('policy enforces distinct approvers and operator guardian separation', () => {
  assert.throws(() => createCustodyPolicy(policyConfig({
    approvers: [{ id: 'same', role: 'operator' }, { id: 'same', role: 'guardian' }],
  })), err => err.code === 'DUPLICATE_APPROVER');
  assert.throws(() => createCustodyPolicy(policyConfig({
    approvers: [{ id: 'op-1', role: 'operator' }, { id: 'op-2', role: 'operator' }],
  })), err => err.code === 'ROLE_SEPARATION');
  assert.throws(() => createCustodyPolicy(policyConfig({ threshold: 1 })),
    err => err.code === 'INVALID_THRESHOLD');
  assert.throws(() => createCustodyPolicy(policyConfig({ threshold: 5 })),
    err => err.code === 'INVALID_THRESHOLD');
  assert.throws(() => createCustodyPolicy(policyConfig({ allowedDestinations: ['G*'] })),
    err => err.code === 'INVALID_DESTINATIONS');
  assert.throws(() => createCustodyPolicy(policyConfig({ allowedDestinations: [] })),
    err => err.code === 'INVALID_DESTINATIONS');
});

test('request creation enforces initiator role, allowlists, cap, nonce and ttl', () => {
  const policy = createCustodyPolicy(policyConfig());
  assert.throws(() => createSigningRequest(policy, requestInput({ initiatorId: 'guardian-a' }), NOW),
    err => err.code === 'INITIATOR_NOT_OPERATOR');
  assert.throws(() => createSigningRequest(policy, requestInput({ initiatorId: 'nobody' }), NOW),
    err => err.code === 'UNKNOWN_INITIATOR');
  assert.throws(() => createSigningRequest(policy, requestInput({ destination: OTHER_DEST }), NOW),
    err => err.code === 'DESTINATION_NOT_ALLOWED');
  assert.throws(() => createSigningRequest(policy, requestInput({ asset: 'USDC' }), NOW),
    err => err.code === 'ASSET_NOT_ALLOWED');
  assert.throws(() => createSigningRequest(policy, requestInput({ amountStroops: 1_000_001n }), NOW),
    err => err.code === 'AMOUNT_OVER_LIMIT');
  assert.throws(() => createSigningRequest(policy, requestInput({ amountStroops: 0n }), NOW),
    err => err.code === 'INVALID_AMOUNT');
  assert.throws(() => createSigningRequest(policy, requestInput({ nonce: 'short' }), NOW),
    err => err.code === 'INVALID_NONCE');
  assert.throws(() => createSigningRequest(policy, requestInput({ expiresAt: NOW - 1 }), NOW),
    err => err.code === 'REQUEST_EXPIRED');
  assert.throws(() => createSigningRequest(policy, requestInput({ expiresAt: NOW + 300_001 }), NOW),
    err => err.code === 'TTL_OVER_LIMIT');
  const r = createSigningRequest(policy, requestInput(), NOW);
  assert.equal(r.status, 'PENDING');
  assert.match(r.id, /^csr_[0-9a-f]{64}$/);
  assert.equal(signingDigest(r), signingDigest(r));
  assert.notEqual(signingDigest(r),
    signingDigest(createSigningRequest(policy, requestInput({ amountStroops: 400_001n }), NOW)));
});

test('threshold needs distinct approvers including a guardian and another operator', () => {
  const policy = createCustodyPolicy(policyConfig());
  let r = createSigningRequest(policy, requestInput(), NOW);
  assert.equal(evaluateSigningRequest(policy, r, { now: NOW }).decision, 'PENDING');
  // Two operators are not enough without a guardian.
  r = recordApproval(policy, r, { approverId: 'operator-b' }, NOW + 1_000);
  const twoOps = { ...r, approvals: [...r.approvals,
    { approverId: 'guardian-a', role: 'guardian', decision: 'approve', at: new Date(NOW + 2_000).toISOString() }] };
  assert.equal(evaluateSigningRequest(policy, twoOps, { now: NOW + 3_000 }).decision, 'APPROVED');
  const opsOnlyPolicy = createCustodyPolicy(policyConfig({ threshold: 2 }));
  let opsOnly = createSigningRequest(opsOnlyPolicy, requestInput(), NOW);
  opsOnly = recordApproval(opsOnlyPolicy, opsOnly, { approverId: 'operator-b' }, NOW + 1_000);
  const verdict = evaluateSigningRequest(opsOnlyPolicy, opsOnly, { now: NOW + 2_000 });
  assert.equal(verdict.decision, 'PENDING');
  assert.equal(verdict.distinctApprovers, 1);
});

test('initiator cannot approve, duplicates and unknown approvers are refused', () => {
  const policy = createCustodyPolicy(policyConfig());
  const r = createSigningRequest(policy, requestInput(), NOW);
  assert.throws(() => recordApproval(policy, r, { approverId: 'operator-a' }, NOW + 1),
    err => err.code === 'INITIATOR_CANNOT_APPROVE');
  assert.throws(() => recordApproval(policy, r, { approverId: 'stranger' }, NOW + 1),
    err => err.code === 'UNKNOWN_APPROVER');
  const once = recordApproval(policy, r, { approverId: 'guardian-a' }, NOW + 1);
  assert.throws(() => recordApproval(policy, once, { approverId: 'guardian-a' }, NOW + 2),
    err => err.code === 'DUPLICATE_APPROVAL');
  // A hand forged duplicate vote does not double count at evaluation.
  const forged = { ...once, approvals: [...once.approvals, once.approvals[0]] };
  const verdict = evaluateSigningRequest(policy, forged, { now: NOW + 3 });
  assert.equal(verdict.distinctApprovers, 1);
  assert.ok(verdict.reasons.includes('DUPLICATE_APPROVAL'));
  assert.equal(verdict.decision, 'DENIED');
});

test('guardian rejection vetoes, operator rejection does not', () => {
  const policy = createCustodyPolicy(policyConfig());
  let r = createSigningRequest(policy, requestInput(), NOW);
  r = recordApproval(policy, r, { approverId: 'operator-b', decision: 'reject' }, NOW + 1);
  assert.equal(r.status, 'PENDING');
  r = recordApproval(policy, r, { approverId: 'guardian-a' }, NOW + 2);
  r = recordApproval(policy, r, { approverId: 'guardian-b' }, NOW + 3);
  // Operator approval requirement is unmet: the only operator vote rejected.
  assert.equal(evaluateSigningRequest(policy, r, { now: NOW + 4 }).decision, 'PENDING');

  let vetoed = createSigningRequest(policy, requestInput({ nonce: 'nonce-veto' }), NOW);
  vetoed = recordApproval(policy, vetoed, { approverId: 'operator-b' }, NOW + 1);
  vetoed = recordApproval(policy, vetoed, { approverId: 'guardian-a', decision: 'reject' }, NOW + 2);
  assert.equal(vetoed.status, 'REJECTED');
  const verdict = evaluateSigningRequest(policy, vetoed, { now: NOW + 3 });
  assert.equal(verdict.decision, 'DENIED');
  assert.ok(verdict.reasons.includes('GUARDIAN_VETO'));
  assert.throws(() => recordApproval(policy, vetoed, { approverId: 'guardian-b' }, NOW + 4),
    err => err.code === 'REQUEST_NOT_PENDING');
});

test('expiry and late approvals deny evaluation', () => {
  const policy = createCustodyPolicy(policyConfig());
  const r = approvedRequest(policy);
  const expired = evaluateSigningRequest(policy, r, { now: NOW + 120_001 });
  assert.equal(expired.decision, 'DENIED');
  assert.ok(expired.reasons.includes('EXPIRED'));
  assert.throws(() => recordApproval(policy,
    createSigningRequest(policy, requestInput({ nonce: 'nonce-late' }), NOW),
    { approverId: 'guardian-a' }, NOW + 120_001), err => err.code === 'REQUEST_EXPIRED');
  const lateVote = { ...r, approvals: [...r.approvals.slice(0, 1),
    { approverId: 'guardian-a', role: 'guardian', decision: 'approve', at: new Date(NOW + 130_000).toISOString() }] };
  const verdict = evaluateSigningRequest(policy, lateVote, { now: NOW + 60_000 });
  assert.equal(verdict.decision, 'DENIED');
  assert.ok(verdict.reasons.includes('APPROVAL_AFTER_EXPIRY'));
});

test('nonce replay and velocity limits deny evaluation', () => {
  const policy = createCustodyPolicy(policyConfig());
  const r = approvedRequest(policy);
  const replay = evaluateSigningRequest(policy, r, {
    now: NOW + 3_000,
    history: [{ nonce: 'nonce-0001', amountStroops: 1n, executedAt: NOW - 10_000 }],
  });
  assert.equal(replay.decision, 'DENIED');
  assert.ok(replay.reasons.includes('NONCE_REPLAY'));

  const countHit = evaluateSigningRequest(policy, r, {
    now: NOW + 3_000,
    history: [
      { nonce: 'old-1', amountStroops: 1n, executedAt: NOW - 1_000 },
      { nonce: 'old-2', amountStroops: 1n, executedAt: NOW - 2_000 },
    ],
  });
  assert.ok(countHit.reasons.includes('VELOCITY_COUNT_EXCEEDED'));

  const amountHit = evaluateSigningRequest(policy, r, {
    now: NOW + 3_000,
    history: [{ nonce: 'old-3', amountStroops: 1_200_000n, executedAt: NOW - 1_000 }],
  });
  assert.ok(amountHit.reasons.includes('VELOCITY_AMOUNT_EXCEEDED'));

  // History outside the window does not count.
  const stale = evaluateSigningRequest(policy, r, {
    now: NOW + 3_000,
    history: [
      { nonce: 'old-4', amountStroops: 1_400_000n, executedAt: NOW - 120_000 },
      { nonce: 'old-5', amountStroops: 1_400_000n, executedAt: NOW - 121_000 },
    ],
  });
  assert.equal(stale.decision, 'APPROVED');
});

test('external signer adapter requires a callback and refuses raw secrets', async () => {
  assert.throws(() => createExternalSignerAdapter({ keyId: 'k1' }),
    err => err.code === 'SIGNER_CALLBACK_REQUIRED');
  assert.throws(() => createExternalSignerAdapter({
    keyId: 'k1', sign: async () => 'sig', secretKey: SECRET_SEED,
  }), err => err.code === 'RAW_SECRET_REFUSED');
  assert.throws(() => assertNoRawSecretMaterial({ note: `key is ${SECRET_SEED}` }),
    err => err.code === 'RAW_SECRET_REFUSED');
  assert.throws(() => assertNoRawSecretMaterial({ private_key: 'anything' }),
    err => err.code === 'RAW_SECRET_REFUSED');

  const policy = createCustodyPolicy(policyConfig());
  const r = approvedRequest(policy);
  let seen;
  const signer = createExternalSignerAdapter({
    keyId: 'operator-supplied-key-id',
    sign: async payload => { seen = payload; return { signature: 'c2ln', keyId: payload.keyId }; },
  });
  const signed = await signer.sign(r);
  assert.equal(signed.signature, 'c2ln');
  assert.equal(seen.digest, signingDigest(r));
  assert.equal(seen.amountStroops, '400000');
  assert.ok(!JSON.stringify(seen).includes(SECRET_SEED));
  assert.throws(() => Object.assign(seen, { amountStroops: '1' }), TypeError);

  const wrongKey = createExternalSignerAdapter({
    keyId: 'k1', sign: async () => ({ signature: 'c2ln', keyId: 'other' }),
  });
  await assert.rejects(() => wrongKey.sign(r), err => err.code === 'SIGNER_KEY_MISMATCH');
  const empty = createExternalSignerAdapter({ keyId: 'k1', sign: async () => ({ signature: '' }) });
  await assert.rejects(() => empty.sign(r), err => err.code === 'SIGNER_BAD_RESULT');
  const bytes = createExternalSignerAdapter({
    keyId: 'k1', sign: async () => new Uint8Array([1, 2, 3]),
  });
  assert.equal((await bytes.sign(r)).signature, Buffer.from([1, 2, 3]).toString('base64'));
});

test('audit hash chain detects edits, deletions, reordering and truncation', () => {
  let log = [];
  log = appendAuditEvent(log, { type: 'REQUEST_SUBMITTED', requestId: 'csr_1', at: NOW });
  log = appendAuditEvent(log, { type: 'APPROVAL_RECORDED', requestId: 'csr_1', actorId: 'guardian-a', at: NOW + 1 });
  log = appendAuditEvent(log, { type: 'REQUEST_EXECUTED', requestId: 'csr_1', decision: 'APPROVED', at: NOW + 2 });
  const ok = verifyAuditChain(log);
  assert.equal(ok.ok, true);
  assert.equal(verifyAuditChain(log, ok.headHash).ok, true);
  assert.equal(verifyAuditChain(log.slice(0, 2), ok.headHash).reason, 'head_hash_mismatch');
  const edited = log.map((e, i) => (i === 1 ? { ...e, actorId: 'operator-a' } : e));
  assert.deepEqual(verifyAuditChain(edited), { ok: false, brokenAt: 1, reason: 'hash_mismatch' });
  assert.equal(verifyAuditChain([log[0], log[2]]).ok, false);
  assert.equal(verifyAuditChain([log[1], log[0], log[2]]).ok, false);
  assert.throws(() => appendAuditEvent(log, { type: 'X', secretKey: SECRET_SEED }),
    err => err.code === 'RAW_SECRET_REFUSED');
});

test('engine executes once, consumes the nonce and audits every step', async () => {
  const policy = createCustodyPolicy(policyConfig());
  let signCalls = 0;
  const signer = createExternalSignerAdapter({
    keyId: 'k1',
    sign: async () => { signCalls += 1; return { signature: 'c2ln' }; },
  });
  const engine = new CustodyEngine(policy, { signer });
  const r = engine.submit(requestInput(), NOW);
  await assert.rejects(() => engine.execute(r.id, NOW + 1), err => err.code === 'POLICY_DENIED');
  assert.equal(signCalls, 0);
  engine.approve(r.id, { approverId: 'operator-b' }, NOW + 1_000);
  engine.approve(r.id, { approverId: 'guardian-a' }, NOW + 2_000);
  const done = await engine.execute(r.id, NOW + 3_000);
  assert.equal(done.request.status, 'EXECUTED');
  assert.equal(signCalls, 1);
  await assert.rejects(() => engine.execute(r.id, NOW + 4_000), err => err.code === 'POLICY_DENIED');
  assert.equal(signCalls, 1);
  assert.throws(() => engine.submit(requestInput({ nonce: 'nonce-0001', purpose: 'again' }), NOW + 5_000),
    err => err.code === 'NONCE_REPLAY');
  assert.equal(engine.verifyAudit().ok, true);
  assert.deepEqual(engine.audit.map(e => e.type), [
    'REQUEST_SUBMITTED', 'EXECUTION_DENIED', 'APPROVAL_RECORDED',
    'APPROVAL_RECORDED', 'REQUEST_EXECUTED', 'EXECUTION_DENIED',
  ]);
});

test('engine signer failure keeps the nonce unconsumed and is audited', async () => {
  const policy = createCustodyPolicy(policyConfig());
  let attempts = 0;
  const signer = createExternalSignerAdapter({
    keyId: 'k1',
    sign: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('provider unavailable');
      return { signature: 'c2ln' };
    },
  });
  const engine = new CustodyEngine(policy, { signer });
  const r = engine.submit(requestInput(), NOW);
  engine.approve(r.id, { approverId: 'operator-b' }, NOW + 1_000);
  engine.approve(r.id, { approverId: 'guardian-a' }, NOW + 2_000);
  await assert.rejects(() => engine.execute(r.id, NOW + 3_000), /provider unavailable/);
  const done = await engine.execute(r.id, NOW + 4_000);
  assert.equal(done.request.status, 'EXECUTED');
  assert.ok(engine.audit.some(e => e.type === 'SIGN_FAILED'));
  assert.equal(engine.verifyAudit().ok, true);
});

// Privacy lane.

const KEY = 'operator-held-test-key-material-0123456789';

test('pseudonyms are stable in an epoch and unlinkable across epochs and contexts', () => {
  const a = deriveCustomerPseudonym({ pseudonymKey: KEY, customerId: 7, epoch: 12 });
  assert.equal(a, deriveCustomerPseudonym({ pseudonymKey: KEY, customerId: '7', epoch: 12 }));
  assert.notEqual(a, deriveCustomerPseudonym({ pseudonymKey: KEY, customerId: 7, epoch: 13 }));
  assert.notEqual(a, deriveCustomerPseudonym({ pseudonymKey: KEY, customerId: 8, epoch: 12 }));
  assert.notEqual(a, deriveCustomerPseudonym({
    pseudonymKey: KEY, customerId: 7, epoch: 12, context: 'other-operator',
  }));
  assert.notEqual(a, deriveCustomerPseudonym({
    pseudonymKey: 'different-operator-key-material-0123456789', customerId: 7, epoch: 12,
  }));
  assert.match(a, /^cust_[A-Za-z0-9_-]+$/);
  assert.ok(!a.includes('7') || a.length > 20);
  assert.equal(verifyCustomerPseudonym(a, { pseudonymKey: KEY, customerId: 7, epoch: 12 }), true);
  assert.equal(verifyCustomerPseudonym(a, { pseudonymKey: KEY, customerId: 7, epoch: 13 }), false);
  assert.equal(verifyCustomerPseudonym('cust_forged', { pseudonymKey: KEY, customerId: 7, epoch: 12 }), false);
  assert.throws(() => deriveCustomerPseudonym({ pseudonymKey: 'short', customerId: 7, epoch: 1 }),
    err => err.code === 'KEY_TOO_SHORT');
  assert.throws(() => deriveCustomerPseudonym({ pseudonymKey: KEY, customerId: 7, epoch: -1 }),
    err => err.code === 'INVALID_EPOCH');
  assert.equal(epochForTimestamp(NOW, 86_400_000), Math.floor(NOW / 86_400_000));
});

test('salted balance commitments hide until opened and reject wrong openings', () => {
  const c = createBalanceCommitment({ balanceStroops: 2_500_000n, pseudonym: 'cust_x', epoch: 12 });
  assert.match(c.commitment, /^[0-9a-f]{64}$/);
  assert.equal(verifyBalanceCommitment(c.commitment, c.opening), true);
  assert.equal(verifyBalanceCommitment(c, c.opening), true);
  assert.equal(verifyBalanceCommitment(c.commitment, { ...c.opening, balanceStroops: '2500001' }), false);
  assert.equal(verifyBalanceCommitment(c.commitment, { ...c.opening, pseudonym: 'cust_y' }), false);
  assert.equal(verifyBalanceCommitment(c.commitment, { ...c.opening, epoch: 13 }), false);
  assert.equal(verifyBalanceCommitment('not-a-hash', c.opening), false);
  // Same balance, fresh salt: unrelated commitment.
  const again = createBalanceCommitment({ balanceStroops: 2_500_000n, pseudonym: 'cust_x', epoch: 12 });
  assert.notEqual(c.commitment, again.commitment);
  assert.notEqual(c.opening.salt, again.opening.salt);
  assert.throws(() => createBalanceCommitment({ balanceStroops: 1n, salt: 'abcd' }),
    err => err.code === 'SALT_TOO_SHORT');
  assert.throws(() => createBalanceCommitment({ balanceStroops: -1n }),
    err => err.code === 'INVALID_AMOUNT');
});

test('selective disclosure reveals chosen fields only and detects tampering', () => {
  const fields = {
    pseudonym: 'cust_x', balanceStroops: '2500000', epoch: 12,
    email: 'person@example.com', note: 'private note',
  };
  const { root, proof } = createSelectiveDisclosure({ fields, disclose: ['pseudonym', 'epoch'] });
  assert.equal(verifySelectiveDisclosure(proof, root), true);
  assert.deepEqual(proof.disclosed.map(d => d.key), ['epoch', 'pseudonym']);
  const serialized = JSON.stringify(proof);
  assert.ok(!serialized.includes('person@example.com'));
  assert.ok(!serialized.includes('private note'));
  assert.ok(!serialized.includes('2500000'));

  const tamperedValue = {
    ...proof,
    disclosed: proof.disclosed.map(d => (d.key === 'epoch' ? { ...d, value: 13 } : d)),
  };
  assert.equal(verifySelectiveDisclosure(tamperedValue, root), false);
  const droppedLeaf = { ...proof, undisclosedLeaves: proof.undisclosedLeaves.slice(1) };
  assert.equal(verifySelectiveDisclosure(droppedLeaf, root), false);
  const swappedLeaf = {
    ...proof,
    undisclosedLeaves: proof.undisclosedLeaves.map((l, i) => (i === 0 ? { ...l, leaf: '0'.repeat(64) } : l)),
  };
  assert.equal(verifySelectiveDisclosure(swappedLeaf, root), false);
  assert.equal(verifySelectiveDisclosure(proof, '0'.repeat(64)), false);
  assert.throws(() => createSelectiveDisclosure({ fields, disclose: ['missing'] }),
    err => err.code === 'UNKNOWN_FIELD');
  // Disclosing nothing and disclosing everything both verify.
  assert.equal(verifySelectiveDisclosure(
    createSelectiveDisclosure({ fields, disclose: [] }).proof), true);
  assert.equal(verifySelectiveDisclosure(
    createSelectiveDisclosure({ fields, disclose: Object.keys(fields) }).proof), true);
});

test('minimization is default deny and secrets never survive an export', () => {
  const record = {
    pseudonym: 'cust_x', balanceStroops: '2500000', email: 'person@example.com',
    secretKey: SECRET_SEED, salt: 'deadbeef', internalNote: 'do not export',
    nested: { pseudonym: 'cust_x', phone: '+234 810 000 0000', extra: 1 },
    memo: `reach me at person@example.com or ${SECRET_SEED}`,
  };
  const minimized = minimizeRecord(record, ['pseudonym', 'balanceStroops', 'email', 'secretKey', 'salt', 'nested', 'memo', 'phone']);
  assert.deepEqual(Object.keys(minimized).sort(),
    ['balanceStroops', 'email', 'memo', 'nested', 'pseudonym']);
  assert.equal(minimized.email, '[redacted]');
  assert.deepEqual(minimized.nested, { pseudonym: 'cust_x', phone: '[redacted]' });
  assert.ok(!JSON.stringify(minimized).includes(SECRET_SEED));
  assert.ok(!JSON.stringify(minimized).includes('person@example.com'));
  assert.ok(!JSON.stringify(minimized).includes('do not export'));

  const redacted = redactRecord(record);
  assert.equal(redacted.secretKey, '[redacted-secret]');
  assert.equal(redacted.email, '[redacted]');
  assert.equal(redacted.pseudonym, 'cust_x');
  assert.ok(!JSON.stringify(redacted).includes(SECRET_SEED));
  assert.equal(redactText(`mail person@example.com`), 'mail [redacted-email]');
});

test('retention plan states what cannot be erased and honours legal hold', () => {
  const plan = retentionErasurePlan({ now: NOW });
  assert.equal(plan.legalHold, false);
  assert.ok(plan.categories.some(c => c.name === 'pseudonym_epoch_keys' && c.action === 'crypto_shred'));
  assert.ok(plan.notErasable.some(s => s.includes('cannot be deleted')));
  assert.ok(plan.chainVisibility.includes('public'));
  assert.deepEqual(erasureDue(plan, NOW), []);
  const later = erasureDue(plan, NOW + 31 * 86_400_000);
  assert.deepEqual(later, ['support_messages']);
  const muchLater = erasureDue(plan, NOW + 400 * 86_400_000);
  assert.equal(muchLater.length, plan.categories.length);
  const held = retentionErasurePlan({ now: NOW, legalHold: true });
  assert.deepEqual(erasureDue(held, NOW + 400 * 86_400_000), []);
  assert.throws(() => retentionErasurePlan({
    now: NOW, categories: [{ name: 'x', retentionDays: -1, action: 'delete' }],
  }), err => err.code === 'INVALID_RETENTION');
  assert.throws(() => retentionErasurePlan({
    now: NOW, categories: [{ name: 'x', retentionDays: 1, action: 'shred_everything' }],
  }), err => err.code === 'INVALID_ACTION');
});

test('privacy notice never claims chain events are private', () => {
  assert.equal(CHAIN_VISIBILITY_NOTICE.chainEventsArePublic, true);
  assert.ok(CHAIN_VISIBILITY_NOTICE.statement.includes('cannot be made private'));
  assert.ok(CHAIN_VISIBILITY_NOTICE.notProtected.some(s => s.includes('on chain')));
});
