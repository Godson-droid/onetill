// OneTill autonomous watcher, 29 December 2026.
//
// The watcher is the missing actor in the watcher delay: it recomputes
// the subledger and Merkle sum root from an authenticated event input,
// compares every field of a proposed root (root hash, total
// liabilities, customer count and snapshot ledger), and decides NO_VETO
// only on an exact, fresh, complete match. Every other outcome is a
// veto decision. That is the fail closed rule: stale data, incomplete
// coverage, unauthenticated input, refused event entries, a mismatch in
// any compared field, or hostile malformed input all veto. A watcher
// that throws or guesses on bad input is a watcher an operator can
// silence, so evaluation never throws on input shape.
//
// Independence is stated exactly and never inflated. A quorum here is a
// quorum of distinct watcher keys; distinct keys are not proof of
// distinct people, and this module does not claim distinct holders
// unless holder evidence is supplied for each counted key. The guardian
// policy verifier follows the same rule: John Samuel is the one
// identified guardian signer, separate from the operator, on the
// evidence in evidence/john-guardian-2026-12-29.json. Every other
// signer holder is reported as not identified unless evidence is
// supplied with the policy. No other holder is claimed independent.
//
// Network access is deliberately absent from this module. An RPC source
// is an injected object with fetch methods, so the caller chooses the
// endpoint and asserts authentication; the watcher itself only
// recomputes, compares, signs and counts.
import {
  createHash, createPrivateKey, createPublicKey, generateKeyPairSync,
  sign as cryptoSign, verify as cryptoVerify,
} from 'node:crypto';
import { StrKey } from '@stellar/stellar-sdk';
import { merkleSumTree, parseTransferEvent, recomputeSubledger } from './onetill.mjs';

export const JOHN_SAMUEL_GUARDIAN_SIGNER =
  'GAVDTQS55QQWPWBZZGAXFXVS3YPORS6RJSCBIL2ESWHQDSNWPROPQA4Y';
export const JOHN_SAMUEL_SIGNER_EVIDENCE =
  'evidence/john-guardian-2026-12-29.json';
export const WATCHER_ATTESTATION_VERSION = 1;
export const DEFAULT_MAX_SNAPSHOT_AGE_LEDGERS = 100;
export const DEFAULT_MAX_SOURCE_LAG_LEDGERS = 100;
export const DEFAULT_MAX_ATTESTATION_AGE_LEDGERS = 100;
export const MIN_QUORUM_THRESHOLD = 2;
export const MIN_GUARDIAN_THRESHOLD = 2;

const SOURCE_KINDS = new Set([
  'rpc', 'injected_rpc', 'soroban_rpc', 'horizon',
  'authenticated_input', 'authenticated_file',
]);
const ROOT_RE = /^[0-9a-f]{64}$/;

