// Revocable operator session key tests. All operators, keys and
// destinations below are test fixtures generated in process; no person,
// provider or live account is claimed to exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import {
  FORBIDDEN_SESSION_PERMISSIONS, SessionManager, createSessionGrant,
  evaluateSessionAction, restoreSessionManager, sessionActionDigest,
  sessionActionMessage, sessionGrantDigest,
} from '../src/session.mjs';

const DEST = 'GDESTINATIONAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const DEST_B = 'GOTHERDESTINATIONAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const NOW = Date.parse('2026-12-29T12:00:00Z');

const keypair = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return {
    privateKey,
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
  };
};
const KEYS = keypair();

const valueConfig = (over = {}) => ({
  operatorId: 'operator-a',
  publicKeyPem: KEYS.publicKeyPem,
  permissions: ['payout:request', 'payment:inspect'],
  allowedDestinations: [DEST],
  allowedAssets: ['native'],
  maxAmountPerActionStroops: 400_000n,
  maxTotalAmountStroops: 1_000_000n,
  velocity: { windowMs: 60_000, maxCount: 2, maxAmountStroops: 700_000n },
  ttlMs: 3_600_000,
  ...over,
});
const readConfig = (over = {}) => ({
  operatorId: 'operator-a',
  sessionKeyId: 'till-reader-1',
  permissions: ['payment:inspect', 'proof:read'],
  ttlMs: 3_600_000,
  ...over,
});
const signed = (grant, action, privateKey = KEYS.privateKey) => ({
  ...action,
  signature: sign(
    null, Buffer.from(sessionActionMessage(grant, action), 'utf8'), privateKey,
  ).toString('base64'),
});
const payout = (grant, over = {}) => signed(grant, {
  permission: 'payout:request',
  destination: DEST,
  asset: 'native',
  amountStroops: 100_000n,
  nonce: 'nonce-0001',
  sequence: 1,
  ...over,
});

test('issue defaults to testnet, one hour, key fingerprint identity', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({ ttlMs: undefined }), NOW);
  assert.equal(session.network, 'testnet');
  assert.equal(session.status, 'ACTIVE');
  assert.match(session.id, /^ses_[0-9a-f]{64}$/);
  assert.match(session.sessionKeyId, /^ed25519:[0-9a-f]{64}$/);
  assert.equal(session.sessionKeyId, session.publicKeyFingerprint);
  assert.equal(Date.parse(session.expiresAt) - NOW, 3_600_000);
  assert.equal(sessionGrantDigest(session), session.digest);
  assert.equal(session.remainingTotalStroops, '1000000');
  assert.equal(session.nextSequence, 1);
});

test('mainnet sessions are refused without explicit opt in', () => {
  const manager = new SessionManager();
  assert.throws(() => manager.issue(valueConfig({ network: 'mainnet' }), NOW),
    err => err.code === 'MAINNET_NOT_ENABLED');
  const mainnet = new SessionManager({ allowMainnet: true });
  assert.equal(mainnet.issue(valueConfig({ network: 'mainnet' }), NOW).network, 'mainnet');
  assert.throws(() => createSessionGrant(valueConfig({ network: 'futurenet' }), NOW),
    err => err.code === 'INVALID_NETWORK');
});

test('a session can never hold approval, issuance, policy or admin scope', () => {
  for (const permission of FORBIDDEN_SESSION_PERMISSIONS) {
    assert.throws(
      () => createSessionGrant(readConfig({ permissions: [permission] }), NOW),
      err => err.code === 'PERMISSION_FORBIDDEN', permission);
  }
  assert.throws(() => createSessionGrant(readConfig({ permissions: ['payout:*'] }), NOW),
    err => err.code === 'PERMISSION_FORBIDDEN');
  assert.throws(() => createSessionGrant(readConfig({ permissions: ['teleport'] }), NOW),
    err => err.code === 'UNKNOWN_PERMISSION');
  assert.throws(() => createSessionGrant(readConfig({ permissions: [] }), NOW),
    err => err.code === 'INVALID_PERMISSIONS');
});

