// OneTill MCP server core, added 26 December 2026.
//
// Model Context Protocol over stdio, JSON-RPC 2.0, newline delimited.
// An agent can issue a customer W address, state an expected payment,
// inspect an observed transaction, build and verify an inclusion
// proof, and check solvency. Every tool is pure computation over the
// same SDK core the till uses: no keys, no funds moved, no network.
// Amounts are integer stroops as strings, never floats.
import { OneTill } from './sdk.mjs';

export const MCP_PROTOCOL_VERSION = '2024-11-05';
export const MCP_TOOLS = [
  {
    name: 'issue_address',
    description: 'Issue the muxed W deposit address for one customer number in the pool.',
    inputSchema: {
      type: 'object',
      properties: {
        poolContractId: { type: 'string' },
        customerId: { type: ['string', 'number'] },
      },
      required: ['poolContractId', 'customerId'],
    },
  },
  {
    name: 'expect_payment',
    description: 'State an expected payment. Returns the W address to show the customer and the expectation to inspect with.',
    inputSchema: {
      type: 'object',
      properties: {
        poolContractId: { type: 'string' },
        customerId: { type: ['string', 'number'] },
        amountStroops: { type: 'string' },
        asset: { type: 'string' },
        memo: { type: 'string' },
        invoiceId: { type: 'string' },
        issuedAtLedger: { type: 'number', description: 'Current ledger when the invoice is issued; required unless memo or invoiceId binding is given.' },
        expiresAtLedger: { type: 'number' },
        tokenContractId: { type: 'string' },
      },
      required: ['poolContractId', 'customerId', 'amountStroops'],
    },
  },
  {
    name: 'inspect_payment',
    description: 'Inspect an observed transaction against an expectation. Only PAID pays; every refusal names why.',
    inputSchema: {
      type: 'object',
      properties: {
        poolContractId: { type: 'string' },
        observation: { type: 'object' },
        expectation: { type: 'object' },
        seenTxHashes: { type: 'array', items: { type: 'string' } },
      },
      required: ['poolContractId', 'observation', 'expectation'],
    },
  },
  {
    name: 'inclusion_proof',
    description: 'Build the Merkle sum tree over customer credits and return one customer inclusion proof, or verify a claim when claim is given.',
    inputSchema: {
      type: 'object',
      properties: {
        credits: { type: 'object', additionalProperties: { type: 'string' } },
        customerId: { type: ['string', 'number'] },
        claim: { type: 'object' },
        rootHash: { type: 'string' },
        totalLiabilities: { type: 'string' },
      },
    },
  },
  {
    name: 'solvency',
    description: 'Compare total liabilities against the pooled balance, to the stroop.',
    inputSchema: {
      type: 'object',
      properties: {
        totalLiabilities: { type: 'string' },
        pooledBalance: { type: 'string' },
      },
      required: ['totalLiabilities', 'pooledBalance'],
    },
  },
];

// JSON cannot carry BigInt; stringify amounts and muxed IDs.
function jsonSafe(value) {
  return JSON.parse(JSON.stringify(value, (k, v) => (typeof v === 'bigint' ? v.toString() : v)));
}

export function callTool(name, args = {}) {
  const till = () => new OneTill({ poolContractId: args.poolContractId, asset: args.asset, tokenContractId: args.tokenContractId });
  switch (name) {
    case 'issue_address':
      return { address: till().issueAddress(args.customerId), customerId: String(args.customerId) };
    case 'expect_payment':
      return jsonSafe(till().expectPayment(args));
    case 'inspect_payment': {
      const seen = new Set(args.seenTxHashes ?? []);
      const verdict = till().inspect(args.observation, args.expectation, seen);
      return jsonSafe({ ...verdict, seenTxHashes: [...seen] });
    }
    case 'inclusion_proof': {
      const t = new OneTill({ poolContractId: args.poolContractId ?? 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC' });
      if (args.claim) {
        return { verified: t.verifyInclusion(args.claim, args.rootHash, args.totalLiabilities) };
      }
      const credits = new Map(Object.entries(args.credits ?? {}).map(([k, v]) => [k, BigInt(v)]));
      return jsonSafe(t.proofFor(credits, args.customerId));
    }
    case 'solvency': {
      const t = new OneTill({ poolContractId: args.poolContractId ?? 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC' });
      return t.solvency(args.totalLiabilities, args.pooledBalance);
    }
    default:
      throw new Error(`unknown tool ${name}`);
  }
}

// Handle one JSON-RPC message. Returns a response object, or null for
// notifications. Never throws on hostile input.
export function handleMcpMessage(msg) {
  const reply = result => ({ jsonrpc: '2.0', id: msg?.id ?? null, result });
  const fail = (code, message) => ({ jsonrpc: '2.0', id: msg?.id ?? null, error: { code, message } });
  try {
    if (!msg || typeof msg.method !== 'string') return fail(-32600, 'invalid request');
    if (msg.method.startsWith('notifications/')) return null;
    switch (msg.method) {
      case 'initialize':
        return reply({
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'onetill', version: '0.1.0' },
        });
      case 'ping':
        return reply({});
      case 'tools/list':
        return reply({ tools: MCP_TOOLS });
      case 'tools/call': {
        const { name, arguments: args } = msg.params ?? {};
        try {
          const out = callTool(name, args ?? {});
          return reply({ content: [{ type: 'text', text: JSON.stringify(out) }], isError: false });
        } catch (err) {
          return reply({ content: [{ type: 'text', text: String(err?.message ?? err) }], isError: true });
        }
      }
      default:
        return fail(-32601, `method not found ${msg.method}`);
    }
  } catch (err) {
    return fail(-32603, String(err?.message ?? err));
  }
}
