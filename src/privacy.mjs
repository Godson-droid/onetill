// Customer privacy layer, as code.
//
// Honest scope: Stellar chain events are public. Pool addresses, amounts,
// timing and transaction hashes anyone can read on chain stay public, and
// nothing here changes that. What this module protects is the operator's
// off chain records: rotating pseudonyms so a customer identifier in one
// epoch cannot be linked to the next without the operator key, salted
// balance commitments that reveal nothing until opened, selective
// disclosure proofs that reveal chosen fields and nothing else, data
// minimization and redaction for exports, and a retention and erasure
// plan that states plainly what can and cannot be erased.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

export class PrivacyError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PrivacyError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new PrivacyError(code, message); };

export const CHAIN_VISIBILITY_NOTICE = Object.freeze({
  chainEventsArePublic: true,
  statement: 'Stellar chain events, addresses, amounts, timing and transaction hashes are public and cannot be made private or erased by this layer. Pseudonyms, commitments and redaction protect off chain operator records only.',
  protectedHere: Object.freeze([
    'off chain customer identifiers (rotating pseudonyms)',
    'off chain balances until a commitment is opened',
    'undisclosed fields in a selective disclosure proof',
    'personal data in minimized or redacted exports',
  ]),
  notProtected: Object.freeze([
    'on chain amounts, addresses, timing and transaction hashes',
    'linkage an observer can make from public chain data alone',
    'records already shared outside the operator',
  ]),
});
export const privacyNotice = () => CHAIN_VISIBILITY_NOTICE;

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
const nonEmpty = (value, field) => {
  if (typeof value !== 'string' || !value.trim()) fail('INVALID_FIELD', `${field} must be a non empty string`);
  return value.trim();
};

function keyBytes(key, field) {
  const bytes = key instanceof Uint8Array ? Buffer.from(key)
    : typeof key === 'string' ? Buffer.from(key, 'utf8')
    : null;
  if (!bytes || bytes.length < 32) {
    fail('KEY_TOO_SHORT', `${field} must be at least 32 bytes of operator held key material`);
  }
  return bytes;
}

function epochLabel(epoch) {
  if (Number.isSafeInteger(epoch) && epoch >= 0) return `epoch:${epoch}`;
  if (typeof epoch === 'string' && epoch.trim()) return `epoch:${epoch.trim()}`;
  fail('INVALID_EPOCH', 'epoch must be a non negative integer or a period label such as 2026-12');
}

/** Epoch number for a timestamp, for fixed length rotation windows. */
export function epochForTimestamp(at, epochLengthMs) {
  const ms = at instanceof Date ? at.getTime()
    : typeof at === 'number' ? at
    : typeof at === 'string' ? Date.parse(at)
    : NaN;
  if (!Number.isFinite(ms) || ms < 0) fail('INVALID_TIME', 'at must be a valid time');
  if (!Number.isFinite(epochLengthMs) || epochLengthMs <= 0) {
    fail('INVALID_EPOCH', 'epochLengthMs must be positive');
  }
  return Math.floor(ms / epochLengthMs);
}

/**
 * Rotating customer pseudonym: HMAC over context, customer id and epoch
 * under an operator held key. Stable inside one epoch so records join,
 * unlinkable across epochs or contexts to anyone without the key, and
 * reveals nothing about the customer id. Rotating the epoch (and, for
 * erasure, destroying an epoch key) is what breaks linkage; the chain
 * data itself remains public, see CHAIN_VISIBILITY_NOTICE.
 */
export function deriveCustomerPseudonym({ pseudonymKey, customerId, epoch, context = 'onetill' } = {}) {
  const key = keyBytes(pseudonymKey, 'pseudonymKey');
  const id = typeof customerId === 'number' || typeof customerId === 'bigint'
    ? String(customerId)
    : nonEmpty(customerId, 'customerId');
  const message = `onetill-pseudonym-v1:${nonEmpty(context, 'context')}:${epochLabel(epoch)}:customer:${id}`;
  const mac = createHmac('sha256', key).update(message).digest();
  return `cust_${mac.subarray(0, 24).toString('base64url')}`;
}

export function verifyCustomerPseudonym(pseudonym, options) {
  if (typeof pseudonym !== 'string') return false;
  const expected = deriveCustomerPseudonym(options);
  const a = Buffer.from(pseudonym);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function toStroops(value, field) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value.trim())) return BigInt(value.trim());
  fail('INVALID_AMOUNT', `${field} must be an integer amount of stroops`);
}