test('value moving sessions must be bound to a session key', () => {
  assert.throws(() => createSessionGrant(valueConfig({
    publicKeyPem: undefined, sessionKeyId: 'unbound-till',
  }), NOW), err => err.code === 'SESSION_KEY_REQUIRED');
  // The same scope read only may be identifier only.
  const grant = createSessionGrant(readConfig(), NOW);
  assert.equal(grant.publicKeyPem, null);
  assert.equal(grant.sessionKeyId, 'till-reader-1');
});

test('value moving sessions require destinations and every cap', () => {
  const missing = [
    [{ allowedDestinations: undefined }, 'INVALID_FIELD'],
    [{ allowedDestinations: [] }, 'INVALID_FIELD'],
    [{ maxAmountPerActionStroops: undefined }, 'CAP_REQUIRED'],
    [{ maxTotalAmountStroops: undefined }, 'CAP_REQUIRED'],
    [{ velocity: undefined }, 'CAP_REQUIRED'],
    [{ velocity: { windowMs: 0, maxCount: 1, maxAmountStroops: 1n } }, 'INVALID_VELOCITY'],
    [{ maxAmountPerActionStroops: 0n }, 'INVALID_AMOUNT'],
    [{ maxUses: 0 }, 'INVALID_MAX_USES'],
  ];
  for (const [over, code] of missing) {
    assert.throws(() => createSessionGrant(valueConfig(over), NOW),
      err => err.code === code, JSON.stringify(Object.keys(over)));
  }
  assert.throws(() => createSessionGrant(valueConfig({ allowedDestinations: ['G*'] }), NOW),
    err => err.code === 'WILDCARD_NOT_ALLOWED');
});

test('raw secret and private key material are refused at issuance', () => {
  assert.throws(() => createSessionGrant(valueConfig({ secretKey: 'anything' }), NOW),
    err => err.code === 'RAW_SECRET_REFUSED');
  const privatePem = KEYS.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  assert.throws(() => createSessionGrant(valueConfig({ publicKeyPem: privatePem }), NOW),
    err => err.code === 'RAW_SECRET_REFUSED');
  assert.throws(() => createSessionGrant(valueConfig({
    sessionKeyId: `S${'A'.repeat(55)}`,
  }), NOW), err => err.code === 'RAW_SECRET_REFUSED');
});

test('non Ed25519 and unparseable session keys are refused', () => {
  const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const ecPem = ec.publicKey.export({ type: 'spki', format: 'pem' }).toString();
  assert.throws(() => createSessionGrant(valueConfig({ publicKeyPem: ecPem }), NOW),
    err => err.code === 'INVALID_PUBLIC_KEY');
  assert.throws(() => createSessionGrant(valueConfig({ publicKeyPem: 'not a key' }), NOW),
    err => err.code === 'INVALID_PUBLIC_KEY');
});

test('ttl ceiling, past expiry and inverted validity window are refused', () => {
  assert.throws(() => createSessionGrant(valueConfig({ ttlMs: 25 * 3_600_000 }), NOW),
    err => err.code === 'TTL_OVER_LIMIT');
  assert.throws(() => new SessionManager({ maxTtlMs: 8 * 24 * 3_600_000 }),
    err => err.code === 'INVALID_TTL');
  assert.throws(() => createSessionGrant(valueConfig({ ttlMs: undefined, expiresAt: NOW - 1 }), NOW),
    err => err.code === 'SESSION_EXPIRED');
  assert.throws(() => createSessionGrant(valueConfig({
    ttlMs: 60_000, notBefore: NOW + 60_000,
  }), NOW), err => err.code === 'INVALID_TIME');
});

test('authorize consumes sequence, nonce, spend and audits the action', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const receipt = manager.authorize(session.id, payout(session, {
    amountStroops: '250000',
  }), NOW + 1_000);
  assert.equal(receipt.permission, 'payout:request');
  assert.equal(receipt.amountStroops, '250000');
  assert.equal(receipt.spentStroops, '250000');
  assert.equal(receipt.remainingTotalStroops, '750000');
  assert.equal(receipt.nextSequence, 2);
  assert.equal(receipt.status, 'ACTIVE');
  assert.match(receipt.digest, /^[0-9a-f]{64}$/);
  assert.deepEqual(manager.audit.map(e => e.type),
    ['SESSION_ISSUED', 'SESSION_ACTION_AUTHORIZED']);
  assert.equal(manager.verifyAudit().ok, true);
});

