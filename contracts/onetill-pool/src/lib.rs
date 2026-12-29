#![no_std]
// OneTill pool: one pooled contract serving many customers through W
// muxed contract addresses (CAP-84). Deposits arrive by SAC transfer to a
// customer's W address; the SAC credits this contract and reports the
// customer ID in the transfer event. This contract anchors the Merkle sum
// root of customer liabilities and bounds operator withdrawals.
//
// Hardening (29 Dec 2026, closing the cold audit contract findings):
// - Init requires operator AND guardian consent, a watcher delay of at
//   least MIN_WATCHER_DELAY ledgers, and exposes config getters so a
//   misconfigured or front run pool is detectable before deposit
//   addresses are published.
// - Roots are bound to a fresh snapshot ledger, expire if not activated
//   inside their window, and cannot activate insolvent: liabilities
//   minus cumulative withdrawals must not exceed the pooled balance.
// - Withdrawals are bounded four ways: cumulative active liability cap,
//   per transaction cap, rolling window cap, and a guardian approved
//   destination allowlist. The operator alone cannot drain the pool in
//   one transaction or to an arbitrary address.
// - Pause (operator or guardian) blocks every outflow; only the
//   guardian can unpause. Operator and guardian rotation are delayed
//   two step propose and accept flows with a veto or cancel window.
// - Refunds and surplus recovery can only touch surplus above net
//   liabilities and need operator plus guardian authorisation, so
//   quarantined or mistaken funds are recoverable without touching
//   customer liabilities. Other tokens sent to the pool can be swept
//   the same governed way.
// - Instance and code TTL are extended on every call.
// Residual trust, stated plainly: within the caps and allowlist the
// operator still controls withdrawals, and an unwatched false root that
// is solvent on paper can still activate after the delay. Accountability
// with bounded custody, not trustlessness. Testnet only; no mainnet.
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, BytesN, Env, Symbol};

/// Minimum watcher delay: about one minute of ledgers. One ledger was
/// not a meaningful human or independent watcher window.
pub const MIN_WATCHER_DELAY: u32 = 12;
/// Maximum watcher delay, about ten days of ledgers.
pub const MAX_WATCHER_DELAY: u32 = 172_800;
/// Rolling withdrawal window, about one day of ledgers.
pub const WITHDRAW_WINDOW_LEDGERS: u32 = 17_280;
/// Per transaction withdrawal cap divisor: at most one tenth of active
/// liabilities in a single withdrawal.
pub const PER_TX_CAP_DIVISOR: i128 = 10;
/// Window withdrawal cap divisor: at most one quarter of active
/// liabilities per rolling window.
pub const WINDOW_CAP_DIVISOR: i128 = 4;
const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND_TO: u32 = 518_400; // about 30 days of ledgers

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Operator,
    Token,
    Guardian,
    WatcherDelay,
    Paused,
    Root,
    TotalLiabilities,
    CustomerCount,
    RootVersion,
    TotalWithdrawn,
    SnapshotLedger,
    PendingRoot,
    PendingLiabilities,
    PendingCustomerCount,
    PendingActivatesAt,
    PendingSnapshot,
    PendingExpiresAt,
    Allowlist(Address),
    WindowStart,
    WindowWithdrawn,
    PendingOperator,
    OperatorRotationAt,
    PendingGuardian,
    GuardianRotationAt,
}

#[contract]
pub struct OneTillPool;

