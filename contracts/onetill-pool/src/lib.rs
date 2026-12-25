#![no_std]
// OneTill pool: one pooled contract serving many customers through W
// muxed contract addresses (CAP-84). Deposits arrive by SAC transfer to a
// customer's W address; the SAC credits this contract and reports the
// customer ID in the transfer event. This contract anchors the Merkle sum
// root of customer liabilities and caps aggregate withdrawals at the
// anchored liability total. It does not segregate balances and the
// operator controls withdrawals: accountability, not trustlessness.
//
// Watcher delay and guardian veto: a proposed root does not take effect
// immediately. anchor_root stores it as pending with an activation
// ledger watcher_delay_ledgers in the future. During that window anyone
// can recompute the root from public deposit events, and a guardian key
// (separate from the operator) can veto a false root before it ever
// governs withdrawals. After the delay, anyone may activate the pending
// root. Withdrawals are capped by the ACTIVE root only, never by a
// pending one. This narrows, but does not remove, operator trust: if
// nobody watches and the guardian does not act, a false root activates.
use soroban_sdk::{contract, contractimpl, contracttype, token, Address, BytesN, Env, Symbol};

#[contracttype]
#[derive(Clone)]
pub enum DataKey {
    Operator,
    Token,
    Guardian,
    WatcherDelay,
    // Active root: the only root that caps withdrawals.
    Root,
    TotalLiabilities,
    CustomerCount,
    RootVersion,
    TotalWithdrawn,
    // Pending root: proposed, inside its watcher delay, not yet active.
    PendingRoot,
    PendingLiabilities,
    PendingCustomerCount,
    PendingActivatesAt,
}

#[contract]
pub struct OneTillPool;

#[contractimpl]
impl OneTillPool {
    pub fn init(env: Env, operator: Address, token: Address, guardian: Address, watcher_delay_ledgers: u32) {
        if env.storage().instance().has(&DataKey::Operator) {
            panic!("already initialised");
        }
        // The named operator must authorise its own appointment, so a
        // front runner cannot initialise a freshly deployed pool with
        // themselves as operator under someone else's name, and the
        // guardian must be a different key or the veto is theatre.
        operator.require_auth();
        if guardian == operator {
            panic!("guardian must differ from operator");
        }
        if watcher_delay_ledgers == 0 {
            panic!("watcher delay must be positive");
        }
        env.storage().instance().set(&DataKey::Operator, &operator);
        env.storage().instance().set(&DataKey::Token, &token);
        env.storage().instance().set(&DataKey::Guardian, &guardian);
        env.storage()
            .instance()
            .set(&DataKey::WatcherDelay, &watcher_delay_ledgers);
        env.storage().instance().set(&DataKey::TotalWithdrawn, &0i128);
        env.storage().instance().set(&DataKey::RootVersion, &0u32);
    }