test('read only session authorizes inspection and refuses an amount', () => {
  const manager = new SessionManager();
  const session = manager.issue(readConfig(), NOW);
  const inspect = { permission: 'payment:inspect', nonce: 'nonce-read-1', sequence: 1 };
  assert.throws(() => manager.authorize(session.id,
    { ...inspect, amountStroops: 5n }, NOW + 1),
  err => err.code === 'AMOUNT_NOT_ALLOWED_FOR_PERMISSION');
  // The denial burned neither the nonce nor the sequence.
  const receipt = manager.authorize(session.id, inspect, NOW + 2);
  assert.equal(receipt.amountStroops, '0');
  assert.equal(receipt.remainingTotalStroops, null);
});

test('ungranted and forbidden permissions are denied with every reason', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const ungranted = manager.evaluate(session.id, signed(session, {
    permission: 'refund:request', destination: DEST, amountStroops: 1n,
    nonce: 'nonce-scope-1', sequence: 1,
  }), NOW + 1);
  assert.equal(ungranted.allowed, false);
  assert.ok(ungranted.reasons.includes('PERMISSION_NOT_GRANTED'));
  const forbidden = manager.evaluate(session.id, signed(session, {
    permission: 'payout:approve', destination: DEST, amountStroops: 1n,
    nonce: 'nonce-scope-2', sequence: 1,
  }), NOW + 1);
  assert.ok(forbidden.reasons.includes('PERMISSION_FORBIDDEN'));
});

test('destination and asset allowlists are exact', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  assert.throws(() => manager.authorize(session.id,
    payout(session, { destination: DEST_B }), NOW + 1),
  err => err.code === 'DESTINATION_NOT_ALLOWED');
  assert.throws(() => manager.authorize(session.id,
    payout(session, { asset: 'USDC' }), NOW + 2),
  err => err.code === 'ASSET_NOT_ALLOWED');
  assert.throws(() => manager.authorize(session.id,
    payout(session, { destination: undefined }), NOW + 3),
  err => err.code === 'DESTINATION_REQUIRED');
});

test('per action cap is enforced to the stroop', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  assert.throws(() => manager.authorize(session.id,
    payout(session, { amountStroops: 400_001n }), NOW + 1),
  err => err.code === 'AMOUNT_OVER_PER_ACTION_CAP');
  const receipt = manager.authorize(session.id,
    payout(session, { amountStroops: 400_000n }), NOW + 2);
  assert.equal(receipt.amountStroops, '400000');
});

test('lifetime total cap accumulates across actions', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({
    maxTotalAmountStroops: 700_000n,
    velocity: { windowMs: 60_000, maxCount: 10, maxAmountStroops: 10_000_000n },
  }), NOW);
  manager.authorize(session.id, payout(session, { amountStroops: 400_000n }), NOW + 1);
  manager.authorize(session.id, payout(session, {
    amountStroops: 300_000n, nonce: 'nonce-0002', sequence: 2,
  }), NOW + 2);
  assert.equal(manager.get(session.id, NOW + 3).status, 'EXHAUSTED');
  assert.throws(() => manager.authorize(session.id, payout(session, {
    amountStroops: 1n, nonce: 'nonce-0003', sequence: 3,
  }), NOW + 3), err => err.code === 'AMOUNT_OVER_TOTAL_CAP');
});

test('velocity count cap blocks bursts and frees after the window', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  manager.authorize(session.id, payout(session), NOW + 1_000);
  manager.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 2,
  }), NOW + 2_000);
  const third = payout(session, { nonce: 'nonce-0003', sequence: 3 });
  assert.throws(() => manager.authorize(session.id, third, NOW + 3_000),
    err => err.code === 'VELOCITY_COUNT_EXCEEDED');
  // Same nonce and sequence succeed once the window slides past.
  const receipt = manager.authorize(session.id, third, NOW + 62_000);
  assert.equal(receipt.sequence, 3);
});

