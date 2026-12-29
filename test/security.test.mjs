// Security lane tests, added 26 December 2026: wrong amount quarantine
// in the inspector and the till, refund recognition with a receipt,
// and the receipt fields that carry the disposition.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { inspectPayment } from '../src/inspector.mjs';
import { matchInvoice } from '../src/onetill.mjs';
import { appendReceipt, verifyReceiptLog } from '../src/receipt-log.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const expectation = {
  poolContractId: POOL, customerId: 7, amount: 2_500_000n, asset: 'native', issuedAtLedger: 80,
};
const deposit = (amount, over = {}) => ({
  txHash: 'tx-short', eventIndex: 0, from: 'GCUSTOMER', to: POOL,
  asset: 'native', amount, muxedId: 7n, ledger: 90, ...over,
});
const obs = events => ({ txHash: events[0].txHash, ledger: 90, events });

test('inspector quarantines a one stroop short payment, never pays it', () => {
  const r = inspectPayment(obs([deposit(2_499_999n)]), expectation);
  assert.equal(r.verdict, 'PARTIAL_PAYMENT');
  assert.equal(r.paid, false);
  assert.equal(r.disposition, 'QUARANTINED');
  assert.equal(r.action, 'HOLD_GOODS_OPERATOR_REVIEW_TOP_UP_OR_REFUND');
  assert.deepEqual(r.quarantine, {
    expectedStroops: '2500000', receivedStroops: '2499999',
    deltaStroops: '-1', shortfallStroops: '1', excessStroops: '0',
  });
});

test('inspector quarantines an overpayment with the excess named', () => {
  const r = inspectPayment(obs([deposit(2_500_001n, { txHash: 'tx-over' })]), expectation);
  assert.equal(r.verdict, 'OVERPAYMENT');
  assert.equal(r.paid, false);
  assert.equal(r.disposition, 'QUARANTINED');
  assert.equal(r.action, 'HOLD_GOODS_OPERATOR_REVIEW_REFUND_EXCESS_OR_CREDIT');
  assert.equal(r.quarantine.excessStroops, '1');
  assert.equal(r.quarantine.shortfallStroops, '0');
});

test('wrong pool or wrong customer is rejected, not quarantined', () => {
  const wrongPool = inspectPayment(
    obs([deposit(2_499_999n, { to: 'CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY' })]),
    expectation,
  );
  assert.equal(wrongPool.disposition, 'REJECTED');
  assert.equal(wrongPool.quarantine, null);
  const wrongCustomer = inspectPayment(obs([deposit(2_499_999n, { muxedId: 8n })]), expectation);
  assert.equal(wrongCustomer.disposition, 'REJECTED');
});

test('till stays NOT PAID and lists the quarantined deposit', () => {
  const invoice = {
    poolContractId: POOL, customerId: 7, amount: 2_500_000n,
    asset: 'native', issuedAtLedger: 80, expiresAtLedger: 100,
  };
  const short = matchInvoice(invoice, [deposit(2_499_999n)], new Set());
  assert.equal(short.paid, false);
  assert.equal(short.disposition, 'QUARANTINED');
  assert.equal(short.quarantined.length, 1);
  assert.equal(short.quarantined[0].shortfallStroops, '1');
  // A later exact payment pays, and the held short deposit stays listed
  // for the operator refund decision instead of vanishing.
  const exact = matchInvoice(invoice, [
    deposit(2_499_999n),
    deposit(2_500_000n, { txHash: 'tx-exact' }),
  ], new Set());
  assert.equal(exact.paid, true);
  assert.equal(exact.disposition, 'PAID');
  assert.equal(exact.quarantined.length, 1);
  // An expired wrong amount deposit is rejected, not quarantined.
  const expired = matchInvoice(invoice, [deposit(2_499_999n, { ledger: 101 })], new Set());
  assert.equal(expired.paid, false);
  assert.equal(expired.disposition, 'REJECTED');
  assert.equal(expired.quarantined.length, 0);
});

test('refund is recognised, till stays NOT PAID, receipt carries it', () => {
  const refundEvent = deposit(2_499_999n, {
    txHash: 'tx-refund', from: POOL, to: 'GCUSTOMER', muxedId: null,
  });
  const r = inspectPayment(obs([refundEvent]), { ...expectation, amount: 2_499_999n });
  assert.equal(r.verdict, 'REFUNDED');
  assert.equal(r.paid, false);
  assert.equal(r.disposition, 'REFUNDED');
  assert.equal(r.action, 'DO_NOT_RELEASE_REFUND_RECOGNISED');
  const till = matchInvoice(
    { poolContractId: POOL, customerId: 7, amount: 2_499_999n, asset: 'native' },
    [refundEvent], new Set(),
  );
  assert.equal(till.paid, false);
  let log = appendReceipt([], {
    txHash: 'tx-short', verdict: 'PARTIAL_PAYMENT', customerId: 7,
    amount: 2_499_999n, asset: 'native', disposition: 'QUARANTINED',
    action: 'HOLD_GOODS_OPERATOR_REVIEW_TOP_UP_OR_REFUND', deltaStroops: -1n,
    at: '2026-12-26T00:00:00.000Z',
  });
  log = appendReceipt(log, {
    txHash: 'tx-refund', verdict: r.verdict, customerId: 7,
    amount: 2_499_999n, asset: 'native', disposition: r.disposition,
    action: r.action, at: '2026-12-26T00:01:00.000Z',
  });
  assert.equal(verifyReceiptLog(log).ok, true);
  assert.equal(log[0].deltaStroops, '-1');
  assert.equal(log[1].disposition, 'REFUNDED');
  const edited = log.map((e, i) => (i === 0 ? { ...e, disposition: 'PAID' } : e));
  assert.equal(verifyReceiptLog(edited).ok, false);
});
