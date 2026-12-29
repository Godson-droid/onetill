// Operator surface tests, added 25 December 2026: signed credit
// webhooks with replay protection, and the minimal SDK calls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OneTill } from '../src/sdk.mjs';
import {
  creditWebhookPayload, signWebhook, verifyWebhook, deliverWebhook,
} from '../src/webhook.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const SECRET = 'operator-webhook-secret-0123456789';
const EVENT = {
  txHash: 'abc123', eventIndex: 2, contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', from: 'GABC', to: POOL,
  asset: 'native', amount: 5000000n, muxedId: 7n, ledger: 12345,
};
const NOW = 1766700000;

test('sdk issues a distinct W address per customer and refuses a bad pool', () => {
  const till = new OneTill({ poolContractId: POOL });
  const a = till.issueAddress(7);
  assert.ok(a.startsWith('W'));
  assert.ok(till.isDepositAddress(a));
  assert.notEqual(till.issueAddress(8), a);
  assert.throws(() => new OneTill({ poolContractId: 'not-a-pool' }));
});

test('sdk expect payment then inspect pays exact and refuses partial', () => {
  const till = new OneTill({ poolContractId: POOL });
  const { address, expectation } = till.expectPayment({ customerId: 7, amountStroops: 5000000n, issuedAtLedger: 0 });
  assert.ok(address.startsWith('W'));
  const paid = till.inspect(
    { txHash: 't1', ledger: 10, events: [{ ...EVENT, txHash: 't1' }] }, expectation);
  assert.equal(paid.verdict, 'PAID');
  const partial = till.inspect(
    { txHash: 't2', ledger: 10, events: [{ ...EVENT, txHash: 't2', amount: 4999999n }] },
    expectation);
  assert.equal(partial.verdict, 'PARTIAL_PAYMENT');
  assert.equal(partial.paid, false);
});

test('sdk subledger, proof and inclusion verification round trip', () => {
  const till = new OneTill({ poolContractId: POOL });
  const { credits, report } = till.subledger([EVENT, EVENT], { knownIds: new Set(['7']) });
  assert.equal(report.credited, 1);
  assert.equal(report.duplicates, 1);
  credits.set('8', 3000000n);
  const { rootHash, totalLiabilities, claim } = till.proofFor(credits, 7);
  assert.equal(totalLiabilities, '8000000');
  assert.ok(till.verifyInclusion(claim, rootHash, totalLiabilities));
  assert.equal(till.verifyInclusion({ ...claim, balance: '5000001' }, rootHash, totalLiabilities), false);
  assert.deepEqual(till.solvency(totalLiabilities, '8000000'),
    { liabilities: '8000000', pooled: '8000000', surplus: '0', solvent: true });
});

test('credit webhook payload id is deterministic and amounts stay integer strings', () => {
  const p1 = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW });
  const p2 = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW + 60 });
  assert.equal(p1.id, 'evt_abc123_2');
  assert.equal(p1.id, p2.id);
  assert.equal(p1.type, 'deposit.credited');
  assert.equal(p1.data.amountStroops, '5000000');
  assert.equal(p1.data.customerId, '7');
  assert.throws(() => creditWebhookPayload({ event: { ...EVENT, muxedId: null } }));
});

test('signed webhook verifies once and replay is refused', () => {
  const payload = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW });
  const { body, headers } = signWebhook({ payload, secret: SECRET, timestamp: NOW });
  const seen = new Set();
  const first = verifyWebhook({ body, headers, secret: SECRET, seenEventIds: seen, now: NOW + 30 });
  assert.equal(first.ok, true);
  assert.equal(first.payload.data.customerId, '7');
  const replay = verifyWebhook({ body, headers, secret: SECRET, seenEventIds: seen, now: NOW + 31 });
  assert.deepEqual([replay.ok, replay.reason], [false, 'replayed_event']);
});

test('webhook tampering, wrong secret and stale timestamp are refused', () => {
  const payload = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW });
  const { body, headers } = signWebhook({ payload, secret: SECRET, timestamp: NOW });
  const tampered = body.replace('5000000', '9000000');
  assert.equal(verifyWebhook({ body: tampered, headers, secret: SECRET, now: NOW }).reason,
    'signature_mismatch');
  assert.equal(verifyWebhook({
    body, headers, secret: 'another-secret-0123456789', now: NOW,
  }).reason, 'signature_mismatch');
  assert.equal(verifyWebhook({ body, headers, secret: SECRET, now: NOW + 301 }).reason,
    'stale_timestamp');
  assert.equal(verifyWebhook({ body, headers, secret: SECRET, now: NOW - 301 }).reason,
    'stale_timestamp');
});

test('webhook verification never throws on hostile input', () => {
  for (const req of [
    {}, { body: 42, secret: SECRET }, { body: '{}', headers: null, secret: SECRET },
    { body: 'not json', headers: { 'x-onetill-event-id': 'e', 'x-onetill-timestamp': 'x' }, secret: SECRET },
    { body: '{}', headers: {}, secret: 'short' },
  ]) {
    const r = verifyWebhook({ now: NOW, ...req, headers: req.headers ?? {} });
    assert.equal(r.ok, false);
  }
  assert.throws(() => signWebhook({ payload: { id: 'e' }, secret: 'short' }));
});

test('webhook delivery retries 5xx with same event id and stops on 4xx', async () => {
  const payload = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW });
  const ids = [];
  let calls = 0;
  const flaky = async (url, init) => {
    calls++;
    ids.push(init.headers['x-onetill-event-id']);
    return { status: calls < 3 ? 503 : 200 };
  };
  const ok = await deliverWebhook({
    url: 'https://operator.example/webhook', payload, secret: SECRET,
    fetchImpl: flaky, sleep: async () => {},
  });
  assert.deepEqual([ok.delivered, ok.attempts], [true, 3]);
  assert.ok(ids.every(id => id === payload.id));
  const refused = await deliverWebhook({
    url: 'https://operator.example/webhook', payload, secret: SECRET,
    fetchImpl: async () => ({ status: 400 }), sleep: async () => {},
  });
  assert.deepEqual([refused.delivered, refused.attempts, refused.status], [false, 1, 400]);
  await assert.rejects(() => deliverWebhook({
    url: 'http://operator.example/webhook', payload, secret: SECRET, fetchImpl: flaky,
  }));
});

test('webhook delivery gives up after bounded attempts on network failure', async () => {
  const payload = creditWebhookPayload({ poolContractId: POOL, event: EVENT, creditedAt: NOW });
  const r = await deliverWebhook({
    url: 'https://operator.example/webhook', payload, secret: SECRET,
    fetchImpl: async () => { throw new Error('connection reset'); },
    maxAttempts: 2, sleep: async () => {},
  });
  assert.deepEqual([r.delivered, r.attempts], [false, 2]);
  assert.match(r.error, /connection reset/);
});

test('sdk webhook helpers sign and verify through the class surface', () => {
  const till = new OneTill({ poolContractId: POOL });
  const payload = till.creditWebhook(EVENT, { creditedAt: NOW });
  const { body, headers } = till.signWebhook(payload, SECRET, NOW);
  const seen = new Set();
  assert.equal(till.verifyWebhook({ body, headers, secret: SECRET, seenEventIds: seen, now: NOW }).ok, true);
  assert.equal(till.verifyWebhook({ body, headers, secret: SECRET, seenEventIds: seen, now: NOW }).ok, false);
});
