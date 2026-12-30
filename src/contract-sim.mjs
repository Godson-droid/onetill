// JavaScript simulation of the OneTill pool contract rules, added
// 30 December 2026.
//
// Honest scope, stated first: this is a simulation of the rules in
// contracts/onetill-pool/src/lib.rs, written so attack sequences can
// run in the JavaScript suite where no Rust toolchain is present. It
// is not Soroban execution, it does not run the compiled contract,
// and it proves nothing about the deployed Wasm beyond rule parity
// with the source it mirrors. The 18 Rust contract tests remain the
// contract level suite; this module adds attack depth beside them
// and is labelled simulation everywhere it is counted.
//
// Mirrored rules, with the same constants and refusal messages:
// init consent and delay bounds, root proposal freshness, advancing
// snapshot, solvency at proposal and activation, watcher delay and
// expiry, guardian veto, allowlist, per transaction and window and
// cumulative withdrawal caps, pause freezing governance and
// outflows, delayed operator and guardian rotation with cancel,
// surplus only refund and recovery, and pool token sweep refusal.
// Authorisation is modelled as an explicit caller argument: a call
// naming the wrong caller refuses exactly where require_auth would.
export const MIN_WATCHER_DELAY = 12;
export const MAX_WATCHER_DELAY = 172800;
export const WITHDRAW_WINDOW_LEDGERS = 17280;
export const PER_TX_CAP_DIVISOR = 10n;
export const WINDOW_CAP_DIVISOR = 4n;

const ZERO_ROOT = '00'.repeat(32);

export class PoolSim {
  constructor({ poolAddress = 'POOL', ledger = 1000 } = {}) {
    this.poolAddress = poolAddress;
    this.ledger = ledger;
    this.balances = new Map(); // token -> BigInt held by the pool
    this.initialised = false;
    this.paused = false;
    this.allowlist = new Set();
    this.totalWithdrawn = 0n;
    this.rootVersion = 0;
    this.active = null; // {root, liabilities, customers, snapshot}
    this.pending = null; // {..., activatesAt, expiresAt}
    this.windowStart = ledger;
    this.windowWithdrawn = 0n;
    this.pendingOperator = null;
    this.pendingGuardian = null;
  }

  advance(ledgers = 1) { this.ledger += ledgers; return this.ledger; }
  deposit(token, amount) {
    this.balances.set(token, (this.balances.get(token) ?? 0n) + BigInt(amount));
  }
  pooled(token = this.token) { return this.balances.get(token) ?? 0n; }

  surplus() {
    if (!this.active) return 0n; // audit H1: no root, no surplus
    let net = this.active.liabilities - this.totalWithdrawn;
    if (net < 0n) net = 0n;
    return this.pooled() - net;
  }

  requireNotPaused() { if (this.paused) throw new Error('pool paused'); }
  requireCaller(caller, expected, what) {
    if (caller !== expected) throw new Error(`${what} authorisation required`);
  }

  init({ caller, guardianCaller, operator, token, guardian, watcherDelay }) {
    if (this.initialised) throw new Error('already initialised');
    this.requireCaller(caller, operator, 'operator');
    this.requireCaller(guardianCaller, guardian, 'guardian');
    if (guardian === operator) throw new Error('guardian must differ from operator');
    if (token === this.poolAddress || token === operator || token === guardian) {
      throw new Error('token must be a separate contract');
    }
    if (watcherDelay < MIN_WATCHER_DELAY) throw new Error('watcher delay below minimum');
    if (watcherDelay > MAX_WATCHER_DELAY) throw new Error('watcher delay above maximum');
    this.operator = operator; this.token = token; this.guardian = guardian;
    this.watcherDelay = watcherDelay;
    this.initialised = true;
    this.windowStart = this.ledger;
    this.allowlist.add(operator);
    return this.config();
  }

  config() {
    if (!this.initialised) throw new Error('not initialised');
    return { operator: this.operator, guardian: this.guardian, token: this.token,
      watcherDelay: this.watcherDelay, paused: this.paused };
  }

  anchorRoot({ caller, root, liabilities, customers, snapshotLedger }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireNotPaused();
    liabilities = BigInt(liabilities);
    if (liabilities < 0n) throw new Error('negative liabilities');
    if (liabilities > 0n && customers === 0) throw new Error('liabilities without customers');
    if (!root || root === ZERO_ROOT) throw new Error('root must not be zero');
    const now = this.ledger, delay = this.watcherDelay;
    if (snapshotLedger > now) throw new Error('snapshot in the future');
    if (now - snapshotLedger > delay) throw new Error('snapshot too stale');
    if (this.active && this.active.snapshot > 0 && snapshotLedger <= this.active.snapshot) {
      throw new Error('snapshot does not advance');
    }
    if (this.pending && snapshotLedger <= this.pending.snapshot) {
      throw new Error('snapshot does not advance past pending');
    }
    if (liabilities < this.totalWithdrawn) throw new Error('liabilities below cumulative withdrawals');
    if (liabilities - this.totalWithdrawn > this.pooled()) throw new Error('root insolvent at proposal');
    const activatesAt = now + delay;
    const window = Math.max(delay * 10, 720);
    this.pending = { root, liabilities, customers, snapshot: snapshotLedger,
      activatesAt, expiresAt: activatesAt + window };
    return activatesAt;
  }

