// Adversarial and property tests, added 25 December 2026.
// Every case here is an attack or an edge a judge or a dishonest operator
// could try. Property runs use a fixed seed so any failure reproduces
// exactly on any machine.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  wAddress, isWAddress, parseTransferEvent, recomputeSubledger,
  merkleSumTree, verifyInclusion, solvency, withdrawalAllowed, matchInvoice,
} from '../src/onetill.mjs';

const POOL = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const OTHER_POOL = 'CA7CDRXC2TAP7YNRAZS6UYMTD3MDU5TUJCENDB7NIGMHGMCJUJEFIDJY';
const U64_MAX = (1n << 64n) - 1n;
const I128_MAX = (1n << 127n) - 1n;

// Deterministic PRNG so property failures reproduce byte for byte.
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const ev = (over = {}) => ({
  txHash: 'tx1', eventIndex: 0, contractId: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', from: 'GABC', to: POOL,
  asset: 'native', amount: 700n, muxedId: 7n, ledger: 90, ...over,
});

test('W address refuses bad pool and out of range customer ids', () => {
  assert.throws(() => wAddress('not an address', 1));
  assert.throws(() => wAddress(POOL, -1));
  assert.throws(() => wAddress(POOL, U64_MAX + 1n));
  assert.throws(() => wAddress(POOL, 1.5));
  assert.ok(isWAddress(wAddress(POOL, 0)));
  assert.ok(isWAddress(wAddress(POOL, U64_MAX)));
  assert.equal(isWAddress(POOL), false);
  assert.equal(isWAddress(null), false);
  assert.equal(isWAddress(42), false);
});

test('malformed transfer events parse to null, never throw', () => {
  const bad = [
    null, undefined, 42, {}, { topics: 'transfer' },
    { topics: ['transfer'], data: 5n, txHash: 'a', eventIndex: 0 },
    { topics: ['mint', 'G', POOL, 'native'], data: 5n, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: -5n, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: 0n, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: { amount: 5n, to_muxed_id: -1n }, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: { amount: 5n, to_muxed_id: U64_MAX + 1n }, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: { amount: 'lots', to_muxed_id: 1n }, txHash: 'a', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: 5n, txHash: '', eventIndex: 0 },
    { topics: ['transfer', 'G', POOL, 'native'], data: 5n, txHash: 'a', eventIndex: -1 },
    { topics: ['transfer', 'G', POOL, 'native'], data: 5n, txHash: 'a', eventIndex: 0.5 },
  ];
  for (const b of bad) assert.equal(parseTransferEvent(b), null);
});

test('recompute refuses wrong asset so a second asset cannot inflate liabilities', () => {
  const events = [ev(), ev({ txHash: 'tx2', asset: 'USDC', amount: 999999n })];
  const { credits, report } = recomputeSubledger(events, {
    poolContractId: POOL, knownIds: new Set(['7']), asset: 'native',
  });
  assert.equal(credits.get('7'), 700n);
  assert.equal(report.wrongAsset, 1);
  assert.equal(report.credited, 1);
});

test('recompute counts and refuses invalid, wrong pool and non positive events', () => {
  const events = [
    ev(), ev({ txHash: 'a', amount: -700n }), ev({ txHash: 'b', amount: 0n }),
    ev({ txHash: 'c', to: OTHER_POOL }), ev({ txHash: 'd', muxedId: -1n }),
    null, { txHash: 'e' }, ev({ txHash: 'f', eventIndex: -2 }),
  ];
  const { credits, report } = recomputeSubledger(events, {
    poolContractId: POOL, knownIds: new Set(['7']),
  });
  assert.equal(credits.get('7'), 700n);
  assert.equal(report.credited, 1);
  assert.equal(report.wrongPool, 1);
  assert.equal(report.invalid, 6);
});

test('same tx and index with a different amount still credits once', () => {
  const { credits, report } = recomputeSubledger(
    [ev(), ev({ amount: 999999n })],
    { poolContractId: POOL, knownIds: new Set(['7']) },
  );
  assert.equal(credits.get('7'), 700n);
  assert.equal(report.duplicates, 1);
});

