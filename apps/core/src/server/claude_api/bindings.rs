//! Which saved Claude account each session uses, and which accounts the
//! proxy leaves aside for now: an account that answered with a limit cools
//! down until its reset, and an account whose login was refused waits for a
//! new login. In memory only; nothing here is a credential.

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use axum::http::{HeaderValue, StatusCode};

const MAX_BINDINGS: usize = 10_000;
const IDLE_TTL: Duration = Duration::from_secs(60 * 60);
const DEFAULT_COOLDOWN: Duration = Duration::from_secs(60);
const MAX_COOLDOWN: Duration = Duration::from_secs(32 * 24 * 60 * 60);

pub(super) struct Binding {
    pub(super) account_id: String,
    pub(super) last_used: Instant,
}

pub(super) struct EligibleAccount {
    pub(super) account_id: String,
    pub(super) revision: Vec<u8>,
}

pub(super) enum AccountHealth {
    Cooling(Instant),
    NeedsReauth { revision: Vec<u8> },
}

pub(super) enum Selection {
    Account(String, Vec<u8>),
    NotConnected,
    Disabled,
    Cooling(Duration),
    NeedsReauth,
}

#[derive(Default)]
pub(super) struct Bindings {
    pub(super) sessions: HashMap<String, Binding>,
    pub(super) health: HashMap<String, AccountHealth>,
    pool_cursor: crate::server::oauth_pool_usage::PoolCursor,
}

impl Bindings {
    #[cfg(test)]
    pub(super) fn select(
        &mut self,
        session: &str,
        eligible: &[EligibleAccount],
        active: &str,
    ) -> Selection {
        self.select_with_policy(
            session,
            eligible,
            active,
            &crate::server::oauth_pool_policy::Policy::default(),
        )
    }

    pub(super) fn select_with_policy(
        &mut self,
        session: &str,
        eligible: &[EligibleAccount],
        active: &str,
        policy: &crate::server::oauth_pool_policy::Policy,
    ) -> Selection {
        let now = Instant::now();
        self.sessions
            .retain(|_, binding| now.duration_since(binding.last_used) < IDLE_TTL);
        self.health.retain(|id, health| {
            let Some(account) = eligible.iter().find(|account| &account.account_id == id) else {
                return false;
            };
            match health {
                AccountHealth::Cooling(until) => *until > now,
                AccountHealth::NeedsReauth { revision } => account.revision == *revision,
            }
        });
        if let Some(binding) = self.sessions.get_mut(session) {
            if let Some(account) = eligible
                .iter()
                .find(|account| account.account_id == binding.account_id)
                .filter(|_| {
                    policy.allowed(&binding.account_id)
                        && !self.health.contains_key(&binding.account_id)
                })
            {
                binding.last_used = now;
                return Selection::Account(binding.account_id.clone(), account.revision.clone());
            }
        }
        self.release(session);
        let ready: Vec<_> = eligible
            .iter()
            .filter(|account| !self.health.contains_key(&account.account_id))
            .map(|account| crate::server::oauth_pool_usage::Candidate {
                account_id: &account.account_id,
                revision: &account.revision,
            })
            .collect();
        let selected = self
            .pool_cursor
            .select("claude-pro-max", &ready, active, policy)
            .and_then(|index| {
                eligible
                    .iter()
                    .find(|account| account.account_id == ready[index].account_id)
            });
        let Some(selected) = selected else {
            if eligible
                .iter()
                .all(|account| !policy.allowed(&account.account_id))
            {
                return Selection::Disabled;
            }
            let retry_after = self
                .health
                .values()
                .filter_map(|health| match health {
                    AccountHealth::Cooling(until) => Some(until.duration_since(now)),
                    AccountHealth::NeedsReauth { .. } => None,
                })
                .min();
            return retry_after.map_or(Selection::NeedsReauth, Selection::Cooling);
        };
        if self.sessions.len() >= MAX_BINDINGS {
            if let Some(oldest) = self
                .sessions
                .iter()
                .min_by_key(|(_, binding)| binding.last_used)
                .map(|(id, _)| id.clone())
            {
                self.release(&oldest);
            }
        }
        self.sessions.insert(
            session.to_owned(),
            Binding {
                account_id: selected.account_id.clone(),
                last_used: now,
            },
        );
        Selection::Account(selected.account_id.clone(), selected.revision.clone())
    }

