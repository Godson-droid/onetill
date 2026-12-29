// Frontier closures, 29 Dec 2026. Six rival strengths joined into the
// merchant book: exact landing payment links, passkey style device keys
// with a sponsored relayer, no wallet heartbeat liveness, postdated
// cheques that cannot bounce, offline signed QR slips verified with zero
// network, and on arrival rules. Testnet and local proof only. No
// mainnet, no anchor payout, no bank rail is claimed anywhere here.
import { createHash, generateKeyPairSync, sign, verify, randomBytes } from 'node:crypto';

const sha = (s) => createHash('sha256').update(s).digest('hex');
const canon = (o) => JSON.stringify(o, Object.keys(o).sort());
const big = (v, name) => { const b = BigInt(v); if (b < 0n) throw new Error(`${name} negative`); return b; };

// 1. Exact landing payment link (Corridor strength). Quote the send
// amount so the merchant receives exactly the invoice after percentage
// and flat fees and an FX rate, with expiry. Under or over landing is
// refused, never rounded into PAID.
export function quoteExactLanding({ invoiceStroops, feeBps = 0, flatFeeStroops = 0, fxNumerator = 1, fxDenominator = 1, expiresAt, now = Date.now() }) {
  const inv = big(invoiceStroops, 'invoice'); if (inv === 0n) throw new Error('invoice zero');
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps >= 10000) throw new Error('feeBps range');
  const flat = big(flatFeeStroops, 'flat');
  const num = big(fxNumerator, 'fxNum'), den = big(fxDenominator, 'fxDen');
  if (num === 0n || den === 0n) throw new Error('fx zero');
  if (!(expiresAt > now)) throw new Error('quote expired');
  // landed = floor(send * num / den) - floor(send*feeBps/10000) - flat = inv
  // Solve by binary search for the smallest send landing exactly inv.
  let lo = 1n, hi = (inv + flat + 10000n) * den * 2n + 100000n;
  const landed = (send) => (send * num) / den - (send * BigInt(feeBps)) / 10000n - flat;
  while (lo < hi) { const mid = (lo + hi) / 2n; if (landed(mid) < inv) lo = mid + 1n; else hi = mid; }
  // FX steps can skip a value, so the quote names the residual returned
  // to the payer. Net landing is exact, never rounded into PAID.
  const residual = landed(lo) - inv;
  const quote = { invoiceStroops: inv.toString(), sendStroops: lo.toString(), residualStroops: residual.toString(), feeBps, flatFeeStroops: flat.toString(), fxNumerator: num.toString(), fxDenominator: den.toString(), expiresAt };
  return { ...quote, quoteId: sha(canon(quote)) };
}
export function settleExactLanding(quote, landedStroops, now = Date.now()) {
  if (now > quote.expiresAt) return { verdict: 'EXPIRED', paid: false };
  const landed = big(landedStroops, 'landed') - big(quote.residualStroops ?? 0, 'residual'), inv = big(quote.invoiceStroops, 'invoice');
  if (landed < inv) return { verdict: 'SHORT', paid: false, shortBy: (inv - landed).toString() };
  if (landed > inv) return { verdict: 'OVER', paid: false, overBy: (landed - inv).toString() };
  return { verdict: 'PAID', paid: true };
}

