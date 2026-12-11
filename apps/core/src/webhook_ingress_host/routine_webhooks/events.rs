//! Recent webhook requests of each routine, including the refused ones.
//!
//! This is what lets the owner see why a sender's request did not start a run
//! (wrong signature, repeated delivery id, over the rate limit and so on). It
//! holds no request body and no secret. A request that failed the signature
//! check is recorded without its delivery id, because nothing about it is
//! authenticated.
//!
//! In memory and bounded: the list restarts empty with Core. Runs that did
//! start are also in the routine's durable history.

use std::collections::{HashMap, VecDeque};
use std::sync::{LazyLock, Mutex};

use serde::Serialize;

/// How many requests are kept per routine (newest last).
pub(crate) const MAX_EVENTS: usize = 50;

/// How many routines have a list at once. A request for a further routine is
/// not recorded; only routines with a webhook record are ever listed.
const MAX_ROUTINES: usize = 512;

/// What became of one request.
#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub(crate) enum EventOutcome {
    /// A run was started and has not finished.
    Started,
    /// The started run finished.
    Succeeded,
    /// The started run failed; the error is in the routine history.
    Failed,
    /// The routine requires approval: an approval request is pending instead.
    AwaitingApproval,
    /// Refused: the signature was missing, wrong or outside the time window.
    BadSignature,
    /// Ignored: this delivery id was already accepted.
    Duplicate,
    /// Refused: the routine is over its rate limit.
    RateLimited,
    /// Refused: the body is over the size limit.
    TooLarge,
    /// Refused: an earlier run of the routine is still in progress.
    Busy,
    /// Refused: automations are paused on this node.
    Paused,
    /// Refused: the routine is turned off.
    Disabled,
    /// Refused: the routine requires approval and none could be raised.
    ApprovalUnavailable,
    /// Refused: the routine changed or was deleted while the request was handled.
    Gone,
}

impl EventOutcome {
    /// Whether the request was accepted (a run or an approval request exists).
    pub(crate) fn accepted(self) -> bool {
        matches!(
            self,
            Self::Started | Self::Succeeded | Self::Failed | Self::AwaitingApproval
        )
    }
}

/// One recorded request.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub(crate) struct WebhookEvent {
    /// When Core handled the request (RFC 3339).
    pub at: String,
    pub outcome: EventOutcome,
    pub accepted: bool,
    /// Core's id for an accepted request, as returned to the sender.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub event_id: Option<String>,
    /// The run or conversation id, once the started run finished.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub run_id: Option<String>,
    /// Body size in bytes, for requests that passed the signature check.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<usize>,
}

/// The lists of every routine.
#[derive(Default)]
pub(crate) struct EventLog {
    routines: HashMap<String, VecDeque<WebhookEvent>>,
}

impl EventLog {
    fn push(&mut self, id: &str, event: WebhookEvent) {
        if !self.routines.contains_key(id) && self.routines.len() >= MAX_ROUTINES {
            return;
        }
        let events = self.routines.entry(id.to_owned()).or_default();
        events.push_back(event);
        while events.len() > MAX_EVENTS {
            events.pop_front();
        }
    }

    fn finish(&mut self, id: &str, event_id: &str, outcome: EventOutcome, run_id: Option<String>) {
        let found = self.routines.get_mut(id).and_then(|events| {
            events
                .iter_mut()
                .rev()
                .find(|event| event.event_id.as_deref() == Some(event_id))
        });
        if let Some(event) = found {
            event.outcome = outcome;
            event.accepted = outcome.accepted();
            event.run_id = run_id;
        }
    }
}

static LOG: LazyLock<Mutex<EventLog>> = LazyLock::new(Mutex::default);

fn log() -> std::sync::MutexGuard<'static, EventLog> {
    LOG.lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

