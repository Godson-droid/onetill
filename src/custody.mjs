// Managed custody policy engine, as code.
//
// Honest scope: this module is the policy, approval, replay, velocity and
// audit layer that a managed custody deployment would run. It integrates
// no HSM or KMS provider and names no approvers: an operator must supply
// real approver identities and an external signer callback (for example
// one backed by their own HSM or KMS) before anything can sign. Nothing
// here holds, accepts or derives a raw secret key. The default network is
// Stellar testnet; mainnet is refused unless the caller explicitly opts
// in, and opting in here still signs nothing by itself.
import { createHash, timingSafeEqual } from 'node:crypto';

export class CustodyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CustodyError';
    this.code = code;
  }
}

const fail = (code, message) => { throw new CustodyError(code, message); };

// A Stellar secret seed is S followed by 55 base32 characters. Raw secret
// material must never enter this layer, under any field name.
const STELLAR_SECRET = /\bS[A-Z2-7]{55}\b/;
const SECRET_FIELD = /^(secret|secretkey|privatekey|seed|seedphrase|mnemonic|password|signingkey)$/i;

export function assertNoRawSecretMaterial(value, path = 'value') {
  if (typeof value === 'string') {
    if (STELLAR_SECRET.test(value)) {
      fail('RAW_SECRET_REFUSED', `${path} looks like a raw Stellar secret seed; use an external signer`);
    }
    return value;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => assertNoRawSecretMaterial(item, `${path}[${i}]`));
    return value;
  }
  if (value && typeof value === 'object' && !(value instanceof Uint8Array)) {
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_FIELD.test(key.replace(/[^a-z]/gi, ''))) {
        fail('RAW_SECRET_REFUSED', `${path}.${key} is raw secret material; use an external signer`);
      }
      assertNoRawSecretMaterial(item, `${path}.${key}`);
    }
  }
  return value;
}

function canonical(value) {
  if (typeof value === 'bigint') return `bigint:${value.toString()}`;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}
const sha256 = text => createHash('sha256').update(text).digest('hex');

function toStroops(value, field) {
  let amount;
  try {
    if (typeof value === 'bigint') amount = value;
    else if (typeof value === 'number' && Number.isSafeInteger(value)) amount = BigInt(value);
    else if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) amount = BigInt(value.trim());
    else fail('INVALID_AMOUNT', `${field} must be an integer amount of stroops`);
  } catch (err) {
    if (err instanceof CustodyError) throw err;
    fail('INVALID_AMOUNT', `${field} must be an integer amount of stroops`);
  }
  return amount;
}

function toTime(value, field) {
  const ms = value instanceof Date ? value.getTime()
    : typeof value === 'number' ? value
    : typeof value === 'string' ? Date.parse(value)
    : NaN;
  if (!Number.isFinite(ms)) fail('INVALID_TIME', `${field} must be a time`);
  return ms;
}
const iso = ms => new Date(ms).toISOString();
const nonEmpty = (value, field) => {
  if (typeof value !== 'string' || !value.trim()) fail('INVALID_FIELD', `${field} must be a non empty string`);
  return value.trim();
};

/**
 * Validate and freeze a custody policy.
 *
 * config: {
 *   threshold,                       // distinct approvers required, >= 2 by default rules below
 *   approvers: [{ id, role }],       // role 'operator' or 'guardian', ids distinct
 *   maxAmountStroops,                // per request cap
 *   allowedDestinations: [string],   // exact allowlist, no wildcards
 *   allowedAssets?: [string],        // default ['native']
 *   velocity: { windowMs, maxCount, maxAmountStroops },
 *   maxRequestTtlMs,                 // longest a request may stay open
 *   requireGuardianApproval?: true,  // at least one guardian among approvers
 *   requireOperatorApproval?: true,  // at least one operator other than the initiator
 *   network?: 'testnet',             // 'mainnet' only with allowMainnet: true
 *   allowMainnet?: false,
 * }
 * Operator and guardian separation is structural: the roster must contain
 * at least one of each, no id may hold both roles, and the initiator of a
 * request can never count toward its threshold.
 */