    fn release(&mut self, session: &str) {
        self.sessions.remove(session);
    }

    pub(super) fn peek(&self, session: &str) -> Option<String> {
        self.sessions
            .get(session)
            .filter(|binding| binding.last_used.elapsed() < IDLE_TTL)
            .map(|binding| binding.account_id.clone())
    }

    pub(super) fn release_if_matches(&mut self, session: &str, account_id: &str) {
        if self
            .sessions
            .get(session)
            .is_some_and(|binding| binding.account_id == account_id)
        {
            self.release(session);
        }
    }

    pub(super) fn record_failure(
        &mut self,
        session: &str,
        account_id: &str,
        revision: &[u8],
        status: StatusCode,
        retry_after: Option<&HeaderValue>,
        reset_deadlines: &[Option<&HeaderValue>],
    ) {
        self.release_if_matches(session, account_id);
        let health = match status {
            StatusCode::TOO_MANY_REQUESTS | StatusCode::SERVICE_UNAVAILABLE => {
                let wait = retry_after
                    .and_then(|value| value.to_str().ok())
                    .and_then(|value| value.parse::<u64>().ok())
                    .map(Duration::from_secs)
                    .or_else(|| {
                        reset_deadlines
                            .iter()
                            .flatten()
                            .filter_map(|value| value.to_str().ok())
                            .filter_map(|value| chrono::DateTime::parse_from_rfc3339(value).ok())
                            .filter_map(|deadline| {
                                (deadline.with_timezone(&chrono::Utc) - chrono::Utc::now())
                                    .to_std()
                                    .ok()
                            })
                            .max()
                    })
                    .unwrap_or(DEFAULT_COOLDOWN)
                    .min(MAX_COOLDOWN);
                AccountHealth::Cooling(Instant::now() + wait)
            }
            StatusCode::UNAUTHORIZED | StatusCode::FORBIDDEN => AccountHealth::NeedsReauth {
                revision: revision.to_vec(),
            },
            _ => return,
        };
        self.health.insert(account_id.to_owned(), health);
    }

    /// Forget that `account_id` cools down after a limit answer, so the next
    /// request may try it again. A refused login stays: only a new login
    /// clears that. `true` when a cooldown was removed.
    pub(super) fn clear_cooldown(&mut self, account_id: &str) -> bool {
        if matches!(self.health.get(account_id), Some(AccountHealth::Cooling(_))) {
            self.health.remove(account_id);
            return true;
        }
        false
    }
}

pub(super) fn bindings() -> &'static Mutex<Bindings> {
    static BINDINGS: OnceLock<Mutex<Bindings>> = OnceLock::new();
    BINDINGS.get_or_init(|| Mutex::new(Bindings::default()))
}

/// The account a live Claude proxy session is bound to, without touching the
/// binding: no idle-TTL refresh, no selection and no eviction. A binding past
/// its idle TTL reads as unbound because the next request would reselect.
pub(crate) fn peek_binding(session_key: &str) -> Option<String> {
    bindings()
        .lock()
        .expect("Claude session binding mutex")
        .peek(session_key)
}

/// Let the proxy try `account_id` again before its cooldown ends. Only for a
/// caller that has just read from the vendor that the account has usage left
/// (see the limit recheck of the account pools). It never touches a refused
/// login, and a wrong call costs one more limit answer, which starts the
/// cooldown again.
pub(crate) fn clear_cooldown(account_id: &str) -> bool {
    bindings()
        .lock()
        .expect("Claude session binding mutex")
        .clear_cooldown(account_id)
}
