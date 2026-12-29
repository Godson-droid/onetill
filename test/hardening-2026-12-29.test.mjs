// Regression tests, 29 December 2026 hardening: invoice reuse,
// recomputation authentication and netting, unknown IDs by default,
// inspector malformed input and refund masking.
import test from 'node:test';
import assert from 'node:assert/strict';
import { recomputeSubledger, matchInvoice, parseTransferEvent } from '../src/onetill.mjs';
import { inspectPayment } from '../src/inspector.mjs';

const POOL = 'CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID';
const OTHER = 'CBODTFJFCDTNKETC4DUQ5DEA55TGVXUIPB7RIW3JQJ3JMZPZOCRGKNB4';
const SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const ev = (o = {}) => ({
  txHash: 'tx1', eventIndex: 0, contractId: SAC, from: 'Gfrom', to: POOL,
  asset: 'native', amount: 500n, muxedId: 7n, ledger: 100, ...o,
});

test('hardening H6 unknown IDs refused by default, explicit opt in only', () => {
  const noRegistry = recomputeSubledger([ev()], { poolContractId: POOL, asset: 'native' });
  assert.equal(noRegistry.report.unknownId, 1);
  assert.equal(noRegistry.credits.size, 0);
  const opted = recomputeSubledger([ev()], {
    poolContractId: POOL, asset: 'native', allowUnknownIds: true,
  });
  assert.equal(opted.credits.get('7'), 500n);
});

test('hardening dedupe poisoning: wrong pool first does not suppress genuine', () => {
  const { credits, report } = recomputeSubledger(
    [ev({ to: OTHER }), ev({ asset: 'USDC' }), ev()],
    { poolContractId: POOL, knownIds: new Set(['7']), asset: 'native' },
  );
  assert.equal(report.wrongPool, 1);
  assert.equal(report.wrongAsset, 1);
  assert.equal(credits.get('7'), 500n);
});

test('hardening token contract authenticated and debits net liabilities', () => {
  const spoof = recomputeSubledger([ev({ contractId: OTHER })], {
    poolContractId: POOL, knownIds: new Set(['7']), asset: 'native', tokenContractId: SAC,
  });
  assert.equal(spoof.report.wrongTokenContract, 1);
  assert.equal(spoof.credits.size, 0);
  const net = recomputeSubledger([ev()], {
    poolContractId: POOL, knownIds: new Set(['7']), asset: 'native', tokenContractId: SAC,
    debits: [
      { customerId: 7, amount: 200n, kind: 'withdrawal' },
      { customerId: 7, amount: 999n, kind: 'refund' },
    ],
  });
  assert.equal(net.credits.get('7'), 300n);
  assert.equal(net.report.debited, 1);
  assert.equal(net.report.debitInvalid, 1);
  assert.equal(net.report.grossCreditedStroops, '500');
  assert.equal(net.report.netCreditedStroops, '300');
});

test('hardening old deposit cannot pay later invoice and paid tx is consumed', () => {
  const invoice = {
    customerId: 7, amount: 500n, asset: 'native', poolContractId: POOL,
    issuedAtLedger: 101, expiresAtLedger: 200, invoiceId: 'inv-2',
  };
  assert.equal(matchInvoice(invoice, [ev({ ledger: 100, invoiceId: 'inv-2' })], new Set()).paid, false);
  assert.equal(matchInvoice(invoice, [ev({ ledger: 150, invoiceId: 'inv-1' })], new Set()).paid, false);
  const seen = new Set();
  const paid = matchInvoice(invoice, [ev({ ledger: 150, invoiceId: 'inv-2' })], seen);
  assert.equal(paid.paid, true);
  assert.equal(seen.has('tx1:0'), true);
  assert.equal(matchInvoice(invoice, [ev({ ledger: 150, invoiceId: 'inv-2' })], seen).paid, false);
});

test('hardening inspector malformed amounts return INVALID, never throw', () => {
  const r = inspectPayment(
    { txHash: 'bad', ledger: 100, events: [ev({ amount: 'lots' }), ev({ amount: -5n })] },
    { poolContractId: POOL, customerId: 7, amount: 500n, asset: 'native', issuedAtLedger: 100 },
  );
  assert.equal(r.verdict, 'INVALID');
  assert.equal(r.paid, false);
});

test('hardening refund event cannot mask a genuine payment in same tx', () => {
  const refund = ev({ from: POOL, to: 'Gcustomer', muxedId: null, eventIndex: 0 });
  const genuine = ev({ eventIndex: 1 });
  const r = inspectPayment(
    { txHash: 'both', ledger: 100, events: [refund, genuine] },
    { poolContractId: POOL, customerId: 7, amount: 500n, asset: 'native', issuedAtLedger: 100 },
  );
  assert.equal(r.verdict, 'PAID');
  const wrongAssetRefund = inspectPayment(
    { txHash: 'ref', ledger: 100, events: [ev({ from: POOL, to: 'Gcustomer', muxedId: null, asset: 'USDC' })] },
    { poolContractId: POOL, customerId: 7, amount: 500n, asset: 'native', issuedAtLedger: 100 },
  );
  assert.notEqual(wrongAssetRefund.verdict, 'REFUNDED');
});