test('velocity amount cap blocks bursts and frees after the window', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({
    velocity: { windowMs: 60_000, maxCount: 10, maxAmountStroops: 500_000n },
  }), NOW);
  manager.authorize(session.id, payout(session, { amountStroops: 400_000n }), NOW + 1_000);
  const next = payout(session, {
    amountStroops: 200_000n, nonce: 'nonce-0002', sequence: 2,
  });
  assert.throws(() => manager.authorize(session.id, next, NOW + 2_000),
    err => err.code === 'VELOCITY_AMOUNT_EXCEEDED');
  assert.equal(manager.authorize(session.id, next, NOW + 62_000).sequence, 2);
});

test('expiry boundary is strict: the expiry instant itself is dead', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({ ttlMs: 60_000 }), NOW);
  manager.authorize(session.id, payout(session), NOW + 59_999);
  assert.throws(() => manager.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 2,
  }), NOW + 60_000), err => err.code === 'SESSION_EXPIRED');
  assert.equal(manager.get(session.id, NOW + 60_000).status, 'EXPIRED');
});

test('notBefore sessions cannot act early and can act at the instant', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({ notBefore: NOW + 10_000 }), NOW);
  assert.equal(manager.get(session.id, NOW).status, 'NOT_YET_VALID');
  const action = payout(session);
  assert.throws(() => manager.authorize(session.id, action, NOW + 9_999),
    err => err.code === 'SESSION_NOT_YET_VALID');
  assert.equal(manager.authorize(session.id, action, NOW + 10_000).sequence, 1);
});

test('revoke is immediate, permanent and idempotent', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  manager.authorize(session.id, payout(session), NOW + 1);
  const revoked = manager.revoke(session.id,
    { by: 'operator-a', reason: 'till_lost' }, NOW + 2);
  assert.equal(revoked.status, 'REVOKED');
  assert.equal(revoked.alreadyRevoked, false);
  assert.equal(revoked.revokeReason, 'till_lost');
  const again = manager.revoke(session.id, { by: 'operator-a' }, NOW + 3);
  assert.equal(again.alreadyRevoked, true);
  assert.equal(again.revokeReason, 'till_lost');
  assert.throws(() => manager.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 2,
  }), NOW + 4), err => err.code === 'SESSION_REVOKED');
  assert.equal(manager.list({ status: 'REVOKED' }, NOW + 4).length, 1);
  assert.equal(manager.verifyAudit().ok, true);
});

test('revokeAll kills one operator, bumps the epoch, spares others', () => {
  const manager = new SessionManager();
  const a1 = manager.issue(valueConfig(), NOW);
  const a2 = manager.issue(readConfig(), NOW);
  const b1 = manager.issue(readConfig({ operatorId: 'operator-b' }), NOW);
  const result = manager.revokeAll('operator-a',
    { by: 'guardian-a', reason: 'compromise' }, NOW + 1);
  assert.equal(result.epoch, 1);
  assert.deepEqual([...result.revokedSessionIds].sort(), [a1.id, a2.id].sort());
  assert.throws(() => manager.authorize(a1.id, payout(a1), NOW + 2),
    err => err.reasons.includes('SESSION_REVOKED')
      && err.reasons.includes('SESSION_EPOCH_REVOKED'));
  assert.equal(manager.authorize(b1.id, {
    permission: 'payment:inspect', nonce: 'nonce-b-0001', sequence: 1,
  }, NOW + 2).sequence, 1);
  // A fresh session issues at the new epoch and works.
  const a3 = manager.issue(valueConfig(), NOW + 3);
  assert.equal(a3.epoch, 1);
  assert.equal(manager.authorize(a3.id, payout(a3), NOW + 4).sequence, 1);
});

test('nonce replay is denied even with the next sequence', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const first = payout(session);
  manager.authorize(session.id, first, NOW + 1);
  assert.throws(() => manager.authorize(session.id, payout(session, {
    sequence: 2,
  }), NOW + 2), err => err.code === 'NONCE_REPLAY');
  const exactReplay = manager.evaluate(session.id, first, NOW + 2);
  assert.ok(exactReplay.reasons.includes('NONCE_REPLAY'));
  assert.ok(exactReplay.reasons.includes('SEQUENCE_REPLAY'));
});

