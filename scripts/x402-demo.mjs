#!/usr/bin/env node
// x402 style paywall demo endpoint, testnet only.
// Run: npm run x402-demo, then curl localhost:8402/paid
// Unpaid gets 402 with W address, exact amount and SEP-7 URI.
// Retry with X-Payment: <txHash> after paying; the demo reads the
// transfer event from public Soroban RPC and inspects it exactly.
// Honest label: x402 style, not an official x402 facilitator.
import { createServer } from 'node:http';
import { paymentRequirements, handlePaywall } from '../src/x402.mjs';

const POOL = process.env.ONETILL_POOL ?? 'CCTKVHYH7Z27VCKBHNWJJLV4Z6TEV6BOGARVCR6RWKNAJJPF7X4725ID';
const requirements = paymentRequirements({
  poolContractId: POOL, customerId: 7, amountStroops: '2500000', resource: '/paid',
});
const seen = new Set();

async function observationFor(txHash) {
  try {
    const { rpc, scValToNative } = await import('@stellar/stellar-sdk');
    const server = new rpc.Server('https://soroban-testnet.stellar.org');
    const got = await server.getTransaction(txHash);
    if (got.status !== 'SUCCESS') return null;
    const events = (got.events?.contractEventsXdr ?? []).flat().map(ev => ({
      topics: ev.body.v0.topics.map(t => String(scValToNative(t))),
      data: scValToNative(ev.body.v0.data),
    }));
    return { txHash, ledger: got.ledger, events };
  } catch { return null; }
}

const server = createServer(async (req, res) => {
  if (req.url !== '/paid') { res.writeHead(404).end('not found'); return; }
  const txHash = req.headers['x-payment'];
  const observation = txHash ? await observationFor(txHash) : null;
  const out = handlePaywall({ requirements, headers: req.headers, observation, seenTxHashes: seen });
  res.writeHead(out.status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(out.status === 200 ? { ...out.body, content: 'paid content: the books reconcile to the stroop' } : out.body, null, 2));
});
server.listen(8402, () => console.log('x402 style demo on http://localhost:8402/paid (testnet, unpaid returns 402)'));
