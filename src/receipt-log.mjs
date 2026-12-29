// Hash chained receipt log, added 25 December 2026.
// Every inspected payment can be appended as a receipt. Each receipt
// commits to the previous receipt hash, so editing, deleting or
// reordering history breaks verification at the exact entry. The log
// also answers the duplicate question: has this transaction already
// been presented as payment?
import { createHash } from 'node:crypto';

const GENESIS = '0'.repeat(64);

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).sort()
      .map(k => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}
const sha256 = text => createHash('sha256').update(text).digest('hex');

export function receiptHash(entry) {
  const { hash, ...unsigned } = entry;
  return sha256(`${entry.prevHash}:${canonical(unsigned)}`);
}

export function appendReceipt(entries, receipt) {
  if (!Array.isArray(entries)) throw new TypeError('entries must be an array');
  if (!receipt || typeof receipt.txHash !== 'string' || !receipt.txHash) {
    throw new TypeError('receipt needs a txHash');
  }
  if (typeof receipt.verdict !== 'string' || !receipt.verdict) {
    throw new TypeError('receipt needs a verdict');
  }
  const prev = entries[entries.length - 1];
  const entry = {
    seq: entries.length,
    prevHash: prev ? prev.hash : GENESIS,
    txHash: receipt.txHash,
    verdict: receipt.verdict,
    customerId: receipt.customerId === undefined ? null : String(receipt.customerId),
    amount: receipt.amount === undefined ? null : String(receipt.amount),
    asset: receipt.asset ?? null,
    disposition: receipt.disposition ?? null,
    action: receipt.action ?? null,
    deltaStroops: receipt.deltaStroops === undefined || receipt.deltaStroops === null
      ? null : String(receipt.deltaStroops),
    at: receipt.at ?? new Date().toISOString(),
  };
  entry.hash = receiptHash(entry);
  return [...entries, entry];
}

export function receiptLogHead(entries) {
  const v = verifyReceiptLog(entries);
  return v.ok ? v.headHash : null;
}
export function verifyReceiptLog(entries, expectedHeadHash) {
  if (!Array.isArray(entries)) return { ok: false, brokenAt: 0, reason: 'not_an_array' };
  let prevHash = GENESIS;
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    if (!e || e.seq !== i) return { ok: false, brokenAt: i, reason: 'sequence_gap' };
    if (e.prevHash !== prevHash) return { ok: false, brokenAt: i, reason: 'prev_hash_mismatch' };
    if (e.hash !== receiptHash(e)) return { ok: false, brokenAt: i, reason: 'hash_mismatch' };
    prevHash = e.hash;
  }
  if (expectedHeadHash !== undefined && expectedHeadHash !== prevHash) {
    return { ok: false, brokenAt: entries.length, reason: 'head_hash_mismatch', headHash: prevHash };
  }
  return { ok: true, entries: entries.length, headHash: prevHash };
}

export function seenTxHashes(entries) {
  return new Set(entries.filter(e => e.verdict === 'PAID' || e.verdict === 'PAID_WITHIN_TOLERANCE')
    .map(e => e.txHash));
}

export function serializeReceiptLog(entries) {
  return entries.map(e => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : '');
}

export function parseReceiptLog(text) {
  return text.split('\n').filter(line => line.trim()).map(line => JSON.parse(line));
}

// Spreadsheet export for merchant reconciliation. Fields are quoted so
// a verdict or identifier can never break a row.
export function serializeReceiptCsv(entries) {
  const cell = v => { const s = String(v ?? ''); const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s; return `"${safe.replaceAll('"', '""')}"`; };
  const rows = entries.map(e => [e.seq, e.txHash, e.verdict, e.customerId, e.amount, e.asset, e.at, e.hash].map(cell).join(','));
  return ['seq,tx_hash,verdict,customer_id,amount_stroops,asset,at,hash', ...rows].join('\n') + '\n';
}
