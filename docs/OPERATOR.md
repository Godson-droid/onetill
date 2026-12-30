# Operator surface: SDK and signed credit webhooks

Added 25 December 2026. An operator integrating OneTill needs three
calls and one webhook. The SDK in `src/sdk.mjs` is pure computation
over the same core the till and the verifier use. It holds no keys
and moves no funds. Amounts are integer stroops everywhere, never
floats.

## Issue an address, expect a payment, inspect what arrived

```js
import { OneTill } from './src/sdk.mjs';

const till = new OneTill({ poolContractId: 'C...' });

// One W deposit address per customer, derived from the one pool.
const address = till.issueAddress(7);

// State the expectation before the customer pays, then inspect the
// transaction that arrives. Only PAID pays; every refusal names why.
const { expectation } = till.expectPayment({
  customerId: 7,
  amountStroops: 5000000n,
  memo: 'invoice 1042',
});
const verdict = till.inspect(
  { txHash, ledger, memo, events }, expectation, seenTxHashes);
if (verdict.paid) releaseGoods();
else if (verdict.disposition === 'QUARANTINED') holdGoodsForReview(verdict.quarantine);
else showReason(verdict.verdict); // WRONG_ASSET, REFUNDED, ...
```

## Wrong amount quarantine and refunds

A deposit that is the right pool, customer and asset but the wrong
amount is quarantined at invoice level. The inspector verdict is
PARTIAL_PAYMENT or OVERPAYMENT, disposition is QUARANTINED, and the
quarantine object carries expected, received, delta, shortfall and
excess in stroops with an action: hold goods for operator review,
then top up or refund a short payment, refund the excess or credit
it on an overpayment. The till matcher returns the same disposition
and lists every quarantined deposit, including after a later exact
payment pays the invoice. The credit stays in the recomputable
subledger throughout; quarantine holds goods, it never hides money
and it never pays an invoice by itself. A refund back to the payer
is an operator withdrawal inside the active cap; inspecting that
transaction returns REFUNDED, never PAID. Receipts carry verdict,
disposition, action and delta, hash chained like every other
receipt. Proven live on testnet 26 December 2026, evidence
`evidence/security-2026-12-26-073129.json`.

## Recompute the books and verify inclusion

```js
const { credits, report } = till.subledger(depositEvents);
const { rootHash, totalLiabilities, claim } = till.proofFor(credits, 7);
const ok = till.verifyInclusion(claim, rootHash, totalLiabilities);
const { solvent, surplus } = till.solvency(totalLiabilities, pooledBalance);
```

Anyone can run the same recomputation from public deposit events.
That is the point: the operator books stop being a private claim.

## Signed webhook on credit

When a deposit credits a customer, the operator backend receives one
signed POST instead of polling the chain.

Payload, type `deposit.credited`:

```json
{
  "id": "evt_<txHash>_<eventIndex>",
  "type": "deposit.credited",
  "created": 1766700000,
  "data": {
    "pool": "C...",
    "customerId": "7",
    "amountStroops": "5000000",
    "asset": "native",
    "txHash": "abc123",
    "eventIndex": 2,
    "from": "G...",
    "ledger": 12345
  }
}
```

Headers on every delivery:

- `x-onetill-event-id` carries the payload ID. It is deterministic
  from the chain event, so redelivery of the same credit carries the
  same ID and the receiver dedupes on it.
- `x-onetill-timestamp` carries unix seconds at signing time.
- `x-onetill-signature` carries `v1=` plus the hex HMAC SHA256 of
  `timestamp.eventId.body` under the shared secret. Signing the
  timestamp and event ID with the body means a captured request
  cannot be replayed under a fresh timestamp or a new ID.

Send side:

```js
const payload = till.creditWebhook(depositEvent);
await till.deliverWebhook({
  url: 'https://operator.example/onetill/webhook',
  payload,
  secret: process.env.ONETILL_WEBHOOK_SECRET,
});
```

Delivery retries network failure and 5xx responses with exponential
backoff, at most 4 attempts by default, and never retries a 4xx.
Every attempt carries the same event ID, so receiver dedupe makes
redelivery safe. The URL must be https.

Receive side, in the operator backend:

```js
const seenEventIds = new Set(); // persist this store in production
const result = till.verifyWebhook({
  body: rawRequestBody,          // exact bytes, before JSON parsing
  headers: request.headers,
  secret: process.env.ONETILL_WEBHOOK_SECRET,
  seenEventIds,
});
if (!result.ok) return reply(400, result.reason);
creditCustomer(result.payload.data);
return reply(200);
```

Verification refuses, in order: a missing or malformed body, event
ID, timestamp or signature, a timestamp more than 300 seconds from
the receiver clock in either direction, a signature mismatch checked
in constant time, a payload ID that disagrees with the header, and
an event ID already in the dedupe store. A verified event ID is
recorded before the handler runs, so the same delivery replayed
inside the timestamp window is refused as `replayed_event`.
Verification never throws on hostile input; it returns a reason.

Secret discipline: at least 16 characters, generated per operator,
held in the environment, never in the repo. Rotate by accepting the
new secret, then retiring the old one after the retry window passes.

## MCP server for agents

`npm run mcp` runs a Model Context Protocol server over stdio,
newline delimited JSON-RPC 2.0, protocol version 2024-11-05. Tools:
`issue_address`, `expect_payment`, `inspect_payment`,
`inclusion_proof` (build or verify) and `solvency`. Every tool is
pure computation over the SDK core: no keys, no funds moved, no
network. Amounts are integer stroops as strings. A real captured
stdio session, initialize through solvency, is in
`docs/MCP-TRANSCRIPT.md` (26 December 2026).

## x402 style paywall

`npm run x402-demo` serves `/paid` on localhost:8402. Unpaid requests
get HTTP 402 with payment requirements: scheme exact, network
stellar-testnet, the customer W address, exact amount in stroops and
a SEP-7 URI. Pay on testnet, retry with `X-Payment: <txHash>`, and
the endpoint reads the transfer event from public Soroban RPC and
inspects it with the till exact match rule; only PAID serves, and a
spent transaction hash replayed is refused. Honest label: x402 style,
not an official facilitator, testnet only, no customer mainnet money. A real
captured receipt, unpaid 402, paid serve on the 26 December 2026 live
exact transaction, then replay refused, is in
`docs/X402-STYLE-RECEIPT.md`.

## Honest limits

The webhook proves the sender held the secret and the credit event
was not altered or replayed. It does not prove solvency; the
recomputable subledger and anchored root do that. Delivery is at
least once, so receivers must dedupe, which the deterministic event
ID makes one line. One external cold run of the judge path took place on
26 December 2026, testnet only, separate from John paid pilot revenue USD 29; this surface
is proven by the test suite and that run, not by production traffic.
