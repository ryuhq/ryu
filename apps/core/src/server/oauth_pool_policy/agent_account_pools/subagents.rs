//! "Accounts for subagents": which accounts the child sessions of an agent use.
//!
//! An agent's conversation is bound to one account. Its subagents used to run
//! on that same account, so many of them drained one usage window together
//! while the other accounts of the pool sat unused. An agent now has one of
//! three choices:
//!
//! - `same` lets every child share the agent's session and so its account,
//!   as before;
//! - `spread` gives every child an account of its own among the agent's own
//!   candidates (its pool, or every saved account on Auto). This is what an
//!   agent with a pool or on Auto does when nothing is stored;
//! - `pool` gives every child an account of its own from another named pool.
//!
//! Core can spread only the children whose provider requests it serves itself
//! ([`super::auto`]). A subagent that an outside program starts inside its own
//! process uses that program's login and is never seen here.
//!
//! The choice is stored beside the pool assignment and holds ids only.

use std::collections::BTreeSet;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use super::model::{valid_id, Catalog, PoolError, MAX_ASSIGNMENTS};
use super::modes::Mode;

/// The start of the conversation id Core gives a delegate it runs for another
/// agent (`workflow::delegation`). Its Pi sends that id as its session id.
pub(crate) const DELEGATE_PREFIX: &str = "delegate-";
/// Marks the session id of a child that an agent process starts itself:
/// `<parent session>#sub:<child>`.
pub(crate) const CHILD_MARKER: &str = "#sub:";
/// The choices a client may send, as the list route reports them.
pub(crate) const MODES: [SubagentMode; 3] =
    [SubagentMode::Same, SubagentMode::Spread, SubagentMode::Pool];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SubagentMode {
    /// The agent's own account.
    Same,
    /// An account of its own among the agent's own candidates.
    Spread,
    /// An account of its own from the pool `poolId` names.
    Pool,
}

/// The stored choice of one agent.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SubagentAccounts {
    pub mode: SubagentMode,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pool_id: Option<String>,
}

/// A child session that gets an account of its own.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct OwnAccount {
    /// The pool to choose from when it is not the agent's own candidates.
    pub pool: Option<String>,
}

/// The session a child shares when it gets no account of its own: the part
/// before the marker. `None` when `session` names no such child.
pub(crate) fn parent_session(session: &str) -> Option<&str> {
    let (parent, child) = session.split_once(CHILD_MARKER)?;
    (!parent.is_empty() && !child.is_empty()).then_some(parent)
}

/// Whether a session id is the one of a child session. The id comes from the
/// agent process, so it decides only how an account is chosen among the
/// accounts the agent may use, never which accounts those are.
pub(crate) fn is_child(session: &str) -> bool {
    session.starts_with(DELEGATE_PREFIX) || parent_session(session).is_some()
}

impl Catalog {
    /// What a hand-edited or older record may hold that
    /// [`Catalog::set_subagents`] would refuse is dropped: the agent then has
    /// the default again.
    pub(super) fn sanitize_subagents(&mut self) {
        let known: BTreeSet<&str> = self.pools.iter().map(|pool| pool.id.as_str()).collect();
        self.subagents.retain(|agent, choice| {
            valid_id(agent)
                && match choice.mode {
                    SubagentMode::Same => true,
                    SubagentMode::Spread => false,
                    SubagentMode::Pool => choice
                        .pool_id
                        .as_deref()
                        .is_some_and(|pool| known.contains(pool)),
                }
        });
        for choice in self.subagents.values_mut() {
            if choice.mode != SubagentMode::Pool {
                choice.pool_id = None;
            }
        }
        while self.subagents.len() > MAX_ASSIGNMENTS {
            self.subagents.pop_last();
        }
    }

