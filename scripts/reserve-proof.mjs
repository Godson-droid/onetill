import { writeFileSync } from 'node:fs';
import { sealBook, openScoped } from '../src/reserve.mjs';
import { createOutbox, appendEvent, snapshotOutbox, restoreOutbox, recoverOutbox, outboxBooks } from '../src/outbox.mjs';

const records = Array.from({ length: 100 }, (_, j) => ({
  customerId: j + 1, balanceStroops: String(100000 + j * 12345),
  asset: ['XLM', 'USDC', 'USDT'][j % 3] }));
const sealed = sealBook(records, ['John Samuel', 'Paul', 'Operator']);
let pairsOpened = 0;
for (const [a, b] of [[0, 1], [0, 2], [1, 2]]) {
  const opened = openScoped(sealed, [sealed.shares[a], sealed.shares[b]],
    { customerIds: [7], reason: 'judge proof', expiresAt: '2027-01-01T00:00:00Z' },
    Date.parse('2026-12-29T00:00:00Z'));
  if (opened.records.length === 1 && opened.sealedCount === 99) pairsOpened++;
}
let singleRefused = false;
try { openScoped(sealed, [sealed.shares[0]],
  { customerIds: [7], reason: 'judge proof', expiresAt: '2027-01-01T00:00:00Z' },
  Date.parse('2026-12-29T00:00:00Z')); } catch { singleRefused = true; }

const box = createOutbox();
for (let j = 0; j < 100; j++) appendEvent(box, { id: `pay-${j}`, kind: 'payment',
  customerId: (j % 10) + 1, amountStroops: String(2500000 + j), asset: 'XLM',
  at: '2026-12-29T19:00:00Z' });
const restored = restoreOutbox(snapshotOutbox(box));
let applied = 0;
recoverOutbox(restored, () => applied++);
const again = recoverOutbox(restored, () => applied++);

const evidence = {
  date: '2026-12-29', network: 'Stellar testnet only, no mainnet',
  reserve: { recordsSealed: 100, threshold: '2 of 3', holders: sealed.holders,
    pairsOpened, singleShareRefused: singleRefused, commitment: sealed.commitment },
  outbox: { events: 100, appliedOnce: applied, secondRecoveryApplied: again.appliedNow,
    head: restored.head, booksSample: outboxBooks(restored)['XLM:7'] },
};
writeFileSync('evidence/reserve-2026-12-29.json', JSON.stringify(evidence, null, 2) + '\n');
console.log(JSON.stringify(evidence, null, 2));
