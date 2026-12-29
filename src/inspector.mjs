// Payment Proof Inspector core, added 25 December 2026.
// Paste a transaction, state what was expected, get a verdict that
// checks pool, asset, amount, customer muxed ID, memo, expiry and
// duplication, and recognises a refund for what it is. Pure functions:
// the CLI feeds it chain events, tests feed it hostile ones.
import { parseTransferEvent, seenRegistry } from './onetill.mjs';

function asBigInt(v) {
  try { return BigInt(v); } catch { return null; }
}

// Disposition is what staff and the operator backend do next, separate
// from the verdict that names what arrived. A wrong amount that is
// otherwise the right pool, customer and asset is real money in the
// pool, so it is quarantined at invoice level: goods stay held, the
// credit stays in the recomputable subledger, and an operator either
// takes a top up, credits the excess, or refunds. It never pays the
// invoice by itself, however close it is.
function dispositionFor(result, expectedAmount, receivedAmount) {
  if (result.paid) return { disposition: 'PAID', action: 'RELEASE_GOODS', quarantine: null };
  if (result.verdict === 'REFUNDED') {
    return {
      disposition: 'REFUNDED',
      action: 'DO_NOT_RELEASE_REFUND_RECOGNISED',
      quarantine: null,
    };
  }
  if ((result.verdict === 'PARTIAL_PAYMENT' || result.verdict === 'OVERPAYMENT')
    && receivedAmount !== null && expectedAmount !== null) {
    const delta = receivedAmount - expectedAmount;
    return {
      disposition: 'QUARANTINED',
      action: delta < 0n
        ? 'HOLD_GOODS_OPERATOR_REVIEW_TOP_UP_OR_REFUND'
        : 'HOLD_GOODS_OPERATOR_REVIEW_REFUND_EXCESS_OR_CREDIT',
      quarantine: {
        expectedStroops: expectedAmount.toString(),
        receivedStroops: receivedAmount.toString(),
        deltaStroops: delta.toString(),
        shortfallStroops: (delta < 0n ? -delta : 0n).toString(),
        excessStroops: (delta > 0n ? delta : 0n).toString(),
      },
    };
  }
  return { disposition: 'REJECTED', action: 'DO_NOT_RELEASE', quarantine: null };
}
function finish(result, expectedAmount = null, receivedAmount = null) {
  return { ...result, ...dispositionFor(result, expectedAmount, receivedAmount) };
}

