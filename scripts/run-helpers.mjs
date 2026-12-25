// Shared helpers for the testnet proof scripts, added 25 December 2026.
//
// Two judge path faults these close:
// 1. A clean clone has no prebuilt contract wasm (build output is not
//    committed), so the one command judge run used to die on a missing
//    file. ensureWasm builds it when cargo is available and otherwise
//    stops with the exact command to run, before any testnet write.
// 2. Proof scripts used to overwrite the dated evidence files, so a
//    rerun destroyed the earlier record. datedEvidencePath always
//    returns a fresh dated path and never an existing file.
import { existsSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const WASM_PATH = 'contracts/onetill-pool/target/wasm32v1-none/release/onetill_pool.wasm';

export function ensureWasm() {
  // Rebuild when the contract source is newer than the wasm, so a
  // stale build can never silently deploy old code. Found 25 December
  // 2026: the local wasm predated the hardening by twelve days.
  if (existsSync(WASM_PATH)) {
    const wasmTime = statSync(WASM_PATH).mtimeMs;
    const sourceTime = Math.max(
      statSync('contracts/onetill-pool/src/lib.rs').mtimeMs,
      statSync('contracts/onetill-pool/Cargo.toml').mtimeMs,
    );
    if (wasmTime >= sourceTime) return WASM_PATH;
    console.log('contract source is newer than the wasm, rebuilding');
  } else {
    console.log('contract wasm not built yet, building it now');
  }
  const env = { ...process.env, PATH: `${join(homedir(), '.cargo', 'bin')}:${process.env.PATH ?? ''}` };
  // Soroban SDK 30 refuses a plain cargo build unless stellar-cli
  // metadata is present. Prefer a real stellar CLI when one is on the
  // path; otherwise stamp the CLI version the SDK was built against so
  // a clean clone with only Rust still builds. Found by clean clone
  // testing on 25 December 2026.
  const hasStellarCli = spawnSync('stellar', ['--version'], { env }).status === 0;
  const build = hasStellarCli
    ? spawnSync('stellar', ['contract', 'build'], { cwd: 'contracts/onetill-pool', stdio: 'inherit', env })
    : spawnSync(
      'cargo',
      ['build', '--release', '--target', 'wasm32v1-none'],
      { cwd: 'contracts/onetill-pool', stdio: 'inherit', env: { ...env, STELLAR_CLI_VERSION: '30.0.1' } },
    );
  if (build.error || build.status !== 0 || !existsSync(WASM_PATH)) {
    throw new Error(
      'contract wasm is missing and the automatic build failed. ' +
      'Install Rust with the wasm32v1-none target (or stellar-cli 30 or newer), then run: ' +
      'cd contracts/onetill-pool && cargo build --release --target wasm32v1-none',
    );
  }
  return WASM_PATH;
}

export function datedEvidencePath(name, now = new Date()) {
  const day = now.toISOString().slice(0, 10);
  let candidate = `evidence/${name}-${day}.json`;
  if (!existsSync(candidate)) return candidate;
  const stamp = now.toISOString().slice(11, 19).replaceAll(':', '');
  candidate = `evidence/${name}-${day}-${stamp}.json`;
  let n = 2;
  while (existsSync(candidate)) {
    candidate = `evidence/${name}-${day}-${stamp}-${n}.json`;
    n++;
  }
  return candidate;
}
