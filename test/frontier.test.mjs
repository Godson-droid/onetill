import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteExactLanding, settleExactLanding, createDeviceKey, deviceChallenge, answerChallenge, verifyDevice, relayerSponsor, heartbeat, verifyHeartbeatChain, issueCheque, cashChequeEarly, settleCheque, issueOfflineSlip, verifyOfflineSlip, applyArrivalRules } from '../src/frontier.mjs';
const NOW = 1798572000000, DAY = 86400000;
const key = createDeviceKey();

for (let i = 0; i < 120; i++) test(`frontier exact landing ${i}`, () => {
  const inv = 1000000 + i * 7919;
  const q = quoteExactLanding({ invoiceStroops: inv, feeBps: i % 300, flatFeeStroops: i * 13, fxNumerator: 100 + (i % 7), fxDenominator: 100, expiresAt: NOW + DAY, now: NOW });
  const gross = inv + Number(q.residualStroops);
  assert.equal(settleExactLanding(q, gross, NOW).verdict, 'PAID');
  assert.equal(settleExactLanding(q, gross - 1, NOW).paid, false);
  assert.equal(settleExactLanding(q, gross + 1, NOW).paid, false);
  assert.equal(settleExactLanding(q, gross, NOW + DAY + 1).verdict, 'EXPIRED');
});
for (let i = 0; i < 120; i++) test(`frontier device relayer ${i}`, () => {
  const c = deviceChallenge();
  assert.equal(verifyDevice(key.publicKeyPem, c, answerChallenge(key.privateKeyPem, c)), true);
  assert.equal(verifyDevice(key.publicKeyPem, deviceChallenge(), answerChallenge(key.privateKeyPem, c)), false);
  const seen = new Set();
  const inv = { id: `inv-${i}`, amountStroops: String(1000 + i), expiresAt: NOW + DAY };
  assert.equal(relayerSponsor({ invoice: inv, feeStroops: 100, capStroops: 100, seen, now: NOW }).sponsored, true);
  assert.equal(relayerSponsor({ invoice: inv, feeStroops: 100, capStroops: 100, seen, now: NOW }).reason, 'REPLAY');
  assert.equal(relayerSponsor({ invoice: { ...inv, id: `x-${i}` }, feeStroops: 101, capStroops: 100, seen: new Set(), now: NOW }).reason, 'FEE_OVER_CAP');
});
for (let i = 0; i < 120; i++) test(`frontier heartbeat ${i}`, () => {
  const beats = []; let prev = 'GENESIS';
  for (let s = 0; s < 5; s++) { const b = heartbeat(key.privateKeyPem, { seq: s, at: NOW + s * 60000, prevHash: prev }); beats.push(b); prev = b.hash; }
  assert.equal(verifyHeartbeatChain(beats, key.publicKeyPem, { maxGapMs: 120000, now: NOW + 5 * 60000 }).alive, true);
  assert.equal(verifyHeartbeatChain(beats, key.publicKeyPem, { maxGapMs: 120000, now: NOW + 3600000 }).reason, 'STALE');
  const broken = beats.map(b => ({ ...b })); broken[2] = { ...broken[2], at: broken[2].at + i + 1 };
  assert.equal(verifyHeartbeatChain(broken, key.publicKeyPem, { maxGapMs: 120000, now: NOW }).alive, false);
});
for (let i = 0; i < 120; i++) test(`frontier cheque ${i}`, () => {
  const face = 5000000 + i * 104729;
  assert.throws(() => issueCheque({ id: 'bad', faceStroops: face, escrowStroops: face - 1, maturesAt: NOW + 30 * DAY }));
  const ch = issueCheque({ id: `ch-${i}`, faceStroops: face, escrowStroops: face, maturesAt: NOW + 30 * DAY });
  const early = cashChequeEarly(ch, NOW);
  assert.equal(early.ok, true); assert.ok(BigInt(early.payoutStroops) < BigInt(face));
  assert.equal(settleCheque(ch, NOW).reason, 'NOT_MATURE');
  assert.equal(settleCheque(ch, NOW + 30 * DAY).payoutStroops, String(face));
});
for (let i = 0; i < 120; i++) test(`frontier offline slip ${i}`, () => {
  const slip = issueOfflineSlip(key.privateKeyPem, { id: `slip-${i}`, payer: 'customer', payee: 'till', amountStroops: 1000 + i, balanceStroops: 100000, expiresAt: NOW + DAY, nonce: `n-${i}` });
  const seen = new Set();
  assert.equal(verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen, now: NOW }).ok, true);
  assert.equal(verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen, now: NOW }).reason, 'REPLAY');
  assert.equal(verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen: new Set(), spentStroops: 100000, now: NOW }).reason, 'OVERSPEND');
  assert.equal(verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen: new Set(), now: NOW + DAY + 1 }).reason, 'EXPIRED');
});
for (let i = 0; i < 120; i++) test(`frontier arrival rules ${i}`, () => {
  const amt = 2000000 + i * 15485863 % 9000000;
  const out = applyArrivalRules({ amountStroops: amt, asset: 'USDC', customerId: i },
    { expectedAsset: 'USDC', splits: [{ to: 'tax', bps: 500 }, { to: 'savings', bps: 1000 }], sweepAboveStroops: 1000000, sweepTo: 'vault', notify: 'till' });
  assert.equal(out.reconciles, true);
  assert.equal(out.actions.filter(a => a.amountStroops).reduce((s, a) => s + BigInt(a.amountStroops), 0n), BigInt(amt));
  assert.equal(applyArrivalRules({ amountStroops: amt, asset: 'XLM', customerId: i }, { expectedAsset: 'USDC' }).verdict, 'QUARANTINED');
});
test('frontier named limits hold', () => {
  assert.throws(() => quoteExactLanding({ invoiceStroops: 0, expiresAt: NOW + DAY, now: NOW }));
  assert.throws(() => issueOfflineSlip(key.privateKeyPem, { id: 'z', payer: 'a', payee: 'b', amountStroops: 10, balanceStroops: 9, expiresAt: NOW + DAY, nonce: 'z' }));
});
