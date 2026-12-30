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
