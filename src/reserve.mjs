// OneTill Reserve: threshold sealed customer disclosure.
//
// Honest scope: chain events stay public. What this seals is the
// operator's off chain customer book. Balances are encrypted under a
// random key, the key is split 2 of 3 with Shamir secret sharing over
// GF(256), and no single guardian, operator included, can open the
// book alone. A scoped opening names the customers it may reveal, a
// reason and an expiry; anything outside that scope stays sealed even
// when two shares are present. Every opening returns an audit hash
// binding the scope, the share holders and the revealed records.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

export class ReserveError extends Error {
  constructor(code, message) { super(message); this.name = 'ReserveError'; this.code = code; }
}
const fail = (c, m) => { throw new ReserveError(c, m); };
const sha256 = b => createHash('sha256').update(b).digest('hex');

// GF(256) arithmetic, AES polynomial.
const EXP = new Uint8Array(512); const LOG = new Uint8Array(256);
{ let x = 1; for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x ^= (x << 1) ^ (x & 0x80 ? 0x11b : 0); x &= 0xff; } for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]; }
const mul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
const div = (a, b) => { if (b === 0) fail('BAD_SHARE', 'division by zero in share reconstruction'); return a === 0 ? 0 : EXP[(LOG[a] - LOG[b] + 255) % 255]; };

export function splitSecret(secret, threshold = 2, shares = 3, random = randomBytes) {
  const bytes = Buffer.isBuffer(secret) ? secret : Buffer.from(secret);
  if (!bytes.length) fail('EMPTY_SECRET', 'secret must not be empty');
  if (!(threshold >= 2 && shares >= threshold && shares <= 10)) fail('BAD_THRESHOLD', 'need 2 <= threshold <= shares <= 10');
  const coeffs = Array.from({ length: bytes.length }, () =>
    Array.from({ length: threshold - 1 }, () => random(1)[0]));
  return Array.from({ length: shares }, (_, i) => {
    const x = i + 1;
    const y = Buffer.from(bytes.map((s, j) => {
      let acc = s; let xp = 1;
      for (const c of coeffs[j]) { xp = mul(xp, x); acc ^= mul(c, xp); }
      return acc;
    }));
    const body = Buffer.concat([Buffer.from([x, threshold]), y]);
    return { x, threshold, y: y.toString('hex'),
      checksum: sha256(body).slice(0, 16) };
  });
}

export function combineShares(shares) {
  if (!Array.isArray(shares) || shares.length < 2) fail('QUORUM', 'at least two shares are required');
  const threshold = shares[0].threshold;
  if (shares.length < threshold) fail('QUORUM', `threshold is ${threshold}, got ${shares.length} shares`);
  const xs = new Set();
  const ys = shares.map(s => {
    if (!Number.isInteger(s.x) || s.x < 1 || s.x > 10 || xs.has(s.x)) fail('BAD_SHARE', 'share x values must be distinct 1..10');
    xs.add(s.x);
    const y = Buffer.from(String(s.y ?? ''), 'hex');
    const body = Buffer.concat([Buffer.from([s.x, s.threshold]), y]);
    if (s.checksum !== sha256(body).slice(0, 16)) fail('BAD_SHARE', 'share checksum mismatch');
    if (s.threshold !== threshold) fail('BAD_SHARE', 'shares disagree on threshold');
    return y;
  });
  if (!ys.every(y => y.length === ys[0].length && y.length > 0)) fail('BAD_SHARE', 'share lengths differ');
  const out = Buffer.alloc(ys[0].length);
  for (let j = 0; j < out.length; j++) {
    let acc = 0;
    shares.forEach((s, i) => {
      let num = 1; let den = 1;
      shares.forEach((o, k) => { if (k !== i) { num = mul(num, o.x); den = mul(den, s.x ^ o.x); } });
      acc ^= mul(ys[i][j], div(num, den));
    });
    out[j] = acc;
  }
  return out;
}

const canonical = v => JSON.stringify(v, Object.keys(v ?? {}).sort());

/** Seal a customer book: [{customerId, balanceStroops, asset}] */
export function sealBook(records, holders, random = randomBytes) {
  if (!Array.isArray(records) || !records.length) fail('EMPTY_BOOK', 'book needs records');
  if (!Array.isArray(holders) || holders.length !== 3 || new Set(holders).size !== 3
      || holders.some(h => typeof h !== 'string' || !h.trim())) {
    fail('BAD_HOLDERS', 'exactly three distinct named share holders are required');
  }
  const seen = new Set();
  for (const r of records) {
    if (!r || !Number.isSafeInteger(r.customerId) || r.customerId < 0 || seen.has(r.customerId)
        || !/^\d+$/.test(String(r.balanceStroops)) || typeof r.asset !== 'string' || !r.asset) {
      fail('BAD_RECORD', 'each record needs a unique customerId, integer balanceStroops and asset');
    }
    seen.add(r.customerId);
  }
  const key = random(32); const iv = random(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(records.map(r => ({
    customerId: r.customerId, balanceStroops: String(r.balanceStroops), asset: r.asset }))));
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const shares = splitSecret(key, 2, 3, random)
    .map((s, i) => ({ holder: holders[i].trim(), ...s }));
  return {
    version: 1, threshold: 2, holders: holders.map(h => h.trim()),
    recordCount: records.length,
    commitment: sha256(plain),
    iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex'),
    ciphertext: ciphertext.toString('hex'), shares,
  };
}

/** Open only the customers a scoped warrant names. */
export function openScoped(sealed, presentedShares, warrant, now = Date.now()) {
  if (!sealed || sealed.version !== 1) fail('BAD_SEAL', 'unknown sealed book');
  if (!warrant || !Array.isArray(warrant.customerIds) || !warrant.customerIds.length
      || typeof warrant.reason !== 'string' || !warrant.reason.trim()) {
    fail('BAD_WARRANT', 'warrant must name customerIds and a reason');
  }
  const expires = Date.parse(warrant.expiresAt ?? '');
  if (!Number.isFinite(expires) || expires <= now) fail('WARRANT_EXPIRED', 'warrant is expired or undated');
  const holders = (presentedShares ?? []).map(s => s.holder);
  if (new Set(holders).size !== holders.length
      || holders.some(h => !sealed.holders.includes(h))) {
    fail('BAD_HOLDER', 'shares must come from distinct named holders of this book');
  }
  const key = combineShares(presentedShares);
  let plain;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(sealed.iv, 'hex'));
    decipher.setAuthTag(Buffer.from(sealed.tag, 'hex'));
    plain = Buffer.concat([decipher.update(Buffer.from(sealed.ciphertext, 'hex')), decipher.final()]);
  } catch { fail('OPEN_FAILED', 'shares do not open this book'); }
  if (sha256(plain) !== sealed.commitment) fail('OPEN_FAILED', 'book commitment mismatch');
  const wanted = new Set(warrant.customerIds);
  const records = JSON.parse(plain.toString()).filter(r => wanted.has(r.customerId));
  const auditHash = sha256(Buffer.from(JSON.stringify({
    commitment: sealed.commitment, holders: [...holders].sort(),
    customerIds: [...wanted].sort((a, b) => a - b),
    reason: warrant.reason.trim(), expiresAt: warrant.expiresAt, records })));
  return { records, sealedCount: sealed.recordCount - records.length, auditHash };
}