// Stable JSON for signing: object keys sorted, BigInt rendered as its
// decimal string, undefined object fields dropped. Two watchers signing
// the same decision therefore sign byte identical payloads.
export function canonicalJson(value) {
  if (typeof value === 'bigint') return JSON.stringify(value.toString());
  if (Array.isArray(value)) {
    return `[${value.map(v => (v === undefined ? 'null' : canonicalJson(v))).join(',')}]`;
  }
  if (value && typeof value === 'object') {
    const parts = Object.keys(value).sort()
      .filter(k => value[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${canonicalJson(value[k])}`);
    return `{${parts.join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

function isLedger(v) { return Number.isSafeInteger(v) && v >= 0; }
function ledgerOrNull(v) { return isLedger(v) ? v : null; }
function nonNegIntOrNull(v) {
  if (typeof v === 'bigint') return v >= 0n && v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : null;
  if (Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === 'string' && /^\d+$/.test(v)) {
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}
function stroopsOrNull(v) {
  if (typeof v === 'bigint') return v >= 0n ? v.toString() : null;
  if (Number.isSafeInteger(v) && v >= 0) return String(v);
  if (typeof v === 'string' && /^\d+$/.test(v)) return BigInt(v).toString();
  return null;
}
function uniq(list) { return [...new Set(list)]; }

function normalizeProposed(raw) {
  const p = raw && typeof raw === 'object' ? raw : {};
  const rootRaw = p.rootHash ?? p.root ?? null;
  return {
    rootHash: typeof rootRaw === 'string' && ROOT_RE.test(rootRaw.toLowerCase())
      ? rootRaw.toLowerCase() : null,
    totalLiabilitiesStroops: stroopsOrNull(
      p.totalLiabilitiesStroops ?? p.totalLiabilities ?? p.liabilities),
    customerCount: nonNegIntOrNull(p.customerCount ?? p.count),
    snapshotLedger: ledgerOrNull(p.snapshotLedger ?? p.snapshot),
    proposedAtLedger: ledgerOrNull(p.proposedAtLedger ?? p.proposedLedger),
    activatesAtLedger: ledgerOrNull(p.activatesAtLedger ?? p.activationLedger),
  };
}

function normalizeSource(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const cov = s.coverage && typeof s.coverage === 'object' ? s.coverage : {};
  return {
    kind: typeof s.kind === 'string' && s.kind ? s.kind : null,
    authenticated: s.authenticated === true,
    complete: s.complete === true,
    coverageFromLedger: ledgerOrNull(cov.fromLedger ?? s.coverageFromLedger ?? s.fromLedger),
    coverageToLedger: ledgerOrNull(cov.toLedger ?? s.coverageToLedger ?? s.toLedger),
    fetchedAtLedger: ledgerOrNull(s.fetchedAtLedger ?? s.fetchedLedger),
    endpoint: typeof s.endpoint === 'string' ? s.endpoint : null,
  };
}

// Recompute and compare one proposed root. Input is plain JSON shaped
// data (see scripts/watcher.mjs for the CLI envelope):
//   network, poolContractId, tokenContractId, asset, knownIds,
//   allowUnknownIds, events, debits, proposed, observedAtLedger,
//   source {kind, authenticated, complete, coverage}, plus optional
//   previousSnapshotLedger, poolCreatedLedger, watcherDelayLedgers,
//   maxSnapshotAgeLedgers, maxSourceLagLedgers, guardianPolicy.
// Events may be parsed transfer objects or raw {topics, data} contract
// events. Events and debits after the snapshot ledger are excluded, so
// the recomputation is exactly as of the snapshot.
export function evaluateWatcherInput(input) {
  const reasons = [];
  const warnings = [];
  const checks = {};
  const fail = code => { reasons.push(code); };
  let recomputed = null;
  let guardianPolicy = null;
  const src = input && typeof input === 'object' ? input : {};
  if (!input || typeof input !== 'object') fail('invalid_input');

  const network = typeof src.network === 'string' && src.network ? src.network : null;
  checks.networkTestnet = network === 'testnet';
  if (!network) fail('missing_network');
  else if (network !== 'testnet') fail('unsupported_network');

  const poolContractId = typeof src.poolContractId === 'string' ? src.poolContractId : null;
  const tokenContractId = typeof src.tokenContractId === 'string' ? src.tokenContractId : null;
  const asset = typeof src.asset === 'string' && src.asset ? src.asset : null;
  checks.poolContractValid = !!poolContractId && StrKey.isValidContract(poolContractId);
  checks.tokenContractValid = !!tokenContractId && StrKey.isValidContract(tokenContractId);
  if (!checks.poolContractValid) fail('invalid_pool_contract');
  if (!tokenContractId) fail('missing_token_contract');
  else if (!checks.tokenContractValid) fail('invalid_token_contract');
  if (poolContractId && tokenContractId && poolContractId === tokenContractId) {
    fail('pool_equals_token_contract');
  }
  if (!asset) fail('missing_asset');

  const proposed = normalizeProposed(src.proposed);
  if (!proposed.rootHash) fail('invalid_proposed_root');
  if (proposed.totalLiabilitiesStroops === null) fail('invalid_proposed_liabilities');
  if (proposed.customerCount === null) fail('invalid_proposed_customer_count');
  if (proposed.snapshotLedger === null || proposed.snapshotLedger === 0) {
    fail('invalid_snapshot_ledger');
  }
  const snapshot = proposed.snapshotLedger;

  const observedAtLedger = ledgerOrNull(
    src.observedAtLedger ?? src.latestLedger ?? src.currentLedger);
  if (observedAtLedger === null) fail('missing_observed_ledger');

  const maxSnapshotAge = src.maxSnapshotAgeLedgers === undefined
    ? DEFAULT_MAX_SNAPSHOT_AGE_LEDGERS : nonNegIntOrNull(src.maxSnapshotAgeLedgers);
  const maxSourceLag = src.maxSourceLagLedgers === undefined
    ? DEFAULT_MAX_SOURCE_LAG_LEDGERS : nonNegIntOrNull(src.maxSourceLagLedgers);
  if (maxSnapshotAge === null || maxSourceLag === null) fail('invalid_freshness_policy');

  // Freshness and veto window. A correct root observed after its
  // activation ledger is still a veto decision here, because the
  // watcher can no longer stop activation and must not bless it late.
  let snapshotAgeLedgers = null;
  checks.snapshotNotFuture = false;
  checks.snapshotFresh = false;
  checks.vetoWindowOpen = false;
  if (snapshot !== null && observedAtLedger !== null) {
    snapshotAgeLedgers = observedAtLedger - snapshot;
    checks.snapshotNotFuture = snapshotAgeLedgers >= 0;
    if (!checks.snapshotNotFuture) fail('snapshot_in_future');
    checks.snapshotFresh = checks.snapshotNotFuture
      && maxSnapshotAge !== null && snapshotAgeLedgers <= maxSnapshotAge;
    if (checks.snapshotNotFuture && !checks.snapshotFresh) fail('stale_snapshot');
  }
  const watcherDelay = src.watcherDelayLedgers === undefined
    ? null : nonNegIntOrNull(src.watcherDelayLedgers);
  if (src.watcherDelayLedgers !== undefined && (watcherDelay === null || watcherDelay === 0)) {
    fail('invalid_watcher_delay');
  }
  let activatesAtLedger = proposed.activatesAtLedger;
  if (proposed.proposedAtLedger !== null && snapshot !== null) {
    if (proposed.proposedAtLedger < snapshot) fail('proposed_before_snapshot');
    if (maxSnapshotAge !== null
      && proposed.proposedAtLedger - snapshot > maxSnapshotAge) {
      fail('stale_snapshot_at_proposal');
    }
    if (observedAtLedger !== null && observedAtLedger < proposed.proposedAtLedger) {
      fail('proposal_in_future');
    }
    if (watcherDelay !== null) {
      const expected = proposed.proposedAtLedger + watcherDelay;
      if (activatesAtLedger === null) activatesAtLedger = expected;
      else if (activatesAtLedger !== expected) fail('activates_at_mismatch');
    }
  }
  if (activatesAtLedger !== null) {
    if (proposed.proposedAtLedger !== null && activatesAtLedger <= proposed.proposedAtLedger) {
      fail('invalid_activation_ledger');
    }
    checks.vetoWindowOpen = observedAtLedger !== null && observedAtLedger < activatesAtLedger;
    if (observedAtLedger !== null && !checks.vetoWindowOpen) fail('veto_window_closed');
  } else {
    // No activation ledger is known, so freshness is the only window
    // evidence. That is recorded, not silently assumed open forever.
    checks.vetoWindowOpen = checks.snapshotFresh;
    warnings.push('activation_ledger_not_supplied');
  }
  const previousSnapshot = src.previousSnapshotLedger === undefined
    ? null : ledgerOrNull(src.previousSnapshotLedger);
  if (src.previousSnapshotLedger !== undefined && previousSnapshot === null) {
    fail('invalid_previous_snapshot');
  }
  checks.snapshotAdvances = previousSnapshot === null
    || (snapshot !== null && snapshot > previousSnapshot);
  if (!checks.snapshotAdvances) fail('snapshot_not_advancing');

  // Authenticated, complete source with coverage over the snapshot.
  const source = normalizeSource(src.source);
  checks.sourceAuthenticated = source.authenticated;
  checks.sourceComplete = source.complete;
  checks.sourceKindKnown = !!source.kind && SOURCE_KINDS.has(source.kind);
  if (!source.kind) fail('missing_source_kind');
  else if (!checks.sourceKindKnown) fail('unknown_source_kind');
  if (!source.authenticated) fail('unauthenticated_source');
  if (!source.complete) fail('incomplete_source');
  checks.coverageCoversSnapshot = false;
  if (source.coverageFromLedger === null || source.coverageToLedger === null) {
    fail('missing_source_coverage');
  } else {
    if (source.coverageFromLedger > source.coverageToLedger) fail('invalid_source_coverage');
    if (snapshot !== null) {
      checks.coverageCoversSnapshot = source.coverageFromLedger <= snapshot
        && source.coverageToLedger >= snapshot;
      if (source.coverageToLedger < snapshot) fail('coverage_ends_before_snapshot');
      if (source.coverageFromLedger > snapshot) fail('coverage_starts_after_snapshot');
    }
    const poolCreated = src.poolCreatedLedger === undefined
      ? null : ledgerOrNull(src.poolCreatedLedger);
    if (src.poolCreatedLedger !== undefined && poolCreated === null) {
      fail('invalid_pool_created_ledger');
    }
    if (poolCreated !== null && source.coverageFromLedger > poolCreated) {
      fail('coverage_starts_after_pool_creation');
    }
    if (observedAtLedger !== null) {
      if (source.coverageToLedger > observedAtLedger) fail('coverage_in_future');
      else if (maxSourceLag !== null
        && observedAtLedger - source.coverageToLedger > maxSourceLag) {
        fail('stale_source');
      }
    }
  }
  if (source.fetchedAtLedger !== null && snapshot !== null) {
    if (source.fetchedAtLedger < snapshot) fail('source_fetched_before_snapshot');
    if (observedAtLedger !== null && maxSourceLag !== null
      && observedAtLedger - source.fetchedAtLedger > maxSourceLag) {
      fail('stale_source_fetch');
    }
  }

  // Known customer IDs pin attribution. Open attribution is an explicit
  // opt in and is warned about, never the silent default.
  const allowUnknownIds = src.allowUnknownIds === true;
  let knownIds = null;
  if (src.knownIds !== undefined) {
    try {
      knownIds = new Set([...src.knownIds].map(id => String(BigInt(id))));
    } catch { fail('invalid_known_ids'); }
  }
  if (!allowUnknownIds && (!knownIds || knownIds.size === 0)) fail('missing_known_ids');
  if (allowUnknownIds) warnings.push('open_attribution_allow_unknown_ids');

  // Normalise events as of the snapshot.
  const watcherReport = {
    rawEvents: 0, nonTransferEvents: 0, invalidRawEvents: 0,
    missingLedgerEvents: 0, outsideCoverageEvents: 0, postSnapshotEvents: 0,
    missingLedgerDebits: 0, outsideCoverageDebits: 0, postSnapshotDebits: 0,
  };
  const eventsIn = Array.isArray(src.events) ? src.events : null;
  if (!eventsIn) fail('missing_events');
  const asOfEvents = [];
  for (const raw of eventsIn ?? []) {
    watcherReport.rawEvents++;
    let e = raw;
    if (raw && Array.isArray(raw.topics)) {
      if (raw.topics[0] !== 'transfer') { watcherReport.nonTransferEvents++; continue; }
      e = parseTransferEvent(raw);
      if (!e) { watcherReport.invalidRawEvents++; continue; }
      e = { ...e, ledger: ledgerOrNull(raw.ledger) };
    }
    const ledger = e && typeof e === 'object' ? ledgerOrNull(e.ledger) : null;
    if (ledger === null) { watcherReport.missingLedgerEvents++; continue; }
    if (source.coverageFromLedger !== null && source.coverageToLedger !== null
      && (ledger < source.coverageFromLedger || ledger > source.coverageToLedger)) {
      watcherReport.outsideCoverageEvents++; continue;
    }
    if (snapshot !== null && ledger > snapshot) {
      watcherReport.postSnapshotEvents++; continue;
    }
    asOfEvents.push({ ...e, ledger });
  }
  if (watcherReport.invalidRawEvents) fail('invalid_transfer_events');
  if (watcherReport.missingLedgerEvents) fail('missing_event_ledger');
  if (watcherReport.outsideCoverageEvents) fail('event_outside_coverage');

  const debitsIn = src.debits === undefined ? [] : src.debits;
  if (!Array.isArray(debitsIn)) fail('invalid_debits');
  const asOfDebits = [];
  for (const d of Array.isArray(debitsIn) ? debitsIn : []) {
    const ledger = d && typeof d === 'object' ? ledgerOrNull(d.ledger) : null;
    if (ledger === null) { watcherReport.missingLedgerDebits++; continue; }
    if (source.coverageFromLedger !== null && source.coverageToLedger !== null
      && (ledger < source.coverageFromLedger || ledger > source.coverageToLedger)) {
      watcherReport.outsideCoverageDebits++; continue;
    }
    if (snapshot !== null && ledger > snapshot) {
      watcherReport.postSnapshotDebits++; continue;
    }
    asOfDebits.push(d);
  }
  if (watcherReport.missingLedgerDebits) fail('missing_debit_ledger');
  if (watcherReport.outsideCoverageDebits) fail('debit_outside_coverage');

  // Recompute. Any refused entry in an authenticated, pool scoped
  // stream is a veto: it means the stream, the known ID list, or the
  // pinning is not what the proposal claims. Duplicates and plain
  // unallocated deposits do not move liabilities and only warn.
  try {
    const { credits, report } = recomputeSubledger(asOfEvents, {
      poolContractId, knownIds, asset, tokenContractId,
      allowUnknownIds, debits: asOfDebits,
    });
    if (report.invalid) fail('invalid_events_refused');
    if (report.unknownId) fail('unknown_customer_events_refused');
    if (report.wrongPool) fail('wrong_pool_events_refused');
    if (report.wrongAsset) fail('wrong_asset_events_refused');
    if (report.wrongTokenContract) fail('wrong_token_contract_events_refused');
    if (report.debitInvalid) fail('invalid_debits_refused');
    if (report.duplicates) warnings.push('duplicate_events_ignored');
    if (report.unallocated) warnings.push('unallocated_plain_deposits_present');
    const creditList = [...credits.entries()]
      .map(([customerId, balance]) => ({
        customerId, balanceStroops: balance.toString(),
      }))
      .sort((a, b) => (BigInt(a.customerId) < BigInt(b.customerId) ? -1 : 1));
    if (credits.size === 0) {
      fail('empty_subledger');
      recomputed = {
        rootHash: null, totalLiabilitiesStroops: '0', customerCount: 0,
        credits: [], report, watcherReport,
      };
    } else {
      const tree = merkleSumTree(credits);
      recomputed = {
        rootHash: tree.rootHash,
        totalLiabilitiesStroops: tree.totalLiabilities.toString(),
        customerCount: credits.size,
        credits: creditList,
        report, watcherReport,
      };
    }
  } catch {
    fail('recomputation_failed');
    recomputed = {
      rootHash: null, totalLiabilitiesStroops: null, customerCount: null,
      credits: [], report: null, watcherReport,
    };
  }

  checks.rootMatches = !!recomputed?.rootHash && recomputed.rootHash === proposed.rootHash;
  checks.liabilitiesMatch = recomputed?.totalLiabilitiesStroops !== null
    && recomputed?.totalLiabilitiesStroops === proposed.totalLiabilitiesStroops;
  checks.customerCountMatches = recomputed?.customerCount !== null
    && recomputed?.customerCount === proposed.customerCount;
  checks.snapshotMatches = snapshot !== null && checks.coverageCoversSnapshot
    && checks.snapshotNotFuture;
  if (recomputed?.rootHash && proposed.rootHash && !checks.rootMatches) fail('root_mismatch');
  if (recomputed?.totalLiabilitiesStroops !== null
    && proposed.totalLiabilitiesStroops !== null && !checks.liabilitiesMatch) {
    fail('liabilities_mismatch');
  }
  if (recomputed?.customerCount !== null && proposed.customerCount !== null
    && !checks.customerCountMatches) {
    fail('customer_count_mismatch');
  }

  if (src.guardianPolicy !== undefined) {
    guardianPolicy = verifyGuardianPolicy(src.guardianPolicy);
    checks.guardianPolicyOk = guardianPolicy.ok;
    if (!guardianPolicy.ok) fail('guardian_policy_invalid');
  }

  const finalReasons = uniq(reasons);
  const ok = finalReasons.length === 0;
  return {
    ok,
    decision: ok ? 'NO_VETO' : 'VETO',
    veto: !ok,
    action: ok ? 'ALLOW_ACTIVATION_AFTER_DELAY' : 'VETO_ROOT_DO_NOT_ACTIVATE',
    reasons: finalReasons,
    warnings: uniq(warnings),
    checks,
    network, poolContractId, tokenContractId, asset,
    proposed: { ...proposed, activatesAtLedger },
    recomputed,
    snapshotLedger: snapshot,
    observedAtLedger,
    snapshotAgeLedgers,
    source,
    guardianPolicy,
    independence: {
      distinctPeopleClaimed: false,
      note: 'One watcher recomputation. Distinct watcher keys in a quorum '
        + 'are not proof of distinct holders without holder evidence.',
    },
  };
}

// Watcher keys: Ed25519 through node crypto. The watcher ID is the
// SHA256 fingerprint of the SPKI public key, so the same key always
// carries the same ID and two IDs are always two different keys.
export function watcherIdFromPublicKey(publicKey) {
  const key = publicKeyObject(publicKey);
  const der = key.export({ type: 'spki', format: 'der' });
  return createHash('sha256').update(der).digest('hex');
}
function publicKeyObject(publicKey) {
  if (publicKey && typeof publicKey === 'object' && publicKey.type === 'public') {
    return publicKey;
  }
  if (typeof publicKey === 'string' && /^[0-9a-f]{64}$/i.test(publicKey)) {
    // Raw 32 byte Ed25519 public key, as a Stellar signer key is held.
    const der = Buffer.concat([
      Buffer.from('302a300506032b6570032100', 'hex'),
      Buffer.from(publicKey, 'hex'),
    ]);
    return createPublicKey({ key: der, format: 'der', type: 'spki' });
  }
  return createPublicKey(publicKey);
}
export function generateWatcherKeys() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const publicKeyPem = publicKey.export({ type: 'spki', format: 'pem' });
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwk = publicKey.export({ format: 'jwk' });
  return {
    watcherId: watcherIdFromPublicKey(publicKey),
    publicKeyPem,
    privateKeyPem,
    publicKeyRawHex: Buffer.from(jwk.x, 'base64url').toString('hex'),
    algorithm: 'Ed25519',
  };
}

// The signed payload binds the decision to one pool, one snapshot and
// one proposed root, with the recomputed values beside the proposed
// ones, so an attestation cannot be replayed onto another proposal.
export function attestationPayload(decision, { signedAtLedger } = {}) {
  const d = decision && typeof decision === 'object' ? decision : {};
  const proposed = d.proposed ?? {};
  const recomputed = d.recomputed ?? {};
  return {
    version: WATCHER_ATTESTATION_VERSION,
    kind: 'onetill_watcher_attestation',
    decision: d.decision ?? (d.veto ? 'VETO' : 'NO_VETO'),
    veto: d.veto === true || d.decision === 'VETO' || d.decision === 'HOLD',
    reasons: [...(d.reasons ?? [])].sort(),
    network: d.network ?? null,
    poolContractId: d.poolContractId ?? null,
    tokenContractId: d.tokenContractId ?? null,
    asset: d.asset ?? null,
    snapshotLedger: d.snapshotLedger ?? proposed.snapshotLedger ?? null,
    observedAtLedger: d.observedAtLedger ?? null,
    proposedRootHash: proposed.rootHash ?? d.proposedRootHash ?? null,
    proposedTotalLiabilitiesStroops:
      proposed.totalLiabilitiesStroops ?? d.proposedTotalLiabilitiesStroops ?? null,
    proposedCustomerCount: proposed.customerCount ?? d.proposedCustomerCount ?? null,
    recomputedRootHash: recomputed.rootHash ?? d.recomputedRootHash ?? null,
    recomputedTotalLiabilitiesStroops:
      recomputed.totalLiabilitiesStroops ?? d.recomputedTotalLiabilitiesStroops ?? null,
    recomputedCustomerCount: recomputed.customerCount ?? d.recomputedCustomerCount ?? null,
    sourceAuthenticated: d.source?.authenticated === true,
    sourceComplete: d.source?.complete === true,
    coverageFromLedger: d.source?.coverageFromLedger ?? null,
    coverageToLedger: d.source?.coverageToLedger ?? null,
    signedAtLedger: signedAtLedger ?? d.observedAtLedger ?? null,
  };
}

export function signAttestation(decision, privateKeyPem, opts = {}) {
  const privateKey = createPrivateKey(privateKeyPem);
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new TypeError('watcher private key must be Ed25519');
  }
  const publicKey = createPublicKey(privateKey);
  const payload = attestationPayload(decision, opts);
  const signature = cryptoSign(null, Buffer.from(canonicalJson(payload)), privateKey);
  return {
    version: WATCHER_ATTESTATION_VERSION,
    kind: 'onetill_watcher_attestation',
    algorithm: 'Ed25519',
    watcherId: watcherIdFromPublicKey(publicKey),
    publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }),
    payload,
    signatureHex: signature.toString('hex'),
  };
}

function bindingOf(payload) {
  return {
    network: payload?.network ?? null,
    poolContractId: payload?.poolContractId ?? null,
    snapshotLedger: payload?.snapshotLedger ?? null,
    proposedRootHash: payload?.proposedRootHash ?? null,
    proposedTotalLiabilitiesStroops: payload?.proposedTotalLiabilitiesStroops ?? null,
    proposedCustomerCount: payload?.proposedCustomerCount ?? null,
  };
}
function normalizeExpectedBinding(expected, decision) {
  if (decision) return bindingOf(attestationPayload(decision));
  if (!expected || typeof expected !== 'object') return null;
  return {
    network: expected.network ?? null,
    poolContractId: expected.poolContractId ?? null,
    snapshotLedger: expected.snapshotLedger ?? null,
    proposedRootHash: expected.proposedRootHash ?? expected.rootHash ?? null,
    proposedTotalLiabilitiesStroops:
      expected.proposedTotalLiabilitiesStroops ?? expected.totalLiabilitiesStroops ?? null,
    proposedCustomerCount: expected.proposedCustomerCount ?? expected.customerCount ?? null,
  };
}

// Verify one attestation: signature, key fingerprint, internal
// consistency of a NO_VETO claim, binding to the expected proposal,
// authorisation, operator exclusion and freshness of an allow vote.
// A veto vote is never discarded for age alone; blocking is the safe
// direction. An allow vote must be fresh.
export function verifyAttestation(attestation, opts = {}) {
  const reasons = [];
  const a = attestation && typeof attestation === 'object' ? attestation : {};
  const payload = a.payload && typeof a.payload === 'object' ? a.payload : null;
  if (a.version !== WATCHER_ATTESTATION_VERSION
    || a.kind !== 'onetill_watcher_attestation' || a.algorithm !== 'Ed25519') {
    reasons.push('invalid_attestation_envelope');
  }
  if (!payload || payload.version !== WATCHER_ATTESTATION_VERSION
    || payload.kind !== 'onetill_watcher_attestation') {
    reasons.push('invalid_attestation_payload');
  }
  let watcherId = null;
  try {
    const publicKey = publicKeyObject(a.publicKeyPem ?? a.publicKeyRawHex);
    if (publicKey.asymmetricKeyType !== 'ed25519') reasons.push('watcher_key_not_ed25519');
    watcherId = watcherIdFromPublicKey(publicKey);
    if (a.watcherId !== watcherId) reasons.push('watcher_id_mismatch');
    const sig = typeof a.signatureHex === 'string' && /^[0-9a-f]+$/i.test(a.signatureHex)
      ? Buffer.from(a.signatureHex, 'hex') : null;
    if (!sig || sig.length !== 64 || !payload
      || !cryptoVerify(null, Buffer.from(canonicalJson(payload)), publicKey, sig)) {
      reasons.push('invalid_signature');
    }
  } catch {
    reasons.push('invalid_watcher_public_key');
  }
  if (payload) {
    if (!['NO_VETO', 'VETO', 'HOLD'].includes(payload.decision)) {
      reasons.push('invalid_attestation_decision');
    }
    if (payload.decision === 'NO_VETO') {
      if (payload.veto !== false) reasons.push('inconsistent_allow_veto_flag');
      if (!Array.isArray(payload.reasons) || payload.reasons.length) {
        reasons.push('allow_with_reasons');
      }
      if (!payload.proposedRootHash
        || payload.proposedRootHash !== payload.recomputedRootHash) {
        reasons.push('allow_root_mismatch');
      }
      if (payload.proposedTotalLiabilitiesStroops === null
        || payload.proposedTotalLiabilitiesStroops
          !== payload.recomputedTotalLiabilitiesStroops) {
        reasons.push('allow_liabilities_mismatch');
      }
      if (payload.proposedCustomerCount === null
        || payload.proposedCustomerCount !== payload.recomputedCustomerCount) {
        reasons.push('allow_customer_count_mismatch');
      }
      if (payload.sourceAuthenticated !== true || payload.sourceComplete !== true) {
        reasons.push('allow_from_unauthenticated_source');
      }
      if (!isLedger(payload.snapshotLedger) || !isLedger(payload.observedAtLedger)
        || payload.observedAtLedger < payload.snapshotLedger) {
        reasons.push('allow_snapshot_not_fresh');
      }
    }
    if ((payload.decision === 'VETO' || payload.decision === 'HOLD')
      && payload.veto !== true) {
      reasons.push('inconsistent_veto_flag');
    }
    const expected = normalizeExpectedBinding(opts.expected, opts.decision);
    if (expected) {
      const binding = bindingOf(payload);
      for (const k of Object.keys(expected)) {
        if (expected[k] !== null && expected[k] !== undefined
          && String(binding[k]) !== String(expected[k])) {
          reasons.push('attestation_binding_mismatch');
          break;
        }
      }
    }
    if (payload.decision === 'NO_VETO' && isLedger(opts.currentLedger)
      && isLedger(payload.observedAtLedger)) {
      const maxAge = opts.maxAttestationAgeLedgers === undefined
        ? DEFAULT_MAX_ATTESTATION_AGE_LEDGERS
        : nonNegIntOrNull(opts.maxAttestationAgeLedgers);
      if (maxAge === null || opts.currentLedger - payload.observedAtLedger > maxAge
        || payload.observedAtLedger > opts.currentLedger) {
        reasons.push('stale_allow_attestation');
      }
    }
  }
  const authorized = opts.authorizedWatcherIds
    ? new Set([...opts.authorizedWatcherIds].map(e => (typeof e === 'string' ? e : e?.watcherId)))
    : null;
  if (authorized && watcherId && !authorized.has(watcherId)) {
    reasons.push('unauthorized_watcher');
  }
  const operatorIds = new Set([
    ...(opts.operatorWatcherId ? [opts.operatorWatcherId] : []),
    ...(opts.operatorWatcherIds ?? []),
  ]);
  if (watcherId && operatorIds.has(watcherId)) reasons.push('operator_watcher_excluded');
  const finalReasons = uniq(reasons);
  return {
    ok: finalReasons.length === 0,
    watcherId,
    decision: payload?.decision ?? null,
    veto: payload ? payload.veto === true : true,
    reasons: finalReasons,
    binding: payload ? bindingOf(payload) : null,
  };
}

// Quorum of distinct watcher keys. NO_VETO needs at least threshold
// distinct authorised allow keys and zero valid veto votes: one valid
// veto blocks an allow quorum and holds the root. A veto quorum needs
// at least threshold distinct veto keys. Anything short of either is
// HOLD, which vetoes activation. Duplicate attestations from one key
// count once; conflicting attestations from one key invalidate that
// key and hold. The operator key is excluded from authorisation.
export function evaluateWatcherQuorum(attestations, opts = {}) {
  const reasons = [];
  const threshold = opts.threshold === undefined
    ? MIN_QUORUM_THRESHOLD : nonNegIntOrNull(opts.threshold);
  if (threshold === null || threshold < MIN_QUORUM_THRESHOLD) {
    reasons.push('invalid_quorum_threshold');
  }
  const authorizedEntries = Array.isArray(opts.authorizedWatcherIds)
    ? opts.authorizedWatcherIds : [];
  const authorized = new Map();
  for (const entry of authorizedEntries) {
    const id = typeof entry === 'string' ? entry : entry?.watcherId;
    if (typeof id === 'string' && id && !authorized.has(id)) {
      authorized.set(id, typeof entry === 'string' ? { watcherId: id } : entry);
    }
  }
  if (!authorized.size) reasons.push('missing_authorized_watchers');
  if (threshold !== null && authorized.size < threshold) {
    reasons.push('authorized_watchers_below_threshold');
  }
  const operatorIds = new Set([
    ...(opts.operatorWatcherId ? [opts.operatorWatcherId] : []),
    ...(opts.operatorWatcherIds ?? []),
  ]);
  for (const id of operatorIds) {
    if (authorized.has(id)) reasons.push('operator_in_authorized_watchers');
  }

  const list = Array.isArray(attestations) ? attestations : [];
  if (!Array.isArray(attestations)) reasons.push('invalid_attestations');
  let expected = normalizeExpectedBinding(opts.expected, opts.decision);
  const verified = list.map(a => verifyAttestation(a, {
    authorizedWatcherIds: [...authorized.keys()],
    operatorWatcherIds: [...operatorIds],
    currentLedger: opts.currentLedger,
    maxAttestationAgeLedgers: opts.maxAttestationAgeLedgers,
  }));
  if (!expected) {
    const firstValid = verified.find(v => v.ok);
    if (firstValid) expected = firstValid.binding;
  }
  // Reverify against the binding so mixed proposals cannot combine.
  const checked = list.map((a, i) => (expected
    ? verifyAttestation(a, {
      authorizedWatcherIds: [...authorized.keys()],
      operatorWatcherIds: [...operatorIds],
      currentLedger: opts.currentLedger,
      maxAttestationAgeLedgers: opts.maxAttestationAgeLedgers,
      expected,
    })
    : verified[i]));

  const invalid = [];
  const byWatcher = new Map();
  for (const v of checked) {
    if (!v.ok) {
      // Unauthorised noise is reported but cannot hold a root hostage;
      // an invalid attestation from an authorised key can, and does.
      const fromAuthorized = v.watcherId && authorized.has(v.watcherId);
      invalid.push({ watcherId: v.watcherId, reasons: v.reasons, fromAuthorized: !!fromAuthorized });
      if (fromAuthorized) reasons.push('invalid_authorized_attestation');
      continue;
    }
    if (!byWatcher.has(v.watcherId)) byWatcher.set(v.watcherId, new Set());
    byWatcher.get(v.watcherId).add(v.decision === 'NO_VETO' ? 'NO_VETO' : 'VETO');
  }
  const allowWatchers = [];
  const vetoWatchers = [];
  const conflictingWatchers = [];
  for (const [watcherId, decisions] of byWatcher) {
    if (decisions.size > 1) {
      conflictingWatchers.push(watcherId);
      reasons.push('conflicting_attestations_from_one_watcher');
    } else if (decisions.has('NO_VETO')) allowWatchers.push(watcherId);
    else vetoWatchers.push(watcherId);
  }

  const allowQuorumMet = threshold !== null && allowWatchers.length >= threshold;
  const vetoQuorumMet = threshold !== null && vetoWatchers.length >= threshold;
  const policyOk = !reasons.some(r => [
    'invalid_quorum_threshold', 'missing_authorized_watchers',
    'authorized_watchers_below_threshold', 'operator_in_authorized_watchers',
    'invalid_attestations',
  ].includes(r));
  let decision = 'HOLD';
  if (policyOk && vetoQuorumMet) decision = 'VETO';
  else if (policyOk && allowQuorumMet && vetoWatchers.length === 0
    && conflictingWatchers.length === 0
    && !invalid.some(i => i.fromAuthorized)) {
    decision = 'NO_VETO';
  }
  if (decision === 'HOLD' && vetoWatchers.length > 0 && !vetoQuorumMet) {
    reasons.push('veto_vote_below_quorum_holds_root');
  }
  if (decision === 'HOLD' && vetoWatchers.length === 0 && !allowQuorumMet) {
    reasons.push('allow_quorum_not_met');
  }

  const counted = decision === 'VETO' ? vetoWatchers
    : decision === 'NO_VETO' ? allowWatchers : [...allowWatchers, ...vetoWatchers];
  const identifiedHolders = [];
  for (const id of counted) {
    const entry = authorized.get(id);
    const evidence = entry?.holderEvidence;
    const hasEvidence = (typeof evidence === 'string' && evidence.trim())
      || (evidence && typeof evidence === 'object'
        && (evidence.source || evidence.reference));
    if (entry?.holder && hasEvidence) {
      identifiedHolders.push({ watcherId: id, holder: entry.holder, holderEvidence: evidence });
    }
  }
  const distinctIdentifiedHolders = new Set(
    identifiedHolders.map(h => String(h.holder).trim().toLowerCase()));
  const distinctPeopleClaimed = decision !== 'HOLD'
    && threshold !== null
    && identifiedHolders.length === counted.length
    && distinctIdentifiedHolders.size >= threshold;

  return {
    ok: decision === 'NO_VETO',
    decision,
    veto: decision !== 'NO_VETO',
    action: decision === 'NO_VETO'
      ? 'ALLOW_ACTIVATION_AFTER_DELAY'
      : decision === 'VETO' ? 'VETO_ROOT_DO_NOT_ACTIVATE' : 'HOLD_ROOT_DO_NOT_ACTIVATE',
    quorumMet: decision === 'NO_VETO' ? allowQuorumMet
      : decision === 'VETO' ? vetoQuorumMet : false,
    allowQuorumMet,
    vetoQuorumMet,
    threshold,
    authorizedWatcherCount: authorized.size,
    distinctWatcherKeys: byWatcher.size,
    allowVotes: allowWatchers.length,
    vetoVotes: vetoWatchers.length,
    allowWatchers, vetoWatchers, conflictingWatchers,
    invalid,
    binding: expected,
    reasons: uniq(reasons),
    independence: {
      distinctKeys: byWatcher.size,
      identifiedHolders,
      distinctIdentifiedHolders: distinctIdentifiedHolders.size,
      distinctPeopleClaimed,
      note: distinctPeopleClaimed
        ? 'Every counted watcher key has holder evidence and the identified holders are distinct.'
        : 'Distinct watcher keys only. Distinct holders are not claimed without holder evidence for every counted key.',
    },
  };
}

function holderEvidencePresent(entry) {
  const evidence = entry?.holderEvidence ?? entry?.evidence;
  return (typeof evidence === 'string' && evidence.trim().length > 0)
    || (!!evidence && typeof evidence === 'object'
      && !!(evidence.source || evidence.reference));
}

// Guardian policy verifier. Mechanics: distinct Stellar signer keys,
// the operator excluded, every threshold at least 2, no single signer
// weight reaching the threshold, and enough total weight to veto.
// Identity: John Samuel is identified on the recorded evidence; every
// other holder is identified only when evidence is supplied with that
// signer. A holder name without evidence is reported as an unverified
// claim and is never counted as independent.
export function verifyGuardianPolicy(policy) {
  const reasons = [];
  const warnings = [];
  const p = policy && typeof policy === 'object' ? policy : {};
  if (!policy || typeof policy !== 'object') reasons.push('invalid_guardian_policy');
  const operator = typeof p.operator === 'string' ? p.operator : null;
  const guardianAccount = typeof p.guardianAccount === 'string'
    ? p.guardianAccount : (typeof p.guardian === 'string' ? p.guardian : null);
  if (!operator || !StrKey.isValidEd25519PublicKey(operator)) {
    reasons.push('invalid_operator_key');
  }
  if (!guardianAccount || !StrKey.isValidEd25519PublicKey(guardianAccount)) {
    reasons.push('invalid_guardian_account');
  }
  if (operator && guardianAccount && operator === guardianAccount) {
    reasons.push('guardian_equals_operator');
  }

  const rawThresholds = p.thresholds && typeof p.thresholds === 'object'
    ? p.thresholds : null;
  const thresholds = rawThresholds
    ? {
      low: nonNegIntOrNull(rawThresholds.low ?? rawThresholds.low_threshold),
      medium: nonNegIntOrNull(rawThresholds.medium ?? rawThresholds.med_threshold
        ?? rawThresholds.medium_threshold),
      high: nonNegIntOrNull(rawThresholds.high ?? rawThresholds.high_threshold),
    }
    : {
      low: nonNegIntOrNull(p.threshold),
      medium: nonNegIntOrNull(p.threshold),
      high: nonNegIntOrNull(p.threshold),
    };
  const thresholdValues = Object.values(thresholds);
  if (thresholdValues.some(v => v === null)) reasons.push('missing_guardian_threshold');
  else if (thresholdValues.some(v => v < MIN_GUARDIAN_THRESHOLD)) {
    reasons.push('guardian_threshold_below_two');
  }
  const threshold = thresholdValues.every(v => v !== null)
    ? Math.min(...thresholdValues) : null;

  const signersIn = Array.isArray(p.signers) ? p.signers : null;
  if (!signersIn) reasons.push('missing_guardian_signers');
  const seenKeys = new Set();
  const signers = [];
  let totalWeight = 0;
  for (const entry of signersIn ?? []) {
    const key = typeof entry === 'string' ? entry : entry?.key;
    const weight = entry && typeof entry === 'object'
      ? nonNegIntOrNull(entry.weight) : null;
    const record = {
      key: typeof key === 'string' ? key : null,
      weight,
      holder: null,
      identified: false,
      independence: 'not_claimed',
      holderEvidence: null,
    };
    if (!record.key || !StrKey.isValidEd25519PublicKey(record.key)) {
      reasons.push('invalid_guardian_signer_key');
      signers.push(record);
      continue;
    }
    if (seenKeys.has(record.key)) reasons.push('duplicate_guardian_signer');
    seenKeys.add(record.key);
    if (operator && record.key === operator) reasons.push('operator_is_guardian_signer');
    if (weight === null || weight === 0) reasons.push('invalid_guardian_signer_weight');
    else {
      totalWeight += weight;
      if (threshold !== null && weight >= threshold) {
        reasons.push('single_signer_can_veto');
      }
    }
    const claimedHolder = entry && typeof entry === 'object'
      && typeof entry.holder === 'string' && entry.holder.trim()
      ? entry.holder.trim() : null;
    if (record.key === JOHN_SAMUEL_GUARDIAN_SIGNER) {
      if (claimedHolder && !/^john\b/i.test(claimedHolder)) {
        reasons.push('identified_signer_holder_mismatch');
      }
      record.holder = 'John Samuel';
      record.identified = true;
      record.independence = operator && operator !== record.key
        ? 'identified_separate_from_operator' : 'not_claimed';
      record.holderEvidence = JOHN_SAMUEL_SIGNER_EVIDENCE;
    } else if (claimedHolder && holderEvidencePresent(entry)) {
      record.holder = claimedHolder;
      record.identified = true;
      record.independence = operator && operator !== record.key
        ? 'identified_separate_from_operator' : 'not_claimed';
      record.holderEvidence = entry.holderEvidence ?? entry.evidence;
    } else if (claimedHolder) {
      record.claimedHolderUnverified = claimedHolder;
      warnings.push('signer_holder_claim_without_evidence_not_counted');
    }
    if (guardianAccount && record.key === guardianAccount) {
      warnings.push('guardian_account_master_key_is_a_signer');
    }
    signers.push(record);
  }
  if (threshold !== null && totalWeight < threshold) {
    reasons.push('guardian_weight_below_threshold');
  }
  if (threshold !== null && seenKeys.size < threshold) {
    reasons.push('distinct_guardian_signers_below_threshold');
  }

  const identifiedSigners = signers.filter(s => s.identified);
  const unidentifiedSignerKeys = signers.filter(s => !s.identified).map(s => s.key);
  const distinctIdentifiedHolders = new Set(
    identifiedSigners.map(s => s.holder.trim().toLowerCase()));
  const ok = uniq(reasons).length === 0;
  const fullIndependentGuardianClaimed = ok
    && signers.length > 0
    && unidentifiedSignerKeys.length === 0
    && distinctIdentifiedHolders.size === signers.length;
  return {
    ok,
    operator,
    guardianAccount,
    thresholds,
    threshold,
    signerCount: signers.length,
    distinctSigners: seenKeys.size,
    totalWeight,
    signers,
    identifiedSigners: identifiedSigners.map(s => ({
      key: s.key, holder: s.holder, independence: s.independence,
      holderEvidence: s.holderEvidence,
    })),
    unidentifiedSignerKeys,
    operatorCanVetoAlone: false,
    singleSignerCanVeto: reasons.includes('single_signer_can_veto'),
    independence: {
      identifiedSignerCount: identifiedSigners.length,
      distinctIdentifiedHolders: distinctIdentifiedHolders.size,
      fullIndependentGuardianClaimed,
      note: fullIndependentGuardianClaimed
        ? 'Every guardian signer holder is identified with evidence and the holders are distinct.'
        : 'Only identified signers are claimed separate from the operator. '
          + 'Unidentified signer holders are not claimed independent.',
    },
    reasons: uniq(reasons),
    warnings: uniq(warnings),
  };
}

// Injected RPC source. The caller supplies the fetch functions and the
// authentication assertion for its endpoint; this module performs no
// network access of its own.
export function createRpcWatcherSource({
  kind = 'injected_rpc', authenticated = false, complete = false, endpoint = null,
  fetchLatestLedger, fetchProposedRoot, fetchEvents, fetchDebits, fetchInput,
} = {}) {
  return Object.freeze({
    kind, authenticated: authenticated === true, complete: complete === true,
    endpoint, fetchLatestLedger, fetchProposedRoot, fetchEvents, fetchDebits, fetchInput,
  });
}

function sourceFailureDecision(code) {
  return {
    ok: false, decision: 'VETO', veto: true,
    action: 'VETO_ROOT_DO_NOT_ACTIVATE',
    reasons: [code], warnings: [], checks: {},
    network: null, poolContractId: null, tokenContractId: null, asset: null,
    proposed: normalizeProposed(null),
    recomputed: {
      rootHash: null, totalLiabilitiesStroops: null, customerCount: null,
      credits: [], report: null, watcherReport: null,
    },
    snapshotLedger: null, observedAtLedger: null, snapshotAgeLedgers: null,
    source: normalizeSource(null), guardianPolicy: null,
    independence: {
      distinctPeopleClaimed: false,
      note: 'Source failure. No independence claim is made.',
    },
  };
}

// One autonomous watcher pass over an injected source. Source failure
// is a signed veto when a key is supplied, never an exception and
// never an allow.
export async function runWatcherOnce({
  source, config = {}, privateKeyPem = null,
  attestations = null, quorum = null, guardianPolicy = null,
} = {}) {
  let decision;
  try {
    if (!source || typeof source !== 'object') throw new TypeError('source required');
    let input;
    if (typeof source.fetchInput === 'function') {
      input = await source.fetchInput(config);
    } else {
      if (typeof source.fetchLatestLedger !== 'function'
        || typeof source.fetchProposedRoot !== 'function'
        || typeof source.fetchEvents !== 'function') {
        throw new TypeError('source fetch methods required');
      }
      const [observedAtLedger, proposed, eventsResult, debits] = await Promise.all([
        source.fetchLatestLedger(config),
        source.fetchProposedRoot(config),
        source.fetchEvents(config),
        typeof source.fetchDebits === 'function' ? source.fetchDebits(config) : [],
      ]);
      const events = Array.isArray(eventsResult) ? eventsResult : eventsResult?.events;
      input = {
        ...config,
        observedAtLedger, proposed, events, debits,
        source: {
          kind: source.kind ?? 'injected_rpc',
          authenticated: source.authenticated === true,
          complete: (Array.isArray(eventsResult) ? source.complete : eventsResult?.complete)
            === true,
          coverage: Array.isArray(eventsResult)
            ? (config.coverage ?? source.coverage)
            : (eventsResult?.coverage ?? config.coverage ?? source.coverage),
          fetchedAtLedger: Array.isArray(eventsResult)
            ? observedAtLedger : (eventsResult?.fetchedAtLedger ?? observedAtLedger),
          endpoint: source.endpoint ?? null,
        },
      };
    }
    decision = evaluateWatcherInput({
      ...config, ...input,
      guardianPolicy: guardianPolicy ?? input.guardianPolicy ?? config.guardianPolicy,
    });
  } catch {
    decision = sourceFailureDecision('source_unavailable');
  }
  const attestation = privateKeyPem ? signAttestation(decision, privateKeyPem) : null;
  let quorumResult = null;
  if (quorum) {
    const all = [...(attestations ?? [])];
    if (attestation && !all.some(a => a?.watcherId === attestation.watcherId
      && a?.signatureHex === attestation.signatureHex)) {
      all.push(attestation);
    }
    quorumResult = evaluateWatcherQuorum(all, { ...quorum, decision });
  }
  return { decision, attestation, quorum: quorumResult };
}

// Root activation gate, 30 December 2026. This closes the unwatched
// solvent false root at the operator and watcher script layer: the
// activation call may only be submitted when a watcher quorum of
// distinct authorised keys has attested NO_VETO for this exact
// proposal, the watcher delay has elapsed, and the proposal has not
// expired. No attestation, a below quorum set, any veto vote, an
// operator key vote, a stale allow, or a missing ledger all refuse.
// Fail closed is the whole design: silence is a refusal, not consent.
//
// Honest layer statement: the deployed Soroban contract enforces the
// watcher delay, guardian veto, expiry and solvency on chain, but it
// does not itself verify watcher attestations. This gate is enforced
// in the operator activation path (scripts and SDK callers must route
// activation through it), so an operator who bypasses their own
// tooling and calls activate_root directly after the delay is still
// bounded only by the guardian veto. That residual is stated in
// docs/SECURITY.md and README honest limits, not hidden.
export function authorizeRootActivation({
  attestations = null,
  quorum = null,
  decision = null,
  expected = null,
  currentLedger = null,
  activatesAtLedger = null,
  expiresAtLedger = null,
} = {}) {
  const reasons = [];
  const now = ledgerOrNull(currentLedger);
  const activatesAt = ledgerOrNull(
    activatesAtLedger ?? decision?.proposed?.activatesAtLedger);
  const expiresAt = ledgerOrNull(expiresAtLedger);
  if (now === null) reasons.push('missing_current_ledger');
  if (activatesAt === null) reasons.push('missing_activation_ledger');
  if (now !== null && activatesAt !== null && now < activatesAt) {
    reasons.push('watcher_delay_not_elapsed');
  }
  if (now !== null && expiresAt !== null && now > expiresAt) {
    reasons.push('proposal_expired');
  }
  if (!Array.isArray(attestations) || attestations.length === 0) {
    reasons.push('no_watcher_attestations');
  }
  if (!quorum || typeof quorum !== 'object') {
    reasons.push('missing_quorum_policy');
  }
  let quorumResult = null;
  if (Array.isArray(attestations) && attestations.length > 0
    && quorum && typeof quorum === 'object') {
    quorumResult = evaluateWatcherQuorum(attestations, {
      ...quorum,
      decision: decision ?? quorum.decision ?? null,
      expected: expected ?? quorum.expected ?? null,
      currentLedger: now ?? quorum.currentLedger ?? null,
    });
    if (quorumResult.decision !== 'NO_VETO') {
      reasons.push('watcher_quorum_not_met');
      for (const r of quorumResult.reasons) reasons.push(r);
    }
  }
  const finalReasons = uniq(reasons);
  const ok = finalReasons.length === 0;
  return {
    ok,
    decision: ok ? 'ACTIVATE' : 'REFUSE_ACTIVATION',
    action: ok ? 'SUBMIT_ACTIVATE_ROOT' : 'DO_NOT_SUBMIT_ACTIVATE_ROOT',
    layer: 'operator_watcher_script_gate',
    contractEnforcesAttestations: false,
    reasons: finalReasons,
    currentLedger: now,
    activatesAtLedger: activatesAt,
    expiresAtLedger: expiresAt,
    quorum: quorumResult,
  };
}

// Withdrawal timelock with guardian cancel window, same layer and
// same honesty rule. A withdrawal above the instant cap may only be
// submitted after its announced release ledger, and any guardian
// cancel recorded inside the window refuses it permanently for that
// announcement. At or below the instant cap it may proceed at once,
// still subject to the contract allowlist and caps on chain.
export function authorizeWithdrawal({
  amountStroops = null,
  instantCapStroops = null,
  announcedAtLedger = null,
  timelockLedgers = null,
  currentLedger = null,
  guardianCancelled = false,
  destinationAllowlisted = false,
} = {}) {
  const reasons = [];
  const amount = stroopsOrNull(amountStroops);
  const cap = stroopsOrNull(instantCapStroops);
  const now = ledgerOrNull(currentLedger);
  const announcedAt = ledgerOrNull(announcedAtLedger);
  const timelock = nonNegIntOrNull(timelockLedgers);
  if (amount === null || amount === '0') reasons.push('invalid_amount');
  if (cap === null) reasons.push('missing_instant_cap');
  if (now === null) reasons.push('missing_current_ledger');
  if (destinationAllowlisted !== true) reasons.push('destination_not_allowlisted');
  if (guardianCancelled === true) reasons.push('guardian_cancelled_in_window');
  let releaseAtLedger = null;
  const aboveInstantCap = amount !== null && cap !== null
    && BigInt(amount) > BigInt(cap);
  if (aboveInstantCap) {
    if (announcedAt === null) reasons.push('withdrawal_not_announced');
    if (timelock === null || timelock === 0) reasons.push('missing_timelock');
    if (announcedAt !== null && timelock !== null && timelock > 0) {
      releaseAtLedger = announcedAt + timelock;
      if (now !== null && now < releaseAtLedger) {
        reasons.push('timelock_not_elapsed');
      }
    }
  }
  const finalReasons = uniq(reasons);
  const ok = finalReasons.length === 0;
  return {
    ok,
    decision: ok ? 'WITHDRAW' : 'REFUSE_WITHDRAWAL',
    action: ok ? 'SUBMIT_WITHDRAWAL' : 'DO_NOT_SUBMIT_WITHDRAWAL',
    layer: 'operator_watcher_script_gate',
    aboveInstantCap,
    releaseAtLedger,
    reasons: finalReasons,
  };
}