test('same tx different event index credits both deposits', () => {
  const { credits, report } = recomputeSubledger(
    [ev(), ev({ eventIndex: 1 })],
    { poolContractId: POOL, knownIds: new Set(['7']) },
  );
  assert.equal(credits.get('7'), 1400n);
  assert.equal(report.credited, 2);
});

test('property: recompute matches a naive model under shuffled hostile streams', () => {
  const rand = rng(20261225);
  for (let round = 0; round < 300; round++) {
    const known = new Set(['1', '2', '3', '4', '5']);
    const events = [];
    const expected = new Map();
    const seenKeys = new Set();
    const n = 1 + Math.floor(rand() * 40);
    for (let i = 0; i < n; i++) {
      const id = 1 + Math.floor(rand() * 7); // 6 and 7 are unknown
      const amount = BigInt(1 + Math.floor(rand() * 10000));
      const e = ev({
        txHash: `r${round}t${Math.floor(rand() * 12)}`,
        eventIndex: Math.floor(rand() * 3),
        amount, muxedId: BigInt(id),
        asset: rand() < 0.15 ? 'USDC' : 'native',
        to: rand() < 0.1 ? OTHER_POOL : POOL,
      });
      events.push(e);
      const key = `${e.txHash}:${e.eventIndex}`;
      if (seenKeys.has(key)) continue;
      if (e.to !== POOL || e.asset !== 'native' || !known.has(String(id))) continue;
      seenKeys.add(key); // hardening: dedupe key consumed only after validation
      expected.set(String(id), (expected.get(String(id)) ?? 0n) + amount);
    }
    const { credits } = recomputeSubledger(events, {
      poolContractId: POOL, knownIds: known, asset: 'native',
    });
    assert.deepEqual([...credits.entries()].sort(), [...expected.entries()].sort(), `round ${round}`);
  }
});

test('merkle tree refuses empty, negative, duplicate spelling and overflow totals', () => {
  assert.throws(() => merkleSumTree(new Map()), /empty/);
  assert.throws(() => merkleSumTree(new Map([['1', -1n]])));
  assert.throws(() => merkleSumTree(new Map([['01', 5n], ['1', 5n]])), /duplicate/);
  assert.throws(() => merkleSumTree(new Map([['1', I128_MAX], ['2', 1n]])));
  assert.throws(() => merkleSumTree(new Map([[String(U64_MAX + 1n), 5n]])));
  assert.throws(() => merkleSumTree([['1', 5n]]));
});

test('merkle root is order independent and changes if any balance changes', () => {
  const a = merkleSumTree(new Map([['3', 75n], ['1', 100n], ['2', 250n]]));
  const b = merkleSumTree(new Map([['1', 100n], ['2', 250n], ['3', 75n]]));
  assert.equal(a.rootHash, b.rootHash);
  const c = merkleSumTree(new Map([['1', 101n], ['2', 250n], ['3', 75n]]));
  assert.notEqual(a.rootHash, c.rootHash);
  // Omitting a customer changes both root and total: omission is visible.
  const d = merkleSumTree(new Map([['1', 100n], ['2', 250n]]));
  assert.notEqual(a.rootHash, d.rootHash);
  assert.notEqual(a.totalLiabilities, d.totalLiabilities);
});

test('zero balance customer still gets a verifiable inclusion proof', () => {
  const tree = merkleSumTree(new Map([['1', 0n], ['2', 250n]]));
  assert.ok(verifyInclusion(tree.proofFor('1'), tree.rootHash, tree.totalLiabilities));
  assert.equal(tree.totalLiabilities, 250n);
});

test('property: every proof verifies for every tree size from 1 to 130', () => {
  const rand = rng(42001);
  let proofs = 0;
  for (let size = 1; size <= 130; size++) {
    const credits = new Map();
    for (let i = 1; i <= size; i++) credits.set(String(i), BigInt(Math.floor(rand() * 1000000)));
    const tree = merkleSumTree(credits);
    const sum = [...credits.values()].reduce((x, y) => x + y, 0n);
    assert.equal(tree.totalLiabilities, sum, `size ${size} total`);
    for (const id of credits.keys()) {
      assert.ok(verifyInclusion(tree.proofFor(id), tree.rootHash, tree.totalLiabilities), `size ${size} id ${id}`);
      proofs++;
    }
  }
  assert.equal(proofs, (130 * 131) / 2);
});

