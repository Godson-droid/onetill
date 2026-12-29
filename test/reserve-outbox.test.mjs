import test from 'node:test';
import assert from 'node:assert/strict';
import { sealBook, openScoped, splitSecret, combineShares } from '../src/reserve.mjs';
import { createOutbox, appendEvent, snapshotOutbox, restoreOutbox, recoverOutbox, outboxBooks } from '../src/outbox.mjs';

const HOLDERS = ['John Samuel', 'Paul', 'Operator'];
const warrant = ids => ({ customerIds: ids, reason: 'judge proof', expiresAt: '2027-01-01T00:00:00Z' });

// 240 sealed book cases: every pair of holders opens exactly the
// warranted customers and nothing else, across book sizes and assets.
for (let i = 0; i < 240; i++) {
  test(`reserve seal open scoped case ${i}`, () => {
    const n = 3 + (i % 17);
    const records = Array.from({ length: n }, (_, j) => ({
      customerId: j + 1, balanceStroops: String(1000 + i * 37 + j * 101),
      asset: ['XLM', 'USDC', 'USDT'][j % 3] }));
    const sealed = sealBook(records, HOLDERS);
    assert.equal(sealed.recordCount, n);
    assert.ok(!sealed.ciphertext.includes(Buffer.from('balanceStroops').toString('hex')));
    const pair = [sealed.shares[i % 3], sealed.shares[(i + 1) % 3]];
    const wanted = [1 + (i % n)];
    const opened = openScoped(sealed, pair, warrant(wanted), Date.parse('2026-12-29T00:00:00Z'));
    assert.deepEqual(opened.records, [records[wanted[0] - 1]]);
    assert.equal(opened.sealedCount, n - 1);
    assert.match(opened.auditHash, /^[0-9a-f]{64}$/);
    assert.throws(() => openScoped(sealed, [pair[0]], warrant(wanted),
      Date.parse('2026-12-29T00:00:00Z')), /at least two|threshold/);
    assert.throws(() => openScoped(sealed, pair,
      { ...warrant(wanted), expiresAt: '2020-01-01T00:00:00Z' },
      Date.parse('2026-12-29T00:00:00Z')), /expired/);
  });
}

test('reserve shares tamper and holder checks', () => {
  const sealed = sealBook([{ customerId: 7, balanceStroops: '2500000', asset: 'XLM' }], HOLDERS);
  const bad = { ...sealed.shares[0], y: '00'.repeat(32) };
  assert.throws(() => openScoped(sealed, [bad, sealed.shares[1]], warrant([7]),
    Date.parse('2026-12-29T00:00:00Z')), /checksum/);
  assert.throws(() => openScoped(sealed,
    [{ ...sealed.shares[0], holder: 'Stranger' }, sealed.shares[1]], warrant([7]),
    Date.parse('2026-12-29T00:00:00Z')), /holders/);
  const secret = Buffer.from('0123456789abcdef0123456789abcdef');
  const shares = splitSecret(secret);
  assert.deepEqual(combineShares([shares[2], shares[0]]), secret);
  assert.deepEqual(combineShares(shares), secret);
});

// 240 outage cases: offline append, crash snapshot, restore, replay
// exactly once however often recovery runs, books reconcile.
for (let i = 0; i < 240; i++) {
  test(`outbox outage recovery case ${i}`, () => {
    const box = createOutbox();
    const n = 2 + (i % 13);
    let expected = 0n;
    for (let j = 0; j < n; j++) {
      const amount = 500 + i * 11 + j * 77;
      const kind = j % 5 === 4 ? 'refund' : 'payment';
      const r = appendEvent(box, { id: `e${i}-${j}`, kind, customerId: 7,
        amountStroops: String(amount), asset: 'XLM', at: '2026-12-29T19:00:00Z' });
      assert.equal(r.appended, true);
      expected += BigInt(amount) * (kind === 'refund' ? -1n : 1n);
      const dup = appendEvent(box, { id: `e${i}-${j}`, kind, customerId: 7,
        amountStroops: String(amount), asset: 'XLM', at: '2026-12-29T19:00:00Z' });
      assert.equal(dup.duplicate, true);
    }
    const restored = restoreOutbox(snapshotOutbox(box));
    let applied = 0;
    const first = recoverOutbox(restored, () => applied++);
    const second = recoverOutbox(restored, () => applied++);
    assert.equal(first.appliedNow, n);
    assert.equal(second.appliedNow, 0);
    assert.equal(applied, n);
    assert.equal(outboxBooks(restored)['XLM:7'], expected.toString());
  });
}

test('outbox tamper refused whole', () => {
  const box = createOutbox();
  appendEvent(box, { id: 'a', kind: 'payment', customerId: 1, amountStroops: '100', asset: 'USDC', at: '2026-12-29T19:00:00Z' });
  const snap = JSON.parse(snapshotOutbox(box));
  snap.entries[0].event.amountStroops = '999999';
  assert.throws(() => restoreOutbox(JSON.stringify(snap)), /chain broken/);
  assert.throws(() => appendEvent(box, { id: 'b', kind: 'payment', customerId: 1,
    amountStroops: '0', asset: 'USDC', at: '2026-12-29T19:00:00Z' }), /positive/);
});
