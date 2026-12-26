#!/usr/bin/env node
// OneTill MCP server over stdio. Run: npm run mcp
// Newline delimited JSON-RPC 2.0. Tools: issue_address,
// expect_payment, inspect_payment, inclusion_proof, solvency.
// No keys, no funds, no network.
import { createInterface } from 'node:readline';
import { handleMcpMessage } from '../src/mcp.mjs';

const rl = createInterface({ input: process.stdin });
rl.on('line', line => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }) + '\n');
    return;
  }
  const res = handleMcpMessage(msg);
  if (res) process.stdout.write(JSON.stringify(res) + '\n');
});