  activateRoot() {
    this.requireNotPaused();
    if (!this.pending) throw new Error('no pending root');
    const p = this.pending;
    if (this.ledger < p.activatesAt) throw new Error('watcher delay not elapsed');
    if (this.ledger > p.expiresAt) throw new Error('pending root expired');
    if (p.liabilities < this.totalWithdrawn) throw new Error('liabilities below cumulative withdrawals');
    if (p.liabilities - this.totalWithdrawn > this.pooled()) {
      throw new Error('root insolvent against pooled balance');
    }
    this.active = { root: p.root, liabilities: p.liabilities,
      customers: p.customers, snapshot: p.snapshot };
    this.rootVersion += 1;
    this.pending = null;
    return this.rootVersion;
  }

  vetoRoot({ caller }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    if (!this.pending) throw new Error('no pending root');
    this.pending = null;
  }

  addAllowlist({ caller, to }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.requireNotPaused();
    this.allowlist.add(to);
  }
  removeAllowlist({ caller, to }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.requireNotPaused();
    this.allowlist.delete(to);
  }

  pause({ caller }) {
    if (caller !== this.operator && caller !== this.guardian) {
      throw new Error('only operator or guardian can pause');
    }
    this.paused = true;
  }
  unpause({ caller }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.paused = false;
  }

  proposeOperator({ caller, newOperator }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.requireNotPaused();
    if (newOperator === this.guardian) throw new Error('operator must differ from guardian');
    this.pendingOperator = { address: newOperator, at: this.ledger + this.watcherDelay };
  }
  acceptOperator({ caller }) {
    this.requireNotPaused();
    if (!this.pendingOperator) throw new Error('no pending operator');
    this.requireCaller(caller, this.pendingOperator.address, 'new operator');
    if (this.ledger < this.pendingOperator.at) throw new Error('rotation delay not elapsed');
    const old = this.operator;
    this.operator = this.pendingOperator.address;
    this.allowlist.add(this.operator);
    if (old !== this.operator) this.allowlist.delete(old); // audit H3
    this.pendingOperator = null;
  }
  cancelOperatorRotation({ caller }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.pendingOperator = null;
  }

  proposeGuardian({ caller, newGuardian }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireNotPaused();
    if (newGuardian === this.operator) throw new Error('guardian must differ from operator');
    this.pendingGuardian = { address: newGuardian, at: this.ledger + this.watcherDelay };
  }
  acceptGuardian({ caller }) {
    this.requireNotPaused();
    if (!this.pendingGuardian) throw new Error('no pending guardian');
    this.requireCaller(caller, this.pendingGuardian.address, 'new guardian');
    if (this.ledger < this.pendingGuardian.at) throw new Error('rotation delay not elapsed');
    this.guardian = this.pendingGuardian.address;
    this.pendingGuardian = null;
  }
  cancelGuardianRotation({ caller }) {
    this.requireCaller(caller, this.guardian, 'guardian');
    this.pendingGuardian = null;
  }

  transferOut(token, to, amount) {
    const held = this.pooled(token);
    if (amount > held) throw new Error('insufficient pooled balance');
    this.balances.set(token, held - amount);
    return { to, amount };
  }

  withdraw({ caller, to, amount }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireNotPaused();
    amount = BigInt(amount);
    if (amount <= 0n) throw new Error('amount must be positive');
    if (!this.allowlist.has(to)) throw new Error('destination not allowlisted');
    if (!this.active) throw new Error('no active root');
    const liabilities = this.active.liabilities;
    let perTxCap = liabilities / PER_TX_CAP_DIVISOR;
    if (perTxCap < 1n) perTxCap = 1n;
    if (amount > perTxCap) throw new Error('withdrawal above per transaction cap');
    let { windowStart, windowWithdrawn } = this;
    if (this.ledger >= windowStart + WITHDRAW_WINDOW_LEDGERS) {
      windowStart = this.ledger; windowWithdrawn = 0n;
    }
    let windowCap = liabilities / WINDOW_CAP_DIVISOR;
    if (windowCap < 1n) windowCap = 1n;
    if (windowWithdrawn + amount > windowCap) throw new Error('withdrawal above window cap');
    if (this.totalWithdrawn + amount > liabilities) {
      throw new Error('withdrawal exceeds anchored liabilities');
    }
    this.windowStart = windowStart;
    this.windowWithdrawn = windowWithdrawn + amount;
    this.totalWithdrawn += amount;
    return this.transferOut(this.token, to, amount);
  }

  refund({ caller, guardianCaller, to, amount }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireCaller(guardianCaller, this.guardian, 'guardian');
    this.requireNotPaused();
    amount = BigInt(amount);
    if (amount <= 0n) throw new Error('amount must be positive');
    if (amount > this.surplus()) throw new Error('refund exceeds surplus above liabilities');
    return this.transferOut(this.token, to, amount);
  }

  recoverSurplus({ caller, guardianCaller, to, amount }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireCaller(guardianCaller, this.guardian, 'guardian');
    this.requireNotPaused();
    amount = BigInt(amount);
    if (amount <= 0n) throw new Error('amount must be positive');
    if (!this.allowlist.has(to)) throw new Error('destination not allowlisted');
    if (amount > this.surplus()) throw new Error('recovery exceeds surplus above liabilities');
    return this.transferOut(this.token, to, amount);
  }

  sweepToken({ caller, guardianCaller, token, to, amount }) {
    this.requireCaller(caller, this.operator, 'operator');
    this.requireCaller(guardianCaller, this.guardian, 'guardian');
    this.requireNotPaused();
    amount = BigInt(amount);
    if (amount <= 0n) throw new Error('amount must be positive');
    if (token === this.token) throw new Error('pool token cannot be swept');
    if (!this.allowlist.has(to)) throw new Error('destination not allowlisted');
    return this.transferOut(token, to, amount);
  }
}
