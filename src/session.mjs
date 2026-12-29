// Revocable operator session keys.
//
// Honest scope: a session grant delegates a narrow slice of operator
// authority to one session key for a short time. This module is the
// grant, scope, cap, replay, revocation and audit layer. It holds no
// private key and signs nothing: the session private key stays wherever
// the operator put it (a till device, an enclave, an HSM), and only its
// Ed25519 public key is registered here. A value moving permission
// cannot be granted to an unbound session at all: without a public key
// there is nothing to verify a signature against, so issuance refuses.
// Read only sessions may be identifier only, which makes them bearer
// credentials; keep them short lived and narrow.
//
// A session can never approve its own payout, issue or revoke sessions,
// change policy or export keys. Those permissions are not merely absent
// from the allowlist, they are named and refused, so a scope escalation
// attempt fails loudly instead of silently doing nothing. Payout and
// refund sessions can only request; custody approval stays with the
// operator and guardian roster in custody.mjs.
//
// Every authorized action consumes a strictly increasing sequence number
// and a unique nonce, atomically with the cap and velocity accounting,
// so a captured action cannot be replayed and a lost action cannot be
// silently skipped. Revocation is immediate, permanent, survives a
// snapshot restore, and revokeAll also bumps the operator epoch so any
// grant minted before the bump is dead even if it is presented again.
import {
  createHash, createPublicKey, randomBytes, timingSafeEqual, verify,
} from 'node:crypto';
import {
  appendAuditEvent, assertNoRawSecretMaterial, verifyAuditChain,
} from './custody.mjs';

export class SessionError extends Error {
  constructor(code, message, reasons) {
    super(message);
    this.name = 'SessionError';
    this.code = code;
    if (reasons) this.reasons = Object.freeze([...reasons]);
  }
}

const fail = (code, message, reasons) => { throw new SessionError(code, message, reasons); };

export const SESSION_PERMISSIONS = Object.freeze([
  'address:issue',
  'invoice:create',
  'payment:inspect',
  'subledger:read',
  'proof:read',
  'payout:request',
  'refund:request',
]);

// Permissions that can move value. They need a bound key, exact
// destination and asset allowlists, and every cap set at issuance.
export const VALUE_MOVING_PERMISSIONS = Object.freeze([
  'payout:request',
  'refund:request',
]);

// Authority a session key must never hold, named so attempts are refused
// with a specific error rather than a generic unknown permission.
export const FORBIDDEN_SESSION_PERMISSIONS = Object.freeze([
  'payout:approve',
  'refund:approve',
  'custody:approve',
  'session:issue',
  'session:revoke',
  'session:extend',
  'policy:change',
  'key:export',
  '*',
  'admin',
]);

export const DEFAULT_SESSION_TTL_MS = 60 * 60 * 1000;
export const DEFAULT_MAX_SESSION_TTL_MS = 24 * 60 * 60 * 1000;
export const ABSOLUTE_MAX_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const sha256 = text => createHash('sha256').update(text).digest('hex');

function canonical(value) {
  if (typeof value === 'bigint') return `bigint:${value.toString()}`;
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function toStroops(value, field) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  fail('INVALID_AMOUNT', `${field} must be an integer amount of stroops`);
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
  if (typeof value !== 'string' || !value.trim()) {
    fail('INVALID_FIELD', `${field} must be a non empty string`);
  }
  return value.trim();
};

function assertNoPrivateKeyMaterial(value, path = 'value') {
  assertNoRawSecretMaterial(value, path);
  const seen = JSON.stringify(value, (k, v) => (typeof v === 'bigint' ? v.toString() : v)) ?? '';
  if (/PRIVATE KEY/.test(seen)) {
    fail('RAW_SECRET_REFUSED', `${path} contains private key material; register only the public key`);
  }
}

function parsePublicKey(pem) {
  if (pem === undefined || pem === null) return null;
  if (typeof pem !== 'string' || !pem.trim()) {
    fail('INVALID_PUBLIC_KEY', 'publicKeyPem must be an Ed25519 public key in PEM form');
  }
  let key;
  try {
    key = createPublicKey(pem);
  } catch {
    fail('INVALID_PUBLIC_KEY', 'publicKeyPem could not be parsed as a public key');
  }
  if (key.asymmetricKeyType !== 'ed25519') {
    fail('INVALID_PUBLIC_KEY', `session keys must be Ed25519, got ${key.asymmetricKeyType}`);
  }
  const der = key.export({ type: 'spki', format: 'der' });
  return {
    pem: key.export({ type: 'spki', format: 'pem' }).toString(),
    fingerprint: `ed25519:${createHash('sha256').update(der).digest('hex')}`,
  };
}

function stringList(value, field, { required = false } = {}) {
  if (value === undefined || value === null) {
    if (required) fail('INVALID_FIELD', `${field} must be a non empty exact allowlist`);
    return [];
  }
  if (!Array.isArray(value)) fail('INVALID_FIELD', `${field} must be an array`);
  const list = [...new Set(value.map((v, i) => nonEmpty(v, `${field}[${i}]`)))];
  if (required && list.length === 0) {
    fail('INVALID_FIELD', `${field} must be a non empty exact allowlist`);
  }
  if (list.some(v => v.includes('*'))) {
    fail('WILDCARD_NOT_ALLOWED', `${field} must be exact; wildcards are not allowed`);
  }
  return list;
}

function positiveCap(value, field, required) {
  if (value === undefined || value === null) {
    if (required) fail('CAP_REQUIRED', `${field} is required for a value moving session`);
    return null;
  }
  const cap = toStroops(value, field);
  if (cap <= 0n) fail('INVALID_AMOUNT', `${field} must be positive`);
  return cap;
}

