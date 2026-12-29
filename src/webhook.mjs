// Signed credit webhooks for operators, added 25 December 2026.
//
// When a deposit credits a customer, the operator backend receives one
// signed POST instead of polling the chain. The signature is HMAC
// SHA256 over "timestamp.eventId.body", so a captured request cannot be
// replayed with a fresh timestamp, and the event ID is deterministic
// from the chain event (txHash and event index), so redelivery of the
// same credit carries the same ID and the receiver can dedupe on it.
// Verification refuses stale timestamps, unknown or replayed event IDs
// and any signature mismatch, in constant time.
import { createHmac, timingSafeEqual } from 'node:crypto';

export const WEBHOOK_TOLERANCE_SECONDS = 300;

function requireSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new TypeError('webhook secret must be a string of at least 16 characters');
  }
  return secret;
}

// Build the credit payload from one attributed deposit event. Amounts
// stay integer stroops as strings, never floats.
export function creditWebhookPayload({ poolContractId, asset, tokenContractId, event, creditedAt, seenEventIds } = {}) {
  if (!event || typeof event.txHash !== 'string' || !event.txHash) {
    throw new TypeError('event.txHash is required');
  }
  if (!Number.isSafeInteger(event.eventIndex) || event.eventIndex < 0) {
    throw new TypeError('event.eventIndex must be a non negative integer');
  }
  if (event.muxedId === null || event.muxedId === undefined) {
    throw new TypeError('only attributed deposits credit a customer');
  }
  const amount = BigInt(event.amount);
  if (amount <= 0n) throw new RangeError('amount must be positive');
  // Audit M6: payload must match claimed pool, asset and token contract.
  if (poolContractId && event.to && event.to !== poolContractId) throw new TypeError('event pool mismatch');
  if (asset && event.asset && event.asset !== asset) throw new TypeError('event asset mismatch');
  if (tokenContractId && (event.contractId ?? event.contract_id ?? null) !== tokenContractId) throw new TypeError('event token contract mismatch');
  const eventId = `evt_${event.txHash}_${event.eventIndex}`;
  if (seenEventIds) {
    if (seenEventIds.has(eventId)) throw new TypeError('event already credited');
    seenEventIds.add(eventId);
  }
  return {
    id: eventId,
    type: 'deposit.credited',
    created: creditedAt ?? Math.floor(Date.now() / 1000),
    data: {
      pool: poolContractId ?? event.to ?? null,
      customerId: String(event.muxedId),
      amountStroops: amount.toString(),
      asset: asset ?? event.asset ?? null,
      txHash: event.txHash,
      eventIndex: event.eventIndex,
      from: event.from ?? null,
      ledger: Number.isSafeInteger(event.ledger) ? event.ledger : null,
    },
  };
}

export function signWebhook({ payload, secret, timestamp } = {}) {
  requireSecret(secret);
  if (!payload || typeof payload.id !== 'string' || !payload.id) {
    throw new TypeError('payload.id is required');
  }
  const ts = timestamp ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(ts) || ts <= 0) throw new TypeError('timestamp must be unix seconds');
  const body = JSON.stringify(payload);
  const signature = createHmac('sha256', secret)
    .update(`${ts}.${payload.id}.${body}`)
    .digest('hex');
  return {
    body,
    headers: {
      'content-type': 'application/json',
      'x-onetill-event-id': payload.id,
      'x-onetill-timestamp': String(ts),
      'x-onetill-signature': `v1=${signature}`,
    },
  };
}

// Verify one received webhook. seenEventIds is the receiver dedupe
// store (a Set, or anything with has and add); a verified event ID is
// recorded, so the same delivery replayed later is refused even inside
// the timestamp window. Returns { ok, reason, payload } and never
// throws on hostile input.
export function verifyWebhook({
  body, headers = {}, secret, seenEventIds, allowNoSeenStore = false,
  now = Math.floor(Date.now() / 1000),
  toleranceSeconds = WEBHOOK_TOLERANCE_SECONDS,
} = {}) {
  const fail = reason => ({ ok: false, reason, payload: null });
  try { requireSecret(secret); } catch { return fail('bad_secret'); }
  if (typeof body !== 'string' || !body) return fail('missing_body');
  const get = name => headers[name] ?? headers[name.toLowerCase()];
  const eventId = get('x-onetill-event-id');
  const timestamp = Number(get('x-onetill-timestamp'));
  const signature = get('x-onetill-signature');
  if (typeof eventId !== 'string' || !eventId) return fail('missing_event_id');
  if (!Number.isSafeInteger(timestamp) || timestamp <= 0) return fail('bad_timestamp');
  if (Math.abs(now - timestamp) > toleranceSeconds) return fail('stale_timestamp');
  if (typeof signature !== 'string' || !/^v1=[0-9a-f]{64}$/.test(signature)) {
    return fail('bad_signature_format');
  }
  const expected = createHmac('sha256', secret)
    .update(`${timestamp}.${eventId}.${body}`)
    .digest();
  const presented = Buffer.from(signature.slice(3), 'hex');
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return fail('signature_mismatch');
  }
  let payload;
  try { payload = JSON.parse(body); } catch { return fail('bad_json'); }
  if (!payload || payload.id !== eventId) return fail('event_id_mismatch');
  if (!seenEventIds && !allowNoSeenStore) return fail('missing_seen_store');
  if (seenEventIds) {
    if (seenEventIds.has(eventId)) return fail('replayed_event');
    seenEventIds.add(eventId);
  }
  return { ok: true, reason: 'verified', payload };
}

// Deliver one signed webhook with bounded retries. Retries only on
// network failure and 5xx, with exponential backoff; a 4xx is the
// receiver refusing the event and is never retried. Every attempt
// carries the same event ID, so receiver dedupe makes redelivery safe.
export async function deliverWebhook({
  url, payload, secret, fetchImpl = globalThis.fetch,
  maxAttempts = 4, sleep = ms => new Promise(r => setTimeout(r, ms)),
} = {}) {
  if (typeof url !== 'string' || !/^https:\/\//.test(url)) {
    throw new TypeError('webhook url must be https');
  }
  const host = new URL(url).hostname.toLowerCase();
  if (host === 'localhost' || host.endsWith('.local') || /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.|::1|0\.)/.test(host)) {
    throw new TypeError('webhook url host not allowed');
  }
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > 8) {
    throw new RangeError('maxAttempts must be between 1 and 8');
  }
  let lastError = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const { body, headers } = signWebhook({ payload, secret });
    try {
      const res = await fetchImpl(url, { method: 'POST', headers, body, redirect: 'manual', signal: AbortSignal.timeout(10000) });
      if (res.status >= 200 && res.status < 300) {
        return { delivered: true, attempts: attempt, status: res.status };
      }
      lastError = new Error(`receiver returned ${res.status}`);
      if (res.status < 500) {
        return { delivered: false, attempts: attempt, status: res.status, error: lastError.message };
      }
    } catch (err) {
      lastError = err;
    }
    if (attempt < maxAttempts) await sleep(250 * 2 ** (attempt - 1));
  }
  return { delivered: false, attempts: maxAttempts, status: null, error: lastError?.message ?? 'unknown' };
}