export function createCustodyPolicy(config = {}) {
  assertNoRawSecretMaterial(config, 'policy');
  const network = config.network ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') {
    fail('INVALID_NETWORK', `network must be testnet or mainnet, got ${String(network)}`);
  }
  if (network === 'mainnet' && config.allowMainnet !== true) {
    fail('MAINNET_NOT_ENABLED', 'mainnet custody is not enabled; pass allowMainnet: true only for a real mainnet deployment');
  }
  if (!Array.isArray(config.approvers) || config.approvers.length === 0) {
    fail('INVALID_ROSTER', 'approvers must be a non empty array of { id, role }');
  }
  const approvers = config.approvers.map((a, i) => ({
    id: nonEmpty(a?.id, `approvers[${i}].id`),
    role: a?.role,
  }));
  for (const a of approvers) {
    if (a.role !== 'operator' && a.role !== 'guardian') {
      fail('INVALID_ROLE', `approver ${a.id} role must be operator or guardian`);
    }
  }
  const ids = approvers.map(a => a.id);
  if (new Set(ids).size !== ids.length) {
    fail('DUPLICATE_APPROVER', 'approver ids must be distinct; one person cannot hold two seats');
  }
  if (!approvers.some(a => a.role === 'operator') || !approvers.some(a => a.role === 'guardian')) {
    fail('ROLE_SEPARATION', 'roster needs at least one operator and at least one guardian');
  }
  const requireGuardianApproval = config.requireGuardianApproval ?? true;
  const requireOperatorApproval = config.requireOperatorApproval ?? true;
  const threshold = config.threshold;
  if (!Number.isSafeInteger(threshold) || threshold < 1) {
    fail('INVALID_THRESHOLD', 'threshold must be a positive integer');
  }
  if (threshold > approvers.length) {
    fail('INVALID_THRESHOLD', 'threshold exceeds the approver roster');
  }
  if ((requireGuardianApproval || requireOperatorApproval) && threshold < 2) {
    fail('INVALID_THRESHOLD', 'separated operator and guardian approval needs a threshold of at least 2');
  }
  const maxAmountStroops = toStroops(config.maxAmountStroops, 'maxAmountStroops');
  if (maxAmountStroops <= 0n) fail('INVALID_AMOUNT', 'maxAmountStroops must be positive');
  if (!Array.isArray(config.allowedDestinations) || config.allowedDestinations.length === 0) {
    fail('INVALID_DESTINATIONS', 'allowedDestinations must be a non empty exact allowlist');
  }
  const allowedDestinations = [...new Set(config.allowedDestinations.map(
    (d, i) => nonEmpty(d, `allowedDestinations[${i}]`)))];
  if (allowedDestinations.some(d => d.includes('*'))) {
    fail('INVALID_DESTINATIONS', 'wildcard destinations are not allowed');
  }
  const allowedAssets = [...new Set((config.allowedAssets ?? ['native']).map(
    (a, i) => nonEmpty(a, `allowedAssets[${i}]`)))];
  if (allowedAssets.length === 0) fail('INVALID_ASSETS', 'allowedAssets must not be empty');
  const velocity = config.velocity ?? {};
  if (!Number.isFinite(velocity.windowMs) || velocity.windowMs <= 0) {
    fail('INVALID_VELOCITY', 'velocity.windowMs must be positive');
  }
  if (!Number.isSafeInteger(velocity.maxCount) || velocity.maxCount < 1) {
    fail('INVALID_VELOCITY', 'velocity.maxCount must be a positive integer');
  }
  const velocityMaxAmount = toStroops(velocity.maxAmountStroops, 'velocity.maxAmountStroops');
  if (velocityMaxAmount <= 0n) fail('INVALID_VELOCITY', 'velocity.maxAmountStroops must be positive');
  const maxRequestTtlMs = config.maxRequestTtlMs;
  if (!Number.isFinite(maxRequestTtlMs) || maxRequestTtlMs <= 0) {
    fail('INVALID_TTL', 'maxRequestTtlMs must be positive');
  }
  return Object.freeze({
    network,
    threshold,
    approvers: Object.freeze(approvers.map(a => Object.freeze(a))),
    maxAmountStroops,
    allowedDestinations: Object.freeze(allowedDestinations),
    allowedAssets: Object.freeze(allowedAssets),
    velocity: Object.freeze({
      windowMs: velocity.windowMs,
      maxCount: velocity.maxCount,
      maxAmountStroops: velocityMaxAmount,
    }),
    maxRequestTtlMs,
    requireGuardianApproval,
    requireOperatorApproval,
  });
}

const approverById = (policy, id) => policy.approvers.find(a => a.id === id);

/**
 * Create a pending signing request. Only a roster operator may initiate,
 * the destination and asset must be allowlisted, the amount must be within
 * the per request cap, and expiry must fall inside the policy TTL. The
 * nonce is caller supplied and must be unique per policy; replay is
 * enforced at evaluation and execution time.
 */