/**
 * Validate and freeze one session grant.
 *
 * config: {
 *   operatorId,                       // authority delegating the session
 *   sessionKeyId?,                    // defaults to the key fingerprint
 *   publicKeyPem?,                    // Ed25519 SPKI PEM; required to move value
 *   permissions: [string],            // exact scopes, no wildcards, no admin
 *   allowedDestinations?,             // exact allowlist; required to move value
 *   allowedAssets?,                   // default ['native'] when moving value
 *   maxAmountPerActionStroops?,       // required to move value
 *   maxTotalAmountStroops?,           // lifetime cap; required to move value
 *   velocity?: { windowMs, maxCount, maxAmountStroops },
 *   maxUses?,                         // total authorized actions, any scope
 *   ttlMs? | expiresAt?,              // default 1 hour, capped by maxTtlMs
 *   notBefore?,                       // default now
 *   network?: 'testnet',              // 'mainnet' only with allowMainnet: true
 *   allowMainnet?: false,
 *   epoch?: 0,                        // operator revocation epoch at issuance
 *   maxTtlMs?,                        // issuance ceiling, default 24 hours
 * }
 */
export function createSessionGrant(config = {}, now = Date.now()) {
  assertNoPrivateKeyMaterial(config, 'session');
  const nowMs = toTime(now, 'now');
  const operatorId = nonEmpty(config.operatorId, 'operatorId');

  const network = config.network ?? 'testnet';
  if (network !== 'testnet' && network !== 'mainnet') {
    fail('INVALID_NETWORK', `network must be testnet or mainnet, got ${String(network)}`);
  }
  if (network === 'mainnet' && config.allowMainnet !== true) {
    fail('MAINNET_NOT_ENABLED', 'mainnet sessions are not enabled; pass allowMainnet: true only for a real mainnet deployment');
  }

  if (!Array.isArray(config.permissions) || config.permissions.length === 0) {
    fail('INVALID_PERMISSIONS', 'permissions must be a non empty array of exact scopes');
  }
  const permissions = [...new Set(config.permissions.map(
    (p, i) => nonEmpty(p, `permissions[${i}]`)))];
  for (const permission of permissions) {
    if (FORBIDDEN_SESSION_PERMISSIONS.includes(permission) || permission.includes('*')) {
      fail('PERMISSION_FORBIDDEN', `a session key can never hold ${permission}`);
    }
    if (!SESSION_PERMISSIONS.includes(permission)) {
      fail('UNKNOWN_PERMISSION', `unknown session permission ${permission}`);
    }
  }
  const movesValue = permissions.some(p => VALUE_MOVING_PERMISSIONS.includes(p));

  const key = parsePublicKey(config.publicKeyPem);
  if (movesValue && !key) {
    fail('SESSION_KEY_REQUIRED',
      'a value moving session must be bound to an Ed25519 public key; unbound value sessions are refused');
  }
  const sessionKeyId = config.sessionKeyId === undefined || config.sessionKeyId === null
    ? (key ? key.fingerprint : fail('INVALID_FIELD', 'sessionKeyId is required without a public key'))
    : nonEmpty(config.sessionKeyId, 'sessionKeyId');

  const allowedDestinations = stringList(
    config.allowedDestinations, 'allowedDestinations', { required: movesValue });
  const allowedAssets = config.allowedAssets === undefined && movesValue
    ? ['native']
    : stringList(config.allowedAssets, 'allowedAssets', { required: movesValue });

  const maxAmountPerActionStroops = positiveCap(
    config.maxAmountPerActionStroops, 'maxAmountPerActionStroops', movesValue);
  const maxTotalAmountStroops = positiveCap(
    config.maxTotalAmountStroops, 'maxTotalAmountStroops', movesValue);

  let velocity = null;
  if (config.velocity === undefined || config.velocity === null) {
    if (movesValue) fail('CAP_REQUIRED', 'velocity is required for a value moving session');
  } else {
    const v = config.velocity;
    if (!Number.isFinite(v.windowMs) || v.windowMs <= 0) {
      fail('INVALID_VELOCITY', 'velocity.windowMs must be positive');
    }
    if (!Number.isSafeInteger(v.maxCount) || v.maxCount < 1) {
      fail('INVALID_VELOCITY', 'velocity.maxCount must be a positive integer');
    }
    const maxAmountStroops = positiveCap(v.maxAmountStroops, 'velocity.maxAmountStroops', true);
    velocity = Object.freeze({ windowMs: v.windowMs, maxCount: v.maxCount, maxAmountStroops });
  }

  let maxUses = null;
  if (config.maxUses !== undefined && config.maxUses !== null) {
    if (!Number.isSafeInteger(config.maxUses) || config.maxUses < 1) {
      fail('INVALID_MAX_USES', 'maxUses must be a positive integer');
    }
    maxUses = config.maxUses;
  }

  const maxTtlMs = config.maxTtlMs ?? DEFAULT_MAX_SESSION_TTL_MS;
  if (!Number.isFinite(maxTtlMs) || maxTtlMs <= 0 || maxTtlMs > ABSOLUTE_MAX_SESSION_TTL_MS) {
    fail('INVALID_TTL', `maxTtlMs must be positive and at most ${ABSOLUTE_MAX_SESSION_TTL_MS}`);
  }
  const expiresAtMs = config.expiresAt !== undefined
    ? toTime(config.expiresAt, 'expiresAt')
    : nowMs + (config.ttlMs ?? DEFAULT_SESSION_TTL_MS);
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= nowMs) {
    fail('SESSION_EXPIRED', 'expiresAt must be in the future');
  }
  if (expiresAtMs - nowMs > maxTtlMs) {
    fail('TTL_OVER_LIMIT', `session lifetime exceeds the ${maxTtlMs}ms ceiling; rotate instead of issuing long lived keys`);
  }
  const notBeforeMs = config.notBefore === undefined ? nowMs : toTime(config.notBefore, 'notBefore');
  if (notBeforeMs >= expiresAtMs) {
    fail('INVALID_TIME', 'notBefore must be before expiresAt');
  }
  const epoch = config.epoch ?? 0;
  if (!Number.isSafeInteger(epoch) || epoch < 0) {
    fail('INVALID_EPOCH', 'epoch must be a non negative integer');
  }

  const core = {
    operatorId,
    sessionKeyId,
    publicKeyFingerprint: key ? key.fingerprint : null,
    permissions,
    network,
    allowedDestinations,
    allowedAssets,
    maxAmountPerActionStroops: maxAmountPerActionStroops?.toString() ?? null,
    maxTotalAmountStroops: maxTotalAmountStroops?.toString() ?? null,
    velocity: velocity ? {
      windowMs: velocity.windowMs,
      maxCount: velocity.maxCount,
      maxAmountStroops: velocity.maxAmountStroops.toString(),
    } : null,
    maxUses,
    epoch,
    issuedAt: iso(nowMs),
    notBefore: iso(notBeforeMs),
    expiresAt: iso(expiresAtMs),
    grantNonce: randomBytes(16).toString('hex'),
  };
  const digest = sha256(`onetill-session-grant-v1:${canonical(core)}`);
  return Object.freeze({
    id: `ses_${digest}`,
    digest,
    operatorId,
    sessionKeyId,
    publicKeyPem: key ? key.pem : null,
    publicKeyFingerprint: core.publicKeyFingerprint,
    permissions: Object.freeze(permissions),
    network,
    allowedDestinations: Object.freeze(allowedDestinations),
    allowedAssets: Object.freeze(allowedAssets),
    maxAmountPerActionStroops,
    maxTotalAmountStroops,
    velocity,
    maxUses,
    epoch,
    issuedAt: core.issuedAt,
    notBefore: core.notBefore,
    expiresAt: core.expiresAt,
    grantNonce: core.grantNonce,
  });
}

