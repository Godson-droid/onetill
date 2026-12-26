// OneTill core: W address generation, deposit attribution, recomputable
// subledger, Merkle sum tree liabilities, solvency, withdrawal caps and
// till invoice matching. Pure functions where possible so anyone can
// recompute the same numbers from public chain events.
//
// Input discipline: every value that can move a balance is range checked
// before it is used. Amounts must be positive i128 stroops, customer IDs
// must fit u64, and malformed events are refused and counted, never
// credited and never allowed to crash a recomputation. A verifier that
// throws on hostile input is a verifier an operator can silence.
import { createHash } from 'node:crypto';
import { encodeMuxedContractAddress, StrKey } from '@stellar/stellar-sdk';

const U64_MAX = (1n << 64n) - 1n;
const I128_MAX = (1n << 127n) - 1n;

function toBigIntStrict(value, name) {
  if (typeof value === 'bigint') return value;
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value);
  if (typeof value === 'string' && /^-?\d+$/.test(value)) return BigInt(value);
  throw new TypeError(`${name} must be an integer`);
}
function customerId(value) {
  const id = toBigIntStrict(value, 'customerId');
  if (id < 0n || id > U64_MAX) throw new RangeError('customerId outside u64 range');
  return id;
}
function positiveAmount(value, name = 'amount') {
  const amount = toBigIntStrict(value, name);
  if (amount <= 0n) throw new RangeError(`${name} must be positive`);
  if (amount > I128_MAX) throw new RangeError(`${name} outside i128 range`);
  return amount;
}
function balanceAmount(value, name = 'balance') {
  const amount = toBigIntStrict(value, name);
  if (amount < 0n) throw new RangeError(`${name} must not be negative`);
  if (amount > I128_MAX) throw new RangeError(`${name} outside i128 range`);
  return amount;
}

export function wAddress(poolContractId, id) {
  if (!StrKey.isValidContract(poolContractId)) {
    throw new TypeError('poolContractId must be a valid contract address');
  }
  return encodeMuxedContractAddress(poolContractId, customerId(id).toString());
}
export function isWAddress(a) {
  return typeof a === 'string' && StrKey.isValidMuxedContract(a);
}

// Parse one SAC transfer contract event (SDK 17 shape, topics/data already
// run through scValToNative by the caller or supplied as plain values).
// Returns null for non transfer events and for malformed or non positive
// transfers, so a hostile or corrupted event can neither credit a
// customer nor abort the whole recomputation.
export function parseTransferEvent(event) {
  if (!event || typeof event !== 'object') return null;
  const { topics, data, txHash, eventIndex } = event;
  if (!Array.isArray(topics) || topics.length < 4 || topics[0] !== 'transfer') return null;
  if (typeof txHash !== 'string' || txHash.length === 0) return null;
  if (!Number.isSafeInteger(eventIndex) || eventIndex < 0) return null;
  const [, from, to, asset] = topics;
  if (typeof from !== 'string' || typeof to !== 'string' || typeof asset !== 'string') return null;
  try {
    if (data && typeof data === 'object' && 'to_muxed_id' in data) {
      return {
        txHash, eventIndex, from, to, asset,
        amount: positiveAmount(data.amount),
        muxedId: customerId(data.to_muxed_id),
      };
    }
    // Plain C/G destination: no customer ID, classified unallocated.
    return { txHash, eventIndex, from, to, asset, amount: positiveAmount(data), muxedId: null };
  } catch {
    return null;
  }
}

// Recompute customer credits from deposit events. Idempotent: the same
// (txHash, eventIndex) ingested twice credits once. When asset is given,
// deposits of any other asset are refused and counted, so a second asset
// sent to the same W addresses can never inflate liabilities in the
// anchored asset. Malformed entries are refused and counted as invalid.
export function recomputeSubledger(events, { poolContractId, knownIds, asset } = {}) {
  if (!Array.isArray(events)) throw new TypeError('events must be an array');
  const seen = new Set();
  const credits = new Map(); // muxedId string -> BigInt stroops
  const report = {
    credited: 0, duplicates: 0, unallocated: 0, unknownId: 0,
    wrongPool: 0, wrongAsset: 0, invalid: 0,
  };
  for (const e of events) {
    let amount; let id = null;
    try {
      if (!e || typeof e.txHash !== 'string' || e.txHash.length === 0) throw new TypeError('txHash');
      if (!Number.isSafeInteger(e.eventIndex) || e.eventIndex < 0) throw new TypeError('eventIndex');
      amount = positiveAmount(e.amount);
      if (e.muxedId !== null && e.muxedId !== undefined) id = customerId(e.muxedId);
    } catch {
      report.invalid++; continue;
    }
    const key = `${e.txHash}:${e.eventIndex}`;
    if (seen.has(key)) { report.duplicates++; continue; }
    seen.add(key);
    if (e.to !== poolContractId) { report.wrongPool++; continue; }
    if (asset !== undefined && e.asset !== asset) { report.wrongAsset++; continue; }
    if (id === null) { report.unallocated++; continue; }
    const idKey = id.toString();
    if (knownIds && !knownIds.has(idKey)) { report.unknownId++; continue; }
    const next = (credits.get(idKey) ?? 0n) + amount;
    if (next > I128_MAX) { report.invalid++; continue; }
    credits.set(idKey, next);
    report.credited++;
  }
  return { credits, report };
}

