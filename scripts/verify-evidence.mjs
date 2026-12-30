#!/usr/bin/env node
// Independent offline verifier for the OneTill evidence pack.
// Added 25 December 2026. Run: npm run verify. Hosted snapshot in
// web/verify.html regenerated 30 December 2026 from this output.
//
// No network, no keys, no trust in the original run. It checks that the
// evidence files are internally consistent, that their hashes match
// evidence/SHA256SUMS, that the Merkle sum roots recompute from the
// deterministic deposit schedules the scripts used, that every
// inclusion proof verifies against the anchored root, and that the
// README still carries the same contract IDs, root and counts as the
// evidence. Any mismatch exits non zero with the failed check named.
//
// Honest scope: this proves the evidence pack agrees with itself and
// with the recomputation. It does not re-read the chain. The judge run
// (npm run judge) is the live chain proof on a fresh pool.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { merkleSumTree, verifyInclusion } from '../src/onetill.mjs';
import { verifyReceiptLog } from '../src/receipt-log.mjs';
import { evaluateWatcherQuorum, verifyAttestation, verifyGuardianPolicy } from '../src/watcher.mjs';
import { verifyBalanceCommitment, verifySelectiveDisclosure } from '../src/privacy.mjs';

let failures = 0;
let checks = 0;
function check(label, ok, detail = '') {
  checks++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? '  ' + detail : ''}`);
  if (!ok) failures++;
  return ok;
}
const load = path => JSON.parse(readFileSync(path, 'utf8'));
const hex64 = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);

// 1. Hash manifest: evidence files byte identical to the recorded hashes.
const manifest = readFileSync('evidence/SHA256SUMS', 'utf8').trim().split('\n');
for (const line of manifest) {
  const [hash, file] = line.trim().split(/\s+/);
  const actual = createHash('sha256').update(readFileSync(file)).digest('hex');
  check(`hash matches ${file}`, actual === hash);
}

const campaign = load('evidence/campaign.json');
const judge = load('evidence/judge.json');
const kill = load('evidence/kill-test.json');
const firstAttempt = load('evidence/judge-2026-12-14-firstattempt.json');
const judgeRerun = load('evidence/judge-2026-12-25.json');
const judgeFinal = load('evidence/judge-2026-12-26.json');

// 2. Campaign internal consistency, 14 December 2026 in period rerun.
check('campaign dated 14 Dec 2026', campaign.date.startsWith('2026-12-14'), campaign.date);
check('campaign 100 self created customer addresses 200 deposits', campaign.customers === 100 && campaign.deposits === 200);
check('campaign 200 unique deposit tx hashes',
  campaign.depositTxs.length === 200
  && new Set(campaign.depositTxs).size === 200
  && campaign.depositTxs.every(hex64));
check('campaign credited report exact',
  campaign.creditedReport.credited === 200
  && campaign.creditedReport.unallocated === 1
  && campaign.creditedReport.unknownId === 0
  && campaign.creditedReport.wrongPool === 0);
check('campaign credited equals expected equals liabilities',
  campaign.creditedTotal === campaign.expectedTotal
  && campaign.creditedTotal === campaign.totalLiabilities,
  campaign.creditedTotal);
check('campaign 201 replay duplicates refused', campaign.replayDuplicatesRefused === 201);
check('campaign solvent with 555 stroop unallocated surplus',
  campaign.solvent === true
  && BigInt(campaign.pooledBalance) - BigInt(campaign.totalLiabilities) === 555n);
check('campaign false root rejected, till 60 attacks zero false paid',
  campaign.falseRootRejected === true
  && campaign.tillAttacks === 60 && campaign.tillFalsePaid === 0);
check('campaign anchor, activate and withdrawal tx hashes present',
  [campaign.anchorTx, campaign.activateTx, campaign.withdrawalTx, campaign.plainDepositTx].every(hex64));
check('campaign guardian differs from operator', campaign.guardian !== campaign.operator);

// 3. Recompute the campaign root from the deterministic deposit schedule
//    in scripts/campaign.mjs: customer c deposited twice, amounts
//    1000000 + 137c and 1000000 + 137c + 91 stroops.
const campaignCredits = new Map();
for (let c = 1; c <= 100; c++) {
  campaignCredits.set(String(c), BigInt(2_000_000 + 274 * c + 91));
}
const campaignTree = merkleSumTree(campaignCredits);
check('campaign root recomputes from deposit schedule',
  campaignTree.rootHash === campaign.rootHash, campaignTree.rootHash);
check('campaign liabilities recompute from deposit schedule',
  campaignTree.totalLiabilities === BigInt(campaign.totalLiabilities));
let proofsOk = 0;
for (const id of campaignCredits.keys()) {
  if (verifyInclusion(campaignTree.proofFor(id), campaign.rootHash, campaign.totalLiabilities)) proofsOk++;
}
check('campaign inclusion proofs verify for all 100 self created customer addresses',
  proofsOk === 100 && campaign.inclusionProofsVerified === 100, `${proofsOk}/100`);
check('false root fails against campaign proof',
  !verifyInclusion(campaignTree.proofFor('1'), '00'.repeat(32), campaign.totalLiabilities));

// 4. Judge run consistency and root recomputation. Schedule in
//    scripts/judge.mjs: customer c deposited 1000000 + 111c stroops.
check('judge dated 14 Dec 2026 and PASS',
  judge.date.startsWith('2026-12-14') && judge.result === 'PASS', judge.date);
const judgeCredits = new Map();
for (let c = 1; c <= 10; c++) judgeCredits.set(String(c), BigInt(1_000_000 + 111 * c));
const judgeTree = merkleSumTree(judgeCredits);
check('judge root recomputes from deposit schedule', judgeTree.rootHash === judge.rootHash);
check('judge liabilities recompute', judgeTree.totalLiabilities === BigInt(judge.totalLiabilities));
let judgeProofs = 0;
for (const id of judgeCredits.keys()) {
  if (verifyInclusion(judgeTree.proofFor(id), judge.rootHash, judge.totalLiabilities)) judgeProofs++;
}
check('judge inclusion proofs verify 10 of 10',
  judgeProofs === 10 && judge.inclusionProofsVerified === 10);
const judgeProofsFor = run => [...judgeCredits.keys()]
  .filter(id => verifyInclusion(judgeTree.proofFor(id), run.rootHash, run.totalLiabilities)).length;
check('judge guardian veto and activation tx hashes present',
  [judge.falseRootProposeTx, judge.guardianVetoTx, judge.trueRootProposeTx, judge.activateTx].every(hex64));
check('judge test USDC attributed to muxed id 42, labelled not Circle USDC',
  judge.usdc.muxedId === '42' && /not Circle/.test(judge.usdc.note));

check('judge rerun 25 Dec 2026 PASS on fresh hardened pool',
  judgeRerun.date.startsWith('2026-12-25') && judgeRerun.result === 'PASS'
  && judgeRerun.poolContract === 'CBQATBRHWH5QY4DYBDZPXSCN7GQVTB7366VI7D5IWEZKIN3WHTBKFXG4'
  && judgeRerun.rootHash === judge.rootHash
  && judgeRerun.inclusionProofsVerified === 10 && judgeProofsFor(judgeRerun) === 10
  && judgeRerun.usdc.muxedId === '42');

check('judge final 26 Dec 2026 PASS on fresh pool',
  judgeFinal.date.startsWith('2026-12-26') && judgeFinal.result === 'PASS'
  && judgeFinal.poolContract === 'CB7UDDM5HGZPJ7I57KWBUNUT3TU4IPAU4BMAPPDOP4AAXDETDELBUM5U'
  && judgeFinal.rootHash === judge.rootHash
  && judgeFinal.inclusionProofsVerified === 10 && judgeProofsFor(judgeFinal) === 10
  && judgeFinal.usdc.muxedId === '42'
  && [judgeFinal.falseRootProposeTx, judgeFinal.guardianVetoTx, judgeFinal.trueRootProposeTx, judgeFinal.activateTx, judgeFinal.withdrawalTx].every(hex64));

// 5. Kill test: muxed ID read back from the transfer event.
check('kill test PASS with muxed id 42001',
  kill.killTestPass === true && kill.muxedId === '42001' && hex64(kill.txHash));

// 6. Negatives stay published: the failed first judge attempt is kept,
//    labelled FAIL, with its error named.
check('failed first judge attempt preserved and labelled FAIL',
  firstAttempt.result === 'FAIL' && typeof firstAttempt.usdcError === 'string'
  && firstAttempt.usdcError.length > 0, firstAttempt.usdcError);
for (const f of [
  'evidence/campaign-2026-12-13-preperiod.json',
  'evidence/judge-2026-12-13-preperiod.json',
  'evidence/kill-test-2026-12-13-preperiod.json',
]) {
  check(`pre period evidence preserved ${f}`, existsSync(f) && load(f).date.startsWith('2026-12-13'));
}

// 6b. Fresh USDC epoch, 25 December 2026: root recomputes from the
//     credits recorded in the evidence, proofs verify, solvency exact,
//     wrong asset and replay refusals recorded, first attempt FAIL kept.
const usdcEpoch = load('evidence/usdc-epoch-2026-12-25.json');
const usdcFirst = load('evidence/usdc-epoch-2026-12-25-firstattempt.json');
check('usdc epoch dated 25 Dec 2026 and PASS, labelled not Circle USDC',
  usdcEpoch.date.startsWith('2026-12-25') && usdcEpoch.result === 'PASS'
  && /not Circle/.test(usdcEpoch.note), usdcEpoch.poolContract);
const usdcCredits = new Map(Object.entries(usdcEpoch.credits).map(([k, v]) => [k, BigInt(v)]));
const usdcTree = merkleSumTree(usdcCredits);
check('usdc epoch root recomputes from evidence credits',
  usdcTree.rootHash === usdcEpoch.rootHash, usdcTree.rootHash);
check('usdc epoch liabilities recompute and pooled equals liabilities',
  usdcTree.totalLiabilities === BigInt(usdcEpoch.totalLiabilities)
  && usdcEpoch.pooledBalance === usdcEpoch.totalLiabilities
  && usdcEpoch.solvent === true);
let usdcProofs = 0;
for (const id of usdcCredits.keys()) {
  if (verifyInclusion(usdcTree.proofFor(id), usdcEpoch.rootHash, usdcEpoch.totalLiabilities)) usdcProofs++;
}
check('usdc epoch inclusion proofs verify 12 of 12',
  usdcProofs === 12 && usdcEpoch.inclusionProofsVerified === 12, `${usdcProofs}/12`);
check('usdc epoch 18 deposits credited, native wrong asset refused, 18 replays refused',
  usdcEpoch.depositTxs.length === 18 && new Set(usdcEpoch.depositTxs).size === 18
  && usdcEpoch.creditedReport.credited === 18 && usdcEpoch.creditedReport.wrongAsset === 1
  && usdcEpoch.replayDuplicatesRefused === 18 && hex64(usdcEpoch.wrongAssetTx));
check('usdc epoch anchor, activate and withdrawal tx hashes present',
  [usdcEpoch.anchorTx, usdcEpoch.activateTx, usdcEpoch.withdrawalTx].every(hex64));
check('usdc epoch first attempt preserved and labelled FAIL',
  usdcFirst.result === 'FAIL' && /trustline/.test(usdcFirst.error));

// 6c. Circle USDC epoch, 25 December 2026: official Circle testnet
//     issuer and SAC, DEX acquisition recorded, root recomputes,
//     proofs verify, solvency exact, refusals recorded.
const circleEpoch = load('evidence/circle-usdc-epoch-2026-12-25.json');
check('circle usdc epoch dated 25 Dec 2026 PASS, official issuer and SAC',
  circleEpoch.date.startsWith('2026-12-25') && circleEpoch.result === 'PASS'
  && circleEpoch.circleIssuer === 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5'
  && circleEpoch.issuer === circleEpoch.circleIssuer
  && circleEpoch.usdcSac === 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA'
  && hex64(circleEpoch.acquisitionTx), circleEpoch.poolContract);
const circleCredits = new Map(Object.entries(circleEpoch.credits).map(([k, v]) => [k, BigInt(v)]));
const circleTree = merkleSumTree(circleCredits);
check('circle usdc epoch root recomputes from evidence credits',
  circleTree.rootHash === circleEpoch.rootHash, circleTree.rootHash);
check('circle usdc liabilities recompute and pooled equals liabilities',
  circleTree.totalLiabilities === BigInt(circleEpoch.totalLiabilities)
  && circleEpoch.pooledBalance === circleEpoch.totalLiabilities
  && circleEpoch.solvent === true);
let circleProofs = 0;
for (const id of circleCredits.keys()) {
  if (verifyInclusion(circleTree.proofFor(id), circleEpoch.rootHash, circleEpoch.totalLiabilities)) circleProofs++;
}
check('circle usdc inclusion proofs verify 12 of 12',
  circleProofs === 12 && circleEpoch.inclusionProofsVerified === 12, `${circleProofs}/12`);
check('circle usdc 18 deposits credited, native wrong asset refused, 18 replays refused',
  circleEpoch.depositTxs.length === 18 && new Set(circleEpoch.depositTxs).size === 18
  && circleEpoch.creditedReport.credited === 18 && circleEpoch.creditedReport.wrongAsset === 1
  && circleEpoch.replayDuplicatesRefused === 18 && hex64(circleEpoch.wrongAssetTx));
check('circle usdc anchor, activate and withdrawal tx hashes present',
  [circleEpoch.anchorTx, circleEpoch.activateTx, circleEpoch.withdrawalTx].every(hex64));


// 6d. Security proof, 26 December 2026: guardian 2 of 3 multisig,
//     wrong amount quarantine and refund path. Root recomputes from
//     evidence credits, proofs verify, veto and activation attempts
//     show the threshold pattern, refund recognised, receipts chain,
//     and the failed first attempts stay preserved and labelled FAIL.
const security = load('evidence/security-2026-12-26-073129.json');
check('security proof dated 26 Dec 2026 and PASS', security.date.startsWith('2026-12-26') && security.result === 'PASS', security.poolContract);
check('guardian is 2 of 3 with three weight 1 signers',
  security.guardian.threshold === 2 && security.guardian.of === 3
  && security.guardian.signers.length === 3
  && security.guardianThresholds.low_threshold === 2
  && security.guardianThresholds.med_threshold === 2
  && security.guardianThresholds.high_threshold === 2
  && security.guardianSignersOnChain.length === 3
  && security.guardianSignersOnChain.every(s => s.weight === 1)
  && security.guardian.account !== security.operator);
const securityCredits = new Map(Object.entries(security.credits).map(([k, v]) => [k, BigInt(v)]));
const securityTree = merkleSumTree(securityCredits);
check('security root recomputes from evidence credits', securityTree.rootHash === security.rootHash, securityTree.rootHash);
let securityProofs = 0;
for (const id of securityCredits.keys()) {
  if (verifyInclusion(securityTree.proofFor(id), security.rootHash, security.totalLiabilities)) securityProofs++;
}
check('security inclusion proofs verify 3 of 3', securityProofs === 3 && security.inclusionProofsVerified === 3, `${securityProofs}/3`);
check('short and over deposits quarantined, exact pays, till NOT PAID on wrong amounts',
  security.deposits[0].verdict === 'PARTIAL_PAYMENT' && security.deposits[0].disposition === 'QUARANTINED'
  && security.deposits[0].tillPaid === false && security.deposits[0].quarantine.shortfallStroops === '1'
  && security.deposits[1].verdict === 'OVERPAYMENT' && security.deposits[1].disposition === 'QUARANTINED'
  && security.deposits[1].tillPaid === false && security.deposits[1].quarantine.excessStroops === '1'
  && security.deposits[2].verdict === 'PAID' && security.deposits[2].paid === true);
check('veto threshold: operator alone and one signer fail, two signers veto',
  security.vetoAttempts.length === 3
  && security.vetoAttempts[0].status !== 'SUCCESS' && security.vetoAttempts[0].pendingRootAfter === true
  && security.vetoAttempts[1].status !== 'SUCCESS' && security.vetoAttempts[1].pendingRootAfter === true
  && security.vetoAttempts[2].status === 'SUCCESS' && security.vetoAttempts[2].pendingRootAfter === false
  && security.vetoAttempts.every(a => hex64(a.txHash)));
check('activation threshold: one signer cannot submit, two signers activate',
  security.activationAttempts.length === 2
  && security.activationAttempts[0].status !== 'SUCCESS'
  && security.activationAttempts[1].status === 'SUCCESS');
check('refund recognised REFUNDED, till NOT PAID, receipt chain verifies',
  security.refund.verdict === 'REFUNDED' && security.refund.paid === false
  && security.refund.disposition === 'REFUNDED' && security.refund.tillPaid === false
  && hex64(security.refund.txHash)
  && security.receiptChainOk === true && verifyReceiptLog(security.receipts).ok === true
  && security.receipts[0].disposition === 'QUARANTINED'
  && security.receipts[3].disposition === 'REFUNDED');
check('security first attempts preserved and labelled FAIL',
  load('evidence/security-2026-12-26.json').result === 'FAIL'
  && load('evidence/security-2026-12-26-072025.json').result === 'FAIL'
  && load('evidence/security-2026-12-26-072430.json').result === 'FAIL'
  && load('evidence/security-2026-12-26-072914.json').result === 'FAIL');

// 6e. Newest 29 December 2026 evidence is in the manifest above and
//     checked for internal consistency here. This verifier still does
//     not re read the chain and imports the same recomputation code, so
//     it is a consistency checker, not an independent implementation.
const judge29 = load('evidence/judge-2026-12-29.json');
check('judge 29 Dec 2026 PASS fresh pool proofs 10 of 10',
  judge29.date.startsWith('2026-12-29') && judge29.result === 'PASS'
  && judge29.poolContract === 'CBODTFJFCDTNKETC4DUQ5DEA55TGVXUIPB7RIW3JQJ3JMZPZOCRGKNB4'
  && judge29.inclusionProofsVerified === 10 && judgeProofsFor(judge29) === 10
  && [judge29.deployTx, judge29.guardianVetoTx, judge29.activateTx].every(hex64));
const johnGuardian = load('evidence/john-guardian-2026-12-29.json');
check('john guardian 2 of 3 threshold pattern and independence limit stated',
  johnGuardian.result === 'PASS' && johnGuardian.thresholds.low === 2
  && johnGuardian.transactions[4].successful === false
  && johnGuardian.transactions[5].successful === false
  && johnGuardian.transactions[6].successful === true
  && /not claimed/.test(johnGuardian.independence_exact));
const johnLive = load('evidence/john-live-pilot-2026-12-29.json');
check('john live pilot fake short exact and reconciliation arithmetic',
  johnLive.claims[0].result.startsWith('NOT PAID')
  && johnLive.claims[1].result.startsWith('QUARANTINED')
  && johnLive.claims[2].result === 'PAID'
  && johnLive.reconciliation.credited_stroops + johnLive.reconciliation.quarantined_stroops
    === johnLive.reconciliation.received_stroops);
const johnPaid = load('evidence/john-paid-pilot-2026-12-29.json');
check('john paid pilot USD 29 completed off chain testnet product',
  johnPaid.paid_pilot === true && johnPaid.revenue_usd === 29
  && johnPaid.status === 'Completed' && /not mainnet/.test(johnPaid.payment_rail)
  && hex64(johnPaid.redacted_receipt_sha256));
check('every evidence file is listed in SHA256SUMS manifest', (() => {
  const listed = new Set(manifest.map(line => line.trim().split(/\s+/)[1]));
  const files = readdirSync('evidence').filter(f => f !== 'SHA256SUMS')
    .map(f => `evidence/${f}`);
  return files.length === listed.size && files.every(f => listed.has(f));
})());

// 6f. Readiness closures, 29 December 2026: signed watcher quorum,
// guardian policy mechanics, custody policy verdict, privacy proofs,
// and regulatory stop gates. Fixtures are labelled; distinct watcher
// holders, custody provider, licence and mainnet are not claimed.
const readiness = load('evidence/readiness-2026-12-29.json');
check('readiness watcher decision and signed attestations verify',
  readiness.result === 'PASS' && readiness.watcher.decision.decision === 'NO_VETO'
  && readiness.watcher.attestations.length === 2
  && readiness.watcher.attestations.every(a => verifyAttestation(a).ok));
check('readiness watcher quorum two distinct keys no distinct people claim',
  readiness.watcher.quorum.decision === 'NO_VETO'
  && readiness.watcher.quorum.independence.distinctPeopleClaimed === false
  && evaluateWatcherQuorum(readiness.watcher.attestations, {
    threshold: 2,
    authorizedWatcherIds: readiness.watcher.attestations.map(a => a.watcherId),
    decision: readiness.watcher.decision, currentLedger: 105,
  }).decision === 'NO_VETO');
check('readiness guardian policy mechanics pass independence not claimed',
  readiness.guardian_policy.ok === true
  && readiness.guardian_policy.independence?.fullIndependentGuardianClaimed !== true
  && /not claimed/.test(readiness.fixture_notice));
check('readiness custody threshold approved provider not claimed',
  readiness.custody.verdict.decision === 'APPROVED'
  && readiness.custody.provider_claimed === false);
check('readiness privacy commitment disclosure minimisation and chain notice',
  verifyBalanceCommitment(readiness.privacy.commitment, readiness.privacy.opening)
  && verifySelectiveDisclosure(readiness.privacy.disclosure.proof, readiness.privacy.disclosure.root)
  && readiness.privacy.minimized.email === '[redacted]'
  && readiness.privacy.chain_visibility.chainEventsArePublic === true);
check('readiness regulatory stop gate and no mainnet licence or advice claim',
  readiness.regulatory.licence_claimed === false
  && readiness.regulatory.legal_advice_claimed === false
  && readiness.mainnet_claimed === false
  && existsSync('docs/REGULATORY-READINESS.md')
  && existsSync('docs/READINESS-CLOSURES.md'));

// 7. README carries the same identifiers and counts as the evidence, so
//    a stale surface fails here instead of reaching a judge.
const readme = readFileSync('README.md', 'utf8');
for (const [label, needle] of [
  ['campaign pool contract', campaign.poolContract],
  ['campaign root hash', campaign.rootHash],
  ['judge pool contract', judge.poolContract],
  ['guardian veto tx', judge.guardianVetoTx],
  ['kill test tx', kill.txHash],
  ['credited total', campaign.creditedTotal],
  ['pooled balance', campaign.pooledBalance],
  ['usdc epoch pool contract', usdcEpoch.poolContract],
  ['usdc epoch root hash', usdcEpoch.rootHash],
  ['circle usdc epoch pool contract', circleEpoch.poolContract],
  ['judge final pool contract', judgeFinal.poolContract],
  ['security proof pool contract', security.poolContract],
]) {
  check(`README carries ${label}`, readme.includes(needle));
}

check('README canonical status separates external customer and John paid pilot',
  readme.includes('Canonical status 29 December 2026')
  && readme.includes('paid USD 29 early')
  && readme.includes('Verifier 108 of 108, 159 selected proofs, 2973 JavaScript tests plus 18 contract tests, 2991 tests in total')
  && readme.includes('coverage 95.89 percent')
  && readme.includes('81.23 percent of branches')
  && !/zero revenue|no paid pilot/.test(readme));
check('fresh audit report published with John Samuel statement and verification email', (() => {
  try { const a = readFileSync('docs/AUDIT-2026-12-29.md', 'utf8');
    return a.includes('John Samuel') && a.includes('paulican98@gmail.com') && a.includes('H1 surplus'); }
  catch { return false; }
})());
check('reserve threshold seal and outage outbox proof 29 Dec 2026', (() => {
  try { const r = load('evidence/reserve-2026-12-29.json');
    return r.reserve.recordsSealed === 100 && r.reserve.pairsOpened === 3
      && r.reserve.singleShareRefused === true
      && r.outbox.events === 100 && r.outbox.appliedOnce === 100
      && r.outbox.secondRecoveryApplied === 0
      && existsSync('docs/RESERVE-UPGRADE.md') && existsSync('src/reserve.mjs')
      && existsSync('src/outbox.mjs'); } catch { return false; }
})());
check('pq vault and merchant volume proof 29 Dec 2026', (() => {
  try { const r = load('evidence/pq-volume-2026-12-29.json');
    return r.pqVault.algorithm.includes('ML-DSA-65') && r.pqVault.singleHolderRefused === true
      && r.volume.invoices === 100000 && r.volume.booksBalance === true
      && r.liveTestnetVolume.operations === 100
      && r.liveTestnetVolume.distinctMuxedCustomers === 100
      && existsSync('docs/PQ-VAULT-VOLUME.md') && existsSync('src/pq-vault.mjs')
      && existsSync('src/volume.mjs'); } catch { return false; }
})());
check('frontier exact landing device relayer heartbeat cheque slip arrival proof 29 Dec 2026', (() => {
  try { const r = load('evidence/frontier-2026-12-29.json');
    return r.result === 'PASS' && r.exactLanding.exactPaid === 100
      && r.exactLanding.shortAndOverRefused === 100
      && r.deviceRelayer.deviceChallengeVerified === true
      && r.heartbeat.alive === true && r.heartbeat.staleRefused === true
      && r.cheque.bounceRefused === true
      && r.offlineSlip.verifiedZeroNetwork === true
      && r.arrivalRules.reconciles === true
      && existsSync('docs/FRONTIER-UPGRADE.md') && existsSync('src/frontier.mjs'); } catch { return false; }
})());
check('README carries frontier upgrade and John verification email', readme.includes('docs/FRONTIER-UPGRADE.md') && readme.includes('paulican98@gmail.com'));
console.log(`\n${checks - failures}/${checks} checks passed`);
console.log(failures === 0 ? 'VERIFY PASS' : `VERIFY FAIL (${failures} checks failed)`);
process.exit(failures === 0 ? 0 : 1);
