import { test } from 'node:test'; import assert from 'node:assert/strict';
import { generatePqHolder, signPqAction, verifyPqQuorum, pqFingerprint, PQ_ALGORITHM } from '../src/pq-vault.mjs';
import { reconcileVolume, merchantDay } from '../src/volume.mjs';

const holders = ['John Samuel', 'Paul', 'Operator'].map(generatePqHolder);
const registry = holders.map(({ holder, publicKeySpki, fingerprint }) => ({ holder, publicKeySpki, fingerprint }));
const action = i => ({ kind: ['withdrawal_release', 'root_activation', 'guardian_rotation', 'pause', 'unpause'][i % 5],
  network: 'testnet', pool: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  amountStroops: String(1000000 + i * 7919), destination: 'GDEST' + (i % 50),
  nonce: 'nonce-' + i + '-pqvault', expiresAt: '2027-01-01T00:00:00Z' });
const NOW = Date.parse('2026-12-29T20:00:00Z');

for (let i = 0; i < 300; i++) test(`ml-dsa quorum matrix ${i}`, () => {
  const a = action(i);
  const sigs = [signPqAction(holders[i % 3], a), signPqAction(holders[(i + 1) % 3], a)];
  const r = verifyPqQuorum(registry, a, sigs, new Set(), NOW);
  assert.equal(r.ok, true); assert.equal(r.algorithm, PQ_ALGORITHM);
  assert.equal(r.holders.length, 2);
  // tampered amount breaks both signatures
  assert.throws(() => verifyPqQuorum(registry, { ...a, amountStroops: String(BigInt(a.amountStroops) + 1n) }, sigs, new Set(), NOW), /quorum/i);
});
for (let i = 0; i < 300; i++) test(`merchant volume matrix ${i}`, () => {
  const count = 100 + (i % 50) * 20;
  const { invoices, payments } = merchantDay(count, 'POOL' + (i % 7));
  const r = reconcileVolume(invoices, payments);
  assert.equal(r.booksBalance, true);
  assert.equal(r.paid + r.quarantined + r.open, count);
  assert.ok(r.fakeRefused > 0 && r.replayRefused > 0 && r.quarantined > 0);
});
test('pq single holder cannot release', () => {
  assert.throws(() => verifyPqQuorum(registry, action(9991), [signPqAction(holders[0], action(9991))], new Set(), NOW), /quorum/i);
});
test('pq duplicate holder signatures do not make quorum', () => {
  const a = action(9992); const s = signPqAction(holders[0], a);
  assert.throws(() => verifyPqQuorum(registry, a, [s, s], new Set(), NOW), /quorum/i);
});
test('pq replay nonce refused', () => {
  const a = action(9993); const seen = new Set();
  const sigs = [signPqAction(holders[0], a), signPqAction(holders[1], a)];
  verifyPqQuorum(registry, a, sigs, seen, NOW);
  assert.throws(() => verifyPqQuorum(registry, a, sigs, seen, NOW), /nonce/i);
});
test('pq expired action refused', () => {
  const a = { ...action(9994), expiresAt: '2026-01-01T00:00:00Z' };
  assert.throws(() => verifyPqQuorum(registry, a, [signPqAction(holders[0], a), signPqAction(holders[1], a)], new Set(), NOW), /expired/i);
});
test('pq mainnet refused', () => {
  assert.throws(() => signPqAction(holders[0], { ...action(9995), network: 'mainnet' }), /testnet/i);
});
test('pq fingerprint binds public key', () => {
  for (const h of holders) assert.equal(pqFingerprint(h.publicKeySpki), h.fingerprint);
  assert.equal(new Set(holders.map(h => h.fingerprint)).size, 3);
});
test('pq forged signature refused', () => {
  const a = action(9996);
  const bad = { holder: 'Paul', fingerprint: registry[1].fingerprint, signature: Buffer.alloc(3309, 7).toString('base64') };
  assert.throws(() => verifyPqQuorum(registry, a, [signPqAction(holders[0], a), bad], new Set(), NOW), /quorum/i);
});
test('volume day book balances at 10000 invoices', () => {
  const { invoices, payments } = merchantDay(10000);
  const r = reconcileVolume(invoices, payments);
  assert.equal(r.paid, 8000); assert.equal(r.quarantined, 1000);
  assert.equal(r.fakeRefused, 1000); assert.equal(r.replayRefused, 1000);
  assert.equal(r.booksBalance, true);
});