const sha = buf => createHash('sha256').update(buf).digest();
const u64be = n => { const b = Buffer.alloc(8); b.writeBigUInt64BE(customerId(n)); return b; };
const i128be = n => {
  let v = balanceAmount(n, 'value'); const b = Buffer.alloc(16);
  for (let i = 15; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
};

// Merkle sum tree over (customerId, balance). Leaf hash commits to both,
// internal nodes carry the sum, so the root commits to every balance and
// to total liabilities at once. Duplicate IDs under different spellings
// (for example "01" and "1") are refused rather than double counted,
// negative balances are refused, and the total must fit i128 because
// that is what the pool contract anchors.
export function merkleSumTree(credits) {
  if (!(credits instanceof Map)) throw new TypeError('credits must be a Map');
  const seenIds = new Set();
  const entries = [...credits.entries()].map(([id, bal]) => {
    const cid = customerId(id);
    if (seenIds.has(cid.toString())) throw new Error(`duplicate customer id ${cid}`);
    seenIds.add(cid.toString());
    return { id: cid, bal: balanceAmount(bal) };
  }).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!entries.length) throw new Error('empty subledger');
  const total = entries.reduce((acc, e) => acc + e.bal, 0n);
  if (total > I128_MAX) throw new RangeError('total liabilities outside i128 range');
  let level = entries.map(e => ({
    hash: sha(Buffer.concat([Buffer.from('leaf'), u64be(e.id), i128be(e.bal)])),
    sum: e.bal, id: e.id,
  }));
  const layers = [level];
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const l = level[i], r = level[i + 1];
      if (!r) { next.push(l); continue; } // promote odd node, never double count
      next.push({
        hash: sha(Buffer.concat([Buffer.from('node'), l.hash, r.hash, i128be(l.sum + r.sum)])),
        sum: l.sum + r.sum,
      });
    }
    layers.push(next); level = next;
  }
  const root = level[0];
  function proofFor(id) {
    const cid = customerId(id);
    let idx = entries.findIndex(e => e.id === cid);
    if (idx < 0) throw new Error('unknown customer');
    const proof = [];
    for (let li = 0; li < layers.length - 1; li++) {
      const layer = layers[li];
      const sibIdx = idx % 2 === 0 ? idx + 1 : idx - 1;
      if (sibIdx < layer.length) {
        proof.push({ hash: layer[sibIdx].hash.toString('hex'), sum: layer[sibIdx].sum.toString(), left: idx % 2 === 1 });
      }
      idx = Math.floor(idx / 2);
    }
    return { id: cid.toString(), balance: entries.find(e => e.id === cid).bal.toString(), proof };
  }
  return { rootHash: root.hash.toString('hex'), totalLiabilities: root.sum, entries, proofFor };
}

// Verify one inclusion proof against an anchored root. Any malformed
// field returns false instead of throwing: a proof that cannot be parsed
// is a proof that does not verify.
export function verifyInclusion(claim, rootHash, totalLiabilities) {
  try {
    if (!claim || typeof claim !== 'object' || !Array.isArray(claim.proof)) return false;
    if (typeof rootHash !== 'string' || !/^[0-9a-f]{64}$/.test(rootHash)) return false;
    const total = balanceAmount(totalLiabilities, 'totalLiabilities');
    let hash = sha(Buffer.concat([
      Buffer.from('leaf'), u64be(claim.id), i128be(balanceAmount(claim.balance)),
    ]));
    let sum = balanceAmount(claim.balance);
    for (const step of claim.proof) {
      if (!step || typeof step.hash !== 'string' || !/^[0-9a-f]{64}$/.test(step.hash)) return false;
      if (typeof step.left !== 'boolean') return false;
      const sib = Buffer.from(step.hash, 'hex');
      const sibSum = balanceAmount(step.sum, 'proof sum');
      if (sum + sibSum > I128_MAX) return false;
      hash = step.left
        ? sha(Buffer.concat([Buffer.from('node'), sib, hash, i128be(sibSum + sum)]))
        : sha(Buffer.concat([Buffer.from('node'), hash, sib, i128be(sum + sibSum)]));
      sum += sibSum;
    }
    return hash.toString('hex') === rootHash && sum === total;
  } catch {
    return false;
  }
}

