// Inspector, cheat panel and receipt log tests, added 25 December 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectPayment } from '../src/inspector.mjs';
import { runCheatPanel } from '../src/cheats.mjs';
import {
  appendReceipt, parseReceiptLog, seenTxHashes, serializeReceiptCsv, serializeReceiptLog, verifyReceiptLog,
} from '../src/receipt-log.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const expectation = {
  poolContractId: POOL, customerId: 7, amount: 500n, asset: 'native', memo: 'INV-7',
};
const goodEvent = {
  txHash: 'tx1', eventIndex: 0, from: 'GCUSTOMER', to: POOL,
  asset: 'native', amount: 500n, muxedId: 7n,
};
const obs = (events, over = {}) => ({ txHash: 'tx1', ledger: 90, memo: 'INV-7', events, ...over });

test('inspector pays exact match and reports every check', () => {
  const r = inspectPayment(obs([goodEvent]), expectation);
  assert.equal(r.verdict, 'PAID');
  assert.deepEqual(r.checks, {
    duplicate: false, pool: true, customer: true, asset: true, tokenContract: true,
    amount: true, memo: true, expiry: true,
  });
});

test('inspector verdicts name the exact failure', () => {
  const cases = [
    ['PARTIAL_PAYMENT', obs([{ ...goodEvent, amount: 499n }])],
    ['OVERPAYMENT', obs([{ ...goodEvent, amount: 501n }])],
    ['WRONG_ASSET', obs([{ ...goodEvent, asset: 'USDC' }])],
    ['WRONG_CUSTOMER', obs([{ ...goodEvent, muxedId: 8n }])],
    ['WRONG_CUSTOMER', obs([{ ...goodEvent, muxedId: null }])],
    ['WRONG_POOL', obs([{ ...goodEvent, to: 'CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY' }])],
    ['MEMO_MISMATCH', obs([goodEvent], { memo: 'INV-999' })],
    ['MEMO_MISMATCH', obs([goodEvent], { memo: undefined })],
    ['NO_TRANSFER', obs([])],
    ['INVALID', { events: [goodEvent] }],
  ];
  for (const [verdict, observation] of cases) {
    const r = inspectPayment(observation, expectation);
    assert.equal(r.verdict, verdict, verdict);
    assert.equal(r.paid, false, verdict);
  }
});

test('inspector recognises refund and duplicate, never as payment', () => {
  const refund = inspectPayment(obs([{
    ...goodEvent, from: POOL, to: 'GCUSTOMER', muxedId: null,
  }]), expectation);
  assert.equal(refund.verdict, 'REFUNDED');
  assert.equal(refund.paid, false);
  const dup = inspectPayment(obs([goodEvent]), expectation, new Set(['tx1']));
  assert.equal(dup.verdict, 'DUPLICATE');
  assert.equal(dup.paid, false);
});

test('inspector expiry and tolerance are explicit, exact by default', () => {
  const expiring = { ...expectation, expiresAtLedger: 100 };
  assert.equal(inspectPayment(obs([goodEvent], { ledger: 101 }), expiring).verdict, 'EXPIRED');
  assert.equal(inspectPayment(obs([goodEvent], { ledger: undefined }), expiring).verdict, 'EXPIRED');
  assert.equal(inspectPayment(obs([{ ...goodEvent, amount: 499n }]), expectation).paid, false);
  const tolerant = { ...expectation, toleranceStroops: 5n };
  const r = inspectPayment(obs([{ ...goodEvent, amount: 499n }]), tolerant);
  assert.equal(r.verdict, 'PAID_WITHIN_TOLERANCE');
  assert.equal(inspectPayment(obs([{ ...goodEvent, amount: 494n }]), tolerant).verdict, 'PARTIAL_PAYMENT');
  assert.equal(inspectPayment(obs([goodEvent]), { ...expectation, amount: 0n }).verdict, 'INVALID');
  assert.equal(inspectPayment(obs([goodEvent]), { ...expectation, amount: 'lots' }).verdict, 'INVALID');
});

test('inspector parses raw SAC event shapes like the chain returns', () => {
  const raw = [{
    topics: ['transfer', 'GCUSTOMER', POOL, 'native'],
    data: { amount: 500n, to_muxed_id: 7n },
  }];
  assert.equal(inspectPayment(obs(raw), expectation).verdict, 'PAID');
});

test('cheat panel: control pays, every cheat refused', () => {
  const result = runCheatPanel();
  assert.equal(result.controlPaid, true);
  assert.equal(result.cheatsRun, 15);
  assert.equal(result.cheatsRefused, 15);
  assert.equal(result.chainOk, true);
  assert.equal(result.pass, true);
  for (const c of result.cases.filter(x => !x.control)) {
    assert.equal(c.paid, false, c.name);
  }
});

test('receipt log chains, serialises and detects tampering at the entry', () => {
  let log = [];
  log = appendReceipt(log, { txHash: 'a', verdict: 'PAID', customerId: 7, amount: 500n, asset: 'native', at: '2026-12-25T00:00:00.000Z' });
  log = appendReceipt(log, { txHash: 'b', verdict: 'PARTIAL_PAYMENT', customerId: 8, amount: 500n, asset: 'native', at: '2026-12-25T00:01:00.000Z' });
  log = appendReceipt(log, { txHash: 'c', verdict: 'PAID', customerId: 9, amount: 700n, asset: 'native', at: '2026-12-25T00:02:00.000Z' });
  assert.deepEqual(verifyReceiptLog(log), { ok: true, entries: 3, headHash: log[2].hash });
  assert.deepEqual(parseReceiptLog(serializeReceiptLog(log)), log);
  assert.deepEqual([...seenTxHashes(log)].sort(), ['a', 'c']);
  const csv = serializeReceiptCsv(log);
  assert.equal(csv.trim().split('\n').length, 4);
  assert.ok(csv.startsWith('seq,tx_hash,verdict'));
  assert.ok(csv.includes('"a","PAID","7","500"'));

  const edited = log.map((e, i) => (i === 1 ? { ...e, verdict: 'PAID' } : e));
  assert.deepEqual(verifyReceiptLog(edited), { ok: false, brokenAt: 1, reason: 'hash_mismatch' });
  const deleted = [log[0], log[2]];
  assert.equal(verifyReceiptLog(deleted).ok, false);
  const reordered = [log[1], log[0], log[2]];
  assert.equal(verifyReceiptLog(reordered).ok, false);
  const forged = [...log, { ...log[2], seq: 3, txHash: 'd' }];
  assert.equal(verifyReceiptLog(forged).ok, false);
});

test('receipt log refuses malformed receipts', () => {
  assert.throws(() => appendReceipt([], { verdict: 'PAID' }));
  assert.throws(() => appendReceipt([], { txHash: 'a' }));
  assert.equal(verifyReceiptLog('nope').ok, false);
  assert.deepEqual(verifyReceiptLog([]), { ok: true, entries: 0, headHash: '0'.repeat(64) });
});