/** Recompute a grant digest from its fields. Detects a tampered grant. */
export function sessionGrantDigest(grant) {
  const core = {
    operatorId: grant.operatorId,
    sessionKeyId: grant.sessionKeyId,
    publicKeyFingerprint: grant.publicKeyFingerprint ?? null,
    permissions: [...grant.permissions],
    network: grant.network,
    allowedDestinations: [...grant.allowedDestinations],
    allowedAssets: [...grant.allowedAssets],
    maxAmountPerActionStroops: grant.maxAmountPerActionStroops?.toString() ?? null,
    maxTotalAmountStroops: grant.maxTotalAmountStroops?.toString() ?? null,
    velocity: grant.velocity ? {
      windowMs: grant.velocity.windowMs,
      maxCount: grant.velocity.maxCount,
      maxAmountStroops: grant.velocity.maxAmountStroops.toString(),
    } : null,
    maxUses: grant.maxUses ?? null,
    epoch: grant.epoch,
    issuedAt: grant.issuedAt,
    notBefore: grant.notBefore,
    expiresAt: grant.expiresAt,
    grantNonce: grant.grantNonce,
  };
  return sha256(`onetill-session-grant-v1:${canonical(core)}`);
}

function normalizeAction(grant, action = {}) {
  const permission = typeof action.permission === 'string' ? action.permission.trim() : '';
  const movesValue = VALUE_MOVING_PERMISSIONS.includes(permission);
  let amountStroops = 0n;
  let amountInvalid = false;
  if (action.amountStroops !== undefined && action.amountStroops !== null) {
    try { amountStroops = toStroops(action.amountStroops, 'amountStroops'); }
    catch { amountInvalid = true; }
  } else if (movesValue) {
    amountInvalid = true;
  }
  return {
    permission,
    movesValue,
    destination: typeof action.destination === 'string' && action.destination.trim()
      ? action.destination.trim() : null,
    asset: typeof action.asset === 'string' && action.asset.trim()
      ? action.asset.trim() : (movesValue ? 'native' : null),
    amountStroops,
    amountInvalid,
    amountPresent: action.amountStroops !== undefined && action.amountStroops !== null,
    nonce: typeof action.nonce === 'string' ? action.nonce.trim() : '',
    sequence: action.sequence,
    sessionKeyId: action.sessionKeyId ?? null,
    network: action.network ?? null,
    signature: action.signature ?? null,
    grantId: grant.id,
  };
}

/** Digest binding one action to one grant. Every field that matters. */
export function sessionActionDigest(grant, action) {
  const a = normalizeAction(grant, action);
  return sha256(`onetill-session-action-v1:${canonical({
    grantId: grant.id,
    grantDigest: grant.digest,
    operatorId: grant.operatorId,
    sessionKeyId: grant.sessionKeyId,
    network: grant.network,
    permission: a.permission,
    destination: a.destination,
    asset: a.asset,
    amountStroops: a.amountStroops.toString(),
    nonce: a.nonce,
    sequence: a.sequence ?? null,
  })}`);
}

/** Exact message the session private key signs for one action. */
export function sessionActionMessage(grant, action) {
  return `onetill-session-action-v1:${sessionActionDigest(grant, action)}`;
}

function signatureValid(grant, action, signature) {
  try {
    let bytes;
    if (signature instanceof Uint8Array) bytes = Buffer.from(signature);
    else if (typeof signature === 'string' && /^[0-9a-fA-F]+$/.test(signature.trim())
      && signature.trim().length % 2 === 0) bytes = Buffer.from(signature.trim(), 'hex');
    else if (typeof signature === 'string' && signature.trim()) {
      bytes = Buffer.from(signature.trim(), 'base64');
    } else return false;
    if (bytes.length !== 64) return false;
    return verify(
      null,
      Buffer.from(sessionActionMessage(grant, action), 'utf8'),
      createPublicKey(grant.publicKeyPem),
      bytes,
    );
  } catch {
    return false;
  }
}

/**
 * Pure evaluation of one action against one grant and its consumption
 * state: { revoked, uses, spentStroops, nextSequence, usedNonces,
 * history: [{ at, amountStroops }] }. Consumes nothing. Reasons are
 * stable machine codes; every failing rule is reported, not just the
 * first, so an operator sees the whole refusal at once.
 */