test('hardening parse preserves contract id and ledger for authentication', () => {
  const parsed = parseTransferEvent({
    topics: ['transfer', 'Gfrom', POOL, 'native'],
    data: { amount: 500n, to_muxed_id: 7n },
    txHash: 'tx9', eventIndex: 0, contractId: SAC, ledger: 123,
  });
  assert.equal(parsed.contractId, SAC);
  assert.equal(parsed.ledger, 123);
});

test('hardening inspector consumes paid tx and authenticates token contract', () => {
  const seen = new Set();
  const exp = { poolContractId: POOL, customerId: '7', amount: '500', asset: 'native', tokenContractId: 'CTOKEN', issuedAtLedger: 10 };
  const good = { txHash: 'pay1', ledger: 10, events: [ev({ contractId: 'CTOKEN' })] };
  assert.equal(inspectPayment(good, exp, seen).paid, true);
  assert.equal(inspectPayment(good, exp, seen).verdict, 'DUPLICATE');
  const spoof = { txHash: 'pay2', ledger: 10, events: [ev({ contractId: 'CEVIL' })] };
  assert.equal(inspectPayment(spoof, exp, new Set()).verdict, 'WRONG_TOKEN_CONTRACT');

  // Seen registry as a plain array must not crash and must consume.
  const arrSeen = [];
  assert.equal(inspectPayment(good, exp, arrSeen).paid, true);
  assert.deepEqual(arrSeen, ['pay1:0']);
  assert.equal(inspectPayment(good, exp, arrSeen).verdict, 'DUPLICATE');
  assert.equal(matchInvoice(
    { customerId: 7, amount: 500n, asset: 'native', poolContractId: POOL },
    [ev()], new Set()).paid, false); // unbound invoice refused by default
  assert.equal(inspectPayment(good,
    { poolContractId: POOL, customerId: '7', amount: '500', asset: 'native' },
    new Set()).verdict, 'UNBOUND_INVOICE');
  // Token pinning: a second contract cannot mix into the stream.
  const pinned = recomputeSubledger([ev(), ev({ txHash: 'tx2', contractId: OTHER })], {
    poolContractId: POOL, knownIds: new Set(['7']), asset: 'native',
  });
  assert.equal(pinned.credits.get('7'), 500n);
  assert.equal(pinned.report.wrongTokenContract, 1);
  // Netting by default: attributed pool outflow debits, duplicate
  // supplied debit nets once.
  const netted = recomputeSubledger([
    ev(),
    ev({ txHash: 'out1', from: POOL, to: 'Gcustomer', amount: 200n }),
  ], {
    poolContractId: POOL, knownIds: new Set(['7']), asset: 'native',
    debits: [
      { customerId: 7, amount: 100n, txHash: 'wd1', eventIndex: 0 },
      { customerId: 7, amount: 100n, txHash: 'wd1', eventIndex: 0 },
    ],
  });
  assert.equal(netted.credits.get('7'), 200n);
  assert.equal(netted.report.poolOutflow, 1);
  assert.equal(netted.report.debitDuplicates, 1);
});

test('fresh audit M2 M3 M4 M6 defaults', async () => {
  const { recomputeSubledger: rc } = await import('../src/onetill.mjs');
  const mixed = rc([ev(), ev({ txHash: 'tx2', asset: 'USDC' })], { poolContractId: POOL, knownIds: new Set(['7']) });
  assert.equal(mixed.report.wrongAsset, 1);
  const nullFirst = rc([ev({ contractId: null }), ev({ txHash: 'tx3' })], { poolContractId: POOL, knownIds: new Set(['7']), asset: 'native' });
  assert.equal(nullFirst.credits.get('7'), 500n);
  assert.equal(matchInvoice({ customerId: 7, amount: 500n, asset: 'native', poolContractId: POOL, issuedAtLedger: 0, expiresAtLedger: 0 }, [ev()], new Set()).paid, false);
  const { appendReceipt, verifyReceiptLog, receiptLogHead } = await import('../src/receipt-log.mjs');
  const log = appendReceipt([], { txHash: 'a', verdict: 'PAID' });
  assert.equal(verifyReceiptLog(log, receiptLogHead(log)).ok, true);
  assert.equal(verifyReceiptLog([], receiptLogHead(log)).ok, false);
  const { creditWebhookPayload, verifyWebhook } = await import('../src/webhook.mjs');
  assert.throws(() => creditWebhookPayload({ poolContractId: OTHER, event: ev() }));
  assert.equal(verifyWebhook({ body: '{}', headers: {}, secret: 'x'.repeat(20) }).reason, 'missing_event_id');
});
