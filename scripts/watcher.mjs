#!/usr/bin/env node
// OneTill watcher CLI, 29 December 2026.
//
//   node scripts/watcher.mjs --once --input watcher-input.json
//   cat watcher-input.json | node scripts/watcher.mjs --once
//   node scripts/watcher.mjs --once --input in.json --output out.json \
//     --private-key-file watcher-key.pem
//   node scripts/watcher.mjs --generate-key
//
// One pass, JSON in, one JSON document out. No network access is made
// in any mode: the event input must already be authenticated by
// whoever fetched it, and the input must say so in source.authenticated
// with source.complete and ledger coverage, or the decision is VETO.
// An RPC caller uses runWatcherOnce from src/watcher.mjs with an
// injected source instead of this CLI.
//
// Input is either the watcher input itself or an envelope:
//   {
//     "evaluation": { network, poolContractId, tokenContractId, asset,
//       knownIds, events, debits, proposed, observedAtLedger, source },
//     "attestations": [ signed attestations from other watchers ],
//     "quorum": { "threshold": 2, "authorizedWatcherIds": ["..."],
//                 "operatorWatcherId": "..." },
//     "guardianPolicy": { operator, guardianAccount, signers, thresholds }
//   }
// The signing key comes from --private-key-file or the
// ONETILL_WATCHER_PRIVATE_KEY_PEM environment variable. It is never
// echoed in the output. Exit 0 only on a final NO_VETO, 1 on VETO or
// HOLD, 2 on usage or malformed JSON.
import { readFileSync, writeFileSync } from 'node:fs';
import {
  evaluateWatcherInput, evaluateWatcherQuorum, generateWatcherKeys,
  signAttestation, verifyGuardianPolicy,
} from '../src/watcher.mjs';

const args = process.argv.slice(2);
const opts = {};
let usageError = null;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--once' || a === '--generate-key' || a === '--help') {
    opts[a.slice(2)] = true;
  } else if (a === '--input' || a === '--output' || a === '--private-key-file') {
    const next = args[i + 1];
    if (next === undefined) usageError = `missing value for ${a}`;
    else opts[a.slice(2)] = args[++i];
  } else if (a === '--rpc' || a === '--rpc-url' || a === '--network') {
    usageError ??= 'network access is not enabled in this CLI; supply authenticated JSON input';
    if (args[i + 1] !== undefined && !args[i + 1].startsWith('--')) i++;
  } else {
    usageError ??= `unknown argument ${a}`;
  }
}

function emit(document, exitCode) {
  const text = `${JSON.stringify(document, null, 2)}\n`;
  if (opts.output && !usageError) {
    try { writeFileSync(opts.output, text); } catch {
      process.stdout.write(JSON.stringify({
        ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
        reasons: ['output_write_failed'],
      }, null, 2) + '\n');
      process.exit(2);
    }
  }
  process.stdout.write(text);
  process.exit(exitCode);
}

if (opts.help) {
  process.stdout.write(
    'usage: node scripts/watcher.mjs --once [--input file.json|-] '
    + '[--output file.json] [--private-key-file key.pem]\n'
    + '       node scripts/watcher.mjs --generate-key\n'
    + 'JSON in, JSON out, no network. Exit 0 NO_VETO, 1 VETO or HOLD, 2 usage.\n');
  process.exit(0);
}
if (usageError) {
  emit({
    ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
    networkMode: 'offline_no_network', reasons: ['usage_error'], detail: usageError,
  }, 2);
}
if (opts['generate-key']) {
  const keys = generateWatcherKeys();
  emit({
    ...keys,
    warning: 'Store privateKeyPem as a secret. The watcherId is the public '
      + 'fingerprint to authorise in a quorum; a distinct key is not by '
      + 'itself proof of a distinct holder.',
  }, 0);
}
if (!opts.once) {
  emit({
    ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
    networkMode: 'offline_no_network', reasons: ['once_flag_required'],
  }, 2);
}

let rawInput;
try {
  rawInput = (!opts.input || opts.input === '-')
    ? readFileSync(0, 'utf8')
    : readFileSync(opts.input, 'utf8');
} catch {
  emit({
    ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
    networkMode: 'offline_no_network', reasons: ['input_unreadable'],
  }, 2);
}
let input;
try {
  input = JSON.parse(rawInput);
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new Error('input must be a JSON object');
  }
} catch {
  emit({
    ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
    networkMode: 'offline_no_network', reasons: ['invalid_json_input'],
  }, 2);
}

const evaluation = input.evaluation ?? input.watcherInput ?? input;
let privateKeyPem = null;
if (opts['private-key-file']) {
  try { privateKeyPem = readFileSync(opts['private-key-file'], 'utf8'); } catch {
    emit({
      ok: false, finalDecision: 'VETO', action: 'DO_NOT_ACTIVATE',
      networkMode: 'offline_no_network', reasons: ['private_key_file_unreadable'],
    }, 2);
  }
} else if (process.env.ONETILL_WATCHER_PRIVATE_KEY_PEM) {
  privateKeyPem = process.env.ONETILL_WATCHER_PRIVATE_KEY_PEM.replaceAll('\\n', '\n');
} else if (typeof input.privateKeyPem === 'string') {
  privateKeyPem = input.privateKeyPem;
} else if (typeof input.watcherPrivateKeyPem === 'string') {
  privateKeyPem = input.watcherPrivateKeyPem;
}

const decision = evaluateWatcherInput(evaluation);

let attestation = null;
let signingError = null;
if (privateKeyPem) {
  try { attestation = signAttestation(decision, privateKeyPem); } catch {
    signingError = 'watcher_signing_failed';
  }
}

let quorum = null;
if (input.quorum) {
  const attestations = [...(Array.isArray(input.attestations) ? input.attestations : [])];
  if (attestation && !attestations.some(a => a?.watcherId === attestation.watcherId
    && a?.signatureHex === attestation.signatureHex)) {
    attestations.push(attestation);
  }
  quorum = evaluateWatcherQuorum(attestations, {
    ...input.quorum,
    decision,
    currentLedger: input.quorum.currentLedger ?? decision.observedAtLedger,
  });
}

const guardianPolicy = input.guardianPolicy
  ? verifyGuardianPolicy(input.guardianPolicy)
  : decision.guardianPolicy;

const finalOk = decision.decision === 'NO_VETO'
  && !signingError
  && (!quorum || quorum.decision === 'NO_VETO')
  && (!guardianPolicy || guardianPolicy.ok);
const finalDecision = finalOk ? 'NO_VETO'
  : (quorum?.decision === 'HOLD' && decision.decision === 'NO_VETO' ? 'HOLD' : 'VETO');

emit({
  ok: finalOk,
  finalDecision,
  action: finalOk ? 'ALLOW_ACTIVATION_AFTER_DELAY'
    : finalDecision === 'HOLD' ? 'HOLD_ROOT_DO_NOT_ACTIVATE' : 'VETO_ROOT_DO_NOT_ACTIVATE',
  networkMode: 'offline_no_network',
  reasons: [
    ...decision.reasons,
    ...(signingError ? [signingError] : []),
    ...(quorum && quorum.decision !== 'NO_VETO' ? quorum.reasons : []),
    ...(guardianPolicy && !guardianPolicy.ok ? guardianPolicy.reasons : []),
  ].filter((v, i, a) => a.indexOf(v) === i),
  decision,
  attestation,
  quorum,
  guardianPolicy,
}, finalOk ? 0 : 1);
