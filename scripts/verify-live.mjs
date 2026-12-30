#!/usr/bin/env node
// Live chain re-read verifier, added 30 December 2026.
// Run: npm run verify-live
//
// Two layers, labelled exactly:
// - SNAPSHOT: npm run verify, 108 offline checks that the evidence
//   pack agrees with itself and with recomputation. No network.
// - LIVE: this script. It re-reads Stellar testnet Horizon for the
//   recorded transaction hashes and the guardian account, and checks
//   the chain still says what the evidence says: successful, at the
//   recorded ledger where one is recorded, guardian thresholds 2 of
//   3 with the John signer present.
//
// Fail closed: any network error, non 200 response or mismatch is a
// FAIL with a non zero exit. A network failure proves nothing about
// the chain either way and is reported as exactly that, never as a
// pass. Testnet only; no mainnet claim is made or checked here.
import { readFileSync } from 'node:fs';

const HORIZON = process.env.ONETILL_HORIZON || 'https://horizon-testnet.stellar.org';
let failures = 0, checks = 0;
function check(label, ok, detail = '') {
  checks++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  LIVE  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
}
const load = p => JSON.parse(readFileSync(p, 'utf8'));

async function getJson(path) {
  const res = await fetch(`${HORIZON}${path}`, { signal: AbortSignal.timeout(20000) });
  if (!res.ok) throw new Error(`Horizon ${path} returned HTTP ${res.status}`);
  return res.json();
}

const campaign = load('evidence/campaign.json');
const judge = load('evidence/judge-2026-12-29-152646.json');
const usdc = load('evidence/usdc-epoch-2026-12-25.json');
const circle = load('evidence/circle-usdc-epoch-2026-12-25.json');
const usdt = load('evidence/usdt-epoch-2026-12-29.json');
const watcher = load('evidence/paul-guardian-watcher-2026-12-29.json');

// [label, tx hash, expected ledger or null, expect successful]
const TXS = [
  ['campaign anchor', campaign.anchorTx, null, true],
  ['campaign activate', campaign.activateTx, null, true],
  ['campaign withdrawal', campaign.withdrawalTx, null, true],
  ['campaign first deposit', campaign.depositTxs[0], null, true],
  ['hardened judge deploy', judge.deployTx, null, true],
  ['hardened judge guardian veto', judge.guardianVetoTx, null, true],
  ['hardened judge activate', judge.activateTx, null, true],
  ['test issued USDC epoch anchor', usdc.anchorTx, null, true],
  ['test issued USDC epoch activate', usdc.activateTx, null, true],
  ['Circle USDC epoch anchor', circle.anchorTx, null, true],
  ['Circle USDC epoch activate', circle.activateTx, null, true],
  ['Circle USDC epoch withdrawal', circle.withdrawalTx, null, true],
  ['test issued USDT epoch anchor, not Tether', usdt.anchorTx, null, true],
  ['test issued USDT epoch activate, not Tether', usdt.activateTx, null, true],
  ['test issued USDT epoch withdrawal, not Tether', usdt.withdrawalTx, null, true],
  ['John guardian veto', 'd9cd4b1a5ae1ae8e59b533e7a67dfd650f6555aad696f69f7eb676f41a5649d6', 6505063, true],
  ['Paul watcher attestation anchor', watcher.anchor_tx_hash, watcher.anchor_ledger, true],
  ['John counter demo exact PAID', 'a377e5b406d3323a7447d4e9ddcbd2b5fba80cc114093b4abf9d0febdb8afaaa', 6502628, true],
  ['John live pilot short QUARANTINED', '00524df873269201fec27db12da048ccc333fb5e14d341eec1edde1030502448', 6505137, true],
  ['John live pilot exact PAID', '6499f76b67af4a467a4f0de44c1cf32c4f088dea095d04540021b0c8d40521e0', 6505139, true],
];

console.log('SNAPSHOT layer: npm run verify, offline evidence consistency, not run here.');
console.log(`LIVE layer: re-reading ${HORIZON} for ${TXS.length} recorded transactions plus guardian account.`);
try {
  for (const [label, hash, ledger, successful] of TXS) {
    const tx = await getJson(`/transactions/${hash}`);
    check(label, tx.successful === successful && (ledger === null || tx.ledger === ledger),
      `ledger ${tx.ledger} fee_charged ${tx.fee_charged} stroops`);
  }
  const guardian = await getJson('/accounts/GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH');
  const t = guardian.thresholds;
  check('guardian account thresholds 2 of 3 on chain',
    t.low_threshold === 2 && t.med_threshold === 2 && t.high_threshold === 2
    && guardian.signers.length === 3 && guardian.signers.every(s => s.weight === 1));
  check('John guardian signer present on chain',
    guardian.signers.some(s => s.key === 'GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y'));
  const ledgers = await getJson('/ledgers?order=desc&limit=1');
  const latest = ledgers._embedded.records[0];
  check('Horizon latest ledger readable, base fee and reserve stated',
    Number.isInteger(latest.sequence),
    `ledger ${latest.sequence} base_fee ${latest.base_fee_in_stroops} stroops base_reserve ${latest.base_reserve_in_stroops} stroops`);
} catch (err) {
  // Fail closed: unreachable chain is a failed live check, not a pass
  // and not evidence against the recorded transactions.
  check('live Horizon re-read completed', false,
    `network or Horizon error: ${err.message}. Live state unverified; snapshot layer is separate.`);
}
console.log(`\n${checks - failures}/${checks} LIVE checks passed`);
console.log(failures === 0 ? 'VERIFY LIVE PASS' : `VERIFY LIVE FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
