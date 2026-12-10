//! What a provider route does while the routing computer is away, and which
//! path its connections took.
//!
//! A provider route fails closed: while the computer that routes this node
//! cannot be reached, the provider's connections are refused rather than
//! leaving from this node's own network. The node owner can allow a fallback
//! per provider. It applies only when the routing computer is away (no link,
//! a link that just dropped, or no answer in time) and has been away for at
//! least [`GRACE`], so the short gap of a reconnect never sends a request
//! from this node. A destination the routing computer refuses is never
//! retried from this node.
//!
//! Every provider connection records the path it took, so the owner can see
//! whether the last one left through the routing computer, fell back to this
//! node's network, or was refused.

use super::{mux::OpenError, providers::ProviderRoute, PROVIDER_FALLBACK_PREF_KEY};
use crate::server::preferences::PreferencesStore;
use serde::Serialize;
use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Mutex, OnceLock},
};

/// How long the routing computer must have been away before an allowed
/// fallback applies.
pub(crate) const GRACE: std::time::Duration = std::time::Duration::from_secs(30);

/// The path one provider connection took.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub(crate) enum Path {
    /// Left through the routing computer.
    Router,
    /// The routing computer was away and the owner allowed this node's network.
    Fallback,
    /// Refused: nothing left this node.
    Refused,
}

/// The last path of one provider route and how often each path was taken
/// since this Core started.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PathRecord {
    pub last: Path,
    pub last_at_ms: i64,
    pub router: u64,
    pub fallback: u64,
    pub refused: u64,
}

/// Why the route could not carry a connection.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum RouteFailure {
    /// No routing computer is attached.
    Offline,
    /// The attached routing computer did not open the stream.
    Open(OpenError),
}

impl RouteFailure {
    /// The routing computer is away, as opposed to answering with a refusal.
    pub(crate) fn unreachable(&self) -> bool {
        matches!(
            self,
            Self::Offline | Self::Open(OpenError::Closed | OpenError::Timeout)
        )
    }

    /// The sentence the refused client reads.
    pub(crate) fn describe(&self) -> String {
        match self {
            Self::Offline => "the desktop route is offline; open Ryu on that computer or turn off \"Route traffic through this computer\"".to_owned(),
            Self::Open(OpenError::Refused(code)) => code.describe().to_owned(),
            Self::Open(OpenError::Timeout) => "the desktop did not answer in time".to_owned(),
            Self::Open(OpenError::Busy) => {
                "the desktop route is at its connection limit".to_owned()
            }
            Self::Open(OpenError::Closed) => "the desktop route disconnected".to_owned(),
        }
    }
}

/// What happens to a provider connection the route could not carry: it leaves
/// from this node only when the routing computer is away AND the owner allowed
/// the fallback for that provider. Everything else is refused.
pub(crate) fn outcome(failure: &RouteFailure, fallback_allowed: bool) -> Path {
    if fallback_allowed && failure.unreachable() {
        Path::Fallback
    } else {
        Path::Refused
    }
}

#[derive(Default)]
struct State {
    allowed: BTreeSet<ProviderRoute>,
    paths: BTreeMap<ProviderRoute, PathRecord>,
}

impl State {
    fn record(&mut self, route: ProviderRoute, path: Path, now_ms: i64) {
        let record = self.paths.entry(route).or_insert(PathRecord {
            last: path,
            last_at_ms: now_ms,
            router: 0,
            fallback: 0,
            refused: 0,
        });
        record.last = path;
        record.last_at_ms = now_ms;
        match path {
            Path::Router => record.router += 1,
            Path::Fallback => record.fallback += 1,
            Path::Refused => record.refused += 1,
        }
    }
}

fn state() -> &'static Mutex<State> {
    static STATE: OnceLock<Mutex<State>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(State::default()))
}

fn parse(value: &str) -> BTreeSet<ProviderRoute> {
    serde_json::from_str::<Vec<String>>(value)
        .unwrap_or_default()
        .iter()
        .filter_map(|id| ProviderRoute::from_id(id))
        .collect()
}

fn serialize(routes: &BTreeSet<ProviderRoute>) -> String {
    serde_json::to_string(&routes.iter().map(|route| route.id()).collect::<Vec<_>>())
        .unwrap_or_else(|_| "[]".to_owned())
}

/// Boot: restore the owner's fallback choices. Nothing stored means no
/// provider may fall back.
pub(crate) async fn init(store: &PreferencesStore) {
    if let Ok(Some(value)) = store.get(PROVIDER_FALLBACK_PREF_KEY).await {
        if let Ok(mut state) = state().lock() {
            state.allowed = parse(&value);
        }
    }
}

/// Whether the owner allowed `route` to leave from this node while the
/// routing computer is away.
pub(crate) fn allowed(route: ProviderRoute) -> bool {
    state()
        .lock()
        .is_ok_and(|state| state.allowed.contains(&route))
}