test('sequence gap is denied and burns nothing', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  assert.throws(() => manager.authorize(session.id,
    payout(session, { sequence: 3 }), NOW + 1),
  err => err.code === 'SEQUENCE_GAP');
  assert.equal(manager.authorize(session.id, payout(session), NOW + 2).sequence, 1);
  assert.throws(() => manager.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 0,
  }), NOW + 3), err => err.code === 'INVALID_SEQUENCE');
  assert.throws(() => manager.authorize(session.id, payout(session, {
    nonce: 'short', sequence: 2,
  }), NOW + 4), err => err.code === 'INVALID_NONCE');
});

test('signature is required and must come from the bound key', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const unsigned = {
    permission: 'payout:request', destination: DEST, amountStroops: 1n,
    nonce: 'nonce-sig-1', sequence: 1,
  };
  assert.throws(() => manager.authorize(session.id, unsigned, NOW + 1),
    err => err.code === 'SIGNATURE_REQUIRED');
  const stranger = keypair();
  assert.throws(() => manager.authorize(session.id,
    signed(session, unsigned, stranger.privateKey), NOW + 2),
  err => err.code === 'SIGNATURE_INVALID');
  assert.throws(() => manager.authorize(session.id,
    { ...unsigned, signature: 'AAAA' }, NOW + 3),
  err => err.code === 'SIGNATURE_INVALID');
  assert.equal(manager.authorize(session.id, signed(session, unsigned), NOW + 4).sequence, 1);
});

test('signature binds amount, destination, nonce and sequence', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig({
    allowedDestinations: [DEST, DEST_B],
  }), NOW);
  const action = payout(session);
  for (const tampered of [
    { ...action, amountStroops: 100_001n },
    { ...action, destination: DEST_B },
    { ...action, nonce: 'nonce-other' },
    { ...action, sequence: 2 },
    { ...action, permission: 'payment:inspect', amountStroops: 0n },
  ]) {
    const verdict = manager.evaluate(session.id, tampered, NOW + 1);
    assert.ok(verdict.reasons.includes('SIGNATURE_INVALID'),
      JSON.stringify(Object.keys(tampered)));
  }
  assert.notEqual(sessionActionDigest(session, action),
    sessionActionDigest(session, { ...action, amountStroops: 1n }));
  assert.equal(manager.authorize(session.id, action, NOW + 2).sequence, 1);
});

test('maxUses exhausts the session across scopes', () => {
  const manager = new SessionManager();
  const session = manager.issue(readConfig({ maxUses: 1 }), NOW);
  manager.authorize(session.id, {
    permission: 'payment:inspect', nonce: 'nonce-use-1', sequence: 1,
  }, NOW + 1);
  assert.equal(manager.get(session.id, NOW + 2).status, 'EXHAUSTED');
  assert.throws(() => manager.authorize(session.id, {
    permission: 'proof:read', nonce: 'nonce-use-2', sequence: 2,
  }, NOW + 2), err => err.code === 'MAX_USES_EXHAUSTED');
});

test('a denied action burns no nonce, sequence, use or spend', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  assert.throws(() => manager.authorize(session.id,
    payout(session, { amountStroops: 999_999n }), NOW + 1),
  err => err.reasons.includes('AMOUNT_OVER_PER_ACTION_CAP'));
  const view = manager.get(session.id, NOW + 2);
  assert.equal(view.uses, 0);
  assert.equal(view.spentStroops, '0');
  assert.equal(view.nextSequence, 1);
  assert.equal(manager.authorize(session.id, payout(session), NOW + 3).sequence, 1);
  assert.ok(manager.audit.some(e => e.type === 'SESSION_ACTION_DENIED'));
});

