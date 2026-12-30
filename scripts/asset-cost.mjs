#!/usr/bin/env node
// Per asset operating cost measurement, added 30 December 2026.
// Run: npm run asset-cost
//
// Reads fee_charged from Stellar testnet Horizon for the recorded
// epoch transactions of each asset pool and prints the measured
// lifecycle cost per asset: SAC deploy where the asset needed one,
// pool deploy, init, deposits, root anchor, activation, withdrawal.
// One pool contract per asset is the operating shape, so this is the
// marginal chain cost of adding an asset, measured on testnet.
// Mainnet fees, rent and reserve prices move and are not claimed
// from testnet numbers; docs/MULTI-ASSET-COST.md states the limits.
// Fail closed on any network error.
import { readFileSync } from 'node:fs';

const HORIZON = process.env.ONETILL_HORIZON || 'https://horizon-testnet.stellar.org';
const load = p => JSON.parse(readFileSync(p, 'utf8'));

async function feeOf(hash) {
  const res = await fetch(`${HORIZON}/transactions/${hash}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Horizon tx ${hash} returned HTTP ${res.status}`);
  const tx = await res.json();
  if (!tx.successful) throw new Error(`tx ${hash} not successful on chain`);
  return BigInt(tx.fee_charged);
}
const sum = async hashes => {
  let total = 0n;
  for (const h of hashes) total += await feeOf(h);
  return total;
};

const judge = load('evidence/judge-2026-12-29-152646.json');
const usdc = load('evidence/usdc-epoch-2026-12-25.json');
const circle = load('evidence/circle-usdc-epoch-2026-12-25.json');
const usdt = load('evidence/usdt-epoch-2026-12-29.json');

const ASSETS = [
  ['XLM, hardened judge pool', judge, []],
  ['Test issued USDC epoch, not Circle', usdc, [['SAC deploy', usdc.usdcSacDeployTx], ['issuance', usdc.issuanceTx]]],
  ['Circle testnet USDC epoch', circle, [['DEX acquisition', circle.acquisitionTx]]],
  ['Test issued USDT epoch, not Tether', usdt, [['SAC deploy', usdt.usdtSacDeployTx], ['issuance', usdt.issuanceTx]]],
];

try {
  const ledgers = await (await fetch(`${HORIZON}/ledgers?order=desc&limit=1`)).json();
  const latest = ledgers._embedded.records[0];
  console.log(`Measured ${new Date().toISOString()} from ${HORIZON}, latest ledger ${latest.sequence}, base fee ${latest.base_fee_in_stroops} stroops, base reserve ${latest.base_reserve_in_stroops} stroops.`);
  for (const [name, e, extra] of ASSETS) {
    const rows = [];
    for (const [label, hash] of extra) rows.push([label, await feeOf(hash)]);
    if (e.deployTx) rows.push(['pool deploy', await feeOf(e.deployTx)]);
    if (e.initTx) rows.push(['pool init', await feeOf(e.initTx)]);
    if (e.depositTxs?.length) {
      const total = await sum(e.depositTxs);
      rows.push([`${e.depositTxs.length} deposits total`, total]);
      rows.push(['per deposit average', total / BigInt(e.depositTxs.length)]);
    }
    const anchorTx = e.anchorTx || e.trueRootProposeTx;
    if (anchorTx) rows.push(['root anchor', await feeOf(anchorTx)]);
    if (e.activateTx) rows.push(['root activate', await feeOf(e.activateTx)]);
    if (e.withdrawalTx) rows.push(['withdrawal', await feeOf(e.withdrawalTx)]);
    const lifecycle = rows.filter(([l]) => !l.includes('average'))
      .reduce((a, [, v]) => a + v, 0n);
    console.log(`\n${name}, pool ${e.poolContract}`);
    for (const [label, v] of rows) console.log(`  ${label}: ${v} stroops`);
    console.log(`  measured lifecycle total: ${lifecycle} stroops (${Number(lifecycle) / 1e7} XLM)`);
  }
} catch (err) {
  console.error(`ASSET COST FAIL, live measurement incomplete: ${err.message}`);
  process.exit(1);
}
