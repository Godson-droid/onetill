import { writeFileSync } from 'node:fs';
import { quoteExactLanding, settleExactLanding, createDeviceKey, deviceChallenge, answerChallenge, verifyDevice, relayerSponsor, heartbeat, verifyHeartbeatChain, issueCheque, cashChequeEarly, settleCheque, issueOfflineSlip, verifyOfflineSlip, applyArrivalRules } from '../src/frontier.mjs';
// Fixed proof clock: rerunning reproduces evidence/frontier-2026-12-29.json byte for byte, so its SHA256SUMS hash stays valid.
const now = Date.parse('2026-12-29T19:47:18.961Z'), DAY = 86400000, key = createDeviceKey();
let exact = 0, refused = 0;
for (let i = 0; i < 100; i++) {
  const inv = 1000000 + i * 7919;
  const q = quoteExactLanding({ invoiceStroops: inv, feeBps: i % 300, flatFeeStroops: i * 13, fxNumerator: 103, fxDenominator: 100, expiresAt: now + DAY, now });
  const gross = inv + Number(q.residualStroops);
  if (settleExactLanding(q, gross, now).paid) exact++;
  if (!settleExactLanding(q, gross - 1, now).paid && !settleExactLanding(q, gross + 1, now).paid) refused++;
}
const challenge = deviceChallenge();
const deviceOk = verifyDevice(key.publicKeyPem, challenge, answerChallenge(key.privateKeyPem, challenge));
const seen = new Set();
const sponsor = relayerSponsor({ invoice: { id: 'proof-invoice', amountStroops: '2500000', expiresAt: now + DAY }, feeStroops: 100, capStroops: 100, seen, now });
const sponsorReplayRefused = relayerSponsor({ invoice: { id: 'proof-invoice', amountStroops: '2500000', expiresAt: now + DAY }, feeStroops: 100, capStroops: 100, seen, now }).reason === 'REPLAY';
const beats = []; let prev = 'GENESIS';
for (let s = 0; s < 10; s++) { const b = heartbeat(key.privateKeyPem, { seq: s, at: now - (9 - s) * 60000, prevHash: prev }); beats.push(b); prev = b.hash; }
const heartbeatAlive = verifyHeartbeatChain(beats, key.publicKeyPem, { maxGapMs: 120000, now }).alive;
const heartbeatStaleRefused = verifyHeartbeatChain(beats, key.publicKeyPem, { maxGapMs: 120000, now: now + 3600000 }).reason === 'STALE';
let bounceRefused = false;
try { issueCheque({ id: 'bad', faceStroops: 100, escrowStroops: 99, maturesAt: now + DAY }); } catch { bounceRefused = true; }
const cheque = issueCheque({ id: 'proof-cheque', faceStroops: 5000000, escrowStroops: 5000000, maturesAt: now + 30 * DAY });
const early = cashChequeEarly(cheque, now);
const slip = issueOfflineSlip(key.privateKeyPem, { id: 'proof-slip', payer: 'customer', payee: 'till', amountStroops: 2500000, balanceStroops: 10000000, expiresAt: now + DAY, nonce: 'proof' });
const slipSeen = new Set();
const slipOk = verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen: slipSeen, now }).ok;
const slipReplayRefused = verifyOfflineSlip(slip.qr, key.publicKeyPem, { seen: slipSeen, now }).reason === 'REPLAY';
const arrival = applyArrivalRules({ amountStroops: 10000000, asset: 'USDC', customerId: 7 },
  { expectedAsset: 'USDC', splits: [{ to: 'tax', bps: 500 }, { to: 'savings', bps: 1000 }], sweepAboveStroops: 1000000, sweepTo: 'vault', notify: 'till' });
const evidence = { date: new Date(now).toISOString(), network: 'local proof, product Stellar testnet only, no mainnet, no anchor or bank payout claimed',
  exactLanding: { quotes: 100, exactPaid: exact, shortAndOverRefused: refused },
  deviceRelayer: { deviceChallengeVerified: deviceOk, sponsored: sponsor.sponsored, replayRefused: sponsorReplayRefused },
  heartbeat: { beats: beats.length, alive: heartbeatAlive, staleRefused: heartbeatStaleRefused },
  cheque: { bounceRefused, earlyPayoutStroops: early.payoutStroops, discountStroops: early.discountStroops, settlesAtFace: settleCheque(cheque, now + 30 * DAY).payoutStroops === '5000000' },
  offlineSlip: { verifiedZeroNetwork: slipOk, replayRefused: slipReplayRefused },
  arrivalRules: { verdict: arrival.verdict, reconciles: arrival.reconciles, actions: arrival.actions.map(a => a.type) },
  result: exact === 100 && refused === 100 && deviceOk && sponsor.sponsored && sponsorReplayRefused && heartbeatAlive && heartbeatStaleRefused && bounceRefused && slipOk && slipReplayRefused && arrival.reconciles ? 'PASS' : 'FAIL' };
writeFileSync('evidence/frontier-2026-12-29.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
if (evidence.result !== 'PASS') process.exit(1);
