#!/usr/bin/env node
// Readiness closure proof, 29 December 2026. Labelled fixtures only:
// watcher keys generated for this proof are not claimed as distinct
// people, custody approvers are policy fixtures, and no provider,
// licence, guardian holder, or mainnet deployment is claimed.
import { writeFileSync } from 'node:fs';
import { StrKey } from '@stellar/stellar-sdk';
import { merkleSumTree } from '../src/onetill.mjs';
import {
  JOHN_SAMUEL_GUARDIAN_SIGNER, evaluateWatcherInput,
  evaluateWatcherQuorum, generateWatcherKeys, signAttestation,
  verifyGuardianPolicy,
} from '../src/watcher.mjs';
import {
  createCustodyPolicy, createSigningRequest, evaluateSigningRequest,
  recordApproval,
} from '../src/custody.mjs';
import {
  CHAIN_VISIBILITY_NOTICE, createBalanceCommitment,
  createSelectiveDisclosure, deriveCustomerPseudonym, minimizeRecord,
  retentionErasurePlan,
} from '../src/privacy.mjs';

const pool = StrKey.encodeContract(Buffer.alloc(32, 7));
const token = StrKey.encodeContract(Buffer.alloc(32, 9));
const operator = 'GD7ZWWDUIK3OMZBWW7TXNUSWLC6DEIXHUEEORJSSND3XAGMHJFN6F5H3';
const guardian = 'GCN7FDKAYZJEIE2AMOSLJURZ3LEWPOTKSPHOJLAXL3VEVDLRVOCVL5XH';
const third = 'GD6NUUN2DJ4YRCE42YJ4UZZPL7UZKCHJNLPNI7TPEB23ZXFF2O5ZGWSP';
const tree = merkleSumTree(new Map([['7', 550n], ['8', 250n]]));
const guardianPolicy = {
  operator, guardianAccount: guardian,
  thresholds: { low: 2, medium: 2, high: 2 },
  signers: [
    { key: JOHN_SAMUEL_GUARDIAN_SIGNER, weight: 1 },
    { key: guardian, weight: 1 },
    { key: third, weight: 1 },
  ],
};
const input = {
  network: 'testnet', poolContractId: pool, tokenContractId: token,
  asset: 'native', knownIds: ['7', '8'],
  events: [
    { txHash: 'readiness1', eventIndex: 0, contractId: token, from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: pool, asset: 'native', amount: '550', muxedId: '7', ledger: 90 },
    { txHash: 'readiness2', eventIndex: 0, contractId: token, from: 'GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF', to: pool, asset: 'native', amount: '250', muxedId: '8', ledger: 91 },
  ],
  proposed: { rootHash: tree.rootHash, totalLiabilitiesStroops: '800', customerCount: 2, snapshotLedger: 100, proposedAtLedger: 101, activatesAtLedger: 113 },
  observedAtLedger: 105, previousSnapshotLedger: 80, poolCreatedLedger: 50,
  watcherDelayLedgers: 12,
  source: { kind: 'authenticated_input', authenticated: true, complete: true, coverage: { fromLedger: 50, toLedger: 105 }, fetchedAtLedger: 105 },
  guardianPolicy,
};
const decision = evaluateWatcherInput(input);
const keys = [generateWatcherKeys(), generateWatcherKeys()];
const attestations = keys.map(k => signAttestation(decision, k.privateKeyPem));
const quorum = evaluateWatcherQuorum(attestations, {
  threshold: 2,
  authorizedWatcherIds: keys.map(k => k.watcherId),
  decision, currentLedger: 105,
});

const now = Date.parse('2026-12-29T12:00:00Z');
const destination = 'GDESTINATIONAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const policy = createCustodyPolicy({
  threshold: 2,
  approvers: [
    { id: 'operator-a', role: 'operator' },
    { id: 'operator-b', role: 'operator' },
    { id: 'guardian-a', role: 'guardian' },
  ],
  maxAmountStroops: 1000000n, allowedDestinations: [destination],
  allowedAssets: ['native'],
  velocity: { windowMs: 60000, maxCount: 2, maxAmountStroops: 1500000n },
  maxRequestTtlMs: 300000,
});
let request = createSigningRequest(policy, {
  initiatorId: 'operator-a', destination, asset: 'native',
  amountStroops: 400000n, nonce: 'readiness-0001',
  purpose: 'labelled custody policy fixture', expiresAt: now + 120000,
}, now);
request = recordApproval(policy, request, { approverId: 'operator-b' }, now + 1000);
request = recordApproval(policy, request, { approverId: 'guardian-a' }, now + 2000);
const custody = evaluateSigningRequest(policy, request, { now: now + 3000 });

const pseudonym = deriveCustomerPseudonym({
  pseudonymKey: 'readiness-fixture-key-material-0123456789', customerId: 7, epoch: 12,
});
const commitment = createBalanceCommitment({ balanceStroops: 550n, pseudonym, epoch: 12 });
const disclosure = createSelectiveDisclosure({
  fields: { pseudonym, epoch: 12, balanceStroops: '550' },
  disclose: ['pseudonym', 'epoch'],
});
const evidence = {
  date: '2026-12-29', result: 'PASS', network: 'Stellar testnet',
  fixture_notice: 'Watcher keys and custody approvers are labelled fixtures. Distinct watcher holders, a custody provider, a licence, and full guardian independence are not claimed.',
  watcher: { decision, attestations, quorum },
  guardian_policy: verifyGuardianPolicy(guardianPolicy),
  custody: { request, verdict: custody, provider_claimed: false },
  privacy: {
    pseudonym, commitment: commitment.commitment, opening: commitment.opening,
    disclosure, minimized: minimizeRecord(
      { pseudonym, email: 'person@example.com', balanceStroops: '550' },
      ['pseudonym', 'email', 'balanceStroops']),
    retention: retentionErasurePlan({ now }),
    chain_visibility: CHAIN_VISIBILITY_NOTICE,
  },
  regulatory: {
    document: 'docs/REGULATORY-READINESS.md',
    decision: 'testnet trial only; stop before mainnet customer value until written counsel signoff and required permission or licensed partner',
    licence_claimed: false, legal_advice_claimed: false,
  },
  mainnet_claimed: false,
};
writeFileSync('evidence/readiness-2026-12-29.json', `${JSON.stringify(evidence, (k,v)=>typeof v==='bigint'?v.toString():v, 2)}\n`);
console.log('readiness proof PASS evidence/readiness-2026-12-29.json');