function saltBytes(salt) {
  if (salt === undefined || salt === null) return randomBytes(32);
  const bytes = salt instanceof Uint8Array ? Buffer.from(salt)
    : typeof salt === 'string' && /^[0-9a-f]+$/i.test(salt) && salt.length % 2 === 0
      ? Buffer.from(salt, 'hex')
      : null;
  if (!bytes || bytes.length < 16) {
    fail('SALT_TOO_SHORT', 'salt must be at least 16 bytes (32 hex characters) of randomness');
  }
  return bytes;
}

const commitmentHash = ({ balanceStroops, saltHex, pseudonym, epoch, asset }) => sha256(
  `onetill-balance-commitment-v1:${canonical({
    balanceStroops: String(balanceStroops),
    salt: saltHex,
    pseudonym: pseudonym ?? null,
    epoch: epoch === undefined ? null : epochLabel(epoch),
    asset: asset ?? 'native',
  })}`);

/**
 * Salted balance commitment. The commitment can be published or shared
 * for later checking; it hides the balance only while the salt stays
 * secret and unpredictable, which is why a fresh random salt is generated
 * unless the caller supplies a strong one. This is a hash commitment,
 * not a zero knowledge proof: opening it reveals the exact balance.
 */
export function createBalanceCommitment({
  balanceStroops, salt, pseudonym, epoch, asset = 'native',
} = {}) {
  const balance = toStroops(balanceStroops, 'balanceStroops');
  if (balance < 0n) fail('INVALID_AMOUNT', 'balanceStroops cannot be negative');
  const saltHex = saltBytes(salt).toString('hex');
  const opening = {
    balanceStroops: balance.toString(), salt: saltHex,
    pseudonym: pseudonym ?? null, epoch: epoch ?? null, asset,
  };
  return Object.freeze({
    commitment: commitmentHash({ balanceStroops: balance, saltHex, pseudonym, epoch, asset }),
    // The opening is the secret half: keep it with the customer record,
    // share only `commitment` until disclosure is intended.
    opening: Object.freeze(opening),
    asset,
    epoch: epoch ?? null,
    pseudonym: pseudonym ?? null,
  });
}

export function verifyBalanceCommitment(commitment, opening = {}) {
  const expected = typeof commitment === 'string' ? commitment : commitment?.commitment;
  if (typeof expected !== 'string' || !/^[0-9a-f]{64}$/.test(expected)) return false;
  let actual;
  try {
    const balance = toStroops(opening.balanceStroops, 'balanceStroops');
    const saltHex = saltBytes(opening.salt).toString('hex');
    actual = commitmentHash({
      balanceStroops: balance, saltHex,
      pseudonym: opening.pseudonym ?? null,
      epoch: opening.epoch ?? undefined,
      asset: opening.asset ?? 'native',
    });
  } catch {
    return false;
  }
  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
}

// Selective disclosure: every field gets its own salted leaf hash and the
// root commits to all leaves. A proof reveals the chosen fields with
// their salts plus the leaf hashes of the rest, so a verifier can check
// the disclosed values against the root while learning nothing about the
// undisclosed values beyond how many fields exist.
const leafHash = (key, value, saltHex) => sha256(
  `onetill-disclosure-leaf-v1:${canonical({ key, value, salt: saltHex })}`);
const rootHash = leaves => sha256(
  `onetill-disclosure-root-v1:${canonical(leaves.map(l => [l.key, l.leaf]))}`);

export function createSelectiveDisclosure({ fields, disclose } = {}) {
  if (!fields || typeof fields !== 'object' || Array.isArray(fields)
    || Object.keys(fields).length === 0) {
    fail('INVALID_FIELDS', 'fields must be a non empty object');
  }
  if (!Array.isArray(disclose)) fail('INVALID_DISCLOSURE', 'disclose must be an array of field names');
  const discloseSet = new Set(disclose);
  for (const key of discloseSet) {
    if (!Object.hasOwn(fields, key)) fail('UNKNOWN_FIELD', `cannot disclose unknown field ${key}`);
  }
  const leaves = Object.keys(fields).sort().map(key => {
    const saltHex = randomBytes(32).toString('hex');
    return { key, saltHex, leaf: leafHash(key, fields[key], saltHex) };
  });
  const root = rootHash(leaves);
  const proof = Object.freeze({
    root,
    disclosed: Object.freeze(leaves.filter(l => discloseSet.has(l.key)).map(l => Object.freeze({
      key: l.key, value: fields[l.key], salt: l.saltHex,
    }))),
    undisclosedLeaves: Object.freeze(leaves.filter(l => !discloseSet.has(l.key))
      .map(l => Object.freeze({ key: l.key, leaf: l.leaf }))),
  });
  return Object.freeze({ root, proof });
}