export function createSigningRequest(policy, input = {}, now = Date.now()) {
  assertNoRawSecretMaterial(input, 'request');
  const nowMs = toTime(now, 'now');
  const initiatorId = nonEmpty(input.initiatorId, 'initiatorId');
  const initiator = approverById(policy, initiatorId);
  if (!initiator) fail('UNKNOWN_INITIATOR', `initiator ${initiatorId} is not on the roster`);
  if (initiator.role !== 'operator') {
    fail('INITIATOR_NOT_OPERATOR', 'only an operator may initiate a signing request; guardians approve');
  }
  const destination = nonEmpty(input.destination, 'destination');
  if (!policy.allowedDestinations.includes(destination)) {
    fail('DESTINATION_NOT_ALLOWED', `destination ${destination} is not on the allowlist`);
  }
  const asset = nonEmpty(input.asset ?? 'native', 'asset');
  if (!policy.allowedAssets.includes(asset)) {
    fail('ASSET_NOT_ALLOWED', `asset ${asset} is not on the allowlist`);
  }
  const amountStroops = toStroops(input.amountStroops, 'amountStroops');
  if (amountStroops <= 0n) fail('INVALID_AMOUNT', 'amountStroops must be positive');
  if (amountStroops > policy.maxAmountStroops) {
    fail('AMOUNT_OVER_LIMIT', `amount ${amountStroops} exceeds per request cap ${policy.maxAmountStroops}`);
  }
  const nonce = nonEmpty(input.nonce, 'nonce');
  if (nonce.length < 8) fail('INVALID_NONCE', 'nonce must be at least 8 characters');
  const expiresAtMs = toTime(input.expiresAt, 'expiresAt');
  if (expiresAtMs <= nowMs) fail('REQUEST_EXPIRED', 'expiresAt must be in the future');
  if (expiresAtMs - nowMs > policy.maxRequestTtlMs) {
    fail('TTL_OVER_LIMIT', 'expiresAt is further out than the policy maxRequestTtlMs');
  }
  const purpose = nonEmpty(input.purpose, 'purpose');
  const core = {
    network: policy.network,
    initiatorId,
    destination,
    asset,
    amountStroops: amountStroops.toString(),
    nonce,
    purpose,
    createdAt: iso(nowMs),
    expiresAt: iso(expiresAtMs),
  };
  return Object.freeze({
    ...core,
    amountStroops,
    id: `csr_${sha256(`onetill-custody-request-v1:${canonical(core)}`)}`,
    status: 'PENDING',
    approvals: Object.freeze([]),
  });
}

/** Digest an external signer is asked to sign. Binds every policy field. */
export function signingDigest(request) {
  const core = {
    id: request.id,
    network: request.network,
    initiatorId: request.initiatorId,
    destination: request.destination,
    asset: request.asset,
    amountStroops: String(request.amountStroops),
    nonce: request.nonce,
    purpose: request.purpose,
    createdAt: request.createdAt,
    expiresAt: request.expiresAt,
  };
  return sha256(`onetill-custody-signing-v1:${canonical(core)}`);
}

/**
 * Record one approval or rejection, returning a new request. The initiator
 * cannot approve their own request, an approver cannot vote twice, votes
 * after expiry do not count, and a guardian rejection vetoes the request.
 */
export function recordApproval(policy, request, approval = {}, now = Date.now()) {
  assertNoRawSecretMaterial(approval, 'approval');
  const nowMs = toTime(now, 'now');
  if (request.status !== 'PENDING') fail('REQUEST_NOT_PENDING', `request is ${request.status}`);
  if (nowMs > Date.parse(request.expiresAt)) fail('REQUEST_EXPIRED', 'request has expired');
  const approverId = nonEmpty(approval.approverId, 'approverId');
  const approver = approverById(policy, approverId);
  if (!approver) fail('UNKNOWN_APPROVER', `approver ${approverId} is not on the roster`);
  if (approverId === request.initiatorId) {
    fail('INITIATOR_CANNOT_APPROVE', 'the initiator cannot approve their own request');
  }
  if (request.approvals.some(a => a.approverId === approverId)) {
    fail('DUPLICATE_APPROVAL', `${approverId} has already voted on this request`);
  }
  const decision = approval.decision ?? 'approve';
  if (decision !== 'approve' && decision !== 'reject') {
    fail('INVALID_DECISION', 'decision must be approve or reject');
  }
  const vote = Object.freeze({
    approverId, role: approver.role, decision, at: iso(nowMs),
  });
  const approvals = Object.freeze([...request.approvals, vote]);
  const vetoed = decision === 'reject' && approver.role === 'guardian';
  return Object.freeze({
    ...request,
    approvals,
    status: vetoed ? 'REJECTED' : request.status,
  });
}

