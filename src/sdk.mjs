// Minimal OneTill operator SDK, added 25 December 2026.
//
// Three calls cover the operator surface: issue a customer deposit
// address, state an expected payment and inspect what arrived, and
// verify a customer inclusion proof against the anchored root. The
// SDK is pure computation over the same core the till and verifier
// use; it holds no keys and moves no funds.
import {
  wAddress, isWAddress, recomputeSubledger, merkleSumTree,
  verifyInclusion, solvency,
} from './onetill.mjs';
import { inspectPayment } from './inspector.mjs';
import { creditWebhookPayload, signWebhook, verifyWebhook, deliverWebhook } from './webhook.mjs';

export class OneTill {
  constructor({ poolContractId, asset = 'native', tokenContractId } = {}) {
    // wAddress validates the pool contract address on first use; check
    // eagerly so a misconfigured operator fails at startup, not at sale.
    wAddress(poolContractId, 0);
    this.poolContractId = poolContractId;
    this.asset = asset;
    // Configure once, enforced on every expectation and subledger by
    // default, so callers cannot forget token authentication.
    this.tokenContractId = tokenContractId;
  }

  // Issue the W deposit address for one customer number.
  issueAddress(customerId) {
    return wAddress(this.poolContractId, customerId);
  }

  isDepositAddress(address) {
    return isWAddress(address);
  }

  // State what a payment must look like before it arrives. Returns the
  // address to show the customer and the expectation to inspect with.
  expectPayment({ customerId, amountStroops, asset, memo, invoiceId, issuedAtLedger, expiresAtLedger, toleranceStroops, tokenContractId, allowUnboundInvoice } = {}) {
    if (issuedAtLedger === undefined && memo === undefined && invoiceId === undefined
      && allowUnboundInvoice !== true) {
      throw new TypeError('expectPayment requires issuedAtLedger (current ledger) or memo/invoiceId binding, or explicit allowUnboundInvoice');
    }
    const amount = BigInt(amountStroops);
    if (amount <= 0n) throw new RangeError('amountStroops must be positive');
    return {
      address: this.issueAddress(customerId),
      expectation: {
        poolContractId: this.poolContractId,
        customerId: String(customerId),
        amount: amount.toString(),
        asset: asset ?? this.asset,
        ...(memo !== undefined ? { memo } : {}),
        ...(invoiceId !== undefined ? { invoiceId } : {}),
        ...(issuedAtLedger !== undefined ? { issuedAtLedger } : {}),
        ...(expiresAtLedger !== undefined ? { expiresAtLedger } : {}),
        ...(toleranceStroops !== undefined ? { toleranceStroops: String(toleranceStroops) } : {}),
        ...((tokenContractId ?? this.tokenContractId) !== undefined
          ? { tokenContractId: tokenContractId ?? this.tokenContractId } : {}),
        ...(allowUnboundInvoice === true ? { allowUnboundInvoice: true } : {}),
      },
    };
  }

  // Inspect an observed transaction against an expectation. Verdicts
  // name the exact failure; only PAID and PAID_WITHIN_TOLERANCE pay.
  inspect(observation, expectation, seenTxHashes) {
    return inspectPayment(observation, expectation, seenTxHashes);
  }

  // Recompute every customer credit from public deposit events.
  subledger(events, options = {}) {
    return recomputeSubledger(events, {
      poolContractId: this.poolContractId,
      asset: options.asset ?? this.asset,
      knownIds: options.knownIds,
      tokenContractId: options.tokenContractId ?? this.tokenContractId,
      allowUnknownIds: options.allowUnknownIds ?? false,
      debits: options.debits ?? [],
    });
  }

  // Build the Merkle sum tree over recomputed credits and take one
  // customer proof out of it.
  proofFor(credits, customerId) {
    const tree = merkleSumTree(credits);
    return {
      rootHash: tree.rootHash,
      totalLiabilities: tree.totalLiabilities.toString(),
      claim: tree.proofFor(customerId),
    };
  }

  // Verify an inclusion claim against an anchored root. False on any
  // malformed field; a proof that cannot be parsed does not verify.
  verifyInclusion(claim, rootHash, totalLiabilities) {
    return verifyInclusion(claim, rootHash, totalLiabilities);
  }

  solvency(totalLiabilities, pooledBalance) {
    const s = solvency(totalLiabilities, pooledBalance);
    return {
      liabilities: s.liabilities.toString(),
      pooled: s.pooled.toString(),
      surplus: s.surplus.toString(),
      solvent: s.solvent,
    };
  }

  // Signed webhook helpers for the operator backend.
  creditWebhook(event, options = {}) {
    return creditWebhookPayload({
      poolContractId: this.poolContractId, asset: this.asset, event, ...options,
    });
  }

  signWebhook(payload, secret, timestamp) {
    return signWebhook({ payload, secret, timestamp });
  }

  verifyWebhook(request) {
    return verifyWebhook(request);
  }

  deliverWebhook(request) {
    return deliverWebhook(request);
  }
}

export { creditWebhookPayload, signWebhook, verifyWebhook, deliverWebhook };
