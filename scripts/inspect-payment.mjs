#!/usr/bin/env node
// Payment Proof Inspector CLI, added 25 December 2026.
//
// Live:  npm run inspect -- --tx <hash> --pool <C address> --customer 7 \
//          --amount 5000000 --asset native [--memo INV-7] [--log receipts.jsonl]
// Demo:  npm run inspect -- --demo
//        Inspects the 14 December 2026 kill test transaction from the
//        evidence pack, offline, exactly as a judge with no keys would.
//
// The verdict checks pool, asset, amount, customer muxed ID, memo,
// expiry and duplication against the hash chained receipt log when one
// is given, and recognises a refund. With --log, the verdict is
// appended as a receipt; a transaction already receipted as paid
// returns DUPLICATE instead of paying twice.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { inspectPayment } from '../src/inspector.mjs';
import {
  appendReceipt, parseReceiptLog, seenTxHashes, serializeReceiptLog, verifyReceiptLog,
} from '../src/receipt-log.mjs';

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (a.startsWith('--')) {
    const next = process.argv[i + 1];
    args[a.slice(2)] = (next === undefined || next.startsWith('--')) ? true : process.argv[++i];
  }
}

let observation; let expectation;
if (args.demo) {
  const kill = JSON.parse(readFileSync('evidence/kill-test.json', 'utf8'));
  observation = { txHash: kill.txHash, ledger: kill.ledger, events: kill.events };
  expectation = {
    poolContractId: kill.sac, customerId: kill.muxedId,
    amount: kill.amountStroops, asset: 'native', allowUnboundInvoice: true,
  };
  console.log('demo: kill test transaction from evidence/kill-test.json (14 Dec 2026)');
} else if (args.tx) {
  const { rpc, scValToNative, TransactionBuilder, Networks } = await import('@stellar/stellar-sdk');
  const server = new rpc.Server(args.rpc ?? 'https://soroban-testnet.stellar.org');
  const got = await server.getTransaction(args.tx);
  if (got.status !== 'SUCCESS') {
    console.log(JSON.stringify({ verdict: 'NOT_FOUND_OR_FAILED', status: got.status }, null, 2));
    process.exit(1);
  }
  let memo;
  try {
    const tx = TransactionBuilder.fromXDR(got.envelopeXdr, Networks.TESTNET);
    memo = tx.memo?.value?.toString();
  } catch { memo = undefined; }
  const events = (got.events?.contractEventsXdr ?? []).flat().map(ev => ({
    topics: ev.body.v0.topics.map(t => String(scValToNative(t))),
    data: scValToNative(ev.body.v0.data), contractId: ev.contractId ? ev.contractId().toString() : null,
  }));
  observation = { txHash: args.tx, ledger: got.ledger, memo, events };
  expectation = {
    poolContractId: args.pool, customerId: args.customer,
    amount: args.amount, asset: args.asset ?? 'native', memo: args.memo,
    issuedAtLedger: args.issued ? Number(args.issued) : undefined,
    tokenContractId: args.token,
    expiresAtLedger: args.expires ? Number(args.expires) : undefined,
    toleranceStroops: args.tolerance,
  };
} else {
  console.error('usage: npm run inspect -- --demo | --tx <hash> --pool <C> --customer <id> --amount <stroops> [--asset native] [--memo text] [--log receipts.jsonl]');
  process.exit(2);
}

let log = [];
if (args.log && existsSync(args.log)) {
  log = parseReceiptLog(readFileSync(args.log, 'utf8'));
  const chain = verifyReceiptLog(log);
  if (!chain.ok) {
    console.log(JSON.stringify({ verdict: 'RECEIPT_LOG_TAMPERED', ...chain }, null, 2));
    process.exit(1);
  }
}
const result = inspectPayment(observation, expectation, seenTxHashes(log));
console.log(JSON.stringify({
  txHash: observation.txHash, verdict: result.verdict, paid: result.paid,
  disposition: result.disposition, action: result.action,
  quarantine: result.quarantine, checks: result.checks, reasons: result.reasons,
}, null, 2));
if (args.log) {
  log = appendReceipt(log, {
    txHash: observation.txHash, verdict: result.verdict,
    customerId: expectation.customerId, amount: expectation.amount, asset: expectation.asset,
    disposition: result.disposition, action: result.action,
    deltaStroops: result.quarantine?.deltaStroops ?? null,
  });
  writeFileSync(args.log, serializeReceiptLog(log));
  console.log(`receipt appended to ${args.log}, chain head ${log[log.length - 1].hash}`);
}
process.exit(result.paid ? 0 : 1);