/**
 * Pure policy evaluation. history is the list of already executed requests
 * (or { nonce, amountStroops, executedAt } records) used for nonce replay
 * and velocity checks. Returns APPROVED only when every rule passes;
 * PENDING when more distinct approvals could still satisfy the threshold;
 * DENIED when a hard rule fails. Reasons are stable machine codes.
 */
export function evaluateSigningRequest(policy, request, {
  now = Date.now(), history = [],
} = {}) {
  const nowMs = toTime(now, 'now');
  const reasons = [];
  const amount = toStroops(request.amountStroops, 'amountStroops');
  if (request.network !== policy.network) reasons.push('NETWORK_MISMATCH');
  if (request.status === 'REJECTED') reasons.push('GUARDIAN_VETO');
  if (request.status === 'EXECUTED') reasons.push('ALREADY_EXECUTED');
  if (nowMs > Date.parse(request.expiresAt)) reasons.push('EXPIRED');
  if (amount <= 0n) reasons.push('INVALID_AMOUNT');
  if (amount > policy.maxAmountStroops) reasons.push('AMOUNT_OVER_LIMIT');
  if (!policy.allowedDestinations.includes(request.destination)) reasons.push('DESTINATION_NOT_ALLOWED');
  if (!policy.allowedAssets.includes(request.asset)) reasons.push('ASSET_NOT_ALLOWED');

  const executed = history.map(h => ({
    nonce: h.nonce,
    amountStroops: toStroops(h.amountStroops ?? 0n, 'history.amountStroops'),
    executedAtMs: toTime(h.executedAt ?? h.at ?? 0, 'history.executedAt'),
  }));
  if (executed.some(h => h.nonce === request.nonce)) reasons.push('NONCE_REPLAY');
  const windowStart = nowMs - policy.velocity.windowMs;
  const inWindow = executed.filter(h => h.executedAtMs > windowStart && h.executedAtMs <= nowMs);
  if (inWindow.length + 1 > policy.velocity.maxCount) reasons.push('VELOCITY_COUNT_EXCEEDED');
  const windowAmount = inWindow.reduce((sum, h) => sum + h.amountStroops, 0n);
  if (windowAmount + amount > policy.velocity.maxAmountStroops) {
    reasons.push('VELOCITY_AMOUNT_EXCEEDED');
  }

  const seen = new Set();
  const counted = [];
  for (const vote of request.approvals ?? []) {
    const approver = approverById(policy, vote.approverId);
    if (!approver) { reasons.push('UNKNOWN_APPROVER'); continue; }
    if (vote.approverId === request.initiatorId) { reasons.push('INITIATOR_CANNOT_APPROVE'); continue; }
    if (seen.has(vote.approverId)) { reasons.push('DUPLICATE_APPROVAL'); continue; }
    seen.add(vote.approverId);
    const atMs = Date.parse(vote.at);
    if (!Number.isFinite(atMs) || atMs < Date.parse(request.createdAt)) {
      reasons.push('APPROVAL_BEFORE_REQUEST'); continue;
    }
    if (atMs > Date.parse(request.expiresAt)) { reasons.push('APPROVAL_AFTER_EXPIRY'); continue; }
    if (vote.decision === 'reject') {
      if (approver.role === 'guardian') reasons.push('GUARDIAN_VETO');
      continue;
    }
    if (vote.decision !== 'approve') { reasons.push('INVALID_DECISION'); continue; }
    counted.push({ approverId: vote.approverId, role: approver.role });
  }
  const guardianCount = counted.filter(a => a.role === 'guardian').length;
  const operatorCount = counted.filter(a => a.role === 'operator').length;
  const thresholdMet = counted.length >= policy.threshold
    && (!policy.requireGuardianApproval || guardianCount >= 1)
    && (!policy.requireOperatorApproval || operatorCount >= 1);
  if (!thresholdMet) reasons.push('THRESHOLD_NOT_MET');

  const hard = reasons.filter(r => r !== 'THRESHOLD_NOT_MET');
  const decision = hard.length > 0 ? 'DENIED' : thresholdMet ? 'APPROVED' : 'PENDING';
  return Object.freeze({
    decision,
    reasons: Object.freeze([...new Set(reasons)]),
    distinctApprovers: counted.length,
    guardianApprovals: guardianCount,
    operatorApprovals: operatorCount,
    threshold: policy.threshold,
    velocity: Object.freeze({
      windowCount: inWindow.length,
      windowAmountStroops: windowAmount.toString(),
    }),
  });
}