// expectation: { poolContractId, customerId, amount, asset, memo?,
//                expiresAtLedger?, toleranceStroops? }
// observation: { txHash, ledger?, memo?, events } where events are
// parsed transfer events (see parseTransferEvent) or raw event shapes
// with topics and data, which are parsed here.
export function inspectPayment(observation, expectation, seenTxHashes) {
  const seen = seenRegistry(seenTxHashes);
  const checks = {
    duplicate: false, pool: false, customer: false, asset: false, tokenContract: expectation.tokenContractId === undefined,
    amount: false, memo: expectation.memo === undefined, expiry: true,
  };
  const reasons = [];
  if (!observation || typeof observation.txHash !== 'string' || !observation.txHash) {
    return finish({ verdict: 'INVALID', paid: false, checks, reasons: ['missing_tx_hash'] });
  }
  if (expectation.expiresAtLedger !== undefined && (!Number.isSafeInteger(expectation.expiresAtLedger) || expectation.expiresAtLedger <= 0)) {
    return finish({ verdict: 'INVALID', paid: false, checks, reasons: ['invalid_expiry'] });
  }
  if (seen.has(observation.txHash)) {
    checks.duplicate = true;
    return finish({ verdict: 'DUPLICATE', paid: false, checks, reasons: ['tx_already_seen'] });
  }
  // Invoice binding by default, same rule as the till matcher.
  if (expectation.issuedAtLedger === undefined
    && expectation.invoiceId === undefined && expectation.memo === undefined
    && expectation.allowUnboundInvoice !== true) {
    return finish({ verdict: 'UNBOUND_INVOICE', paid: false, checks, reasons: ['unbound_invoice'] });
  }
  const expectedAmount = asBigInt(expectation.amount);
  if (expectedAmount === null || expectedAmount <= 0n) {
    return finish({ verdict: 'INVALID', paid: false, checks, reasons: ['invalid_expectation'] });
  }
  const tolerance = asBigInt(expectation.toleranceStroops ?? 0n);
  if (tolerance === null || tolerance < 0n) {
    return finish({ verdict: 'INVALID', paid: false, checks, reasons: ['invalid_tolerance'] }, expectedAmount);
  }
  if (tolerance > 0n) reasons.push('nonzero_tolerance_configured');
  const rawEvents = Array.isArray(observation.events) ? observation.events : [];
  const events = rawEvents
    .map((e, i) => (e && Array.isArray(e.topics)
      ? parseTransferEvent({ ...e, txHash: observation.txHash, eventIndex: i })
      : e))
    .filter(Boolean);
  if (!events.length) {
    return finish({ verdict: 'NO_TRANSFER', paid: false, checks, reasons: ['no_transfer_event'] }, expectedAmount);
  }
  if (expectation.memo !== undefined) {
    checks.memo = observation.memo !== undefined
      && String(observation.memo) === String(expectation.memo);
    if (!checks.memo) reasons.push('memo_mismatch');
  }
  if (expectation.expiresAtLedger || expectation.issuedAtLedger !== undefined) {
    checks.expiry = Number.isSafeInteger(observation.ledger)
      && (expectation.issuedAtLedger === undefined || observation.ledger >= expectation.issuedAtLedger)
      && (!expectation.expiresAtLedger || observation.ledger <= expectation.expiresAtLedger);
    if (!checks.expiry) reasons.push('outside_invoice_ledger_window');
  }
  const boundId = expectation.invoiceId ?? expectation.memo;
  if (boundId !== undefined && expectation.memo === undefined) {
    checks.memo = String(observation.invoiceId ?? observation.memo ?? '') === String(boundId);
    if (!checks.memo) reasons.push('invoice_binding_mismatch');
  }

  let bestFailure = null;
  let refundCandidate = null;
  for (const e of events) {
    if (Number.isSafeInteger(e.eventIndex) && seen.has(`${observation.txHash}:${e.eventIndex}`)) continue;
    const amount = asBigInt(e.amount);
    if (amount === null || amount <= 0n) continue;
    // Refund candidate (hardening): funds leaving the pool, exact amount
    // and asset, recipient and customer checked when known. It never
    // returns early, so it cannot mask a genuine payment later in the
    // same transaction.
    const isRefund = expectation.poolContractId
      && e.from === expectation.poolContractId && e.to !== expectation.poolContractId
      && e.asset === expectation.asset
      && (expectation.refundRecipient === undefined || e.to === expectation.refundRecipient)
      && (e.muxedId === null || e.muxedId === undefined
        || String(e.muxedId) === String(expectation.customerId));
    if (isRefund && amount === expectedAmount && !refundCandidate) {
      refundCandidate = { e, amount };
      continue;
    }
    const poolOk = !expectation.poolContractId || e.to === expectation.poolContractId;
    const customerOk = e.muxedId !== null && e.muxedId !== undefined
      && String(e.muxedId) === String(expectation.customerId);
    const assetOk = e.asset === expectation.asset;
    const tokenOk = expectation.tokenContractId === undefined
      || (e.contractId ?? e.contract_id ?? null) === expectation.tokenContractId;
    const diff = amount > expectedAmount ? amount - expectedAmount : expectedAmount - amount;
    const amountOk = diff <= tolerance;
    if (poolOk && customerOk && assetOk && tokenOk && amountOk && checks.memo && checks.expiry) {
      checks.pool = checks.customer = checks.asset = checks.amount = checks.tokenContract = true;
      seen.add(Number.isSafeInteger(e.eventIndex) ? `${observation.txHash}:${e.eventIndex}` : observation.txHash);
      return finish({
        verdict: diff === 0n ? 'PAID' : 'PAID_WITHIN_TOLERANCE',
        paid: true, checks, reasons, matchedEvent: e,
      }, expectedAmount, amount);
    }
    // Keep the most specific failure: the event that matched most fields.
    const score = [poolOk, customerOk, assetOk, tokenOk, amountOk].filter(Boolean).length;
    if (!bestFailure || score > bestFailure.score) {
      bestFailure = { e, poolOk, customerOk, assetOk, tokenOk, amountOk, amount, score };
    }
  }
  if (!bestFailure && refundCandidate) {
    return finish({
      verdict: 'REFUNDED', paid: false, checks,
      reasons: ['transfer_out_of_pool_matches_amount_and_asset'],
      matchedEvent: refundCandidate.e,
    }, expectedAmount, refundCandidate.amount);
  }
  if (!bestFailure && events.every(e => Number.isSafeInteger(e.eventIndex) && seen.has(`${observation.txHash}:${e.eventIndex}`))) {
    checks.duplicate = true;
    return finish({ verdict: 'DUPLICATE', paid: false, checks, reasons: ['event_already_seen'] }, expectedAmount);
  }
  if (!bestFailure) {
    // Hardening: every event malformed is an INVALID verdict, not a crash.
    return finish({
      verdict: 'INVALID', paid: false, checks,
      reasons: [...reasons, 'all_events_malformed'],
    }, expectedAmount);
  }
  const f = bestFailure;
  checks.pool = f.poolOk; checks.customer = f.customerOk;
  checks.asset = f.assetOk; checks.amount = f.amountOk; checks.tokenContract = f.tokenOk;
  let verdict;
  if (!checks.memo) verdict = 'MEMO_MISMATCH';
  else if (!checks.expiry) verdict = 'EXPIRED';
  else if (!f.poolOk) verdict = 'WRONG_POOL';
  else if (!f.customerOk) verdict = 'WRONG_CUSTOMER';
  else if (!f.assetOk) verdict = 'WRONG_ASSET';
  else if (!f.tokenOk) verdict = 'WRONG_TOKEN_CONTRACT';
  else if (f.amount < expectedAmount) verdict = 'PARTIAL_PAYMENT';
  else verdict = 'OVERPAYMENT';
  reasons.push(verdict.toLowerCase());
  return finish({ verdict, paid: false, checks, reasons, matchedEvent: f.e }, expectedAmount, f.amount);
}
