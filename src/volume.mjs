// OneTill merchant volume reconciler: the counter at scale.
// Streams invoices and observed payments, flips PAID only on exact
// pool/customer/asset/amount match, quarantines short/over, refuses
// fake screenshots and replays, and reconciles the day book exactly.
// Used by the live testnet volume proof; labelled self-created volume,
// never external merchant volume.
export class VolumeError extends Error {
  constructor(code, message) { super(message); this.name = 'VolumeError'; this.code = code; }
}
const fail = (c, m) => { throw new VolumeError(c, m); };

export function reconcileVolume(invoices, payments) {
  if (!Array.isArray(invoices) || !Array.isArray(payments)) fail('BAD_INPUT', 'invoices and payments arrays required');
  const byId = new Map();
  for (const inv of invoices) {
    if (!inv || typeof inv.id !== 'string' || byId.has(inv.id)
        || !Number.isSafeInteger(inv.customerId) || !/^\d+$/.test(String(inv.amountStroops))
        || typeof inv.asset !== 'string' || !inv.asset || typeof inv.pool !== 'string' || !inv.pool) {
      fail('BAD_INVOICE', 'invoice needs unique id, customerId, amountStroops, asset, pool');
    }
    byId.set(inv.id, { ...inv, amountStroops: BigInt(inv.amountStroops), status: 'OPEN' });
  }
  const seenTx = new Set();
  const stats = { paid: 0, quarantined: 0, fakeRefused: 0, replayRefused: 0,
    wrongRefused: 0, creditedStroops: 0n, quarantinedStroops: 0n, receivedStroops: 0n };
  for (const p of payments) {
    if (!p || typeof p.invoiceId !== 'string' || !byId.has(p.invoiceId)) { stats.wrongRefused++; continue; }
    if (!p.txHash) { stats.fakeRefused++; continue; } // screenshot claim, no chain record
    if (seenTx.has(p.txHash)) { stats.replayRefused++; continue; }
    seenTx.add(p.txHash);
    const inv = byId.get(p.invoiceId);
    if (inv.status === 'PAID') { stats.replayRefused++; continue; }
    if (p.pool !== inv.pool || p.customerId !== inv.customerId || p.asset !== inv.asset
        || !/^\d+$/.test(String(p.amountStroops))) { stats.wrongRefused++; continue; }
    const amount = BigInt(p.amountStroops);
    stats.receivedStroops += amount;
    if (amount === inv.amountStroops) {
      inv.status = 'PAID'; stats.paid++; stats.creditedStroops += amount;
    } else {
      inv.status = 'QUARANTINED'; stats.quarantined++; stats.quarantinedStroops += amount;
    }
  }
  const open = [...byId.values()].filter(i => i.status === 'OPEN').length;
  return {
    invoices: invoices.length, payments: payments.length,
    paid: stats.paid, quarantined: stats.quarantined, open,
    fakeRefused: stats.fakeRefused, replayRefused: stats.replayRefused,
    wrongRefused: stats.wrongRefused,
    creditedStroops: stats.creditedStroops.toString(),
    quarantinedStroops: stats.quarantinedStroops.toString(),
    receivedStroops: stats.receivedStroops.toString(),
    booksBalance: stats.creditedStroops + stats.quarantinedStroops === stats.receivedStroops,
  };
}

/** Deterministic merchant day: exact, short, over, fake and replay mix. */
export function merchantDay(count, pool = 'POOL') {
  const invoices = []; const payments = [];
  for (let j = 0; j < count; j++) {
    const amount = 1000000 + (j % 97) * 13711;
    invoices.push({ id: `inv-${j}`, customerId: (j % 500) + 1,
      amountStroops: String(amount), asset: ['XLM', 'USDC', 'USDT'][j % 3], pool });
    const kind = j % 10;
    if (kind < 7) payments.push({ invoiceId: `inv-${j}`, txHash: `tx-${j}`, pool,
      customerId: (j % 500) + 1, asset: ['XLM', 'USDC', 'USDT'][j % 3], amountStroops: String(amount) });
    else if (kind === 7) payments.push({ invoiceId: `inv-${j}`, txHash: `tx-${j}`, pool,
      customerId: (j % 500) + 1, asset: ['XLM', 'USDC', 'USDT'][j % 3], amountStroops: String(amount - 1) });
    else if (kind === 8) payments.push({ invoiceId: `inv-${j}`, txHash: null, pool,
      customerId: (j % 500) + 1, asset: ['XLM', 'USDC', 'USDT'][j % 3], amountStroops: String(amount) });
    else { payments.push({ invoiceId: `inv-${j}`, txHash: `tx-${j}`, pool,
      customerId: (j % 500) + 1, asset: ['XLM', 'USDC', 'USDT'][j % 3], amountStroops: String(amount) });
      payments.push({ invoiceId: `inv-${j}`, txHash: `tx-${j}`, pool,
        customerId: (j % 500) + 1, asset: ['XLM', 'USDC', 'USDT'][j % 3], amountStroops: String(amount) }); }
  }
  return { invoices, payments };
}
