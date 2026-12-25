// Payment Proof Inspector core, added 25 December 2026.
// Paste a transaction, state what was expected, get a verdict that
// checks pool, asset, amount, customer muxed ID, memo, expiry and
// duplication, and recognises a refund for what it is. Pure functions:
// the CLI feeds it chain events, tests feed it hostile ones.
import { parseTransferEvent } from './onetill.mjs';

function asBigInt(v) {
  try { return BigInt(v); } catch { return null; }
}

// expectation: { poolContractId, customerId, amount, asset, memo?,
//                expiresAtLedger?, toleranceStroops? }
// observation: { txHash, ledger?, memo?, events } where events are
// parsed transfer events (see parseTransferEvent) or raw event shapes
// with topics and data, which are parsed here.
export function inspectPayment(observation, expectation, seenTxHashes = new Set()) {
  const checks = {
    duplicate: false, pool: false, customer: false, asset: false,
    amount: false, memo: expectation.memo === undefined, expiry: true,
  };
  const reasons = [];
  if (!observation || typeof observation.txHash !== 'string' || !observation.txHash) {
    return { verdict: 'INVALID', paid: false, checks, reasons: ['missing_tx_hash'] };
  }
  if (seenTxHashes.has(observation.txHash)) {
    checks.duplicate = true;
    return { verdict: 'DUPLICATE', paid: false, checks, reasons: ['tx_already_seen'] };
  }
  const expectedAmount = asBigInt(expectation.amount);
  if (expectedAmount === null || expectedAmount <= 0n) {
    return { verdict: 'INVALID', paid: false, checks, reasons: ['invalid_expectation'] };
  }
  const tolerance = asBigInt(expectation.toleranceStroops ?? 0n) ?? 0n;
  const rawEvents = Array.isArray(observation.events) ? observation.events : [];
  const events = rawEvents
    .map((e, i) => (e && Array.isArray(e.topics)
      ? parseTransferEvent({ ...e, txHash: observation.txHash, eventIndex: i })
      : e))
    .filter(Boolean);
  if (!events.length) {
    return { verdict: 'NO_TRANSFER', paid: false, checks, reasons: ['no_transfer_event'] };
  }
  if (expectation.memo !== undefined) {
    checks.memo = observation.memo !== undefined
      && String(observation.memo) === String(expectation.memo);
    if (!checks.memo) reasons.push('memo_mismatch');
  }
  if (expectation.expiresAtLedger) {
    checks.expiry = Number.isSafeInteger(observation.ledger)
      && observation.ledger <= expectation.expiresAtLedger;
    if (!checks.expiry) reasons.push('expired_or_missing_ledger');
  }

  let bestFailure = null;
  for (const e of events) {
    const amount = asBigInt(e.amount);
    if (amount === null) continue;
    // Refund: funds leaving the pool back out, matching the amount.
    // A refund is never a payment, however exact the amount looks.
    const isRefund = expectation.poolContractId
      && e.from === expectation.poolContractId && e.to !== expectation.poolContractId;
    if (isRefund && amount === expectedAmount) {
      return {
        verdict: 'REFUNDED', paid: false, checks,
        reasons: ['transfer_out_of_pool_matches_amount'], matchedEvent: e,
      };
    }
    const poolOk = !expectation.poolContractId || e.to === expectation.poolContractId;
    const customerOk = e.muxedId !== null && e.muxedId !== undefined
      && String(e.muxedId) === String(expectation.customerId);
    const assetOk = e.asset === expectation.asset;
    const diff = amount > expectedAmount ? amount - expectedAmount : expectedAmount - amount;
    const amountOk = diff <= tolerance;
    if (poolOk && customerOk && assetOk && amountOk && checks.memo && checks.expiry) {
      checks.pool = checks.customer = checks.asset = checks.amount = true;
      return {
        verdict: diff === 0n ? 'PAID' : 'PAID_WITHIN_TOLERANCE',
        paid: true, checks, reasons, matchedEvent: e,
      };
    }
    // Keep the most specific failure: the event that matched most fields.
    const score = [poolOk, customerOk, assetOk, amountOk].filter(Boolean).length;
    if (!bestFailure || score > bestFailure.score) {
      bestFailure = { e, poolOk, customerOk, assetOk, amountOk, amount, score };
    }
  }
  const f = bestFailure;
  checks.pool = f.poolOk; checks.customer = f.customerOk;
  checks.asset = f.assetOk; checks.amount = f.amountOk;
  let verdict;
  if (!checks.memo) verdict = 'MEMO_MISMATCH';
  else if (!checks.expiry) verdict = 'EXPIRED';
  else if (!f.poolOk) verdict = 'WRONG_POOL';
  else if (!f.customerOk) verdict = 'WRONG_CUSTOMER';
  else if (!f.assetOk) verdict = 'WRONG_ASSET';
  else if (f.amount < expectedAmount) verdict = 'PARTIAL_PAYMENT';
  else verdict = 'OVERPAYMENT';
  reasons.push(verdict.toLowerCase());
  return { verdict, paid: false, checks, reasons, matchedEvent: f.e };
}
