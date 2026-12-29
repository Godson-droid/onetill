// x402 style paywall for OneTill, added 26 December 2026.
//
// Honest label: this is x402 style, not the official x402 facilitator
// protocol. An unpaid request gets HTTP 402 with payment requirements
// naming the customer W address, exact amount and a SEP-7 URI. The
// client pays on Stellar testnet, then retries with the transaction
// hash in the X-Payment header; the endpoint inspects that transaction
// with the same exact match inspector as the till and only then
// serves. Replay of a spent transaction hash is refused. Testnet
// only, no real money, no facilitator claimed.
import { OneTill } from './sdk.mjs';
import { sep7PayUri } from './sep7.mjs';

export function paymentRequirements({ poolContractId, customerId, amountStroops, asset = 'native', assetCode = 'XLM', assetIssuer = null, resource = '/paid', issuedAtLedger, memo, invoiceId, tokenContractId, allowUnboundInvoice } = {}) {
  const till = new OneTill({ poolContractId, asset, tokenContractId });
  const { address, expectation } = till.expectPayment({ customerId, amountStroops, asset, issuedAtLedger, memo, invoiceId: invoiceId ?? resource, tokenContractId, allowUnboundInvoice });
  return {
    x402Version: 1,
    style: 'x402-style, OneTill testnet, not an official facilitator',
    accepts: [{
      scheme: 'exact',
      network: 'stellar-testnet',
      resource,
      payTo: address,
      poolContractId,
      customerId: String(customerId),
      amountStroops: String(amountStroops),
      asset,
      sep7: sep7PayUri({ destination: address, amountStroops, assetCode, assetIssuer }),
      expectation,
    }],
  };
}

// Decide one request. headers carry x-payment with the paid tx hash;
// observation is that transaction read from chain by the caller, so
// this stays pure and testable. seenTxHashes is the spent store.
export function handlePaywall({ requirements, headers = {}, observation = null, seenTxHashes = new Set(), resource } = {}) {
  const req = requirements?.accepts?.[0];
  if (!req) return { status: 500, body: { error: 'paywall misconfigured' } };
  if (resource !== undefined && req.resource !== resource) return { status: 402, body: { error: 'resource_mismatch' } };
  const txHash = headers['x-payment'] ?? headers['X-Payment'];
  if (!txHash) {
    return { status: 402, headers: { 'content-type': 'application/json' }, body: requirements };
  }
  if (!observation || observation.txHash !== txHash) {
    return { status: 402, body: { ...requirements, error: 'payment transaction not found on chain' } };
  }
  const till = new OneTill({ poolContractId: req.poolContractId, asset: req.asset });
  const verdict = till.inspect({ ...observation, invoiceId: req.resource }, req.expectation, seenTxHashes);
  if (!verdict.paid) {
    return { status: 402, body: { ...requirements, error: verdict.verdict, reasons: verdict.reasons } };
  }
  if (seenTxHashes instanceof Set) seenTxHashes.add(txHash);
  else if (Array.isArray(seenTxHashes) && !seenTxHashes.includes(txHash)) seenTxHashes.push(txHash);
  return { status: 200, body: { paid: true, verdict: verdict.verdict, txHash, customerId: req.customerId } };
}