// 2. Passkey style device key plus sponsored relayer (Inlet strength).
// A device Ed25519 key answers a one time challenge, so signup needs no
// seed phrase handling in the till flow. The relayer sponsors the fee
// only for an exact, unexpired, unreplayed invoice under its cap. This
// is the authorisation layer; it is not a claim of WebAuthn attestation.
export function createDeviceKey() {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  return { publicKeyPem: publicKey.export({ type: 'spki', format: 'pem' }).toString(),
           privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
}
export function deviceChallenge() { return randomBytes(32).toString('hex'); }
export function answerChallenge(privateKeyPem, challenge) {
  return sign(null, Buffer.from(challenge, 'hex'), privateKeyPem).toString('hex');
}
export function verifyDevice(publicKeyPem, challenge, signatureHex) {
  try { return verify(null, Buffer.from(challenge, 'hex'), publicKeyPem, Buffer.from(signatureHex, 'hex')); }
  catch { return false; }
}
export function relayerSponsor({ invoice, feeStroops, capStroops, seen = new Set(), now = Date.now() }) {
  if (seen.has(invoice.id)) return { sponsored: false, reason: 'REPLAY' };
  if (now > invoice.expiresAt) return { sponsored: false, reason: 'EXPIRED' };
  if (big(feeStroops, 'fee') > big(capStroops, 'cap')) return { sponsored: false, reason: 'FEE_OVER_CAP' };
  if (big(invoice.amountStroops, 'amount') === 0n) return { sponsored: false, reason: 'ZERO_INVOICE' };
  seen.add(invoice.id);
  return { sponsored: true, invoiceId: invoice.id, feeStroops: String(feeStroops), seen };
}

// 3. Heartbeat liveness (ClearExit strength). Signed, hash chained
// beats; a missed window or a broken chain raises the alarm instead of
// silently trusting a dead keeper.
export function heartbeat(privateKeyPem, { seq, at, prevHash = 'GENESIS' }) {
  const body = { seq, at, prevHash };
  return { ...body, hash: sha(canon(body)), signature: sign(null, Buffer.from(canon(body)), privateKeyPem).toString('hex') };
}
export function verifyHeartbeatChain(beats, publicKeyPem, { maxGapMs, now = Date.now() }) {
  let prev = 'GENESIS', prevAt = null;
  for (const b of beats) {
    if (b.prevHash !== prev) return { alive: false, reason: 'CHAIN_BREAK', seq: b.seq };
    if (b.hash !== sha(canon({ seq: b.seq, at: b.at, prevHash: b.prevHash }))) return { alive: false, reason: 'HASH_MISMATCH', seq: b.seq };
    try { if (!verify(null, Buffer.from(canon({ seq: b.seq, at: b.at, prevHash: b.prevHash })), publicKeyPem, Buffer.from(b.signature, 'hex'))) return { alive: false, reason: 'BAD_SIGNATURE', seq: b.seq }; }
    catch { return { alive: false, reason: 'BAD_SIGNATURE', seq: b.seq }; }
    if (prevAt !== null && b.at - prevAt > maxGapMs) return { alive: false, reason: 'GAP', seq: b.seq };
    prev = b.hash; prevAt = b.at;
  }
  if (prevAt === null) return { alive: false, reason: 'NO_BEATS' };
  if (now - prevAt > maxGapMs) return { alive: false, reason: 'STALE', lastAt: prevAt };
  return { alive: true, beats: beats.length, head: prev };
}

// 4. Postdated cheque that cannot bounce (Postdated strength). Face
// value is locked in escrow at issue, so early cashing at a discount
// and settlement at maturity are both bounded by the lock.
export function issueCheque({ id, faceStroops, escrowStroops, maturesAt, discountBpsPerDay = 10 }) {
  const face = big(faceStroops, 'face'), escrow = big(escrowStroops, 'escrow');
  if (face === 0n) throw new Error('face zero');
  if (escrow < face) throw new Error('escrow below face, cheque could bounce, refused');
  return { id, faceStroops: face.toString(), escrowStroops: escrow.toString(), maturesAt, discountBpsPerDay, state: 'LOCKED' };
}
export function cashChequeEarly(cheque, now = Date.now()) {
  if (cheque.state !== 'LOCKED') return { ok: false, reason: 'NOT_LOCKED' };
  const days = Math.max(0, Math.ceil((cheque.maturesAt - now) / 86400000));
  const face = big(cheque.faceStroops, 'face');
  const discount = (face * BigInt(Math.min(9999, cheque.discountBpsPerDay * days))) / 10000n;
  const payout = face - discount;
  if (payout <= 0n || payout > big(cheque.escrowStroops, 'escrow')) return { ok: false, reason: 'PAYOUT_OUT_OF_ESCROW' };
  return { ok: true, payoutStroops: payout.toString(), discountStroops: discount.toString(), daysEarly: days, state: 'CASHED_EARLY' };
}
export function settleCheque(cheque, now = Date.now()) {
  if (cheque.state !== 'LOCKED') return { ok: false, reason: 'NOT_LOCKED' };
  if (now < cheque.maturesAt) return { ok: false, reason: 'NOT_MATURE' };
  return { ok: true, payoutStroops: cheque.faceStroops, state: 'SETTLED' };
}

// 5. Offline signed QR slip (NoSignal strength). The slip carries its
// own signature and balance hold, so a till with zero network verifies
// it, refuses replay and overspend, and reconciles when back online.
export function issueOfflineSlip(privateKeyPem, { id, payer, payee, amountStroops, balanceStroops, expiresAt, nonce }) {
  const amt = big(amountStroops, 'amount'), bal = big(balanceStroops, 'balance');
  if (amt === 0n || amt > bal) throw new Error('slip amount outside balance hold');
  const body = { id, payer, payee, amountStroops: amt.toString(), balanceStroops: bal.toString(), expiresAt, nonce };
  const signature = sign(null, Buffer.from(canon(body)), privateKeyPem).toString('hex');
  return { ...body, signature, qr: `onetill-slip:${Buffer.from(JSON.stringify({ ...body, signature })).toString('base64url')}` };
}
export function verifyOfflineSlip(qrOrSlip, publicKeyPem, { seen = new Set(), spentStroops = 0, now = Date.now() } = {}) {
  let slip = qrOrSlip;
  if (typeof qrOrSlip === 'string') {
    if (!qrOrSlip.startsWith('onetill-slip:')) return { ok: false, reason: 'BAD_QR' };
    try { slip = JSON.parse(Buffer.from(qrOrSlip.slice(13), 'base64url').toString()); } catch { return { ok: false, reason: 'BAD_QR' }; }
  }
  const { signature, qr, ...body } = slip;
  try { if (!verify(null, Buffer.from(canon(body)), publicKeyPem, Buffer.from(signature, 'hex'))) return { ok: false, reason: 'BAD_SIGNATURE' }; }
  catch { return { ok: false, reason: 'BAD_SIGNATURE' }; }
  if (now > body.expiresAt) return { ok: false, reason: 'EXPIRED' };
  if (seen.has(body.id)) return { ok: false, reason: 'REPLAY' };
  if (big(spentStroops, 'spent') + big(body.amountStroops, 'amount') > big(body.balanceStroops, 'balance')) return { ok: false, reason: 'OVERSPEND' };
  seen.add(body.id);
  return { ok: true, slipId: body.id, amountStroops: body.amountStroops, seen };
}

// 6. On arrival rules (Doorbell strength). Every credited deposit runs
// the operator rules in order: quarantine wrong asset, split, sweep
// above a threshold, notify. Splits always sum to the deposit.
export function applyArrivalRules(deposit, rules) {
  const amt = big(deposit.amountStroops, 'amount');
  const actions = [];
  if (rules.expectedAsset && deposit.asset !== rules.expectedAsset) {
    return { verdict: 'QUARANTINED', actions: [{ type: 'QUARANTINE', amountStroops: amt.toString(), reason: 'WRONG_ASSET' }] };
  }
  let remaining = amt;
  for (const split of rules.splits ?? []) {
    if (!Number.isInteger(split.bps) || split.bps < 0 || split.bps > 10000) throw new Error('split bps range');
    const part = (amt * BigInt(split.bps)) / 10000n;
    if (part > remaining) throw new Error('splits exceed deposit');
    remaining -= part;
    actions.push({ type: 'SPLIT', to: split.to, amountStroops: part.toString() });
  }
  if (rules.sweepAboveStroops !== undefined && remaining > big(rules.sweepAboveStroops, 'sweep')) {
    const sweep = remaining - big(rules.sweepAboveStroops, 'sweep');
    actions.push({ type: 'SWEEP', to: rules.sweepTo, amountStroops: sweep.toString() });
    remaining -= sweep;
  }
  actions.push({ type: 'CREDIT', to: deposit.customerId, amountStroops: remaining.toString() });
  if (rules.notify) actions.push({ type: 'NOTIFY', channel: rules.notify, customerId: deposit.customerId });
  const moved = actions.filter(a => a.amountStroops).reduce((s, a) => s + BigInt(a.amountStroops), 0n);
  if (moved !== amt) throw new Error('arrival rules do not reconcile');
  return { verdict: 'CREDITED', actions, reconciles: true };
}