export function evaluateSessionAction(grant, state = {}, action = {}, now = Date.now()) {
  assertNoPrivateKeyMaterial(action, 'action');
  const nowMs = toTime(now, 'now');
  const a = normalizeAction(grant, action);
  const reasons = [];
  const uses = state.uses ?? 0;
  const spent = toStroops(state.spentStroops ?? 0n, 'state.spentStroops');
  const nextSequence = state.nextSequence ?? 1;
  const usedNonces = state.usedNonces ?? [];
  const history = state.history ?? [];

  if (sessionGrantDigest(grant) !== grant.digest || grant.id !== `ses_${grant.digest}`) {
    reasons.push('GRANT_DIGEST_MISMATCH');
  }
  if (state.revoked) reasons.push('SESSION_REVOKED');
  if (nowMs < Date.parse(grant.notBefore)) reasons.push('SESSION_NOT_YET_VALID');
  if (nowMs >= Date.parse(grant.expiresAt)) reasons.push('SESSION_EXPIRED');
  if (a.network !== null && a.network !== grant.network) reasons.push('NETWORK_MISMATCH');
  if (a.sessionKeyId !== null && a.sessionKeyId !== grant.sessionKeyId) {
    reasons.push('SESSION_KEY_MISMATCH');
  }
  if (!a.permission) reasons.push('PERMISSION_REQUIRED');
  else if (FORBIDDEN_SESSION_PERMISSIONS.includes(a.permission)) reasons.push('PERMISSION_FORBIDDEN');
  else if (!grant.permissions.includes(a.permission)) reasons.push('PERMISSION_NOT_GRANTED');

  if (grant.maxUses !== null && uses >= grant.maxUses) reasons.push('MAX_USES_EXHAUSTED');

  if (a.amountInvalid) reasons.push('INVALID_AMOUNT');
  if (a.movesValue) {
    if (!a.amountInvalid && a.amountStroops <= 0n) reasons.push('INVALID_AMOUNT');
    if (!a.destination) reasons.push('DESTINATION_REQUIRED');
    else if (!grant.allowedDestinations.includes(a.destination)) {
      reasons.push('DESTINATION_NOT_ALLOWED');
    }
    if (!grant.allowedAssets.includes(a.asset)) reasons.push('ASSET_NOT_ALLOWED');
    if (grant.maxAmountPerActionStroops !== null
      && a.amountStroops > grant.maxAmountPerActionStroops) {
      reasons.push('AMOUNT_OVER_PER_ACTION_CAP');
    }
    if (grant.maxTotalAmountStroops !== null
      && spent + a.amountStroops > grant.maxTotalAmountStroops) {
      reasons.push('AMOUNT_OVER_TOTAL_CAP');
    }
  } else {
    if (a.amountPresent && a.amountStroops !== 0n) {
      reasons.push('AMOUNT_NOT_ALLOWED_FOR_PERMISSION');
    }
    if (a.destination && grant.allowedDestinations.length > 0
      && !grant.allowedDestinations.includes(a.destination)) {
      reasons.push('DESTINATION_NOT_ALLOWED');
    }
    if (a.asset && grant.allowedAssets.length > 0
      && !grant.allowedAssets.includes(a.asset)) {
      reasons.push('ASSET_NOT_ALLOWED');
    }
  }

  let windowCount = 0;
  let windowAmount = 0n;
  if (grant.velocity) {
    const windowStart = nowMs - grant.velocity.windowMs;
    for (const entry of history) {
      const atMs = toTime(entry.at, 'history.at');
      if (atMs > windowStart && atMs <= nowMs) {
        windowCount += 1;
        windowAmount += toStroops(entry.amountStroops ?? 0n, 'history.amountStroops');
      }
    }
    if (windowCount + 1 > grant.velocity.maxCount) reasons.push('VELOCITY_COUNT_EXCEEDED');
    if (windowAmount + a.amountStroops > grant.velocity.maxAmountStroops) {
      reasons.push('VELOCITY_AMOUNT_EXCEEDED');
    }
  }

  if (a.nonce.length < 8) reasons.push('INVALID_NONCE');
  else if (usedNonces.includes(a.nonce)) reasons.push('NONCE_REPLAY');
  if (!Number.isSafeInteger(a.sequence) || a.sequence < 1) reasons.push('INVALID_SEQUENCE');
  else if (a.sequence < nextSequence) reasons.push('SEQUENCE_REPLAY');
  else if (a.sequence > nextSequence) reasons.push('SEQUENCE_GAP');

  if (grant.publicKeyPem) {
    if (a.signature === null || a.signature === undefined || a.signature === '') {
      reasons.push('SIGNATURE_REQUIRED');
    } else if (!signatureValid(grant, action, a.signature)) {
      reasons.push('SIGNATURE_INVALID');
    }
  }

  const unique = [...new Set(reasons)];
  return Object.freeze({
    decision: unique.length === 0 ? 'ALLOW' : 'DENY',
    allowed: unique.length === 0,
    reasons: Object.freeze(unique),
    sessionId: grant.id,
    permission: a.permission || null,
    amountStroops: a.amountStroops.toString(),
    destination: a.destination,
    asset: a.asset,
    nonce: a.nonce || null,
    sequence: Number.isSafeInteger(a.sequence) ? a.sequence : null,
    digest: sessionActionDigest(grant, action),
    uses,
    spentStroops: spent.toString(),
    remainingTotalStroops: grant.maxTotalAmountStroops === null
      ? null : (grant.maxTotalAmountStroops - spent).toString(),
    nextSequence,
    velocity: Object.freeze({
      windowCount, windowAmountStroops: windowAmount.toString(),
    }),
  });
}

function sessionStatus(record, nowMs) {
  if (record.state.revoked) return 'REVOKED';
  if (nowMs >= Date.parse(record.grant.expiresAt)) return 'EXPIRED';
  if (nowMs < Date.parse(record.grant.notBefore)) return 'NOT_YET_VALID';
  const { grant, state } = record;
  if (grant.maxUses !== null && state.uses >= grant.maxUses) return 'EXHAUSTED';
  if (grant.maxTotalAmountStroops !== null
    && state.spentStroops >= grant.maxTotalAmountStroops) return 'EXHAUSTED';
  return 'ACTIVE';
}