    fn operator(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Operator).expect("not initialised")
    }

    fn guardian(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Guardian).expect("not initialised")
    }

    /// Propose a Merkle sum root committing to every customer balance and
    /// to total liabilities. The root stays pending for the watcher delay
    /// so anyone can recompute it from deposit events and the guardian can
    /// veto it before it governs withdrawals. Proposing again replaces
    /// the pending root and restarts its delay. Returns the ledger at
    /// which the pending root becomes activatable.
    pub fn anchor_root(env: Env, root: BytesN<32>, total_liabilities: i128, customer_count: u32) -> u32 {
        Self::operator(&env).require_auth();
        if total_liabilities < 0 {
            panic!("negative liabilities");
        }
        if total_liabilities > 0 && customer_count == 0 {
            panic!("liabilities without customers");
        }
        if root == BytesN::from_array(&env, &[0u8; 32]) {
            panic!("root must not be zero");
        }
        let delay: u32 = env.storage().instance().get(&DataKey::WatcherDelay).unwrap_or(0);
        let activates_at = env.ledger().sequence() + delay;
        env.storage().instance().set(&DataKey::PendingRoot, &root);
        env.storage()
            .instance()
            .set(&DataKey::PendingLiabilities, &total_liabilities);
        env.storage()
            .instance()
            .set(&DataKey::PendingCustomerCount, &customer_count);
        env.storage()
            .instance()
            .set(&DataKey::PendingActivatesAt, &activates_at);
        env.events().publish(
            (Symbol::new(&env, "root_proposed"),),
            (root, total_liabilities, customer_count, activates_at),
        );
        activates_at
    }

    /// Activate the pending root once its watcher delay has elapsed.
    /// Callable by anyone: activation needs no operator cooperation, so a
    /// watched, unvetoed root cannot be held back. Returns the new active
    /// root version.
    pub fn activate_root(env: Env) -> u32 {
        let root: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::PendingRoot)
            .expect("no pending root");
        let activates_at: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingActivatesAt)
            .unwrap_or(0);
        if env.ledger().sequence() < activates_at {
            panic!("watcher delay not elapsed");
        }
        let total_liabilities: i128 = env
            .storage()
            .instance()
            .get(&DataKey::PendingLiabilities)
            .unwrap_or(0);
        let customer_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCustomerCount)
            .unwrap_or(0);
        let version: u32 = env.storage().instance().get(&DataKey::RootVersion).unwrap_or(0) + 1;
        env.storage().instance().set(&DataKey::Root, &root);
        env.storage()
            .instance()
            .set(&DataKey::TotalLiabilities, &total_liabilities);
        env.storage()
            .instance()
            .set(&DataKey::CustomerCount, &customer_count);
        env.storage().instance().set(&DataKey::RootVersion, &version);
        Self::clear_pending(&env);
        env.events().publish(
            (Symbol::new(&env, "root_activated"), version),
            (root, total_liabilities, customer_count),
        );
        version
    }

    /// Guardian veto: kill the pending root before it can activate. The
    /// guardian is a separate key from the operator; it can only block a
    /// proposed root, never move funds or set liabilities itself.
    pub fn veto_root(env: Env) {
        Self::guardian(&env).require_auth();
        let root: BytesN<32> = env
            .storage()
            .instance()
            .get(&DataKey::PendingRoot)
            .expect("no pending root");
        let total_liabilities: i128 = env
            .storage()
            .instance()
            .get(&DataKey::PendingLiabilities)
            .unwrap_or(0);
        let customer_count: u32 = env
            .storage()
            .instance()
            .get(&DataKey::PendingCustomerCount)
            .unwrap_or(0);
        Self::clear_pending(&env);
        env.events().publish(
            (Symbol::new(&env, "root_vetoed"),),
            (root, total_liabilities, customer_count),
        );
    }

    fn clear_pending(env: &Env) {
        env.storage().instance().remove(&DataKey::PendingRoot);
        env.storage().instance().remove(&DataKey::PendingLiabilities);
        env.storage().instance().remove(&DataKey::PendingCustomerCount);
        env.storage().instance().remove(&DataKey::PendingActivatesAt);
    }

    /// The active root: (hash, total liabilities, customer count, version).
    /// Panics when no root has activated yet.
    pub fn root(env: Env) -> (BytesN<32>, i128, u32, u32) {
        (
            env.storage().instance().get(&DataKey::Root).expect("no active root"),
            env.storage().instance().get(&DataKey::TotalLiabilities).unwrap_or(0),
            env.storage().instance().get(&DataKey::CustomerCount).unwrap_or(0),
            env.storage().instance().get(&DataKey::RootVersion).unwrap_or(0),
        )
    }

    /// The pending root, if any: (hash, total liabilities, customer count,
    /// activates at ledger). Watchers read this during the delay window.
    pub fn pending_root(env: Env) -> Option<(BytesN<32>, i128, u32, u32)> {
        let root: BytesN<32> = env.storage().instance().get(&DataKey::PendingRoot)?;
        Some((
            root,
            env.storage().instance().get(&DataKey::PendingLiabilities).unwrap_or(0),
            env.storage().instance().get(&DataKey::PendingCustomerCount).unwrap_or(0),
            env.storage().instance().get(&DataKey::PendingActivatesAt).unwrap_or(0),
        ))
    }

    pub fn pooled_balance(env: Env) -> i128 {
        let token_id: Address = env.storage().instance().get(&DataKey::Token).expect("not initialised");
        token::Client::new(&env, &token_id).balance(&env.current_contract_address())
    }

    /// Operator withdrawal, hard capped on chain so cumulative withdrawals
    /// can never exceed the ACTIVE root's total liabilities. A pending
    /// root grants no withdrawal headroom. Per customer caps are enforced
    /// against the recomputable subledger before this is called.
    pub fn withdraw(env: Env, to: Address, amount: i128) {
        Self::operator(&env).require_auth();
        if amount <= 0 {
            panic!("amount must be positive");
        }
        let total_liabilities: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalLiabilities)
            .expect("no active root");
        let withdrawn: i128 = env.storage().instance().get(&DataKey::TotalWithdrawn).unwrap_or(0);
        let new_total = withdrawn
            .checked_add(amount)
            .expect("withdrawal total overflow");
        if new_total > total_liabilities {
            panic!("withdrawal exceeds anchored liabilities");
        }
        env.storage()
            .instance()
            .set(&DataKey::TotalWithdrawn, &new_total);
        let token_id: Address = env.storage().instance().get(&DataKey::Token).expect("not initialised");
        token::Client::new(&env, &token_id).transfer(&env.current_contract_address(), &to, &amount);
        env.events().publish(
            (Symbol::new(&env, "withdrawal"),),
            (to, amount, new_total),
        );
    }

    pub fn total_withdrawn(env: Env) -> i128 {
        env.storage().instance().get(&DataKey::TotalWithdrawn).unwrap_or(0)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _};
    use soroban_sdk::{token, Env};

    fn setup(delay: u32) -> (Env, OneTillPoolClient<'static>, Address, Address, Address) {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let operator = Address::generate(&env);
        let guardian = Address::generate(&env);
        let sac = env.register_stellar_asset_contract_v2(operator.clone());
        let pool_id = env.register(OneTillPool, ());
        let client = OneTillPoolClient::new(&env, &pool_id);
        client.init(&operator, &sac.address(), &guardian, &delay);
        // Fund the pool so withdrawals can transfer.
        token::StellarAssetClient::new(&env, &sac.address()).mint(&pool_id, &1_000_000);
        (env, client, operator, guardian, pool_id)
    }

    #[test]
    fn pending_root_does_not_cap_withdrawals_until_activated() {
        let (env, client, operator, _guardian, _pool) = setup(5);
        let root = BytesN::from_array(&env, &[7u8; 32]);
        let activates_at = client.anchor_root(&root, &400_000, &10);
        assert_eq!(activates_at, 105);
        assert_eq!(client.pending_root().unwrap().3, 105);
        // No active root yet: withdrawal must fail even within pending cap.
        assert!(client.try_withdraw(&operator, &1).is_err());
        // Activation before the delay must fail.
        env.ledger().set_sequence_number(104);
        assert!(client.try_activate_root().is_err());
        // At the activation ledger anyone can activate.
        env.ledger().set_sequence_number(105);
        assert_eq!(client.activate_root(), 1);
        assert!(client.pending_root().is_none());
        assert_eq!(client.root().1, 400_000);
        client.withdraw(&operator, &400_000);
        // Over the active cap: refused.
        assert!(client.try_withdraw(&operator, &1).is_err());
    }

    #[test]
    fn guardian_veto_kills_pending_root() {
        let (env, client, _operator, _guardian, _pool) = setup(5);
        let false_root = BytesN::from_array(&env, &[9u8; 32]);
        client.anchor_root(&false_root, &999_999, &10);
        client.veto_root();
        assert!(client.pending_root().is_none());
        env.ledger().set_sequence_number(1_000);
        assert!(client.try_activate_root().is_err());
        // Double veto with nothing pending fails too.
        assert!(client.try_veto_root().is_err());
    }

    #[test]
    fn veto_and_anchor_require_their_own_auth() {
        let (env, client, _operator, _guardian, _pool) = setup(5);
        let root = BytesN::from_array(&env, &[3u8; 32]);
        client.anchor_root(&root, &100, &1);
        env.set_auths(&[]);
        assert!(client.try_veto_root().is_err());
        assert!(client.try_anchor_root(&root, &100, &1).is_err());
        // Pending root survives the unauthorised veto attempt.
        assert!(client.pending_root().is_some());
    }

    #[test]
    fn init_refuses_second_init_same_guardian_and_zero_delay() {
        let (env, client, operator, guardian, _pool) = setup(5);
        let sac = env.register_stellar_asset_contract_v2(operator.clone());
        assert!(client.try_init(&operator, &sac.address(), &guardian, &5).is_err());

        let env2 = Env::default();
        env2.mock_all_auths();
        let op2 = Address::generate(&env2);
        let sac2 = env2.register_stellar_asset_contract_v2(op2.clone());
        let pool2 = env2.register(OneTillPool, ());
        let client2 = OneTillPoolClient::new(&env2, &pool2);
        // Guardian equal to operator would make the veto meaningless.
        assert!(client2.try_init(&op2, &sac2.address(), &op2, &5).is_err());
        // Zero watcher delay would let a false root activate unwatched.
        let g2 = Address::generate(&env2);
        assert!(client2.try_init(&op2, &sac2.address(), &g2, &0).is_err());
        // The refused attempts left the pool uninitialised and usable.
        client2.init(&op2, &sac2.address(), &g2, &5);
    }

    #[test]
    fn anchor_refuses_negative_liabilities_zero_customers_and_zero_root() {
        let (env, client, _operator, _guardian, _pool) = setup(5);
        let root = BytesN::from_array(&env, &[7u8; 32]);
        assert!(client.try_anchor_root(&root, &-1, &10).is_err());
        assert!(client.try_anchor_root(&root, &100, &0).is_err());
        let zero = BytesN::from_array(&env, &[0u8; 32]);
        assert!(client.try_anchor_root(&zero, &100, &10).is_err());
        assert!(client.pending_root().is_none());
    }

    #[test]
    fn reproposing_replaces_pending_root_and_restarts_delay() {
        let (env, client, _operator, _guardian, _pool) = setup(5);
        let first = BytesN::from_array(&env, &[1u8; 32]);
        let second = BytesN::from_array(&env, &[2u8; 32]);
        assert_eq!(client.anchor_root(&first, &100, &1), 105);
        env.ledger().set_sequence_number(104);
        assert_eq!(client.anchor_root(&second, &200, &2), 109);
        // The first root can no longer activate at its old ledger.
        env.ledger().set_sequence_number(105);
        assert!(client.try_activate_root().is_err());
        env.ledger().set_sequence_number(109);
        assert_eq!(client.activate_root(), 1);
        assert_eq!(client.root().1, 200);
        assert_eq!(client.root().2, 2);
        // Nothing pending: second activation and late veto both fail.
        assert!(client.try_activate_root().is_err());
        assert!(client.try_veto_root().is_err());
    }

    #[test]
    fn withdrawal_cap_is_cumulative_across_root_versions() {
        let (env, client, operator, _guardian, _pool) = setup(5);
        let r1 = BytesN::from_array(&env, &[1u8; 32]);
        client.anchor_root(&r1, &400_000, &10);
        env.ledger().set_sequence_number(105);
        client.activate_root();
        client.withdraw(&operator, &400_000);
        assert_eq!(client.total_withdrawn(), 400_000);
        assert_eq!(client.pooled_balance(), 600_000);
        // A larger later root grants only the difference, never a reset.
        let r2 = BytesN::from_array(&env, &[2u8; 32]);
        client.anchor_root(&r2, &500_000, &11);
        env.ledger().set_sequence_number(110);
        assert_eq!(client.activate_root(), 2);
        client.withdraw(&operator, &100_000);
        assert!(client.try_withdraw(&operator, &1).is_err());
        // A smaller later root grants nothing back.
        let r3 = BytesN::from_array(&env, &[3u8; 32]);
        client.anchor_root(&r3, &300_000, &9);
        env.ledger().set_sequence_number(115);
        assert_eq!(client.activate_root(), 3);
        assert!(client.try_withdraw(&operator, &1).is_err());
        assert_eq!(client.total_withdrawn(), 500_000);
    }

    #[test]
    fn withdraw_refuses_zero_negative_and_unauthorised() {
        let (env, client, operator, _guardian, _pool) = setup(5);
        let root = BytesN::from_array(&env, &[7u8; 32]);
        client.anchor_root(&root, &400_000, &10);
        env.ledger().set_sequence_number(105);
        client.activate_root();
        assert!(client.try_withdraw(&operator, &0).is_err());
        assert!(client.try_withdraw(&operator, &-1).is_err());
        env.set_auths(&[]);
        assert!(client.try_withdraw(&operator, &1).is_err());
        assert_eq!(client.total_withdrawn(), 0);
    }
}