test('rotation replaces the grant, revokes the old, resets sequence', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  manager.authorize(session.id, payout(session), NOW + 1);
  const rotated = manager.rotate(session.id, { ttlMs: 1_800_000 }, NOW + 2);
  assert.notEqual(rotated.session.id, session.id);
  assert.equal(rotated.session.status, 'ACTIVE');
  assert.equal(rotated.session.nextSequence, 1);
  assert.equal(manager.get(session.id, NOW + 2).status, 'REVOKED');
  assert.throws(() => manager.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 2,
  }), NOW + 3), err => err.code === 'SESSION_REVOKED');
  // The fresh grant can reuse nonce and sequence space safely: it is a
  // different grant digest, so the old signature does not carry over.
  assert.throws(() => manager.authorize(rotated.session.id, payout(session), NOW + 3),
    err => err.code === 'SIGNATURE_INVALID');
  assert.equal(manager.authorize(rotated.session.id,
    payout(rotated.session), NOW + 4).sequence, 1);
  assert.equal(manager.verifyAudit().ok, true);
});

test('rotation cannot widen scope and failure keeps the old session', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const widenings = [
    { permissions: ['payout:request', 'refund:request'] },
    { allowedDestinations: [DEST, DEST_B] },
    { maxAmountPerActionStroops: 400_001n },
    { maxTotalAmountStroops: 1_000_001n },
    { velocity: { windowMs: 60_000, maxCount: 3, maxAmountStroops: 700_000n } },
    { velocity: { windowMs: 30_000, maxCount: 2, maxAmountStroops: 700_000n } },
  ];
  for (const over of widenings) {
    assert.throws(() => manager.rotate(session.id, over, NOW + 1),
      err => err.code === 'ROTATION_WIDENS_SCOPE', JSON.stringify(Object.keys(over)));
  }
  assert.equal(manager.get(session.id, NOW + 2).status, 'ACTIVE');
  assert.equal(manager.authorize(session.id, payout(session), NOW + 3).sequence, 1);
  // Narrowing rotation is allowed.
  const narrowed = manager.rotate(session.id, {
    permissions: ['payment:inspect'], maxAmountPerActionStroops: 1n,
    maxTotalAmountStroops: 1n,
    velocity: { windowMs: 120_000, maxCount: 1, maxAmountStroops: 1n },
  }, NOW + 4);
  assert.deepEqual([...narrowed.session.permissions], ['payment:inspect']);
});

test('revoked or expired sessions cannot be rotated back to life', () => {
  const manager = new SessionManager();
  const revoked = manager.issue(valueConfig(), NOW);
  manager.revoke(revoked.id, { by: 'operator-a' }, NOW + 1);
  assert.throws(() => manager.rotate(revoked.id, {}, NOW + 2),
    err => err.code === 'SESSION_REVOKED');
  const expiring = manager.issue(valueConfig({ ttlMs: 1_000 }), NOW + 2);
  assert.throws(() => manager.rotate(expiring.id, {}, NOW + 1_002),
    err => err.code === 'SESSION_EXPIRED');
});

test('snapshot restore preserves spend, replay state, revocation, epoch', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  const doomed = manager.issue(readConfig(), NOW);
  manager.authorize(session.id, payout(session, { amountStroops: 300_000n }), NOW + 1);
  manager.revoke(doomed.id, { by: 'operator-a', reason: 'retired' }, NOW + 2);
  manager.revokeAll('operator-b', { by: 'guardian-a' }, NOW + 3);

  const restored = restoreSessionManager(
    JSON.parse(JSON.stringify(manager.snapshot(NOW + 4))));
  const view = restored.get(session.id, NOW + 5);
  assert.equal(view.spentStroops, '300000');
  assert.equal(view.nextSequence, 2);
  assert.equal(restored.get(doomed.id, NOW + 5).status, 'REVOKED');
  assert.throws(() => restored.authorize(session.id, payout(session), NOW + 6),
    err => err.reasons.includes('NONCE_REPLAY'));
  assert.equal(restored.authorize(session.id, payout(session, {
    nonce: 'nonce-0002', sequence: 2,
  }), NOW + 7).spentStroops, '400000');
  assert.equal(restored.verifyAudit().ok, true);
  // Epoch survived: operator-b sessions issue at epoch 1 after restore.
  assert.equal(restored.issue(readConfig({ operatorId: 'operator-b' }), NOW + 8).epoch, 1);
});