function serializeGrant(grant) {
  return {
    ...grant,
    permissions: [...grant.permissions],
    allowedDestinations: [...grant.allowedDestinations],
    allowedAssets: [...grant.allowedAssets],
    maxAmountPerActionStroops: grant.maxAmountPerActionStroops?.toString() ?? null,
    maxTotalAmountStroops: grant.maxTotalAmountStroops?.toString() ?? null,
    velocity: grant.velocity ? {
      windowMs: grant.velocity.windowMs,
      maxCount: grant.velocity.maxCount,
      maxAmountStroops: grant.velocity.maxAmountStroops.toString(),
    } : null,
  };
}

function deserializeGrant(raw) {
  if (!raw || typeof raw !== 'object') fail('SNAPSHOT_INVALID', 'snapshot session grant is malformed');
  assertNoPrivateKeyMaterial(raw, 'snapshot.grant');
  const key = parsePublicKey(raw.publicKeyPem ?? null);
  if ((key?.fingerprint ?? null) !== (raw.publicKeyFingerprint ?? null)) {
    fail('SNAPSHOT_INVALID', 'snapshot public key does not match its fingerprint');
  }
  const grant = Object.freeze({
    id: raw.id,
    digest: raw.digest,
    operatorId: raw.operatorId,
    sessionKeyId: raw.sessionKeyId,
    publicKeyPem: key ? key.pem : null,
    publicKeyFingerprint: raw.publicKeyFingerprint ?? null,
    permissions: Object.freeze(stringList(raw.permissions, 'permissions', { required: true })),
    network: raw.network,
    allowedDestinations: Object.freeze(stringList(raw.allowedDestinations, 'allowedDestinations')),
    allowedAssets: Object.freeze(stringList(raw.allowedAssets, 'allowedAssets')),
    maxAmountPerActionStroops: raw.maxAmountPerActionStroops === null
      ? null : toStroops(raw.maxAmountPerActionStroops, 'maxAmountPerActionStroops'),
    maxTotalAmountStroops: raw.maxTotalAmountStroops === null
      ? null : toStroops(raw.maxTotalAmountStroops, 'maxTotalAmountStroops'),
    velocity: raw.velocity === null || raw.velocity === undefined ? null : Object.freeze({
      windowMs: raw.velocity.windowMs,
      maxCount: raw.velocity.maxCount,
      maxAmountStroops: toStroops(raw.velocity.maxAmountStroops, 'velocity.maxAmountStroops'),
    }),
    maxUses: raw.maxUses ?? null,
    epoch: raw.epoch,
    issuedAt: raw.issuedAt,
    notBefore: raw.notBefore,
    expiresAt: raw.expiresAt,
    grantNonce: raw.grantNonce,
  });
  for (const permission of grant.permissions) {
    if (!SESSION_PERMISSIONS.includes(permission)) {
      fail('SNAPSHOT_INVALID', `snapshot grant holds ungrantable permission ${permission}`);
    }
  }
  const recomputed = sessionGrantDigest(grant);
  if (typeof grant.digest !== 'string' || grant.digest.length !== recomputed.length
    || !timingSafeEqual(Buffer.from(grant.digest), Buffer.from(recomputed))
    || grant.id !== `ses_${grant.digest}`) {
    fail('GRANT_DIGEST_MISMATCH', 'snapshot grant fields do not match the grant digest; the snapshot was tampered with');
  }
  return grant;
}

/**
 * Stateful registry: issue, evaluate, authorize (consume), revoke,
 * revokeAll, rotate, snapshot and restore. Authorization is the only
 * path that consumes a nonce, a sequence number, a use or any cap
 * headroom, and it does so only after every rule passes, so a denied
 * action burns nothing and can be corrected and retried with the same
 * nonce and sequence. Every issuance, authorization, denial, revocation
 * and rotation lands in the custody audit hash chain.
 */
export class SessionManager {
  constructor({ maxTtlMs = DEFAULT_MAX_SESSION_TTL_MS, allowMainnet = false, maxClockSkewMs = 5_000 } = {}) {
    if (!Number.isFinite(maxTtlMs) || maxTtlMs <= 0 || maxTtlMs > ABSOLUTE_MAX_SESSION_TTL_MS) {
      fail('INVALID_TTL', `maxTtlMs must be positive and at most ${ABSOLUTE_MAX_SESSION_TTL_MS}`);
    }
    if (!Number.isFinite(maxClockSkewMs) || maxClockSkewMs < 0) {
      fail('INVALID_FIELD', 'maxClockSkewMs must be a non negative number');
    }
    this.maxTtlMs = maxTtlMs;
    this.allowMainnet = allowMainnet === true;
    this.maxClockSkewMs = maxClockSkewMs;
    this.sessions = new Map();
    this.operatorEpochs = new Map();
    this.audit = [];
    this.lastNowMs = null;
  }