// Solvency: anchored liabilities against the pooled on chain balance.
export function solvency(totalLiabilities, pooledBalance) {
  const liab = balanceAmount(totalLiabilities, 'totalLiabilities');
  const pool = balanceAmount(pooledBalance, 'pooledBalance');
  return { liabilities: liab, pooled: pool, surplus: pool - liab, solvent: pool >= liab };
}

// Withdrawal may never exceed independently recomputed credits minus
// prior withdrawals for that customer. Non positive amounts and
// malformed ledger entries are refused, never treated as headroom.
export function withdrawalAllowed(credits, priorWithdrawals, id, amount) {
  try {
    const key = customerId(id).toString();
    const credit = balanceAmount(credits.get(key) ?? 0n, 'credit');
    const prior = balanceAmount(priorWithdrawals.get(key) ?? 0n, 'priorWithdrawals');
    return prior + positiveAmount(amount) <= credit;
  } catch {
    return false;
  }
}

// Till screen: an invoice is paid only on an exact on chain match.
// A screenshot, a replayed tx, wrong amount, wrong asset, wrong pool,
// expired invoice or a payment to a staff wallet never flips the screen.
// When the invoice names its pool, a deposit to any other pool carrying
// the same customer ID is refused. When the invoice carries an expiry
// ledger, an event with no ledger is refused rather than assumed fresh.
export function matchInvoice(invoice, events, seenTxHashes) {
  const reasons = [];
  // Wrong amount deposits that are otherwise the right pool, customer
  // and asset are quarantined at invoice level: the till stays NOT
  // PAID and goods stay held, while the credit remains visible in the
  // subledger for an operator top up, excess credit or refund decision.
  const quarantined = [];
  let invoiceAmount; let invoiceCustomer;
  try {
    invoiceAmount = positiveAmount(invoice.amount, 'invoice amount');
    invoiceCustomer = customerId(invoice.customerId).toString();
  } catch {
    return { paid: false, disposition: 'REJECTED', action: 'DO_NOT_RELEASE', reasons: ['invalid_invoice'], quarantined };
  }
  if (!Array.isArray(events)) return { paid: false, disposition: 'REJECTED', action: 'DO_NOT_RELEASE', reasons: ['no_matching_deposit'], quarantined };
  const seen = seenTxHashes instanceof Set ? seenTxHashes : new Set();
  for (const e of events) {
    if (!e || typeof e.txHash !== 'string') { reasons.push('invalid_event'); continue; }
    if (seen.has(e.txHash)) { reasons.push('replayed_tx'); continue; }
    if (invoice.poolContractId && e.to !== invoice.poolContractId) { reasons.push('wrong_pool'); continue; }
    let eventCustomer = null; let eventAmount;
    try {
      if (e.muxedId !== null && e.muxedId !== undefined) eventCustomer = customerId(e.muxedId).toString();
      eventAmount = positiveAmount(e.amount);
    } catch {
      reasons.push('invalid_event'); continue;
    }
    if (eventCustomer !== invoiceCustomer) { reasons.push('wrong_customer'); continue; }
    if (e.asset !== invoice.asset) { reasons.push('wrong_asset'); continue; }
    if (eventAmount !== invoiceAmount) {
      const reason = eventAmount < invoiceAmount ? 'partial_payment' : 'overpayment';
      reasons.push(reason);
      const expiryOk = !invoice.expiresAtLedger
        || (Number.isSafeInteger(e.ledger) && e.ledger <= invoice.expiresAtLedger);
      if (expiryOk) {
        const delta = eventAmount - invoiceAmount;
        quarantined.push({
          txHash: e.txHash, reason,
          expectedStroops: invoiceAmount.toString(),
          receivedStroops: eventAmount.toString(),
          deltaStroops: delta.toString(),
          shortfallStroops: (delta < 0n ? -delta : 0n).toString(),
          excessStroops: (delta > 0n ? delta : 0n).toString(),
          action: delta < 0n
            ? 'HOLD_GOODS_OPERATOR_REVIEW_TOP_UP_OR_REFUND'
            : 'HOLD_GOODS_OPERATOR_REVIEW_REFUND_EXCESS_OR_CREDIT',
        });
      }
      continue;
    }
    if (invoice.expiresAtLedger) {
      if (!Number.isSafeInteger(e.ledger)) { reasons.push('missing_ledger'); continue; }
      if (e.ledger > invoice.expiresAtLedger) { reasons.push('expired_invoice'); continue; }
    }
    return { paid: true, disposition: 'PAID', action: 'RELEASE_GOODS', txHash: e.txHash, reasons, quarantined };
  }
  return {
    paid: false,
    disposition: quarantined.length ? 'QUARANTINED' : 'REJECTED',
    action: quarantined.length ? quarantined[0].action : 'DO_NOT_RELEASE',
    reasons: reasons.length ? reasons : ['no_matching_deposit'],
    quarantined,
  };
}
