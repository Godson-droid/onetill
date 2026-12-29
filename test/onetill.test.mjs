import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wAddress, isWAddress, parseTransferEvent, recomputeSubledger,
  merkleSumTree, verifyInclusion, solvency, withdrawalAllowed, matchInvoice,
} from '../src/onetill.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

test('W address generation round trips and validates', () => {
  const w = wAddress(POOL, 42001);
  assert.ok(w.startsWith('W'));
  assert.ok(isWAddress(w));
  assert.notEqual(wAddress(POOL, 42002), w);
});

test('muxed transfer event parses amount and customer id', () => {
  const e = parseTransferEvent({
    topics: ['transfer', 'GABC', POOL, 'native'],
    data: { amount: 10000000n, to_muxed_id: 42001n },
    txHash: 'aa', eventIndex: 0,
  });
  assert.equal(e.muxedId, 42001n);
  assert.equal(e.amount, 10000000n);
});

test('plain address deposit is unallocated, never credited', () => {
  const e = parseTransferEvent({
    topics: ['transfer', 'GABC', POOL, 'native'], data: 500n, txHash: 'bb', eventIndex: 0, contractId: POOL,
  });
  assert.equal(e.muxedId, null);
  const { credits, report } = recomputeSubledger([e], { poolContractId: POOL, knownIds: new Set(['1']) });
  assert.equal(credits.size, 0);
  assert.equal(report.unallocated, 1);
});

test('replayed event ingestion credits once', () => {
  const e = { txHash: 'cc', eventIndex: 0, contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', from: 'G', to: POOL, asset: 'native', amount: 700n, muxedId: 7n };
  const { credits, report } = recomputeSubledger([e, e, e], { poolContractId: POOL, knownIds: new Set(['7']) });
  assert.equal(credits.get('7'), 700n);
  assert.equal(report.duplicates, 2);
});

test('unknown customer id is refused, not credited', () => {
  const e = { txHash: 'dd', eventIndex: 0, contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', from: 'G', to: POOL, asset: 'native', amount: 700n, muxedId: 999n };
  const { credits, report } = recomputeSubledger([e], { poolContractId: POOL, knownIds: new Set(['7']) });
  assert.equal(credits.size, 0);
  assert.equal(report.unknownId, 1);
});

test('merkle sum root commits to balances and total, proofs verify', () => {
  const credits = new Map([['1', 100n], ['2', 250n], ['3', 75n], ['4', 1000n], ['5', 3n]]);
  const tree = merkleSumTree(credits);
  assert.equal(tree.totalLiabilities, 1428n);
  for (const id of credits.keys()) {
    assert.ok(verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities), id);
  }
});

test('false root or inflated balance fails inclusion', () => {
  const credits = new Map([['1', 100n], ['2', 250n]]);
  const tree = merkleSumTree(credits);
  const p = tree.proofFor('1');
  assert.equal(verifyInclusion({ ...p, balance: '999999' }, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion(p, '00'.repeat(32), tree.totalLiabilities), false);
});

test('solvency detects liabilities above pooled balance', () => {
  assert.equal(solvency(1000n, 1000n).solvent, true);
  assert.equal(solvency(1001n, 1000n).solvent, false);
});

test('withdrawal capped by recomputed credits minus prior withdrawals', () => {
  const credits = new Map([['7', 700n]]);
  const prior = new Map([['7', 650n]]);
  assert.equal(withdrawalAllowed(credits, prior, 7, 50n), true);
  assert.equal(withdrawalAllowed(credits, prior, 7, 51n), false);
  assert.equal(withdrawalAllowed(credits, prior, 8, 1n), false);
});

test('till: exact match pays, attacks do not', () => {
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100 };
  const good = { txHash: 'g1', muxedId: 7n, asset: 'native', amount: 500n, ledger: 90 };
  assert.equal(matchInvoice(invoice, [good], new Set()).paid, true);
  assert.equal(matchInvoice(invoice, [good], new Set(['g1'])).paid, false); // replay
  assert.equal(matchInvoice(invoice, [{ ...good, amount: 499n }], new Set()).paid, false); // partial
  assert.equal(matchInvoice(invoice, [{ ...good, asset: 'USDC' }], new Set()).paid, false);
  assert.equal(matchInvoice(invoice, [{ ...good, ledger: 101 }], new Set()).paid, false); // expired
  assert.equal(matchInvoice(invoice, [{ ...good, muxedId: null }], new Set()).paid, false); // staff wallet / plain
  assert.equal(matchInvoice(invoice, [], new Set()).paid, false); // screenshot only
});