/**
 * Adapter for an external HSM or KMS signer. The caller supplies the sign
 * callback and the key identifier their provider assigned; this code
 * fabricates neither. Any raw secret field or Stellar secret seed in the
 * config or payload is refused, and the callback only ever receives the
 * digest and public request fields.
 */
export function createExternalSignerAdapter(config = {}) {
  assertNoRawSecretMaterial(config, 'signer');
  if (typeof config.sign !== 'function') {
    fail('SIGNER_CALLBACK_REQUIRED', 'an external signer callback is required; raw keys are not accepted');
  }
  const keyId = nonEmpty(config.keyId, 'keyId');
  const providerLabel = config.providerLabel === undefined
    ? 'external signer (provider supplied by operator)'
    : nonEmpty(config.providerLabel, 'providerLabel');
  return Object.freeze({
    keyId,
    providerLabel,
    async sign(request) {
      assertNoRawSecretMaterial(request, 'request');
      const payload = Object.freeze({
        keyId,
        digest: signingDigest(request),
        requestId: request.id,
        network: request.network,
        destination: request.destination,
        asset: request.asset,
        amountStroops: String(request.amountStroops),
        nonce: request.nonce,
        expiresAt: request.expiresAt,
      });
      const result = await config.sign(payload);
      const signature = result?.signature ?? result;
      let normalized;
      if (signature instanceof Uint8Array && signature.length > 0) {
        normalized = Buffer.from(signature).toString('base64');
      } else if (typeof signature === 'string' && signature.trim()) {
        normalized = signature.trim();
      } else {
        fail('SIGNER_BAD_RESULT', 'external signer must return a non empty signature');
      }
      if (result && typeof result === 'object' && result.keyId !== undefined
        && result.keyId !== keyId) {
        fail('SIGNER_KEY_MISMATCH', 'external signer answered for a different keyId');
      }
      assertNoRawSecretMaterial(normalized, 'signature');
      return Object.freeze({ signature: normalized, keyId, digest: payload.digest });
    },
  });
}

// Audit hash chain: each entry commits to the previous entry hash, so
// editing, deleting or reordering history breaks verification in place.
const GENESIS = '0'.repeat(64);
export function auditEntryHash(entry) {
  const { hash, ...unsigned } = entry;
  return sha256(`onetill-custody-audit-v1:${entry.prevHash}:${canonical(unsigned)}`);
}

export function appendAuditEvent(entries, event = {}) {
  if (!Array.isArray(entries)) fail('INVALID_AUDIT_LOG', 'entries must be an array');
  assertNoRawSecretMaterial(event, 'auditEvent');
  const prev = entries[entries.length - 1];
  const entry = {
    seq: entries.length,
    prevHash: prev ? prev.hash : GENESIS,
    type: nonEmpty(event.type, 'type'),
    requestId: event.requestId ?? null,
    actorId: event.actorId ?? null,
    decision: event.decision ?? null,
    reasons: event.reasons ? [...event.reasons] : [],
    amountStroops: event.amountStroops === undefined || event.amountStroops === null
      ? null : String(event.amountStroops),
    destination: event.destination ?? null,
    nonce: event.nonce ?? null,
    at: event.at ? iso(toTime(event.at, 'at')) : new Date().toISOString(),
  };
  entry.hash = auditEntryHash(entry);
  return [...entries, Object.freeze(entry)];
}

export function verifyAuditChain(entries, expectedHeadHash) {
  if (!Array.isArray(entries)) return { ok: false, brokenAt: 0, reason: 'not_an_array' };
  let prevHash = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || e.seq !== i) return { ok: false, brokenAt: i, reason: 'sequence_gap' };
    if (e.prevHash !== prevHash) return { ok: false, brokenAt: i, reason: 'prev_hash_mismatch' };
    if (typeof e.hash !== 'string' || e.hash.length !== prevHash.length
      || !timingSafeEqual(Buffer.from(e.hash), Buffer.from(auditEntryHash(e)))) {
      return { ok: false, brokenAt: i, reason: 'hash_mismatch' };
    }
    prevHash = e.hash;
  }
  if (expectedHeadHash !== undefined && expectedHeadHash !== prevHash) {
    return { ok: false, brokenAt: entries.length, reason: 'head_hash_mismatch', headHash: prevHash };
  }
  return { ok: true, entries: entries.length, headHash: prevHash };
}