  #clock(now) {
    const nowMs = toTime(now, 'now');
    if (this.lastNowMs !== null && nowMs < this.lastNowMs - this.maxClockSkewMs) {
      fail('CLOCK_ROLLBACK',
        `clock moved backwards beyond the ${this.maxClockSkewMs}ms skew allowance; refusing to authorize against a rolled back clock`);
    }
    this.lastNowMs = this.lastNowMs === null ? nowMs : Math.max(this.lastNowMs, nowMs);
    return nowMs;
  }

  #log(event) { this.audit = appendAuditEvent(this.audit, event); }

  #record(sessionId) {
    const record = this.sessions.get(sessionId);
    if (!record) fail('UNKNOWN_SESSION', `no session ${sessionId}`);
    return record;
  }

  #view(record, nowMs) {
    const { grant, state } = record;
    return Object.freeze({
      ...grant,
      status: sessionStatus(record, nowMs),
      uses: state.uses,
      spentStroops: state.spentStroops.toString(),
      remainingTotalStroops: grant.maxTotalAmountStroops === null
        ? null : (grant.maxTotalAmountStroops - state.spentStroops).toString(),
      nextSequence: state.nextSequence,
      revoked: state.revoked,
      revokedAt: state.revokedAt,
      revokedBy: state.revokedBy,
      revokeReason: state.revokeReason,
    });
  }

  issue(config = {}, now = Date.now()) {
    const nowMs = this.#clock(now);
    const operatorId = nonEmpty(config.operatorId, 'operatorId');
    const grant = createSessionGrant({
      ...config,
      operatorId,
      epoch: this.operatorEpochs.get(operatorId) ?? 0,
      maxTtlMs: this.maxTtlMs,
      allowMainnet: config.allowMainnet ?? this.allowMainnet,
    }, nowMs);
    if (this.sessions.has(grant.id)) fail('DUPLICATE_SESSION', 'identical session already issued');
    const record = {
      grant,
      state: {
        revoked: false, revokedAt: null, revokedBy: null, revokeReason: null,
        uses: 0, spentStroops: 0n, nextSequence: 1, usedNonces: [], history: [],
      },
    };
    this.sessions.set(grant.id, record);
    this.#log({
      type: 'SESSION_ISSUED', requestId: grant.id, actorId: grant.operatorId,
      decision: 'ALLOW', at: nowMs,
    });
    return this.#view(record, nowMs);
  }

  get(sessionId, now = Date.now()) {
    return this.#view(this.#record(sessionId), toTime(now, 'now'));
  }

  list({ operatorId, status } = {}, now = Date.now()) {
    const nowMs = toTime(now, 'now');
    return [...this.sessions.values()]
      .map(record => this.#view(record, nowMs))
      .filter(view => (operatorId === undefined || view.operatorId === operatorId)
        && (status === undefined || view.status === status));
  }

  evaluate(sessionId, action = {}, now = Date.now()) {
    const record = this.#record(sessionId);
    const nowMs = toTime(now, 'now');
    const verdict = evaluateSessionAction(record.grant, record.state, action, nowMs);
    const extra = [];
    if (record.grant.epoch !== (this.operatorEpochs.get(record.grant.operatorId) ?? 0)) {
      extra.push('SESSION_EPOCH_REVOKED');
    }
    if (this.lastNowMs !== null && nowMs < this.lastNowMs - this.maxClockSkewMs) {
      extra.push('CLOCK_ROLLBACK');
    }
    if (extra.length === 0) return verdict;
    const reasons = [...new Set([...extra, ...verdict.reasons])];
    return Object.freeze({ ...verdict, decision: 'DENY', allowed: false, reasons: Object.freeze(reasons) });
  }

  authorize(sessionId, action = {}, now = Date.now()) {
    const record = this.#record(sessionId);
    let nowMs;
    try {
      nowMs = this.#clock(now);
    } catch (err) {
      this.#log({
        type: 'SESSION_ACTION_DENIED', requestId: sessionId,
        actorId: record.grant.operatorId, decision: 'DENY',
        reasons: [err.code ?? 'CLOCK_ROLLBACK'], nonce: action?.nonce ?? null,
        at: this.lastNowMs ?? Date.now(),
      });
      throw err;
    }
    const verdict = this.evaluate(sessionId, action, nowMs);
    if (!verdict.allowed) {
      this.#log({
        type: 'SESSION_ACTION_DENIED', requestId: sessionId,
        actorId: record.grant.operatorId, decision: 'DENY',
        reasons: verdict.reasons, amountStroops: verdict.amountStroops,
        destination: verdict.destination, nonce: verdict.nonce, at: nowMs,
      });
      fail(verdict.reasons[0], `session action denied: ${verdict.reasons.join(', ')}`, verdict.reasons);
    }
    const amount = BigInt(verdict.amountStroops);
    record.state.uses += 1;
    record.state.spentStroops += amount;
    record.state.nextSequence += 1;
    record.state.usedNonces.push(verdict.nonce);
    record.state.history.push(Object.freeze({
      at: iso(nowMs), amountStroops: amount, nonce: verdict.nonce,
      permission: verdict.permission, sequence: verdict.sequence,
    }));
    this.#log({
      type: 'SESSION_ACTION_AUTHORIZED', requestId: sessionId,
      actorId: record.grant.operatorId, decision: 'ALLOW',
      amountStroops: amount, destination: verdict.destination,
      nonce: verdict.nonce, at: nowMs,
    });
    return Object.freeze({
      sessionId,
      operatorId: record.grant.operatorId,
      sessionKeyId: record.grant.sessionKeyId,
      permission: verdict.permission,
      destination: verdict.destination,
      asset: verdict.asset,
      amountStroops: verdict.amountStroops,
      nonce: verdict.nonce,
      sequence: verdict.sequence,
      digest: verdict.digest,
      authorizedAt: iso(nowMs),
      uses: record.state.uses,
      spentStroops: record.state.spentStroops.toString(),
      remainingTotalStroops: record.grant.maxTotalAmountStroops === null
        ? null : (record.grant.maxTotalAmountStroops - record.state.spentStroops).toString(),
      nextSequence: record.state.nextSequence,
      status: sessionStatus(record, nowMs),
    });
  }

  // Alias naming the consumption explicitly for call sites that prefer it.
  consumeAuthorization(sessionId, action, now) {
    return this.authorize(sessionId, action, now);
  }

  revoke(sessionId, { by, reason } = {}, now = Date.now()) {
    const record = this.#record(sessionId);
    const nowMs = this.#clock(now);
    const revokedBy = nonEmpty(by, 'by');
    if (record.state.revoked) {
      return Object.freeze({ ...this.#view(record, nowMs), alreadyRevoked: true });
    }
    record.state.revoked = true;
    record.state.revokedAt = iso(nowMs);
    record.state.revokedBy = revokedBy;
    record.state.revokeReason = reason === undefined || reason === null
      ? null : nonEmpty(reason, 'reason');
    this.#log({
      type: 'SESSION_REVOKED', requestId: sessionId, actorId: revokedBy,
      decision: 'DENY', reasons: record.state.revokeReason ? [record.state.revokeReason] : [],
      at: nowMs,
    });
    return Object.freeze({ ...this.#view(record, nowMs), alreadyRevoked: false });
  }

  /**
   * Kill every session an operator holds and bump their epoch, so a
   * grant minted before the bump stays dead even if the registry is
   * restored from a snapshot taken before the revocation of that one
   * grant but after the epoch bump. New sessions issue at the new epoch.
   */
  revokeAll(operatorId, { by, reason } = {}, now = Date.now()) {
    const nowMs = this.#clock(now);
    const op = nonEmpty(operatorId, 'operatorId');
    const revokedBy = nonEmpty(by, 'by');
    const epoch = (this.operatorEpochs.get(op) ?? 0) + 1;
    this.operatorEpochs.set(op, epoch);
    const revoked = [];
    for (const record of this.sessions.values()) {
      if (record.grant.operatorId !== op || record.state.revoked) continue;
      record.state.revoked = true;
      record.state.revokedAt = iso(nowMs);
      record.state.revokedBy = revokedBy;
      record.state.revokeReason = reason ?? 'revoke_all';
      revoked.push(record.grant.id);
      this.#log({
        type: 'SESSION_REVOKED', requestId: record.grant.id, actorId: revokedBy,
        decision: 'DENY', reasons: [record.state.revokeReason], at: nowMs,
      });
    }
    this.#log({
      type: 'SESSION_EPOCH_BUMPED', actorId: revokedBy, decision: 'DENY',
      reasons: [`operator:${op}`, `epoch:${epoch}`], at: nowMs,
    });
    return Object.freeze({
      operatorId: op, epoch, revokedSessionIds: Object.freeze(revoked),
    });
  }

  /**
   * Rotate to a fresh grant that is the same scope or narrower in every
   * dimension, then revoke the old grant. The new grant is fully
   * validated before the old one is touched, so a failed rotation
   * leaves the working session alive. Widening any permission, allowlist
   * or cap during rotation is refused: widening is a new issuance
   * decision, not a rotation.
   */
  rotate(sessionId, overrides = {}, now = Date.now()) {
    const record = this.#record(sessionId);
    const nowMs = this.#clock(now);
    const old = record.grant;
    if (record.state.revoked) fail('SESSION_REVOKED', 'a revoked session cannot be rotated; issue a new one');
    if (nowMs >= Date.parse(old.expiresAt)) {
      fail('SESSION_EXPIRED', 'an expired session cannot be rotated; issue a new one');
    }
    assertNoPrivateKeyMaterial(overrides, 'rotation');
    const candidate = createSessionGrant({
      operatorId: old.operatorId,
      sessionKeyId: overrides.sessionKeyId ?? old.sessionKeyId,
      publicKeyPem: overrides.publicKeyPem ?? old.publicKeyPem ?? undefined,
      permissions: overrides.permissions ?? [...old.permissions],
      allowedDestinations: overrides.allowedDestinations ?? [...old.allowedDestinations],
      allowedAssets: overrides.allowedAssets ?? [...old.allowedAssets],
      maxAmountPerActionStroops: overrides.maxAmountPerActionStroops
        ?? old.maxAmountPerActionStroops ?? undefined,
      maxTotalAmountStroops: overrides.maxTotalAmountStroops
        ?? old.maxTotalAmountStroops ?? undefined,
      velocity: overrides.velocity ?? (old.velocity ? {
        windowMs: old.velocity.windowMs,
        maxCount: old.velocity.maxCount,
        maxAmountStroops: old.velocity.maxAmountStroops,
      } : undefined),
      maxUses: overrides.maxUses ?? old.maxUses ?? undefined,
      ttlMs: overrides.ttlMs,
      expiresAt: overrides.expiresAt,
      notBefore: overrides.notBefore,
      network: old.network,
      allowMainnet: this.allowMainnet,
      epoch: this.operatorEpochs.get(old.operatorId) ?? 0,
      maxTtlMs: this.maxTtlMs,
    }, nowMs);

    const widens = [];
    if (!candidate.permissions.every(p => old.permissions.includes(p))) widens.push('permissions');
    if (old.allowedDestinations.length > 0
      && !candidate.allowedDestinations.every(d => old.allowedDestinations.includes(d))) {
      widens.push('allowedDestinations');
    }
    if (old.allowedAssets.length > 0
      && !candidate.allowedAssets.every(a => old.allowedAssets.includes(a))) {
      widens.push('allowedAssets');
    }
    const capWidens = (next, prev) => prev !== null && (next === null || next > prev);
    if (capWidens(candidate.maxAmountPerActionStroops, old.maxAmountPerActionStroops)) {
      widens.push('maxAmountPerActionStroops');
    }
    if (capWidens(candidate.maxTotalAmountStroops, old.maxTotalAmountStroops)) {
      widens.push('maxTotalAmountStroops');
    }
    if (old.velocity && (!candidate.velocity
      || candidate.velocity.maxCount > old.velocity.maxCount
      || candidate.velocity.maxAmountStroops > old.velocity.maxAmountStroops
      || candidate.velocity.windowMs < old.velocity.windowMs)) {
      widens.push('velocity');
    }
    if (old.maxUses !== null && (candidate.maxUses === null || candidate.maxUses > old.maxUses)) {
      widens.push('maxUses');
    }
    if (widens.length > 0) {
      fail('ROTATION_WIDENS_SCOPE',
        `rotation cannot widen ${widens.join(', ')}; issue a new session for a wider scope`, widens);
    }

    const fresh = {
      grant: candidate,
      state: {
        revoked: false, revokedAt: null, revokedBy: null, revokeReason: null,
        uses: 0, spentStroops: 0n, nextSequence: 1, usedNonces: [], history: [],
      },
    };
    this.sessions.set(candidate.id, fresh);
    this.#log({
      type: 'SESSION_ISSUED', requestId: candidate.id, actorId: candidate.operatorId,
      decision: 'ALLOW', reasons: [`rotated_from:${sessionId}`], at: nowMs,
    });
    const revokedOld = this.revoke(sessionId, {
      by: old.operatorId, reason: `rotated:${candidate.id}`,
    }, nowMs);
    return Object.freeze({
      session: this.#view(fresh, nowMs),
      revokedSessionId: sessionId,
      revoked: revokedOld,
    });
  }

  verifyAudit(expectedHeadHash) {
    return verifyAuditChain(this.audit, expectedHeadHash);
  }

  /**
   * JSON safe snapshot of grants, consumption state, operator epochs and
   * the audit chain. Amounts are strings. Restoring verifies the audit
   * chain, every grant digest, and the internal consistency of spent,
   * uses, sequence and history, so a tampered snapshot fails closed
   * instead of resurrecting a revoked or spent session.
   */
  snapshot(now = Date.now()) {
    const nowMs = toTime(now, 'now');
    const auditCheck = verifyAuditChain(this.audit);
    return {
      version: 1,
      exportedAt: iso(nowMs),
      maxTtlMs: this.maxTtlMs,
      allowMainnet: this.allowMainnet,
      maxClockSkewMs: this.maxClockSkewMs,
      lastNowMs: this.lastNowMs,
      operatorEpochs: Object.fromEntries(this.operatorEpochs),
      sessions: [...this.sessions.values()].map(({ grant, state }) => ({
        grant: serializeGrant(grant),
        state: {
          revoked: state.revoked,
          revokedAt: state.revokedAt,
          revokedBy: state.revokedBy,
          revokeReason: state.revokeReason,
          uses: state.uses,
          spentStroops: state.spentStroops.toString(),
          nextSequence: state.nextSequence,
          usedNonces: [...state.usedNonces],
          history: state.history.map(h => ({
            at: h.at, amountStroops: h.amountStroops.toString(),
            nonce: h.nonce, permission: h.permission, sequence: h.sequence,
          })),
        },
      })),
      audit: this.audit.map(entry => ({ ...entry, reasons: [...entry.reasons] })),
      auditHeadHash: auditCheck.headHash,
    };
  }

  static restore(snapshot, options = {}) {
    if (!snapshot || typeof snapshot !== 'object' || snapshot.version !== 1) {
      fail('SNAPSHOT_INVALID', 'snapshot must be a version 1 session snapshot');
    }
    assertNoPrivateKeyMaterial(snapshot, 'snapshot');
    const manager = new SessionManager({
      maxTtlMs: options.maxTtlMs ?? snapshot.maxTtlMs ?? DEFAULT_MAX_SESSION_TTL_MS,
      allowMainnet: options.allowMainnet ?? snapshot.allowMainnet ?? false,
      maxClockSkewMs: options.maxClockSkewMs ?? snapshot.maxClockSkewMs ?? 5_000,
    });
    if (!Array.isArray(snapshot.audit) || !Array.isArray(snapshot.sessions)) {
      fail('SNAPSHOT_INVALID', 'snapshot audit and sessions must be arrays');
    }
    const auditCheck = verifyAuditChain(snapshot.audit, snapshot.auditHeadHash);
    if (!auditCheck.ok) {
      fail('SNAPSHOT_INVALID', `snapshot audit chain is broken at ${auditCheck.brokenAt}: ${auditCheck.reason}`);
    }
    manager.audit = snapshot.audit.map(entry => Object.freeze({
      ...entry, reasons: Object.freeze([...(entry.reasons ?? [])]),
    }));
    for (const [operatorId, epoch] of Object.entries(snapshot.operatorEpochs ?? {})) {
      if (!Number.isSafeInteger(epoch) || epoch < 0) {
        fail('SNAPSHOT_INVALID', `operator epoch for ${operatorId} is malformed`);
      }
      manager.operatorEpochs.set(operatorId, epoch);
    }
    for (const entry of snapshot.sessions) {
      const grant = deserializeGrant(entry?.grant);
      if (manager.sessions.has(grant.id)) {
        fail('SNAPSHOT_INVALID', `duplicate session ${grant.id} in snapshot`);
      }
      const raw = entry.state ?? {};
      const history = (raw.history ?? []).map(h => Object.freeze({
        at: iso(toTime(h.at, 'history.at')),
        amountStroops: toStroops(h.amountStroops ?? 0n, 'history.amountStroops'),
        nonce: nonEmpty(h.nonce, 'history.nonce'),
        permission: nonEmpty(h.permission, 'history.permission'),
        sequence: h.sequence,
      }));
      const spent = toStroops(raw.spentStroops ?? 0n, 'state.spentStroops');
      const historySpent = history.reduce((sum, h) => sum + h.amountStroops, 0n);
      const usedNonces = [...(raw.usedNonces ?? [])];
      const consistent = Number.isSafeInteger(raw.uses) && raw.uses >= 0
        && raw.uses === history.length
        && raw.nextSequence === raw.uses + 1
        && spent === historySpent
        && usedNonces.length === history.length
        && new Set(usedNonces).size === usedNonces.length
        && history.every((h, i) => h.sequence === i + 1 && usedNonces[i] === h.nonce)
        && typeof raw.revoked === 'boolean';
      if (!consistent) {
        fail('SNAPSHOT_INVALID',
          `session ${grant.id} consumption state is inconsistent with its history`);
      }
      manager.sessions.set(grant.id, {
        grant,
        state: {
          revoked: raw.revoked,
          revokedAt: raw.revokedAt ?? null,
          revokedBy: raw.revokedBy ?? null,
          revokeReason: raw.revokeReason ?? null,
          uses: raw.uses,
          spentStroops: spent,
          nextSequence: raw.nextSequence,
          usedNonces,
          history,
        },
      });
    }
    manager.lastNowMs = snapshot.lastNowMs ?? null;
    return manager;
  }
}

export function restoreSessionManager(snapshot, options) {
  return SessionManager.restore(snapshot, options);
}