#[contractimpl]
impl OneTillPool {
    fn bump(env: &Env) {
        env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND_TO);
        env.deployer()
            .extend_ttl_for_code(env.current_contract_address(), TTL_THRESHOLD, TTL_EXTEND_TO);
    }

    /// Initialise once. Both the operator and the guardian must consent
    /// to their appointment, so a front runner cannot initialise a fresh
    /// pool naming a guardian who never agreed, and the operator cannot
    /// be appointed under someone else's name. Read the config getters
    /// back and compare operator, guardian, token and delay before any
    /// deposit address is published.
    pub fn init(env: Env, operator: Address, token: Address, guardian: Address, watcher_delay_ledgers: u32) {
        if env.storage().instance().has(&DataKey::Operator) {
            panic!("already initialised");
        }
        operator.require_auth();
        guardian.require_auth();
        if guardian == operator {
            panic!("guardian must differ from operator");
        }
        if token == env.current_contract_address() || token == operator || token == guardian {
            panic!("token must be a separate contract");
        }
        if watcher_delay_ledgers < MIN_WATCHER_DELAY {
            panic!("watcher delay below minimum");
        }
        if watcher_delay_ledgers > MAX_WATCHER_DELAY {
            panic!("watcher delay above maximum");
        }
        // Audit H4: token must answer as a token contract for this pool
        // (balance and decimals) at init; a non token address traps here
        // instead of silently anchoring solvency to a dead contract.
        // Asset identity still must be checked against the published
        // expected SAC in config getters before addresses are published.
        let probe = token::Client::new(&env, &token);
        let _ = probe.balance(&env.current_contract_address());
        let _ = probe.decimals();
        let s = env.storage().instance();
        s.set(&DataKey::Operator, &operator);
        s.set(&DataKey::Token, &token);
        s.set(&DataKey::Guardian, &guardian);
        s.set(&DataKey::WatcherDelay, &watcher_delay_ledgers);
        s.set(&DataKey::Paused, &false);
        s.set(&DataKey::TotalWithdrawn, &0i128);
        s.set(&DataKey::RootVersion, &0u32);
        s.set(&DataKey::WindowStart, &env.ledger().sequence());
        s.set(&DataKey::WindowWithdrawn, &0i128);
        // The operator is the only initially allowlisted destination.
        // Every other destination needs guardian approval.
        s.set(&DataKey::Allowlist(operator.clone()), &true);
        Self::bump(&env);
        env.events().publish(
            (Symbol::new(&env, "initialised"),),
            (operator, guardian, token, watcher_delay_ledgers),
        );
    }

    fn operator(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Operator).expect("not initialised")
    }
    fn guardian(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Guardian).expect("not initialised")
    }
    fn token_id(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Token).expect("not initialised")
    }
    fn delay(env: &Env) -> u32 {
        env.storage().instance().get(&DataKey::WatcherDelay).unwrap_or(0)
    }
    fn require_not_paused(env: &Env) {
        if env.storage().instance().get(&DataKey::Paused).unwrap_or(false) {
            panic!("pool paused");
        }
    }
    fn pooled(env: &Env) -> i128 {
        token::Client::new(env, &Self::token_id(env)).balance(&env.current_contract_address())
    }
    /// Surplus above net liabilities: pooled minus (liabilities minus
    /// cumulative withdrawals). Refunds and recovery may touch only
    /// this. Audit H1 fix: with no active root there is NO surplus.
    /// Deposits before the first root are unanchored customer funds,
    /// never recoverable merely because liabilities are unstated.
    fn surplus(env: &Env) -> i128 {
        if !env.storage().instance().has(&DataKey::Root) { return 0; }
        let liabilities: i128 = env.storage().instance().get(&DataKey::TotalLiabilities).unwrap_or(0);
        let withdrawn: i128 = env.storage().instance().get(&DataKey::TotalWithdrawn).unwrap_or(0);
        let net = liabilities.checked_sub(withdrawn).unwrap_or(0);
        let net = if net < 0 { 0 } else { net };
        Self::pooled(env).checked_sub(net).unwrap_or(0)
    }

    // ---- config getters: detect misconfiguration before publishing ----
    pub fn operator_address(env: Env) -> Address { Self::bump(&env); Self::operator(&env) }
    pub fn guardian_address(env: Env) -> Address { Self::bump(&env); Self::guardian(&env) }
    pub fn token_address(env: Env) -> Address { Self::bump(&env); Self::token_id(&env) }
    pub fn watcher_delay(env: Env) -> u32 { Self::bump(&env); Self::delay(&env) }
    pub fn paused(env: Env) -> bool {
        Self::bump(&env);
        env.storage().instance().get(&DataKey::Paused).unwrap_or(false)
    }
    /// (operator, guardian, token, watcher delay, paused)
    pub fn config(env: Env) -> (Address, Address, Address, u32, bool) {
        Self::bump(&env);
        (
            Self::operator(&env),
            Self::guardian(&env),
            Self::token_id(&env),
            Self::delay(&env),
            env.storage().instance().get(&DataKey::Paused).unwrap_or(false),
        )
    }
    pub fn is_allowlisted(env: Env, to: Address) -> bool {
        Self::bump(&env);
        env.storage().instance().get(&DataKey::Allowlist(to)).unwrap_or(false)
    }
    pub fn surplus_balance(env: Env) -> i128 { Self::bump(&env); Self::surplus(&env) }

    /// Propose a Merkle sum root bound to a fresh snapshot ledger. The
    /// snapshot must not be in the future, must be within one watcher
    /// delay of now, and must advance past the active snapshot, so a
    /// stale root computed from old events cannot be proposed. The
    /// pending root expires if nobody activates it inside its window.
    /// Returns the ledger at which it becomes activatable.
    pub fn anchor_root(env: Env, root: BytesN<32>, total_liabilities: i128, customer_count: u32, snapshot_ledger: u32) -> u32 {
        Self::operator(&env).require_auth();
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        Self::bump(&env);
        if total_liabilities < 0 {
            panic!("negative liabilities");
        }
        if total_liabilities > 0 && customer_count == 0 {
            panic!("liabilities without customers");
        }
        if root == BytesN::from_array(&env, &[0u8; 32]) {
            panic!("root must not be zero");
        }
        let now = env.ledger().sequence();
        let delay = Self::delay(&env);
        if snapshot_ledger > now {
            panic!("snapshot in the future");
        }
        if now.checked_sub(snapshot_ledger).unwrap_or(u32::MAX) > delay {
            panic!("snapshot too stale");
        }
        let active_snapshot: u32 = env.storage().instance().get(&DataKey::SnapshotLedger).unwrap_or(0);
        if active_snapshot > 0 && snapshot_ledger <= active_snapshot {
            panic!("snapshot does not advance");
        }
        // Audit H2: replacement pending roots must advance snapshot too,
        // and a root insolvent at proposal time is refused immediately,
        // not only at activation.
        let pending_snapshot: u32 = env.storage().instance().get(&DataKey::PendingSnapshot).unwrap_or(0);
        if pending_snapshot > 0 && snapshot_ledger <= pending_snapshot {
            panic!("snapshot does not advance past pending");
        }
        let withdrawn0: i128 = env.storage().instance().get(&DataKey::TotalWithdrawn).unwrap_or(0);
        if total_liabilities < withdrawn0 { panic!("liabilities below cumulative withdrawals"); }
        if total_liabilities.checked_sub(withdrawn0).expect("net overflow") > Self::pooled(&env) {
            panic!("root insolvent at proposal");
        }
        let activates_at = now.checked_add(delay).expect("activation ledger overflow");
        let window = delay.checked_mul(10).unwrap_or(u32::MAX);
        let window = if window < 720 { 720 } else { window };
        let expires_at = activates_at.checked_add(window).expect("expiry ledger overflow");
        let s = env.storage().instance();
        s.set(&DataKey::PendingRoot, &root);
        s.set(&DataKey::PendingLiabilities, &total_liabilities);
        s.set(&DataKey::PendingCustomerCount, &customer_count);
        s.set(&DataKey::PendingActivatesAt, &activates_at);
        s.set(&DataKey::PendingSnapshot, &snapshot_ledger);
        s.set(&DataKey::PendingExpiresAt, &expires_at);
        env.events().publish(
            (Symbol::new(&env, "root_proposed"),),
            (root, total_liabilities, customer_count, activates_at, snapshot_ledger, expires_at),
        );
        activates_at
    }

    /// Activate the pending root once its watcher delay has elapsed and
    /// before it expires. Refused when insolvent: net liabilities above
    /// the pooled balance, or liabilities below cumulative withdrawals.
    /// Callable by anyone.
    pub fn activate_root(env: Env) -> u32 {
        Self::bump(&env);
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        let s = env.storage().instance();
        let root: BytesN<32> = s.get(&DataKey::PendingRoot).expect("no pending root");
        let activates_at: u32 = s.get(&DataKey::PendingActivatesAt).unwrap_or(0);
        let expires_at: u32 = s.get(&DataKey::PendingExpiresAt).unwrap_or(0);
        let now = env.ledger().sequence();
        if now < activates_at {
            panic!("watcher delay not elapsed");
        }
        if now > expires_at {
            panic!("pending root expired");
        }
        let total_liabilities: i128 = s.get(&DataKey::PendingLiabilities).unwrap_or(0);
        let customer_count: u32 = s.get(&DataKey::PendingCustomerCount).unwrap_or(0);
        let snapshot: u32 = s.get(&DataKey::PendingSnapshot).unwrap_or(0);
        let withdrawn: i128 = s.get(&DataKey::TotalWithdrawn).unwrap_or(0);
        if total_liabilities < withdrawn {
            panic!("liabilities below cumulative withdrawals");
        }
        let net = total_liabilities.checked_sub(withdrawn).expect("net liabilities overflow");
        if net > Self::pooled(&env) {
            panic!("root insolvent against pooled balance");
        }
        let prev_version: u32 = s.get(&DataKey::RootVersion).unwrap_or(0);
        let version: u32 = prev_version.checked_add(1).expect("root version overflow");
        s.set(&DataKey::Root, &root);
        s.set(&DataKey::TotalLiabilities, &total_liabilities);
        s.set(&DataKey::CustomerCount, &customer_count);
        s.set(&DataKey::RootVersion, &version);
        s.set(&DataKey::SnapshotLedger, &snapshot);
        Self::clear_pending(&env);
        env.events().publish(
            (Symbol::new(&env, "root_activated"), version),
            (root, total_liabilities, customer_count, snapshot),
        );
        version
    }

    /// Guardian veto: kill the pending root before it can activate.
    pub fn veto_root(env: Env) {
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        let s = env.storage().instance();
        let root: BytesN<32> = s.get(&DataKey::PendingRoot).expect("no pending root");
        let total_liabilities: i128 = s.get(&DataKey::PendingLiabilities).unwrap_or(0);
        let customer_count: u32 = s.get(&DataKey::PendingCustomerCount).unwrap_or(0);
        Self::clear_pending(&env);
        env.events().publish(
            (Symbol::new(&env, "root_vetoed"),),
            (root, total_liabilities, customer_count),
        );
    }

    fn clear_pending(env: &Env) {
        let s = env.storage().instance();
        s.remove(&DataKey::PendingRoot);
        s.remove(&DataKey::PendingLiabilities);
        s.remove(&DataKey::PendingCustomerCount);
        s.remove(&DataKey::PendingActivatesAt);
        s.remove(&DataKey::PendingSnapshot);
        s.remove(&DataKey::PendingExpiresAt);
    }

    /// Active root: (hash, liabilities, customers, version, snapshot).
    pub fn root(env: Env) -> (BytesN<32>, i128, u32, u32, u32) {
        Self::bump(&env);
        let s = env.storage().instance();
        (
            s.get(&DataKey::Root).expect("no active root"),
            s.get(&DataKey::TotalLiabilities).unwrap_or(0),
            s.get(&DataKey::CustomerCount).unwrap_or(0),
            s.get(&DataKey::RootVersion).unwrap_or(0),
            s.get(&DataKey::SnapshotLedger).unwrap_or(0),
        )
    }

    /// Pending root: (hash, liabilities, customers, activates at,
    /// snapshot, expires at).
    pub fn pending_root(env: Env) -> Option<(BytesN<32>, i128, u32, u32, u32, u32)> {
        Self::bump(&env);
        let s = env.storage().instance();
        let root: BytesN<32> = s.get(&DataKey::PendingRoot)?;
        Some((
            root,
            s.get(&DataKey::PendingLiabilities).unwrap_or(0),
            s.get(&DataKey::PendingCustomerCount).unwrap_or(0),
            s.get(&DataKey::PendingActivatesAt).unwrap_or(0),
            s.get(&DataKey::PendingSnapshot).unwrap_or(0),
            s.get(&DataKey::PendingExpiresAt).unwrap_or(0),
        ))
    }

    pub fn pooled_balance(env: Env) -> i128 {
        Self::bump(&env);
        Self::pooled(&env)
    }

    // ---- allowlist: guardian approves every destination ----
    pub fn add_allowlist(env: Env, to: Address) {
        Self::guardian(&env).require_auth();
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        Self::bump(&env);
        env.storage().instance().set(&DataKey::Allowlist(to.clone()), &true);
        env.events().publish((Symbol::new(&env, "allowlist_added"),), to);
    }
    pub fn remove_allowlist(env: Env, to: Address) {
        Self::guardian(&env).require_auth();
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        Self::bump(&env);
        env.storage().instance().remove(&DataKey::Allowlist(to.clone()));
        env.events().publish((Symbol::new(&env, "allowlist_removed"),), to);
    }

    // ---- pause: either key pauses, only the guardian unpauses ----
    pub fn pause(env: Env, by: Address) {
        if by != Self::operator(&env) && by != Self::guardian(&env) {
            panic!("only operator or guardian can pause");
        }
        by.require_auth();
        Self::bump(&env);
        env.storage().instance().set(&DataKey::Paused, &true);
        env.events().publish((Symbol::new(&env, "paused"),), by);
    }
    pub fn unpause(env: Env) {
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        env.storage().instance().set(&DataKey::Paused, &false);
        env.events().publish((Symbol::new(&env, "unpaused"),), ());
    }

    // ---- rotation: delayed propose and accept, with cancel ----
    /// Guardian proposes a new operator (compromised operator recovery).
    /// The new operator accepts after one watcher delay; the guardian
    /// can cancel meanwhile. The old operator cannot veto its removal.
    pub fn propose_operator(env: Env, new_operator: Address) {
        Self::guardian(&env).require_auth();
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        Self::bump(&env);
        if new_operator == Self::guardian(&env) {
            panic!("operator must differ from guardian");
        }
        let at = env.ledger().sequence().checked_add(Self::delay(&env)).expect("rotation ledger overflow");
        let s = env.storage().instance();
        s.set(&DataKey::PendingOperator, &new_operator);
        s.set(&DataKey::OperatorRotationAt, &at);
        env.events().publish((Symbol::new(&env, "operator_proposed"),), (new_operator, at));
    }
    pub fn accept_operator(env: Env) {
        Self::require_not_paused(&env);
        Self::bump(&env);
        let s = env.storage().instance();
        let new_operator: Address = s.get(&DataKey::PendingOperator).expect("no pending operator");
        new_operator.require_auth();
        let at: u32 = s.get(&DataKey::OperatorRotationAt).unwrap_or(0);
        if env.ledger().sequence() < at {
            panic!("rotation delay not elapsed");
        }
        let old_operator = Self::operator(&env);
        s.set(&DataKey::Operator, &new_operator);
        s.set(&DataKey::Allowlist(new_operator.clone()), &true);
        // Audit H3: rotated out operator loses allowlist automatically.
        if old_operator != new_operator { s.remove(&DataKey::Allowlist(old_operator)); }
        s.remove(&DataKey::PendingOperator);
        s.remove(&DataKey::OperatorRotationAt);
        env.events().publish((Symbol::new(&env, "operator_rotated"),), new_operator);
    }
    pub fn cancel_operator_rotation(env: Env) {
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        let s = env.storage().instance();
        s.remove(&DataKey::PendingOperator);
        s.remove(&DataKey::OperatorRotationAt);
        env.events().publish((Symbol::new(&env, "operator_rotation_cancelled"),), ());
    }
    /// Operator proposes a new guardian (lost guardian recovery). The
    /// new guardian accepts after one watcher delay; the old guardian
    /// can cancel inside that window, so a rogue operator cannot
    /// silently replace the veto key.
    pub fn propose_guardian(env: Env, new_guardian: Address) {
        Self::operator(&env).require_auth();
        Self::require_not_paused(&env); // audit H5: pause freezes governance
        Self::bump(&env);
        if new_guardian == Self::operator(&env) {
            panic!("guardian must differ from operator");
        }
        let at = env.ledger().sequence().checked_add(Self::delay(&env)).expect("rotation ledger overflow");
        let s = env.storage().instance();
        s.set(&DataKey::PendingGuardian, &new_guardian);
        s.set(&DataKey::GuardianRotationAt, &at);
        env.events().publish((Symbol::new(&env, "guardian_proposed"),), (new_guardian, at));
    }
    pub fn accept_guardian(env: Env) {
        Self::require_not_paused(&env);
        Self::bump(&env);
        let s = env.storage().instance();
        let new_guardian: Address = s.get(&DataKey::PendingGuardian).expect("no pending guardian");
        new_guardian.require_auth();
        let at: u32 = s.get(&DataKey::GuardianRotationAt).unwrap_or(0);
        if env.ledger().sequence() < at {
            panic!("rotation delay not elapsed");
        }
        s.set(&DataKey::Guardian, &new_guardian);
        s.remove(&DataKey::PendingGuardian);
        s.remove(&DataKey::GuardianRotationAt);
        env.events().publish((Symbol::new(&env, "guardian_rotated"),), new_guardian);
    }
    pub fn cancel_guardian_rotation(env: Env) {
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        let s = env.storage().instance();
        s.remove(&DataKey::PendingGuardian);
        s.remove(&DataKey::GuardianRotationAt);
        env.events().publish((Symbol::new(&env, "guardian_rotation_cancelled"),), ());
    }

    /// Operator withdrawal, bounded four ways: destination must be
    /// guardian allowlisted, amount at most one tenth of active
    /// liabilities per transaction, at most one quarter per rolling
    /// window, and cumulative withdrawals never above active
    /// liabilities. Blocked while paused. A pending root grants no
    /// headroom. Draining the pool now takes many windows, leaves an
    /// event trail each time, and the guardian can pause or deallowlist
    /// at any point.
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        Self::operator(&env).require_auth();
        Self::bump(&env);
        Self::require_not_paused(&env);
        if amount <= 0 {
            panic!("amount must be positive");
        }
        if !env.storage().instance().get(&DataKey::Allowlist(to.clone())).unwrap_or(false) {
            panic!("destination not allowlisted");
        }
        let s = env.storage().instance();
        let total_liabilities: i128 = s.get(&DataKey::TotalLiabilities).expect("no active root");
        let per_tx_cap = total_liabilities / PER_TX_CAP_DIVISOR;
        let per_tx_cap = if per_tx_cap < 1 { 1 } else { per_tx_cap };
        if amount > per_tx_cap {
            panic!("withdrawal above per transaction cap");
        }
        let now = env.ledger().sequence();
        let window_start: u32 = s.get(&DataKey::WindowStart).unwrap_or(now);
        let (window_start, window_withdrawn) =
            if now >= window_start.checked_add(WITHDRAW_WINDOW_LEDGERS).unwrap_or(u32::MAX) {
                (now, 0i128)
            } else {
                (window_start, s.get(&DataKey::WindowWithdrawn).unwrap_or(0))
            };
        let window_cap = total_liabilities / WINDOW_CAP_DIVISOR;
        let window_cap = if window_cap < 1 { 1 } else { window_cap };
        let new_window = window_withdrawn.checked_add(amount).expect("window total overflow");
        if new_window > window_cap {
            panic!("withdrawal above window cap");
        }
        let withdrawn: i128 = s.get(&DataKey::TotalWithdrawn).unwrap_or(0);
        let new_total = withdrawn.checked_add(amount).expect("withdrawal total overflow");
        if new_total > total_liabilities {
            panic!("withdrawal exceeds anchored liabilities");
        }
        s.set(&DataKey::WindowStart, &window_start);
        s.set(&DataKey::WindowWithdrawn, &new_window);
        s.set(&DataKey::TotalWithdrawn, &new_total);
        token::Client::new(&env, &Self::token_id(&env))
            .transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish(
            (Symbol::new(&env, "withdrawal"),),
            (to, amount, new_total),
        );
    }

    /// Refund quarantined or mistaken funds to a payer. Operator plus
    /// guardian authorisation, surplus only: customer liabilities can
    /// never fund a refund. Does not count against withdrawal caps.
    pub fn refund(env: Env, to: Address, amount: i128) {
        Self::operator(&env).require_auth();
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        Self::require_not_paused(&env);
        if amount <= 0 {
            panic!("amount must be positive");
        }
        if amount > Self::surplus(&env) {
            panic!("refund exceeds surplus above liabilities");
        }
        token::Client::new(&env, &Self::token_id(&env))
            .transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish((Symbol::new(&env, "refund"),), (to, amount));
    }

    /// Recover surplus (unallocated deposits, excess, mistaken
    /// transfers) to an allowlisted destination. Operator plus
    /// guardian, surplus only.
    pub fn recover_surplus(env: Env, to: Address, amount: i128) {
        Self::operator(&env).require_auth();
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        Self::require_not_paused(&env);
        if amount <= 0 {
            panic!("amount must be positive");
        }
        if !env.storage().instance().get(&DataKey::Allowlist(to.clone())).unwrap_or(false) {
            panic!("destination not allowlisted");
        }
        if amount > Self::surplus(&env) {
            panic!("recovery exceeds surplus above liabilities");
        }
        token::Client::new(&env, &Self::token_id(&env))
            .transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish((Symbol::new(&env, "surplus_recovered"),), (to, amount));
    }

    /// Sweep a different token mistakenly sent to the pool. The pool
    /// token itself can never be swept this way. Operator plus
    /// guardian, allowlisted destination.
    pub fn sweep_token(env: Env, token: Address, to: Address, amount: i128) {
        Self::operator(&env).require_auth();
        Self::guardian(&env).require_auth();
        Self::bump(&env);
        Self::require_not_paused(&env);
        if amount <= 0 {
            panic!("amount must be positive");
        }
        if token == Self::token_id(&env) {
            panic!("pool token cannot be swept");
        }
        if !env.storage().instance().get(&DataKey::Allowlist(to.clone())).unwrap_or(false) {
            panic!("destination not allowlisted");
        }
        token::Client::new(&env, &token)
            .transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish((Symbol::new(&env, "token_swept"),), (token, to, amount));
    }

    /// Extend instance and code TTL. Callable by anyone, so keepers and
    /// watchers can keep a long lived pool from archival.
    pub fn extend_ttl(env: Env) {
        Self::bump(&env);
    }

    pub fn total_withdrawn(env: Env) -> i128 {
        Self::bump(&env);
        env.storage().instance().get(&DataKey::TotalWithdrawn).unwrap_or(0)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _};
    use soroban_sdk::{token, Env};

    const DELAY: u32 = MIN_WATCHER_DELAY; // 12

    fn setup() -> (Env, OneTillPoolClient<'static>, Address, Address, Address) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(1_000);
        let operator = Address::generate(&env);
        let guardian = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(operator.clone());
        let pool_id = env.register(OneTillPool, ());
        let client = OneTillPoolClient::new(&env, &pool_id);
        client.init(&operator, &sac.address(), &guardian, &DELAY);
        token::StellarAssetClient::new(&env, &sac.address()).mint(&pool_id, &1_000_000);
        (env, client, operator, guardian, pool_id)
    }

    fn anchor_activate(env: &Env, client: &OneTillPoolClient, seed: u8, liabilities: i128, customers: u32) {
        let now = env.ledger().sequence();
        let root = BytesN::from_array(env, &[seed; 32]);
        client.anchor_root(&root, &liabilities, &customers, &now);
        env.ledger().set_sequence_number(now + DELAY);
        client.activate_root();
    }

    #[test]
    fn config_getters_and_init_consent_rules() {
        let (env, client, operator, guardian, _pool) = setup();
        assert_eq!(client.operator_address(), operator);
        assert_eq!(client.guardian_address(), guardian);
        assert_eq!(client.watcher_delay(), DELAY);
        assert!(!client.paused());
        assert!(client.is_allowlisted(&operator));
        assert!(!client.is_allowlisted(&guardian));
        let cfg = client.config();
        assert_eq!(cfg.0, operator);
        assert_eq!(cfg.2, client.token_address());
        // Second init refused.
        assert!(client.try_init(&operator, &cfg.2, &guardian, &DELAY).is_err());

        // Fresh pool: delay below minimum, guardian equals operator, and
        // token equals operator all refused, leaving the pool usable.
        let env2 = Env::default();
        env2.mock_all_auths();
        env2.ledger().set_sequence_number(1_000);
        let op2 = Address::generate(&env2);
        let g2 = Address::generate(&env2);
        let sac2 = env2.register_stellar_asset_contract_v2(op2.clone());
        let pool2 = env2.register(OneTillPool, ());
        let client2 = OneTillPoolClient::new(&env2, &pool2);
        assert!(client2.try_init(&op2, &sac2.address(), &g2, &(MIN_WATCHER_DELAY - 1)).is_err());
        assert!(client2.try_init(&op2, &sac2.address(), &op2, &DELAY).is_err());
        assert!(client2.try_init(&op2, &op2, &g2, &DELAY).is_err());
        client2.init(&op2, &sac2.address(), &g2, &DELAY);
        // Without auths, init consent cannot be faked.
        let env3 = Env::default();
        env3.ledger().set_sequence_number(1_000);
        let op3 = Address::generate(&env3);
        let g3 = Address::generate(&env3);
        let sac3 = env3.register_stellar_asset_contract_v2(op3.clone());
        let pool3 = env3.register(OneTillPool, ());
        let client3 = OneTillPoolClient::new(&env3, &pool3);
        assert!(client3.try_init(&op3, &sac3.address(), &g3, &DELAY).is_err());
    }

    #[test]
    fn pending_root_grants_no_headroom_and_activates_after_delay() {
        let (env, client, operator, _g, _pool) = setup();
        let root = BytesN::from_array(&env, &[7u8; 32]);
        let activates_at = client.anchor_root(&root, &400_000, &10, &1_000);
        assert_eq!(activates_at, 1_000 + DELAY);
        let pending = client.pending_root().unwrap();
        assert_eq!(pending.3, activates_at);
        assert_eq!(pending.4, 1_000);
        assert!(pending.5 > activates_at);
        assert!(client.try_withdraw(&operator, &1).is_err());
        env.ledger().set_sequence_number(activates_at - 1);
        assert!(client.try_activate_root().is_err());
        env.ledger().set_sequence_number(activates_at);
        assert_eq!(client.activate_root(), 1);
        assert_eq!(client.root().1, 400_000);
        assert_eq!(client.root().4, 1_000);
    }

    #[test]
    fn guardian_veto_kills_pending_root() {
        let (env, client, _op, _g, _pool) = setup();
        let false_root = BytesN::from_array(&env, &[9u8; 32]);
        client.anchor_root(&false_root, &999_999, &10, &1_000);
        client.veto_root();
        assert!(client.pending_root().is_none());
        env.ledger().set_sequence_number(2_000);
        assert!(client.try_activate_root().is_err());
        assert!(client.try_veto_root().is_err());
    }

    #[test]
    fn anchor_refuses_stale_future_and_non_advancing_snapshots() {
        let (env, client, _op, _g, _pool) = setup();
        let root = BytesN::from_array(&env, &[7u8; 32]);
        assert!(client.try_anchor_root(&root, &-1, &10, &1_000).is_err());
        assert!(client.try_anchor_root(&root, &100, &0, &1_000).is_err());
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        assert!(client.try_anchor_root(&zero, &100, &10, &1_000).is_err());
        // Future snapshot and snapshot older than one watcher delay.
        assert!(client.try_anchor_root(&root, &100, &10, &1_001).is_err());
        assert!(client.try_anchor_root(&root, &100, &10, &(1_000 - DELAY - 1)).is_err());
        anchor_activate(&env, &client, 7, 400_000, 10);
        // Snapshot must advance past the active snapshot (1_000).
        let now = env.ledger().sequence();
        assert!(client.try_anchor_root(&root, &100, &10, &1_000).is_err());
        client.anchor_root(&root, &100, &10, &now);
    }

    #[test]
    fn expired_and_insolvent_roots_cannot_activate() {
        let (env, client, _op, _g, _pool) = setup();
        // Insolvent: liabilities above pooled balance (1_000_000).
        let root = BytesN::from_array(&env, &[8u8; 32]);
        // Audit H2: insolvent at proposal is refused immediately.
        assert!(client.try_anchor_root(&root, &2_000_000, &10, &1_000).is_err());
        env.ledger().set_sequence_number(1_000 + DELAY);
        // Expired: activate after the expiry window.
        let now = env.ledger().sequence();
        client.anchor_root(&root, &400_000, &10, &now);
        let expires = client.pending_root().unwrap().5;
        env.ledger().set_sequence_number(expires + 1);
        assert!(client.try_activate_root().is_err());
    }

    #[test]
    fn withdraw_bounded_by_allowlist_per_tx_window_and_cumulative_caps() {
        let (env, client, operator, guardian, _pool) = setup();
        anchor_activate(&env, &client, 1, 400_000, 10);
        // Per transaction cap is one tenth: 40_000.
        assert!(client.try_withdraw(&operator, &40_001).is_err());
        // Non allowlisted destination refused even within caps.
        assert!(client.try_withdraw(&guardian, &1).is_err());
        client.add_allowlist(&guardian);
        client.withdraw(&guardian, &40_000);
        client.remove_allowlist(&guardian);
        assert!(client.try_withdraw(&guardian, &1).is_err());
        // Window cap is one quarter: 100_000 total this window.
        client.withdraw(&operator, &40_000);
        client.withdraw(&operator, &20_000);
        assert!(client.try_withdraw(&operator, &1).is_err());
        // Next window frees the window cap, cumulative cap still binds.
        let now = env.ledger().sequence();
        env.ledger().set_sequence_number(now + WITHDRAW_WINDOW_LEDGERS);
        client.withdraw(&operator, &40_000);
        assert_eq!(client.total_withdrawn(), 140_000);
        assert!(client.try_withdraw(&operator, &0).is_err());
        assert!(client.try_withdraw(&operator, &-1).is_err());
    }

    #[test]
    fn cumulative_cap_survives_root_versions() {
        let (env, client, operator, _g, _pool) = setup();
        anchor_activate(&env, &client, 1, 100_000, 10);
        // Drain the window cap, then advance windows until cumulative.
        for _ in 0..4 {
            client.withdraw(&operator, &10_000);
            client.withdraw(&operator, &10_000);
            client.withdraw(&operator, &5_000);
            let now = env.ledger().sequence();
            env.ledger().set_sequence_number(now + WITHDRAW_WINDOW_LEDGERS);
        }
        assert_eq!(client.total_withdrawn(), 100_000);
        assert!(client.try_withdraw(&operator, &1).is_err());
        // A smaller later root below cumulative withdrawals cannot
        // activate; a larger root grants only the difference.
        let now = env.ledger().sequence();
        let small = BytesN::from_array(&env, &[2u8; 32]);
        client.anchor_root(&small, &50_000, &9, &now);
        env.ledger().set_sequence_number(now + DELAY);
        assert!(client.try_activate_root().is_err());
        client.veto_root();
        let now = env.ledger().sequence();
        let big = BytesN::from_array(&env, &[3u8; 32]);
        client.anchor_root(&big, &200_000, &11, &now);
        env.ledger().set_sequence_number(now + DELAY);
        assert_eq!(client.activate_root(), 2);
        client.withdraw(&operator, &20_000);
        assert_eq!(client.total_withdrawn(), 120_000);
    }

    #[test]
    fn pause_blocks_outflows_and_only_guardian_unpauses() {
        let (env, client, operator, _g, _pool) = setup();
        anchor_activate(&env, &client, 1, 400_000, 10);
        let stranger = Address::generate(&env);
        assert!(client.try_pause(&stranger).is_err());
        client.pause(&operator);
        assert!(client.paused());
        assert!(client.try_withdraw(&operator, &1).is_err());
        assert!(client.try_refund(&operator, &1).is_err());
        assert!(client.try_recover_surplus(&operator, &1).is_err());
        env.set_auths(&[]);
        assert!(client.try_unpause().is_err());
        env.mock_all_auths();
        client.unpause();
        assert!(!client.paused());
        client.withdraw(&operator, &1_000);
    }

    #[test]
    fn refund_and_surplus_recovery_touch_surplus_only() {
        let (env, client, operator, _g, pool) = setup();
        anchor_activate(&env, &client, 1, 400_000, 10);
        // Pooled 1_000_000, net liabilities 400_000, surplus 600_000.
        assert_eq!(client.surplus_balance(), 600_000);
        let payer = Address::generate(&env);
        assert!(client.try_refund(&payer, &600_001).is_err());
        client.refund(&payer, &100_000);
        assert_eq!(client.surplus_balance(), 500_000);
        assert_eq!(client.total_withdrawn(), 0);
        // Recovery needs an allowlisted destination.
        assert!(client.try_recover_surplus(&payer, &1).is_err());
        client.recover_surplus(&operator, &500_000);
        assert_eq!(client.surplus_balance(), 0);
        assert_eq!(client.pooled_balance(), 400_000);
        let _ = pool;
    }

    #[test]
    fn sweep_token_recovers_other_tokens_but_never_pool_token() {
        let (env, client, operator, _g, pool) = setup();
        let other = env.register_stellar_asset_contract_v2(operator.clone());
        token::StellarAssetClient::new(&env, &other.address()).mint(&pool, &50_000);
        assert!(client.try_sweep_token(&client.token_address(), &operator, &1).is_err());
        client.sweep_token(&other.address(), &operator, &50_000);
        assert_eq!(token::Client::new(&env, &other.address()).balance(&pool), 0);
    }

    #[test]
    fn operator_rotation_is_delayed_and_guardian_cancellable() {
        let (env, client, operator, guardian, _pool) = setup();
        let new_operator = Address::generate(&env);
        assert!(client.try_propose_operator(&guardian).is_err());
        client.propose_operator(&new_operator);
        assert!(client.try_accept_operator().is_err());
        client.cancel_operator_rotation();
        let now = env.ledger().sequence();
        env.ledger().set_sequence_number(now + DELAY + 1);
        assert!(client.try_accept_operator().is_err());
        client.propose_operator(&new_operator);
        let now = env.ledger().sequence();
        env.ledger().set_sequence_number(now + DELAY);
        client.accept_operator();
        assert_eq!(client.operator_address(), new_operator);
        assert!(client.is_allowlisted(&new_operator));
        let _ = operator;
    }

    #[test]
    fn guardian_rotation_delayed_and_old_guardian_can_cancel() {
        let (env, client, operator, guardian, _pool) = setup();
        let new_guardian = Address::generate(&env);
        assert!(client.try_propose_guardian(&operator).is_err());
        client.propose_guardian(&new_guardian);
        assert!(client.try_accept_guardian().is_err());
        client.cancel_guardian_rotation();
        let now = env.ledger().sequence();
        env.ledger().set_sequence_number(now + DELAY + 1);
        assert!(client.try_accept_guardian().is_err());
        client.propose_guardian(&new_guardian);
        let now = env.ledger().sequence();
        env.ledger().set_sequence_number(now + DELAY);
        client.accept_guardian();
        assert_eq!(client.guardian_address(), new_guardian);
        let _ = guardian;
    }

    #[test]
    fn auth_is_required_for_privileged_calls() {
        let (env, client, operator, guardian, _pool) = setup();
        anchor_activate(&env, &client, 1, 400_000, 10);
        let root = BytesN::from_array(&env, &[5u8; 32]);
        let now = env.ledger().sequence();
        env.set_auths(&[]);
        assert!(client.try_anchor_root(&root, &100, &1, &now).is_err());
        assert!(client.try_withdraw(&operator, &1).is_err());
        assert!(client.try_add_allowlist(&guardian).is_err());
        assert!(client.try_pause(&operator).is_err());
        assert!(client.try_refund(&operator, &1).is_err());
        assert!(client.try_propose_operator(&guardian).is_err());
        assert!(client.try_propose_guardian(&guardian).is_err());
    }

    #[test]
    fn reproposing_replaces_pending_and_restarts_delay() {
        let (env, client, _op, _g, _pool) = setup();
        let first = BytesN::from_array(&env, &[1u8; 32]);
        let second = BytesN::from_array(&env, &[2u8; 32]);
        assert_eq!(client.anchor_root(&first, &100, &1, &1_000), 1_000 + DELAY);
        env.ledger().set_sequence_number(1_000 + DELAY - 1);
        let now = env.ledger().sequence();
        assert_eq!(client.anchor_root(&second, &200, &2, &now), now + DELAY);
        env.ledger().set_sequence_number(now + DELAY - 1);
        assert!(client.try_activate_root().is_err());
        env.ledger().set_sequence_number(now + DELAY);
        assert_eq!(client.activate_root(), 1);
        assert_eq!(client.root().1, 200);
        assert!(client.try_activate_root().is_err());
    }

    #[test]
    fn no_surplus_before_first_root() {
        let (_env, client, operator, _g, _pool) = setup();
        assert_eq!(client.surplus_balance(), 0);
        assert!(client.try_refund(&operator, &1).is_err());
        assert!(client.try_recover_surplus(&operator, &1).is_err());
    }
    #[test]
    fn pause_freezes_governance_but_not_veto() {
        let (env, client, operator, _g, _pool) = setup();
        let root = BytesN::from_array(&env, &[4u8; 32]);
        client.anchor_root(&root, &100_000, &10, &1_000);
        client.pause(&operator);
        env.ledger().set_sequence_number(1_000 + DELAY);
        assert!(client.try_activate_root().is_err());
        assert!(client.try_anchor_root(&root, &100_000, &10, &(1_000 + DELAY)).is_err());
        assert!(client.try_add_allowlist(&operator).is_err());
        client.veto_root(); // protective veto stays available while paused
        assert!(client.pending_root().is_none());
    }
    #[test]
    fn operator_rotation_removes_old_allowlist() {
        let (env, client, operator, _g, _pool) = setup();
        let new_operator = Address::generate(&env);
        client.propose_operator(&new_operator);
        env.ledger().set_sequence_number(1_000 + DELAY);
        client.accept_operator();
        assert!(!client.is_allowlisted(&operator));
        assert!(client.is_allowlisted(&new_operator));
    }
    #[test]
    fn extend_ttl_is_callable_by_anyone() {
        let (env, client, _op, _g, _pool) = setup();
        env.set_auths(&[]);
        client.extend_ttl();
        assert_eq!(client.watcher_delay(), DELAY);
    }
}