/// Record a request of routine `id`.
pub(crate) fn record(
    id: &str,
    outcome: EventOutcome,
    event_id: Option<&str>,
    bytes: Option<usize>,
) {
    log().push(
        id,
        WebhookEvent {
            at: chrono::Utc::now().to_rfc3339(),
            outcome,
            accepted: outcome.accepted(),
            event_id: event_id.map(str::to_owned),
            run_id: None,
            bytes,
        },
    );
}

/// Set the final outcome of the started run `event_id` of routine `id`.
pub(crate) fn finish(id: &str, event_id: &str, outcome: EventOutcome, run_id: Option<String>) {
    log().finish(id, event_id, outcome, run_id);
}

/// The recorded requests of routine `id`, oldest first.
pub(crate) fn list(id: &str) -> Vec<WebhookEvent> {
    log()
        .routines
        .get(id)
        .map(|events| events.iter().cloned().collect())
        .unwrap_or_default()
}

/// Forget the requests of routine `id` (its webhook was turned off).
pub(crate) fn forget(id: &str) {
    log().routines.remove(id);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(outcome: EventOutcome, event_id: Option<&str>) -> WebhookEvent {
        WebhookEvent {
            at: "2026-11-17T00:00:00Z".to_owned(),
            outcome,
            accepted: outcome.accepted(),
            event_id: event_id.map(str::to_owned),
            run_id: None,
            bytes: None,
        }
    }

    #[test]
    fn each_routine_keeps_only_its_newest_requests() {
        let mut log = EventLog::default();
        for index in 0..(MAX_EVENTS + 5) {
            log.push(
                "a",
                event(EventOutcome::Duplicate, Some(&index.to_string())),
            );
        }
        let kept = &log.routines["a"];
        assert_eq!(kept.len(), MAX_EVENTS);
        assert_eq!(kept.front().unwrap().event_id.as_deref(), Some("5"));
    }

    #[test]
    fn the_number_of_listed_routines_is_bounded() {
        let mut log = EventLog::default();
        for index in 0..(MAX_ROUTINES + 3) {
            log.push(
                &format!("r{index}"),
                event(EventOutcome::BadSignature, None),
            );
        }
        assert_eq!(log.routines.len(), MAX_ROUTINES);
        // A routine that already has a list keeps recording.
        log.push("r0", event(EventOutcome::Duplicate, None));
        assert_eq!(log.routines["r0"].len(), 2);
    }

    #[test]
    fn finishing_a_run_updates_its_own_entry_only() {
        let mut log = EventLog::default();
        log.push("a", event(EventOutcome::Started, Some("one")));
        log.push("a", event(EventOutcome::Started, Some("two")));
        log.finish("a", "one", EventOutcome::Failed, None);
        log.finish(
            "a",
            "two",
            EventOutcome::Succeeded,
            Some("run_2".to_owned()),
        );
        log.finish("a", "missing", EventOutcome::Failed, None);
        let events = &log.routines["a"];
        assert_eq!(events[0].outcome, EventOutcome::Failed);
        assert!(events[0].accepted, "a failed run was still accepted");
        assert_eq!(events[1].outcome, EventOutcome::Succeeded);
        assert_eq!(events[1].run_id.as_deref(), Some("run_2"));
    }

    #[test]
    fn refusals_are_not_accepted_and_serialize_in_snake_case() {
        for outcome in [
            EventOutcome::BadSignature,
            EventOutcome::Duplicate,
            EventOutcome::RateLimited,
            EventOutcome::TooLarge,
            EventOutcome::Busy,
            EventOutcome::Paused,
            EventOutcome::Disabled,
            EventOutcome::ApprovalUnavailable,
            EventOutcome::Gone,
        ] {
            assert!(!outcome.accepted(), "{outcome:?}");
        }
        let json = serde_json::to_value(event(EventOutcome::BadSignature, None)).unwrap();
        assert_eq!(json["outcome"], "bad_signature");
        assert_eq!(json["accepted"], false);
        assert!(json.get("event_id").is_none());
    }
}
