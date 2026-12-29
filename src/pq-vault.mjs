// OneTill PQ Vault: ML-DSA-65 (FIPS 204) cold-owner authorisation.
//
// Honest scope: Stellar accounts still sign with Ed25519 on chain today.
// This layer is the post-quantum authorisation gate in front of vault
// actions (withdrawal release, root activation, guardian rotation):
// an action executes only with 2 of 3 ML-DSA-65 signatures from named
// holders over a canonical, expiring, nonce-bound payload. A future
// quantum adversary who breaks Ed25519 still cannot forge the ML-DSA
// quorum that releases funds. Testnet only; mainnet is refused here
// until a separate audited deployment opts in.
import { generateKeyPairSync, sign, verify, createHash, createPublicKey } from 'node:crypto';

export class PqVaultError extends Error {
  constructor(code, message) { super(message); this.name = 'PqVaultError'; this.code = code; }
}
const fail = (c, m) => { throw new PqVaultError(c, m); };
export const PQ_ALGORITHM = 'ML-DSA-65';
export const PQ_ACTIONS = Object.freeze(['withdrawal_release', 'root_activation', 'guardian_rotation', 'pause', 'unpause']);
const sha256 = b => createHash('sha256').update(b).digest('hex');

/** Generate an ML-DSA-65 holder keypair. Private key never leaves holder. */
export function generatePqHolder(name) {
  if (typeof name !== 'string' || !name.trim()) fail('BAD_HOLDER', 'holder name required');
  const { publicKey, privateKey } = generateKeyPairSync('ml-dsa-65');
  const spki = publicKey.export({ type: 'spki', format: 'der' });
  return {
    holder: name.trim(), algorithm: PQ_ALGORITHM,
    publicKeySpki: spki.toString('base64'),
    fingerprint: sha256(spki),
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }),
  };
}

export function pqFingerprint(publicKeySpkiBase64) {
  return sha256(Buffer.from(String(publicKeySpkiBase64 ?? ''), 'base64'));
}

/** Canonical payload every holder signs. Field order is fixed. */
export function pqActionPayload(action) {
  if (!action || !PQ_ACTIONS.includes(action.kind)) fail('BAD_ACTION', 'unknown vault action kind');
  if (action.network !== 'testnet') fail('MAINNET_REFUSED', 'PQ vault is testnet only in this deployment');
  if (typeof action.pool !== 'string' || !action.pool) fail('BAD_ACTION', 'pool required');
  if (!/^\d+$/.test(String(action.amountStroops ?? '0'))) fail('BAD_ACTION', 'amountStroops must be integer');
  if (typeof action.destination !== 'string' || !action.destination) fail('BAD_ACTION', 'destination required');
  if (typeof action.nonce !== 'string' || action.nonce.length < 8) fail('BAD_ACTION', 'nonce of 8+ chars required');
  const expires = Date.parse(action.expiresAt ?? '');
  if (!Number.isFinite(expires)) fail('BAD_ACTION', 'expiresAt required');
  return Buffer.from(JSON.stringify({
    v: 1, alg: PQ_ALGORITHM, kind: action.kind, network: 'testnet',
    pool: action.pool, amountStroops: String(action.amountStroops ?? '0'),
    destination: action.destination, nonce: action.nonce, expiresAt: action.expiresAt,
  }));
}

export function signPqAction(holderKey, action) {
  const payload = pqActionPayload(action);
  const signature = sign(null, payload, holderKey.privateKeyPem);
  return { holder: holderKey.holder, fingerprint: holderKey.fingerprint,
    signature: signature.toString('base64') };
}

/**
 * Verify a 2-of-3 ML-DSA quorum from distinct named holders.
 * registry: [{holder, publicKeySpki, fingerprint}]
 * seenNonces: Set mutated on success (replay refusal).
 */
export function verifyPqQuorum(registry, action, signatures, seenNonces = new Set(), now = Date.now()) {
  if (!Array.isArray(registry) || registry.length !== 3
      || new Set(registry.map(r => r.holder)).size !== 3
      || new Set(registry.map(r => r.fingerprint)).size !== 3) {
    fail('BAD_REGISTRY', 'exactly three distinct named ML-DSA holders required');
  }
  for (const r of registry) {
    if (pqFingerprint(r.publicKeySpki) !== r.fingerprint) fail('BAD_REGISTRY', `fingerprint mismatch for ${r.holder}`);
  }
  const payload = pqActionPayload(action);
  if (Date.parse(action.expiresAt) <= now) fail('EXPIRED', 'vault action expired');
  if (seenNonces.has(action.nonce)) fail('REPLAY', 'vault action nonce already used');
  const byHolder = new Map(registry.map(r => [r.holder, r]));
  const valid = new Set();
  for (const s of signatures ?? []) {
    const reg = byHolder.get(s?.holder);
    if (!reg || valid.has(s.holder) || s.fingerprint !== reg.fingerprint) continue;
    let ok = false;
    try {
      const pub = createPublicKey({ key: Buffer.from(reg.publicKeySpki, 'base64'), type: 'spki', format: 'der' });
      ok = verify(null, payload, pub, Buffer.from(String(s.signature ?? ''), 'base64'));
    } catch { ok = false; }
    if (ok) valid.add(s.holder);
  }
  if (valid.size < 2) fail('QUORUM', `ML-DSA quorum needs 2 of 3, got ${valid.size} valid`);
  seenNonces.add(action.nonce);
  return { ok: true, algorithm: PQ_ALGORITHM, threshold: '2 of 3',
    holders: [...valid].sort(), payloadHash: sha256(payload) };
}