test('tampering any proof field fails verification', () => {
  const credits = new Map([['1', 100n], ['2', 250n], ['3', 75n], ['4', 1000n], ['5', 3n]]);
  const tree = merkleSumTree(credits);
  const p = tree.proofFor('3');
  assert.ok(verifyInclusion(p, tree.rootHash, tree.totalLiabilities));
  const flip = hex => (hex[0] === '0' ? '1' : '0') + hex.slice(1);
  assert.equal(verifyInclusion({ ...p, id: '4' }, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion({ ...p, balance: '76' }, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion({ ...p, balance: '74' }, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion(p, flip(tree.rootHash), tree.totalLiabilities), false);
  assert.equal(verifyInclusion(p, tree.rootHash, tree.totalLiabilities + 1n), false);
  assert.equal(verifyInclusion(p, tree.rootHash, tree.totalLiabilities - 1n), false);
  for (let i = 0; i < p.proof.length; i++) {
    const byHash = p.proof.map((s, j) => (j === i ? { ...s, hash: flip(s.hash) } : s));
    assert.equal(verifyInclusion({ ...p, proof: byHash }, tree.rootHash, tree.totalLiabilities), false, `hash step ${i}`);
    const bySum = p.proof.map((s, j) => (j === i ? { ...s, sum: (BigInt(s.sum) + 1n).toString() } : s));
    assert.equal(verifyInclusion({ ...p, proof: bySum }, tree.rootHash, tree.totalLiabilities), false, `sum step ${i}`);
    const bySide = p.proof.map((s, j) => (j === i ? { ...s, left: !s.left } : s));
    assert.equal(verifyInclusion({ ...p, proof: bySide }, tree.rootHash, tree.totalLiabilities), false, `side step ${i}`);
  }
  // Truncated and extended proofs fail too.
  assert.equal(verifyInclusion({ ...p, proof: p.proof.slice(1) }, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion(
    { ...p, proof: [...p.proof, { hash: '00'.repeat(32), sum: '0', left: false }] },
    tree.rootHash, tree.totalLiabilities,
  ), false);
});

test('malformed proofs return false instead of throwing', () => {
  const tree = merkleSumTree(new Map([['1', 100n], ['2', 250n]]));
  const p = tree.proofFor('1');
  const bad = [
    null, {}, { ...p, proof: 'nope' }, { ...p, balance: '-5' },
    { ...p, balance: 'lots' }, { ...p, id: '-1' },
    { ...p, proof: [{ hash: 'zz', sum: '1', left: false }] },
    { ...p, proof: [{ hash: '00'.repeat(32), sum: '-1', left: false }] },
    { ...p, proof: [{ hash: '00'.repeat(32), sum: '1', left: 'yes' }] },
  ];
  for (const b of bad) assert.equal(verifyInclusion(b, tree.rootHash, tree.totalLiabilities), false);
  assert.equal(verifyInclusion(p, 'not hex', tree.totalLiabilities), false);
  assert.equal(verifyInclusion(p, tree.rootHash, -1n), false);
});

test('solvency refuses negative inputs and reports exact surplus', () => {
  assert.throws(() => solvency(-1n, 100n));
  assert.throws(() => solvency(100n, -1n));
  assert.equal(solvency(100n, 155n).surplus, 55n);
  assert.equal(solvency(0n, 0n).solvent, true);
});

test('withdrawal refuses non positive amounts and malformed ledgers', () => {
  const credits = new Map([['7', 700n]]);
  const none = new Map();
  assert.equal(withdrawalAllowed(credits, none, 7, 0n), false);
  assert.equal(withdrawalAllowed(credits, none, 7, -50n), false);
  assert.equal(withdrawalAllowed(credits, new Map([['7', -100n]]), 7, 700n), false);
  assert.equal(withdrawalAllowed(new Map([['7', -700n]]), none, 7, 1n), false);
  assert.equal(withdrawalAllowed(credits, none, -7, 1n), false);
  assert.equal(withdrawalAllowed(credits, new Map([['7', 700n]]), 7, 1n), false);
});

test('till refuses payment to a different pool with the same customer id', () => {
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100, poolContractId: POOL };
  const good = ev({ amount: 500n });
  assert.equal(matchInvoice(invoice, [good], new Set()).paid, true);
  const foreign = matchInvoice(invoice, [{ ...good, to: OTHER_POOL }], new Set());
  assert.equal(foreign.paid, false);
  assert.ok(foreign.reasons.includes('wrong_pool'));
});

test('till refuses missing ledger on expiring invoice and invalid invoices', () => {
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100 };
  const noLedger = ev({ amount: 500n }); delete noLedger.ledger;
  const r = matchInvoice(invoice, [noLedger], new Set());
  assert.equal(r.paid, false);
  assert.ok(r.reasons.includes('missing_ledger'));
  assert.equal(matchInvoice({ ...invoice, amount: 0n }, [ev({ amount: 500n })], new Set()).paid, false);
  assert.equal(matchInvoice({ ...invoice, amount: -500n }, [ev({ amount: 500n })], new Set()).paid, false);
  assert.equal(matchInvoice(invoice, 'not events', new Set()).paid, false);
  assert.equal(matchInvoice(invoice, [null, 42, {}], new Set()).paid, false);
});

test('till attack matrix: 12 attack kinds times 20 variants, zero false paid', () => {
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100, poolContractId: POOL };
  const kinds = {
    replay: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n })], seen: new Set([`a${i}`]) }),
    partial: i => ({ events: [ev({ txHash: `a${i}`, amount: BigInt(500 - 1 - i) })], seen: new Set() }),
    overpay: i => ({ events: [ev({ txHash: `a${i}`, amount: BigInt(501 + i) })], seen: new Set() }),
    wrong_asset: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n, asset: `ASSET${i}` })], seen: new Set() }),
    wrong_customer: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n, muxedId: BigInt(100 + i) })], seen: new Set() }),
    wrong_pool: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n, to: OTHER_POOL })], seen: new Set() }),
    expired: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n, ledger: 101 + i })], seen: new Set() }),
    plain_wallet: i => ({ events: [ev({ txHash: `a${i}`, amount: 500n, muxedId: null })], seen: new Set() }),
    screenshot_only: () => ({ events: [], seen: new Set() }),
    negative_amount: i => ({ events: [ev({ txHash: `a${i}`, amount: BigInt(-500 - i) })], seen: new Set() }),
    zero_amount: i => ({ events: [ev({ txHash: `a${i}`, amount: 0n })], seen: new Set() }),
    split_payment: i => ({
      events: [ev({ txHash: `a${i}x`, amount: 250n }), ev({ txHash: `a${i}y`, amount: 250n })],
      seen: new Set(),
    }),
  };
  let attacks = 0; let falsePaid = 0;
  for (const make of Object.values(kinds)) {
    for (let i = 0; i < 20; i++) {
      const { events, seen } = make(i);
      attacks++;
      if (matchInvoice(invoice, events, seen).paid) falsePaid++;
    }
  }
  assert.equal(attacks, 240);
  assert.equal(falsePaid, 0);
});

test('property: random till events pay only on exact match', () => {
  const rand = rng(777);
  const invoice = { customerId: 7, asset: 'native', amount: 500n, issuedAtLedger: 80, expiresAtLedger: 100, poolContractId: POOL };
  let paidCount = 0;
  for (let round = 0; round < 2000; round++) {
    const e = ev({
      txHash: `p${round}`,
      amount: BigInt(490 + Math.floor(rand() * 21)),
      muxedId: BigInt(5 + Math.floor(rand() * 5)),
      asset: rand() < 0.7 ? 'native' : 'USDC',
      to: rand() < 0.8 ? POOL : OTHER_POOL,
      ledger: 80 + Math.floor(rand() * 40),
    });
    const exact = e.amount === 500n && e.muxedId === 7n && e.asset === 'native'
      && e.to === POOL && e.ledger <= 100;
    const result = matchInvoice(invoice, [e], new Set());
    assert.equal(result.paid, exact, `round ${round}`);
    if (result.paid) paidCount++;
  }
  assert.ok(paidCount > 0, 'property run must include genuine payments');
});