test('tampered snapshots fail closed: grant, audit and spend', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  manager.authorize(session.id, payout(session), NOW + 1);
  const clean = () => JSON.parse(JSON.stringify(manager.snapshot(NOW + 2)));

  const widenedCap = clean();
  widenedCap.sessions[0].grant.maxTotalAmountStroops = '999999999';
  assert.throws(() => restoreSessionManager(widenedCap),
    err => err.code === 'GRANT_DIGEST_MISMATCH');

  const editedAudit = clean();
  editedAudit.audit[0].actorId = 'mallory';
  assert.throws(() => restoreSessionManager(editedAudit),
    err => err.code === 'SNAPSHOT_INVALID');

  const truncatedAudit = clean();
  truncatedAudit.audit = truncatedAudit.audit.slice(0, 1);
  assert.throws(() => restoreSessionManager(truncatedAudit),
    err => err.code === 'SNAPSHOT_INVALID');

  const erasedSpend = clean();
  erasedSpend.sessions[0].state.spentStroops = '0';
  assert.throws(() => restoreSessionManager(erasedSpend),
    err => err.code === 'SNAPSHOT_INVALID');

  const resurrected = clean();
  resurrected.sessions[0].state.usedNonces = [];
  assert.throws(() => restoreSessionManager(resurrected),
    err => err.code === 'SNAPSHOT_INVALID');

  assert.throws(() => restoreSessionManager({ version: 2 }),
    err => err.code === 'SNAPSHOT_INVALID');
});

test('clock rollback beyond skew refuses authorization, burns nothing', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  manager.authorize(session.id, payout(session), NOW + 10_000);
  const next = payout(session, { nonce: 'nonce-0002', sequence: 2 });
  assert.throws(() => manager.authorize(session.id, next, NOW + 1_000),
    err => err.code === 'CLOCK_ROLLBACK');
  assert.ok(manager.evaluate(session.id, next, NOW + 1_000)
    .reasons.includes('CLOCK_ROLLBACK'));
  // Within the 5 second skew allowance the same action still works.
  assert.equal(manager.authorize(session.id, next, NOW + 6_000).sequence, 2);
});

test('pure evaluation detects a tampered grant and reports state', () => {
  const grant = createSessionGrant(readConfig(), NOW);
  const action = { permission: 'proof:read', nonce: 'nonce-pure-1', sequence: 1 };
  const verdict = evaluateSessionAction(grant, {}, action, NOW + 1);
  assert.equal(verdict.decision, 'ALLOW');
  const tampered = { ...grant, maxUses: 99 };
  const denied = evaluateSessionAction(tampered, {}, action, NOW + 1);
  assert.equal(denied.decision, 'DENY');
  assert.ok(denied.reasons.includes('GRANT_DIGEST_MISMATCH'));
  const revoked = evaluateSessionAction(grant, { revoked: true }, action, NOW + 1);
  assert.ok(revoked.reasons.includes('SESSION_REVOKED'));
});

test('unknown sessions and key or network mismatch are refused', () => {
  const manager = new SessionManager();
  const session = manager.issue(valueConfig(), NOW);
  assert.throws(() => manager.get('ses_missing', NOW),
    err => err.code === 'UNKNOWN_SESSION');
  assert.throws(() => manager.authorize('ses_missing', payout(session), NOW),
    err => err.code === 'UNKNOWN_SESSION');
  assert.throws(() => manager.revoke('ses_missing', { by: 'operator-a' }, NOW),
    err => err.code === 'UNKNOWN_SESSION');
  const wrongKey = manager.evaluate(session.id,
    { ...payout(session), sessionKeyId: 'someone-else' }, NOW + 1);
  assert.ok(wrongKey.reasons.includes('SESSION_KEY_MISMATCH'));
  const wrongNetwork = manager.evaluate(session.id,
    { ...payout(session), network: 'mainnet' }, NOW + 1);
  assert.ok(wrongNetwork.reasons.includes('NETWORK_MISMATCH'));
  assert.equal(manager.list({ operatorId: 'operator-a' }, NOW).length, 1);
  assert.equal(manager.list({ operatorId: 'nobody' }, NOW).length, 0);
});