/// Allow or forbid the fallback for one provider route. Saved first and
/// applied only after the save succeeded, like the route switch itself.
pub(crate) async fn set_allowed(
    store: &PreferencesStore,
    route: ProviderRoute,
    on: bool,
) -> Result<(), String> {
    let apply = |routes: &mut BTreeSet<ProviderRoute>| {
        if on {
            routes.insert(route);
        } else {
            routes.remove(&route);
        }
    };
    let serialized = {
        let mut next = state()
            .lock()
            .map_err(|_| "provider routes are unavailable".to_owned())?
            .allowed
            .clone();
        apply(&mut next);
        serialize(&next)
    };
    store
        .set(PROVIDER_FALLBACK_PREF_KEY, &serialized)
        .await
        .map_err(|error| format!("could not save the fallback choice: {error}"))?;
    apply(
        &mut state()
            .lock()
            .map_err(|_| "provider routes are unavailable".to_owned())?
            .allowed,
    );
    Ok(())
}

/// Record the path one provider connection took.
pub(crate) fn record(route: ProviderRoute, path: Path) {
    if let Ok(mut state) = state().lock() {
        state.record(route, path, chrono::Utc::now().timestamp_millis());
    }
}

/// The last path of `route`, if it carried a connection since this Core started.
pub(crate) fn last(route: ProviderRoute) -> Option<PathRecord> {
    state()
        .lock()
        .ok()
        .and_then(|state| state.paths.get(&route).copied())
}

#[cfg(test)]
mod tests {
    use super::super::frame::RefuseCode;
    use super::*;

    #[test]
    fn a_route_fails_closed_while_the_routing_computer_is_away_unless_fallback_is_allowed() {
        for away in [
            RouteFailure::Offline,
            RouteFailure::Open(OpenError::Closed),
            RouteFailure::Open(OpenError::Timeout),
        ] {
            assert!(away.unreachable(), "{away:?}");
            assert_eq!(outcome(&away, false), Path::Refused, "{away:?}");
            assert_eq!(outcome(&away, true), Path::Fallback, "{away:?}");
        }
    }

    #[test]
    fn a_refusal_by_the_routing_computer_never_falls_back() {
        for refusal in [
            RouteFailure::Open(OpenError::Refused(RefuseCode::Blocked)),
            RouteFailure::Open(OpenError::Refused(RefuseCode::Unreachable)),
            RouteFailure::Open(OpenError::Refused(RefuseCode::Invalid)),
            RouteFailure::Open(OpenError::Busy),
        ] {
            assert!(!refusal.unreachable(), "{refusal:?}");
            assert_eq!(outcome(&refusal, false), Path::Refused, "{refusal:?}");
            assert_eq!(outcome(&refusal, true), Path::Refused, "{refusal:?}");
        }
    }

    #[test]
    fn the_refused_client_reads_why() {
        assert!(RouteFailure::Offline
            .describe()
            .starts_with("the desktop route is offline"));
        assert_eq!(
            RouteFailure::Open(OpenError::Refused(RefuseCode::Blocked)).describe(),
            RefuseCode::Blocked.describe()
        );
        assert_eq!(
            RouteFailure::Open(OpenError::Closed).describe(),
            "the desktop route disconnected"
        );
    }

    #[test]
    fn the_record_keeps_the_last_path_and_counts_each_one() {
        let mut state = State::default();
        assert!(!state.paths.contains_key(&ProviderRoute::Claude));
        state.record(ProviderRoute::Claude, Path::Router, 10);
        state.record(ProviderRoute::Claude, Path::Router, 20);
        state.record(ProviderRoute::Claude, Path::Refused, 30);
        state.record(ProviderRoute::Claude, Path::Fallback, 40);
        assert_eq!(
            state.paths.get(&ProviderRoute::Claude).copied(),
            Some(PathRecord {
                last: Path::Fallback,
                last_at_ms: 40,
                router: 2,
                fallback: 1,
                refused: 1,
            })
        );
        assert_eq!(
            serde_json::to_value(state.paths[&ProviderRoute::Claude]).unwrap(),
            serde_json::json!({
                "last": "fallback",
                "lastAtMs": 40,
                "router": 2,
                "fallback": 1,
                "refused": 1
            })
        );
    }

    #[test]
    fn stored_fallback_choices_ignore_unknown_values_and_default_to_none() {
        assert_eq!(
            parse(r#"["claude","openai"]"#),
            BTreeSet::from([ProviderRoute::Claude])
        );
        assert!(parse("not json").is_empty());
        assert!(parse("true").is_empty());
        assert_eq!(
            serialize(&BTreeSet::from([ProviderRoute::Claude])),
            r#"["claude"]"#
        );
        assert_eq!(serialize(&BTreeSet::new()), "[]");
    }
}
