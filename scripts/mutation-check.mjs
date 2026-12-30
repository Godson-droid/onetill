#!/usr/bin/env node
// Mutation check, 30 December 2026. Test volume alone proves little,
// so this harness deliberately breaks core invariants in a temporary
// copy of src/onetill.mjs and checks that the invariant probes catch
// every mutation. A mutation is caught when the probe passes on the
// real module and fails on the mutated module. Results are printed
// as JSON and summarised in docs/TEST-COMPOSITION.md, including any
// mutation not caught. Run: npm run mutation-check
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as real from '../src/onetill.mjs';

const POOL = 'CCIB23PKJZH5ODEBAYZGJVQZH6WWB5RRTABLKHKXRGP4EG4XIAO3UCJ5';
const invoice = {
  amount: '2500000', customerId: '7', asset: 'native',
  poolContractId: POOL, issuedAtLedger: 100, expiresAtLedger: 200,
};
const deposit = (amount, txHash = 'tx1') => ({
  txHash, eventIndex: 0, to: POOL, asset: 'native',
  amount, muxedId: '7', ledger: 150,
});

const probes = {
  exact_match_short_refused(mod) {
    const r = mod.matchInvoice(invoice, [deposit('2499999')], new Set());
    return r.paid === false;
  },
  exact_match_over_refused(mod) {
    const r = mod.matchInvoice(invoice, [deposit('2500001')], new Set());
    return r.paid === false;
  },
  replay_refused(mod) {
    const seen = new Set(['tx1:0']);
    const r = mod.matchInvoice(invoice, [deposit('2500000')], seen);
    return r.paid === false;
  },
  merkle_tamper_refused(mod) {
    const tree = mod.merkleSumTree(new Map([['7', 550n], ['8', 250n]]));
    const claim = tree.proofFor('7');
    const tampered = { ...claim, balance: '999999' };
    return mod.verifyInclusion(claim, tree.rootHash, tree.totalLiabilities) === true
      && mod.verifyInclusion(tampered, tree.rootHash, tree.totalLiabilities) === false;
  },
  merkle_sum_checked(mod) {
    const tree = mod.merkleSumTree(new Map([['7', 550n], ['8', 250n]]));
    const claim = tree.proofFor('7');
    return mod.verifyInclusion(claim, tree.rootHash, 1n) === false;
  },
  solvency_checked(mod) {
    return mod.solvency(1000n, 999n).solvent === false
      && mod.solvency(1000n, 1000n).solvent === true;
  },
  withdrawal_capped(mod) {
    const credits = new Map([['7', 500n]]);
    const prior = new Map([['7', 400n]]);
    return mod.withdrawalAllowed(credits, prior, '7', 101n) === false
      && mod.withdrawalAllowed(credits, prior, '7', 100n) === true;
  },
  wrong_customer_refused(mod) {
    const d = { ...deposit('2500000'), muxedId: '8' };
    return mod.matchInvoice(invoice, [d], new Set()).paid === false;
  },
  wrong_asset_refused(mod) {
    const d = { ...deposit('2500000'), asset: 'USDC' };
    return mod.matchInvoice(invoice, [d], new Set()).paid === false;
  },
  wrong_pool_refused(mod) {
    const d = { ...deposit('2500000'), to: 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM' };
    return mod.matchInvoice(invoice, [d], new Set()).paid === false;
  },
  expired_refused(mod) {
    const d = { ...deposit('2500000'), ledger: 201 };
    return mod.matchInvoice(invoice, [d], new Set()).paid === false;
  },
  before_issued_refused(mod) {
    const d = { ...deposit('2500000'), ledger: 99 };
    return mod.matchInvoice(invoice, [d], new Set()).paid === false;
  },
  binding_mismatch_refused(mod) {
    const inv = { ...invoice, invoiceId: 'inv-1' };
    const d = { ...deposit('2500000'), invoiceId: 'inv-2' };
    return mod.matchInvoice(inv, [d], new Set()).paid === false;
  },
  unbound_invoice_refused(mod) {
    const inv = { amount: '2500000', customerId: '7', asset: 'native', poolContractId: POOL };
    return mod.matchInvoice(inv, [deposit('2500000')], new Set()).paid === false;
  },
  subledger_duplicate_once(mod) {
    const e = { txHash: 'tx9', eventIndex: 0, contractId: 'TOKEN', from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: POOL, asset: 'native', amount: '500', muxedId: '7' };
    const r = mod.recomputeSubledger([e, e], { poolContractId: POOL, knownIds: ['7'], asset: 'native', tokenContractId: 'TOKEN' });
    return r.credits.get('7') === 500n;
  },
  subledger_wrong_asset_refused(mod) {
    const e = { txHash: 'tx9', eventIndex: 0, contractId: 'TOKEN', from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: POOL, asset: 'USDC', amount: '500', muxedId: '7' };
    const r = mod.recomputeSubledger([e], { poolContractId: POOL, knownIds: ['7'], asset: 'native', tokenContractId: 'TOKEN' });
    return !r.credits.has('7');
  },
  subledger_unknown_id_refused(mod) {
    const e = { txHash: 'tx9', eventIndex: 0, contractId: 'TOKEN', from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: POOL, asset: 'native', amount: '500', muxedId: '99' };
    const r = mod.recomputeSubledger([e], { poolContractId: POOL, knownIds: ['7'], asset: 'native', tokenContractId: 'TOKEN' });
    return !r.credits.has('99');
  },
  debit_excess_refused(mod) {
    const e = { txHash: 'tx9', eventIndex: 0, contractId: 'TOKEN', from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: POOL, asset: 'native', amount: '500', muxedId: '7' };
    const r = mod.recomputeSubledger([e], { poolContractId: POOL, knownIds: ['7'], asset: 'native', tokenContractId: 'TOKEN', debits: [{ customerId: '7', amount: '501', txHash: 'd1', eventIndex: 0 }] });
    return r.credits.get('7') === 500n;
  },
  parse_nonpositive_refused(mod) {
    const ev = { topics: ['transfer', 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', POOL, 'native'], data: { amount: '0', to_muxed_id: '7' }, txHash: 'tx9', eventIndex: 0, contractId: 'TOKEN', ledger: 150 };
    return mod.parseTransferEvent(ev) === null;
  },
  merkle_duplicate_id_refused(mod) {
    try { mod.merkleSumTree(new Map([['01', 100n], ['1', 100n]])); return false; }
    catch { return true; }
  },
  withdrawal_nonpositive_refused(mod) {
    return mod.withdrawalAllowed(new Map([['7', 500n]]), new Map(), '7', 0n) === false;
  },
};

const mutations = [
  {
    name: 'exact amount check removed, short and over payments pay',
    find: 'if (eventAmount !== invoiceAmount) {',
    replace: 'if (false) {',
    probes: ['exact_match_short_refused', 'exact_match_over_refused'],
  },
  {
    name: 'replay registry check removed, seen deposit pays again',
    find: 'if (seen.has(e.txHash) || seen.has(seenKey)) { reasons.push(\'replayed_tx\'); continue; }',
    replace: 'if (false) { reasons.push(\'replayed_tx\'); continue; }',
    probes: ['replay_refused'],
  },
  {
    name: 'inclusion verification always returns true',
    find: "return hash.toString('hex') === rootHash && sum === total;",
    replace: 'return true;',
    probes: ['merkle_tamper_refused', 'merkle_sum_checked'],
  },
  {
    name: 'inclusion sum comparison dropped, root hash only',
    find: "return hash.toString('hex') === rootHash && sum === total;",
    replace: "return hash.toString('hex') === rootHash;",
    probes: ['merkle_sum_checked'],
  },
  {
    name: 'solvency always solvent',
    find: 'solvent: pool >= liab',
    replace: 'solvent: true',
    probes: ['solvency_checked'],
  },
  {
    name: 'withdrawal cap removed',
    find: 'return prior + positiveAmount(amount) <= credit;',
    replace: 'return true;',
    probes: ['withdrawal_capped'],
  },
  { name: 'wrong customer check removed', find: "if (eventCustomer !== invoiceCustomer) { reasons.push('wrong_customer'); continue; }", replace: "if (false) { reasons.push('wrong_customer'); continue; }", probes: ['wrong_customer_refused'] },
  { name: 'wrong asset till check removed', find: "if (e.asset !== invoice.asset) { reasons.push('wrong_asset'); continue; }", replace: "if (false) { reasons.push('wrong_asset'); continue; }", probes: ['wrong_asset_refused'] },
  { name: 'wrong pool till check removed', find: "if (invoice.poolContractId && e.to !== invoice.poolContractId) { reasons.push('wrong_pool'); continue; }", replace: "if (false) { reasons.push('wrong_pool'); continue; }", probes: ['wrong_pool_refused'] },
  { name: 'expiry check removed, expired invoice pays', find: "if (e.ledger > invoice.expiresAtLedger) { reasons.push('expired_invoice'); continue; }", replace: "if (false) { reasons.push('expired_invoice'); continue; }", probes: ['expired_refused'] },
  { name: 'issued at lower bound removed, old deposit pays', find: "if (e.ledger < invoice.issuedAtLedger) { reasons.push('before_invoice_issued'); continue; }", replace: "if (false) { reasons.push('before_invoice_issued'); continue; }", probes: ['before_issued_refused'] },
  { name: 'invoice binding check removed', find: "if (boundId !== undefined && String(e.invoiceId ?? e.memo ?? '') !== String(boundId)) {", replace: "if (false) {", probes: ['binding_mismatch_refused'] },
  { name: 'unbound invoice refusal removed', find: "&& invoice.allowUnboundInvoice !== true) {", replace: "&& false) {", probes: ['unbound_invoice_refused'] },
  { name: 'subledger dedupe removed, duplicate credits twice', find: "if (seen.has(key)) { report.duplicates++; continue; }", replace: "if (false) { report.duplicates++; continue; }", probes: ['subledger_duplicate_once'] },
  { name: 'subledger wrong asset check removed', find: "if (expectedAsset !== undefined && e.asset !== expectedAsset) { report.wrongAsset++; continue; }", replace: "if (false) { report.wrongAsset++; continue; }", probes: ['subledger_wrong_asset_refused'] },
  { name: 'unknown customer ID refusal removed', find: "if (!allowUnknownIds && (!known || !known.has(idKey))) { report.unknownId++; continue; }", replace: "if (false) { report.unknownId++; continue; }", probes: ['subledger_unknown_id_refused'] },
  { name: 'debit excess check removed, balance goes negative', find: "if (amount > current) { report.debitInvalid++; report.debitExcess++; continue; }", replace: "if (false) { report.debitInvalid++; report.debitExcess++; continue; }", probes: ['debit_excess_refused'] },
  { name: 'positive amount check removed, zero transfer parses', find: "if (amount <= 0n) throw new RangeError(`${name} must be positive`);", replace: "if (false) throw new RangeError(`${name} must be positive`);", probes: ['parse_nonpositive_refused', 'withdrawal_nonpositive_refused'] },
  { name: 'duplicate customer ID check removed in Merkle tree', find: "if (seenIds.has(cid.toString())) throw new Error(`duplicate customer id ${cid}`);", replace: "if (false) throw new Error(`duplicate customer id ${cid}`);", probes: ['merkle_duplicate_id_refused'] },
];

const source = readFileSync(new URL('../src/onetill.mjs', import.meta.url), 'utf8');
// Mutants live under .local so Node resolves the repo dependencies.
const dir = mkdtempSync(new URL('../.local/mutation-', import.meta.url).pathname);
const results = [];
for (const [i, m] of mutations.entries()) {
  if (!source.includes(m.find)) {
    results.push({ mutation: m.name, applied: false, caught: false, probes: [] });
    continue;
  }
  const path = join(dir, `mutant-${i}.mjs`);
  writeFileSync(path, source.replace(m.find, m.replace));
  const mutant = await import(pathToFileURL(path).href);
  const probeResults = m.probes.map(name => ({
    probe: name,
    realHolds: probes[name](real) === true,
    mutantHolds: probes[name](mutant) === true,
  }));
  results.push({
    mutation: m.name,
    applied: true,
    caught: probeResults.every(p => p.realHolds && !p.mutantHolds),
    probes: probeResults,
  });
}
const caught = results.filter(r => r.caught).length;
const report = {
  date: '2026-12-30',
  mutations: results.length,
  caught,
  notCaught: results.filter(r => !r.caught).map(r => r.mutation),
  results,
};
console.log(JSON.stringify(report, null, 2));
process.exit(caught === results.length ? 0 : 1);