    /// Store an agent's choice. `spread` is the default and stores nothing.
    pub(crate) fn set_subagents(
        &mut self,
        agent_id: &str,
        choice: SubagentAccounts,
    ) -> Result<(), PoolError> {
        if !valid_id(agent_id) {
            return Err(PoolError::Invalid("agent id is invalid"));
        }
        let stored = match choice.mode {
            SubagentMode::Spread => {
                self.subagents.remove(agent_id);
                return Ok(());
            }
            SubagentMode::Same => SubagentAccounts {
                mode: SubagentMode::Same,
                pool_id: None,
            },
            SubagentMode::Pool => {
                let Some(pool_id) = choice.pool_id else {
                    return Err(PoolError::Invalid(
                        "subagents.poolId is required for a pool",
                    ));
                };
                if !self.pools.iter().any(|pool| pool.id == pool_id) {
                    return Err(PoolError::NotFound);
                }
                SubagentAccounts {
                    mode: SubagentMode::Pool,
                    pool_id: Some(pool_id),
                }
            }
        };
        if !self.subagents.contains_key(agent_id) && self.subagents.len() >= MAX_ASSIGNMENTS {
            return Err(PoolError::LimitReached);
        }
        self.subagents.insert(agent_id.to_owned(), stored);
        Ok(())
    }

    /// Whether a child session of `agent_id` gets an account of its own, and
    /// from where. `None` is the agent's own account: the stored `same`, and
    /// an agent with neither a pool nor Auto that names no other pool.
    ///
    /// `serves` says whether a pool holds a saved account of the provider the
    /// request is for. A named pool that holds none counts as not named, as
    /// an agent's own pool that holds none limits nothing: the child then
    /// does what an agent without the setting does, inside the accounts the
    /// agent itself may use.
    pub(crate) fn child_account(
        &self,
        agent_id: &str,
        serves: impl Fn(&str) -> bool,
    ) -> Option<OwnAccount> {
        let choice = self.subagents.get(agent_id);
        match choice.map(|choice| (choice.mode, choice.pool_id.as_deref())) {
            Some((SubagentMode::Same, _)) => None,
            Some((SubagentMode::Pool, Some(pool_id))) if serves(pool_id) => Some(OwnAccount {
                pool: Some(pool_id.to_owned()),
            }),
            _ => (self.mode_of(agent_id) != Mode::None).then_some(OwnAccount { pool: None }),
        }
    }

    /// The account ids pool `pool_id` holds for one provider. Empty when the
    /// pool is gone or holds none.
    pub(crate) fn pool_accounts(
        &self,
        pool_id: &str,
        same_provider: impl Fn(&str) -> bool,
    ) -> BTreeSet<String> {
        self.pools
            .iter()
            .find(|pool| pool.id == pool_id)
            .map(|pool| {
                pool.accounts
                    .iter()
                    .filter(|account| same_provider(&account.provider_id))
                    .map(|account| account.account_id.clone())
                    .collect()
            })
            .unwrap_or_default()
    }
}

/// How many live sessions sit on each account that is a member of a pool,
/// from the bindings Core holds in memory: `[{providerId, accountId,
/// sessions}]`, accounts with none left out. No provider is asked, and no
/// account is named that the pools do not already name.
pub(crate) fn live_view(catalog: &Catalog) -> Vec<Value> {
    let live = super::auto::memory::lock(super::auto::memory::global())
        .live_sessions(std::time::Instant::now());
    let members: BTreeSet<_> = catalog
        .pools
        .iter()
        .flat_map(|pool| pool.accounts.iter())
        .collect();
    members
        .into_iter()
        .filter_map(|member| {
            let sessions: usize = live
                .iter()
                .filter(|((provider, account), _)| {
                    account == &member.account_id
                        && super::scope::same_account_list(&member.provider_id, provider)
                })
                .map(|(_, count)| *count)
                .sum();
            (sessions > 0).then(|| {
                json!({
                    "providerId": member.provider_id,
                    "accountId": member.account_id,
                    "sessions": sessions,
                })
            })
        })
        .collect()
}