export function verifySelectiveDisclosure(proof, expectedRoot) {
  if (!proof || typeof proof !== 'object') return false;
  const root = expectedRoot ?? proof.root;
  if (typeof root !== 'string' || !/^[0-9a-f]{64}$/.test(root)) return false;
  if (!Array.isArray(proof.disclosed) || !Array.isArray(proof.undisclosedLeaves)) return false;
  const leaves = [];
  const seen = new Set();
  for (const entry of proof.disclosed) {
    if (!entry || typeof entry.key !== 'string' || seen.has(entry.key)) return false;
    if (typeof entry.salt !== 'string' || entry.salt.length < 32) return false;
    seen.add(entry.key);
    leaves.push({ key: entry.key, leaf: leafHash(entry.key, entry.value, entry.salt) });
  }
  for (const entry of proof.undisclosedLeaves) {
    if (!entry || typeof entry.key !== 'string' || seen.has(entry.key)) return false;
    if (typeof entry.leaf !== 'string' || !/^[0-9a-f]{64}$/.test(entry.leaf)) return false;
    seen.add(entry.key);
    leaves.push({ key: entry.key, leaf: entry.leaf });
  }
  if (leaves.length === 0) return false;
  leaves.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return timingSafeEqual(Buffer.from(root), Buffer.from(rootHash(leaves)));
}

// Data minimization and redaction. Default deny: only allowlisted fields
// survive, secret fields never survive, and personal fields are redacted
// even when allowlisted, so an export cannot quietly widen.
export const SECRET_FIELDS = Object.freeze([
  'secret', 'secretkey', 'privatekey', 'seed', 'seedphrase', 'mnemonic',
  'password', 'signingkey', 'pseudonymkey', 'salt',
]);
export const PERSONAL_FIELDS = Object.freeze([
  'name', 'fullname', 'email', 'phone', 'phonenumber', 'address',
  'dateofbirth', 'dob', 'nationalid', 'bvn', 'nin', 'ipaddress',
]);
const normalizeKey = key => key.toLowerCase().replace(/[^a-z]/g, '');
const STELLAR_SECRET = /\bS[A-Z2-7]{55}\b/g;
const EMAIL = /\b[^\s@]+@[^\s@]+\.[^\s@]+\b/g;
const PHONE = /\+?\d[\d\s-]{7,}\d/g;

export function redactText(text) {
  if (typeof text !== 'string') return text;
  return text
    .replace(STELLAR_SECRET, '[redacted-secret]')
    .replace(EMAIL, '[redacted-email]')
    .replace(PHONE, '[redacted-phone]');
}

function minimizeValue(value, allow) {
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(item => minimizeValue(item, allow));
  if (value && typeof value === 'object') return minimizeRecord(value, allow);
  return value;
}

/**
 * Keep only allowlisted fields (nested objects are minimized with the
 * same allowlist), drop secret fields unconditionally, and replace
 * personal fields with '[redacted]' even if allowlisted. Strings are
 * scrubbed for secret seeds, emails and phone numbers wherever they sit.
 */
export function minimizeRecord(record, allowedFields = []) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    fail('INVALID_RECORD', 'record must be an object');
  }
  const allow = new Set(allowedFields.map(normalizeKey));
  const out = {};
  for (const [key, value] of Object.entries(record)) {
    const normalized = normalizeKey(key);
    if (SECRET_FIELDS.includes(normalized)) continue;
    if (!allow.has(normalized)) continue;
    out[key] = PERSONAL_FIELDS.includes(normalized) ? '[redacted]' : minimizeValue(value, allowedFields);
  }
  return out;
}