/**
 * Stateful engine tying the pieces together: submit, approve, execute.
 * Execution re-evaluates policy against executed history (nonce replay and
 * velocity), calls the external signer only on APPROVED, consumes the
 * nonce only after the signer answers, and appends every step to the
 * audit chain. A signer failure leaves the request approved and the nonce
 * unconsumed so the operator can retry or let it expire; the failure is
 * audited either way.
 */
export class CustodyEngine {
  constructor(policy, { signer } = {}) {
    if (!policy || !Array.isArray(policy.approvers)) fail('INVALID_POLICY', 'a custody policy is required');
    if (!signer || typeof signer.sign !== 'function') {
      fail('SIGNER_CALLBACK_REQUIRED', 'CustodyEngine needs an external signer adapter');
    }
    this.policy = policy;
    this.signer = signer;
    this.requests = new Map();
    this.executed = [];
    this.audit = [];
  }

  #log(event) { this.audit = appendAuditEvent(this.audit, event); }

  submit(input, now = Date.now()) {
    const request = createSigningRequest(this.policy, input, now);
    if (this.requests.has(request.id)) fail('DUPLICATE_REQUEST', 'identical request already submitted');
    if ([...this.requests.values()].some(r => r.nonce === request.nonce)
      || this.executed.some(h => h.nonce === request.nonce)) {
      fail('NONCE_REPLAY', `nonce ${request.nonce} has already been used`);
    }
    this.requests.set(request.id, request);
    this.#log({
      type: 'REQUEST_SUBMITTED', requestId: request.id, actorId: request.initiatorId,
      amountStroops: request.amountStroops, destination: request.destination,
      nonce: request.nonce, at: now,
    });
    return request;
  }

  approve(requestId, approval, now = Date.now()) {
    const request = this.requests.get(requestId);
    if (!request) fail('UNKNOWN_REQUEST', `no request ${requestId}`);
    const updated = recordApproval(this.policy, request, approval, now);
    this.requests.set(requestId, updated);
    this.#log({
      type: approval.decision === 'reject' ? 'REQUEST_REJECTED' : 'APPROVAL_RECORDED',
      requestId, actorId: approval.approverId, at: now,
      decision: updated.status === 'REJECTED' ? 'DENIED' : null,
    });
    return updated;
  }

  evaluate(requestId, now = Date.now()) {
    const request = this.requests.get(requestId);
    if (!request) fail('UNKNOWN_REQUEST', `no request ${requestId}`);
    return evaluateSigningRequest(this.policy, request, { now, history: this.executed });
  }

  async execute(requestId, now = Date.now()) {
    const request = this.requests.get(requestId);
    if (!request) fail('UNKNOWN_REQUEST', `no request ${requestId}`);
    const verdict = this.evaluate(requestId, now);
    if (verdict.decision !== 'APPROVED') {
      this.#log({
        type: 'EXECUTION_DENIED', requestId, decision: verdict.decision,
        reasons: verdict.reasons, nonce: request.nonce, at: now,
      });
      fail('POLICY_DENIED', `signing denied: ${verdict.reasons.join(', ')}`);
    }
    let signed;
    try {
      signed = await this.signer.sign(request);
    } catch (err) {
      this.#log({
        type: 'SIGN_FAILED', requestId, decision: 'DENIED',
        reasons: [err?.code ?? 'SIGNER_ERROR'], nonce: request.nonce, at: now,
      });
      throw err;
    }
    const executedAt = iso(toTime(now, 'now'));
    const done = Object.freeze({ ...request, status: 'EXECUTED', executedAt });
    this.requests.set(requestId, done);
    this.executed.push(Object.freeze({
      requestId, nonce: request.nonce,
      amountStroops: request.amountStroops, executedAt,
    }));
    this.#log({
      type: 'REQUEST_EXECUTED', requestId, decision: 'APPROVED',
      amountStroops: request.amountStroops, destination: request.destination,
      nonce: request.nonce, at: now,
    });
    return Object.freeze({ request: done, signature: signed.signature, keyId: signed.keyId, digest: signed.digest });
  }

  verifyAudit(expectedHeadHash) {
    return verifyAuditChain(this.audit, expectedHeadHash);
  }
}
