// Outage proof till outbox.
//
// A counter cannot stop because the network did. Invoices and payment
// observations are appended to a hash chained outbox while offline,
// the snapshot survives a crash, and recovery replays the chain into
// the books exactly once per event id, however many times recovery
// runs. A tampered, reordered or truncated snapshot is refused whole
// rather than partially applied, so a damaged queue can never quietly
// rewrite the day's takings.
import { createHash } from 'node:crypto';

export class OutboxError extends Error {
  constructor(code, message) { super(message); this.name = 'OutboxError'; this.code = code; }
}
const fail = (c, m) => { throw new OutboxError(c, m); };
const sha256 = s => createHash('sha256').update(s).digest('hex');
const GENESIS = 'onetill-outbox-genesis';

function entryHash(prev, seq, event) {
  return sha256(JSON.stringify([prev, seq, event.id, event.kind,
    event.customerId, String(event.amountStroops), event.asset, event.at]));
}

export function createOutbox() {
  return { version: 1, entries: [], head: GENESIS, applied: [] };
}

export function appendEvent(box, event) {
  if (!box || box.version !== 1 || !Array.isArray(box.entries)) fail('BAD_OUTBOX', 'unknown outbox');
  if (!event || typeof event.id !== 'string' || !event.id.trim()
      || !['invoice', 'payment', 'refund'].includes(event.kind)
      || !Number.isSafeInteger(event.customerId) || event.customerId < 0
      || !/^\d+$/.test(String(event.amountStroops)) || BigInt(event.amountStroops) <= 0n
      || typeof event.asset !== 'string' || !event.asset
      || !Number.isFinite(Date.parse(event.at ?? ''))) {
    fail('BAD_EVENT', 'event needs id, kind, customerId, positive amountStroops, asset and time');
  }
  if (box.entries.some(e => e.event.id === event.id)) {
    return { appended: false, duplicate: true, head: box.head };
  }
  const seq = box.entries.length;
  const clean = { id: event.id.trim(), kind: event.kind, customerId: event.customerId,
    amountStroops: String(event.amountStroops), asset: event.asset, at: event.at };
  const hash = entryHash(box.head, seq, clean);
  box.entries.push({ seq, prev: box.head, hash, event: clean });
  box.head = hash;
  return { appended: true, duplicate: false, head: hash, seq };
}

export function snapshotOutbox(box) {
  return JSON.stringify(box);
}

export function restoreOutbox(snapshot) {
  let box;
  try { box = JSON.parse(snapshot); } catch { fail('BAD_SNAPSHOT', 'snapshot is not JSON'); }
  if (!box || box.version !== 1 || !Array.isArray(box.entries) || !Array.isArray(box.applied)) {
    fail('BAD_SNAPSHOT', 'snapshot shape is wrong');
  }
  let prev = GENESIS; const ids = new Set();
  box.entries.forEach((e, i) => {
    if (e.seq !== i || e.prev !== prev || ids.has(e.event?.id)
        || e.hash !== entryHash(prev, i, e.event ?? {})) {
      fail('CHAIN_BROKEN', `outbox chain broken at entry ${i}`);
    }
    ids.add(e.event.id); prev = e.hash;
  });
  if (box.head !== prev) fail('CHAIN_BROKEN', 'outbox head does not match its chain');
  if (box.applied.some(id => !ids.has(id)) || new Set(box.applied).size !== box.applied.length) {
    fail('CHAIN_BROKEN', 'applied list does not match the chain');
  }
  return box;
}

/** Replay unapplied events exactly once. Safe to run after every crash. */
export function recoverOutbox(box, apply) {
  restoreOutbox(snapshotOutbox(box));
  if (typeof apply !== 'function') fail('BAD_APPLY', 'apply must be a function');
  const done = new Set(box.applied);
  let appliedNow = 0; let skipped = 0;
  for (const e of box.entries) {
    if (done.has(e.event.id)) { skipped++; continue; }
    apply(e.event);
    box.applied.push(e.event.id); done.add(e.event.id); appliedNow++;
  }
  return { appliedNow, skipped, total: box.entries.length, head: box.head };
}

/** Net credited stroops per customer and asset from payment minus refund. */
export function outboxBooks(box) {
  restoreOutbox(snapshotOutbox(box));
  const books = new Map();
  for (const { event } of box.entries) {
    if (event.kind === 'invoice') continue;
    const key = `${event.asset}:${event.customerId}`;
    const delta = BigInt(event.amountStroops) * (event.kind === 'refund' ? -1n : 1n);
    books.set(key, (books.get(key) ?? 0n) + delta);
  }
  return Object.fromEntries([...books].map(([k, v]) => [k, v.toString()]));
}
