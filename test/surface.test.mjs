// MCP and x402 style surface tests, added 26 December 2026.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handleMcpMessage, callTool, MCP_TOOLS } from '../src/mcp.mjs';
import { paymentRequirements, handlePaywall } from '../src/x402.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const EVENT = { txHash: 'abc123', eventIndex: 0, contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', from: 'GABC', to: POOL, asset: 'native', amount: '2500000', muxedId: '7', ledger: 10 };

test('mcp initialize and tools list', () => {
  const init = handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'initialize' });
  assert.equal(init.result.serverInfo.name, 'onetill');
  const list = handleMcpMessage({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.result.tools.map(t => t.name),
    ['issue_address', 'expect_payment', 'inspect_payment', 'inclusion_proof', 'solvency']);
  assert.equal(MCP_TOOLS.length, 5);
});

test('mcp issue address and expect payment', () => {
  const a = callTool('issue_address', { poolContractId: POOL, customerId: 7 });
  assert.ok(a.address.startsWith('W'));
  const e = callTool('expect_payment', { poolContractId: POOL, customerId: 7, amountStroops: '2500000', issuedAtLedger: 0 });
  assert.equal(e.address, a.address);
  assert.equal(e.expectation.amount, '2500000');
});

test('mcp inspect pays exact and refuses partial and replay', () => {
  const { expectation } = callTool('expect_payment', { poolContractId: POOL, customerId: 7, amountStroops: '2500000', issuedAtLedger: 0 });
  const paid = callTool('inspect_payment', { poolContractId: POOL, observation: { txHash: 'abc123', ledger: 10, events: [EVENT] }, expectation });
  assert.equal(paid.verdict, 'PAID');
  const partial = callTool('inspect_payment', { poolContractId: POOL, observation: { txHash: 'x', ledger: 10, events: [{ ...EVENT, txHash: 'x', amount: '2499999' }] }, expectation });
  assert.equal(partial.paid, false);
  const replay = callTool('inspect_payment', { poolContractId: POOL, observation: { txHash: 'abc123', events: [EVENT] }, expectation, seenTxHashes: ['abc123'] });
  assert.equal(replay.verdict, 'DUPLICATE');
});

test('mcp inclusion proof round trip and solvency', () => {
  const p = callTool('inclusion_proof', { credits: { 7: '5000000', 8: '3000000' }, customerId: 7 });
  assert.equal(p.totalLiabilities, '8000000');
  const v = callTool('inclusion_proof', { claim: p.claim, rootHash: p.rootHash, totalLiabilities: p.totalLiabilities });
  assert.equal(v.verified, true);
  assert.deepEqual(callTool('solvency', { totalLiabilities: '8000000', pooledBalance: '8000555' }),
    { liabilities: '8000000', pooled: '8000555', surplus: '555', solvent: true });
});

test('mcp hostile input never throws', () => {
  assert.equal(handleMcpMessage(null).error.code, -32600);
  assert.equal(handleMcpMessage({ id: 1, method: 'nope' }).error.code, -32601);
  const bad = handleMcpMessage({ id: 2, method: 'tools/call', params: { name: 'issue_address', arguments: { poolContractId: 'bad', customerId: 7 } } });
  assert.equal(bad.result.isError, true);
  assert.equal(handleMcpMessage({ method: 'notifications/initialized' }), null);
});

test('x402 unpaid request gets 402 with W address and SEP-7', () => {
  const requirements = paymentRequirements({ poolContractId: POOL, customerId: 7, amountStroops: '2500000', issuedAtLedger: 0 });
  const out = handlePaywall({ requirements });
  assert.equal(out.status, 402);
  assert.ok(out.body.accepts[0].payTo.startsWith('W'));
  assert.match(out.body.accepts[0].sep7, /web\+stellar:pay/);
  assert.match(out.body.style, /not an official facilitator/);
});

test('x402 exact payment serves once, replay and partial refused', () => {
  const requirements = paymentRequirements({ poolContractId: POOL, customerId: 7, amountStroops: '2500000', issuedAtLedger: 0 });
  const seen = new Set();
  const ok = handlePaywall({ requirements, headers: { 'x-payment': 'abc123' }, observation: { txHash: 'abc123', ledger: 10, events: [EVENT] }, seenTxHashes: seen });
  assert.equal(ok.status, 200);
  const replay = handlePaywall({ requirements, headers: { 'x-payment': 'abc123' }, observation: { txHash: 'abc123', ledger: 10, events: [EVENT] }, seenTxHashes: seen });
  assert.equal(replay.status, 402);
  const partial = handlePaywall({ requirements, headers: { 'x-payment': 'y' }, observation: { txHash: 'y', ledger: 10, events: [{ ...EVENT, txHash: 'y', amount: '1' }] }, seenTxHashes: new Set() });
  assert.equal(partial.status, 402);
  assert.equal(partial.body.error, 'PARTIAL_PAYMENT');
});
