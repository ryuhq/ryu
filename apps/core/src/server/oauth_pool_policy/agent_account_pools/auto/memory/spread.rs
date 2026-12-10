//! Child sessions (subagents) that get an account of their own.
//!
//! A child has its own entry in the table that remembers which account each
//! session last used, under its own session id, so it never reads or writes
//! the entry of the conversation that started it. A new child sits on the
//! usable account with the fewest live sessions, and keeps that account until
//! the account can no longer serve it.

use std::collections::HashMap;
use std::time::{Duration, Instant};

use super::{bound, AccountKey, Candidate, Memory, STICKY_TTL};

/// How long a session counts as live on its account after its last served
/// request, or after it took its seat there.
pub(crate) const LIVE_TTL: Duration = Duration::from_secs(15 * 60);

impl Memory {
    /// How many sessions sit on each account now, by (provider, account): a
    /// session counts for the account it last used, for [`LIVE_TTL`].
    pub(crate) fn live_sessions(&self, now: Instant) -> HashMap<AccountKey, usize> {
        let mut live: HashMap<AccountKey, usize> = HashMap::new();
        for ((provider, _), (account, at)) in &self.sticky {
            if now.saturating_duration_since(*at) < LIVE_TTL {
                *live.entry((provider.clone(), account.clone())).or_default() += 1;
            }
        }
        live
    }

    /// The accounts to try for `model` for the child session `session`, in
    /// order. Accounts at a limit or without access are left out, and no
    /// account outside `candidates` is ever named.
    ///
    /// A child that already sits on a usable account starts there (prompt
    /// caching; a binding never reranks). Any other child starts at the
    /// account of the first priority group that the fewest live sessions sit
    /// on, and takes its seat at once, so children that start in the same
    /// instant spread evenly. Equal accounts keep the order of the provider's
    /// strategy: the active account first under "manual", then by id.
    pub(crate) fn child_order(
        &mut self,
        provider: &str,
        session: &str,
        model: &str,
        candidates: &[Candidate],
        manual: bool,
        now: Instant,
    ) -> Vec<String> {
        let mut usable: Vec<&Candidate> = candidates
            .iter()
            .filter(|candidate| self.usable(provider, &candidate.id, model, now))
            .collect();
        if usable.is_empty() {
            return Vec::new();
        }
        let own = (provider.to_owned(), session.to_owned());
        let seat = self
            .sticky
            .get(&own)
            .filter(|(_, at)| now.saturating_duration_since(*at) < STICKY_TTL)
            .map(|(account, _)| account.clone())
            .filter(|account| usable.iter().any(|candidate| candidate.id == *account));
        // Live sessions per account, without this child's own seat.
        let mut live: HashMap<&str, usize> = HashMap::new();
        for ((owner, other), (account, at)) in &self.sticky {
            if owner == provider
                && other != session
                && now.saturating_duration_since(*at) < LIVE_TTL
            {
                *live.entry(account.as_str()).or_default() += 1;
            }
        }
        let seats = |id: &str| live.get(id).copied().unwrap_or(0);
        usable.sort_by(|left, right| {
            (
                left.priority,
                seats(left.id.as_str()),
                !(manual && left.active),
                &left.id,
            )
                .cmp(&(
                    right.priority,
                    seats(right.id.as_str()),
                    !(manual && right.active),
                    &right.id,
                ))
        });
        let mut order: Vec<String> = usable
            .into_iter()
            .map(|candidate| candidate.id.clone())
            .collect();
        match seat {
            Some(account) => {
                if let Some(position) = order.iter().position(|id| *id == account) {
                    let account = order.remove(position);
                    order.insert(0, account);
                }
            }
            None => {
                bound(&mut self.sticky, |(_, at)| {
                    now.saturating_duration_since(*at) < STICKY_TTL
                });
                self.sticky.insert(own, (order[0].clone(), now));
            }
        }
        order
    }
}

#[cfg(test)]
mod tests;