/** Redact in place shape: keep the structure, scrub the sensitive parts. */
export function redactRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    fail('INVALID_RECORD', 'record must be an object');
  }
  const walk = value => {
    if (typeof value === 'string') return redactText(value);
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === 'object') {
      const out = {};
      for (const [key, item] of Object.entries(value)) {
        const normalized = normalizeKey(key);
        if (SECRET_FIELDS.includes(normalized)) out[key] = '[redacted-secret]';
        else if (PERSONAL_FIELDS.includes(normalized)) out[key] = '[redacted]';
        else out[key] = walk(item);
      }
      return out;
    }
    return value;
  };
  return walk(record);
}

/**
 * Retention and erasure plan as data an operator can execute and audit.
 * Categories carry a retention period and an erasure action; on chain
 * data is listed as not erasable rather than promised away. This is a
 * plan object, not a claim of legal compliance with any regime.
 */
export function retentionErasurePlan({
  now = Date.now(),
  categories = [
    { name: 'customer_identity_mapping', retentionDays: 90, action: 'delete' },
    { name: 'pseudonym_epoch_keys', retentionDays: 90, action: 'crypto_shred' },
    { name: 'balance_commitment_openings', retentionDays: 90, action: 'delete' },
    { name: 'support_messages', retentionDays: 30, action: 'delete' },
    { name: 'custody_audit_hashes', retentionDays: 365, action: 'retain_hashes_only' },
  ],
  legalHold = false,
} = {}) {
  const nowMs = now instanceof Date ? now.getTime()
    : typeof now === 'number' ? now
    : typeof now === 'string' ? Date.parse(now)
    : NaN;
  if (!Number.isFinite(nowMs)) fail('INVALID_TIME', 'now must be a valid time');
  if (!Array.isArray(categories) || categories.length === 0) {
    fail('INVALID_CATEGORIES', 'categories must be a non empty array');
  }
  const actions = ['delete', 'crypto_shred', 'retain_hashes_only', 'anonymize'];
  const planned = categories.map((c, i) => {
    const name = nonEmpty(c?.name, `categories[${i}].name`);
    if (!Number.isSafeInteger(c.retentionDays) || c.retentionDays < 0) {
      fail('INVALID_RETENTION', `${name} retentionDays must be a non negative integer`);
    }
    if (!actions.includes(c.action)) {
      fail('INVALID_ACTION', `${name} action must be one of ${actions.join(', ')}`);
    }
    return Object.freeze({
      name,
      retentionDays: c.retentionDays,
      action: c.action,
      eraseAfter: new Date(nowMs + c.retentionDays * 86_400_000).toISOString(),
    });
  });
  if (new Set(planned.map(c => c.name)).size !== planned.length) {
    fail('DUPLICATE_CATEGORY', 'category names must be distinct');
  }
  return Object.freeze({
    generatedAt: new Date(nowMs).toISOString(),
    legalHold: legalHold === true,
    categories: Object.freeze(planned),
    notErasable: Object.freeze([
      'Stellar chain events, addresses, amounts, timing and transaction hashes are public and cannot be deleted',
      'copies already shared outside the operator',
      'audit hashes retained under custody_audit_hashes contain no personal data by design',
    ]),
    erasureSteps: Object.freeze([
      'confirm no legal hold and no open dispute for the subject',
      'delete the identity mapping and commitment openings for every epoch pseudonym',
      'destroy pseudonym epoch keys so remaining pseudonyms cannot be relinked',
      'redact personal fields in support records and exports',
      'verify by searching stores for the subject identifiers and record the check',
      'tell the subject plainly that on chain data remains public',
    ]),
    chainVisibility: CHAIN_VISIBILITY_NOTICE.statement,
  });
}

/** Which plan categories are due for erasure at a given time. */
export function erasureDue(plan, now = Date.now()) {
  const nowMs = now instanceof Date ? now.getTime()
    : typeof now === 'number' ? now
    : typeof now === 'string' ? Date.parse(now)
    : NaN;
  if (!Number.isFinite(nowMs)) fail('INVALID_TIME', 'now must be a valid time');
  if (!plan || !Array.isArray(plan.categories)) fail('INVALID_PLAN', 'a retention plan is required');
  if (plan.legalHold) return Object.freeze([]);
  return Object.freeze(plan.categories
    .filter(c => Date.parse(c.eraseAfter) <= nowMs)
    .map(c => c.name));
}
