//! What Core's webhook ingress host calls for a routine: the secret lookup
//! before the signature check, and the run stage after it.
//!
//! The ingress engine owns the order: secret lookup, signature, body check,
//! durable delivery id reservation, run stage. A refusal from the run stage
//! releases the reservation, so the sender's retry is not treated as a
//! duplicate. Everything here therefore runs only for a request that carried a
//! valid signature and a delivery id not seen before.

use ryu_webhook_ingress::WorkflowWebhookSecret;

use super::{events, limits, payload, record, EventOutcome};
use crate::scheduler::store::{ExecOutcome, ExecRecord, JobTarget, ScheduledJob};

/// Why the run stage did not start a run. The message is what the sender sees.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Refusal {
    /// The routine or its webhook went away after the signature check.
    Gone,
    /// Automations are paused on this node (paused, or not entitled).
    Paused,
    /// The body is over [`payload::MAX_EVENT_BYTES`].
    TooLarge,
    /// The routine is over its rate limit.
    RateLimited,
    /// An earlier run of the routine is still in progress.
    Busy,
    /// The routine requires approval and no approval request could be raised.
    ApprovalUnavailable,
}

impl Refusal {
    const ALL: [Self; 6] = [
        Self::Gone,
        Self::Paused,
        Self::TooLarge,
        Self::RateLimited,
        Self::Busy,
        Self::ApprovalUnavailable,
    ];

    pub(crate) const fn message(self) -> &'static str {
        match self {
            Self::Gone => "routine webhook: the routine is no longer available",
            Self::Paused => "routine webhook: automations are paused on this node; retry later",
            Self::TooLarge => "routine webhook: the request body is over the 64 KiB limit",
            Self::RateLimited => "routine webhook: rate limit reached for this routine; retry later",
            Self::Busy => "routine webhook: an earlier run is still in progress; retry later",
            Self::ApprovalUnavailable => {
                "routine webhook: the routine requires approval and none could be requested; retry later"
            }
        }
    }

    const fn status(self) -> axum::http::StatusCode {
        use axum::http::StatusCode;
        match self {
            Self::Gone => StatusCode::NOT_FOUND,
            Self::TooLarge => StatusCode::PAYLOAD_TOO_LARGE,
            Self::RateLimited => StatusCode::TOO_MANY_REQUESTS,
            Self::Paused | Self::Busy | Self::ApprovalUnavailable => {
                StatusCode::SERVICE_UNAVAILABLE
            }
        }
    }

    const fn outcome(self) -> EventOutcome {
        match self {
            Self::Gone => EventOutcome::Gone,
            Self::Paused => EventOutcome::Paused,
            Self::TooLarge => EventOutcome::TooLarge,
            Self::RateLimited => EventOutcome::RateLimited,
            Self::Busy => EventOutcome::Busy,
            Self::ApprovalUnavailable => EventOutcome::ApprovalUnavailable,
        }
    }
}

impl std::fmt::Display for Refusal {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(self.message())
    }
}

impl std::error::Error for Refusal {}

/// The HTTP status for a run error the ingress reported, when that error is one
/// of this module's refusals. `None` for any other error (the caller keeps 500).
pub(crate) fn refusal_status(message: &str) -> Option<axum::http::StatusCode> {
    Refusal::ALL
        .into_iter()
        .find(|refusal| refusal.message() == message)
        .map(Refusal::status)
}

/// Why routine `id` has no usable webhook right now.
enum Unarmed {
    /// No such routine, no webhook, or a webhook made for another routine.
    Unknown,
    /// The routine has a webhook but is turned off.
    Disabled,
}

/// The routine `id` and its webhook, when a delivery may start it.
fn armed(id: &str) -> Result<(ScheduledJob, record::WebhookRecord), Unarmed> {
    let webhook = match record::load(id) {
        Ok(Some(webhook)) => webhook,
        Ok(None) => return Err(Unarmed::Unknown),
        Err(error) => {
            tracing::warn!("routine webhook: record of '{id}' cannot be read: {error}");
            return Err(Unarmed::Unknown);
        }
    };
    let job = match crate::scheduler::store::load_job(id) {
        Ok(job) => job,
        Err(error) => {
            // A deleted routine leaves its record behind (the delete paths do not
            // know this module); remove it the first time it is asked for.
            if error.kind() == std::io::ErrorKind::NotFound {
                let _ = record::disable(id);
                events::forget(id);
            }
            return Err(Unarmed::Unknown);
        }
    };
    if !webhook.belongs_to(&job) || !super::eligible(&job) {
        return Err(Unarmed::Unknown);
    }
    if !job.enabled {
        return Err(Unarmed::Disabled);
    }
    Ok((job, webhook))
}

/// The secret a delivery to routine `id` must be signed with. `NotFound` for an
/// unknown id and, identically, for a routine that is turned off or deleted.
pub(crate) fn secret_for_delivery(id: &str) -> WorkflowWebhookSecret {
    match armed(id) {
        Ok((_, webhook)) => WorkflowWebhookSecret::Secret(Some(webhook.secret().to_owned())),
        Err(Unarmed::Disabled) => {
            events::record(id, EventOutcome::Disabled, None, None);
            WorkflowWebhookSecret::NotFound
        }
        Err(Unarmed::Unknown) => WorkflowWebhookSecret::NotFound,
    }
}

/// Record a request the ingress refused before the run stage (bad signature,
/// repeated delivery id). A no-op unless `id` has a webhook record, so
/// workflow deliveries and unknown ids leave nothing behind.
pub(crate) fn note_rejected(id: &str, outcome: EventOutcome) {
    if matches!(record::load(id), Ok(Some(_))) {
        events::record(id, outcome, None, None);
    }
}

/// The node-wide gates the scheduler tick applies before it fires anything.
fn node_refusal(paused: bool, entitled: bool) -> Option<Refusal> {
    (paused || !entitled).then_some(Refusal::Paused)
}

/// Run stage: start one run of routine `id` with `payload_json` as event data.
/// Returns Core's id for the accepted request once the run is under way (or its
/// approval request exists); the run's own outcome lands in the routine history.
pub(crate) async fn start_run(id: &str, payload_json: &str) -> Result<String, Refusal> {
    let started = admit_and_start(id, payload_json).await;
    if let Err(refusal) = &started {
        events::record(id, refusal.outcome(), None, Some(payload_json.len()));
    }
    started
}

async fn admit_and_start(id: &str, payload_json: &str) -> Result<String, Refusal> {
    let (job, _webhook) = armed(id).map_err(|_| Refusal::Gone)?;
    if let Some(refusal) = node_refusal(
        crate::execution_control::is_paused(),
        crate::entitlement::is_active(),
    ) {
        return Err(refusal);
    }
    let JobTarget::Agent { prompt, .. } = &job.target else {
        return Err(Refusal::Gone);
    };
    let instructions =
        payload::instructions_with_event(prompt, payload_json).ok_or(Refusal::TooLarge)?;
    let event_id = format!("whevt_{}", uuid::Uuid::new_v4().simple());
    let bytes = Some(payload_json.len());

    // The request body never decides whether approval is needed: the saved
    // routine does. The approval is for the saved routine, so the approved run
    // uses the saved instructions without this request's data.
    if job.require_approval {
        if !limits::admit(id) {
            return Err(Refusal::RateLimited);
        }
        raise_approval(&job).await?;
        events::record(id, EventOutcome::AwaitingApproval, Some(&event_id), bytes);
        return Ok(event_id);
    }

    // One run per routine at a time, shared with the tick and "run now".
    let in_flight = crate::scheduler::claim_in_flight(id).ok_or(Refusal::Busy)?;
    if !limits::admit(id) {
        return Err(Refusal::RateLimited);
    }
    // Bound to the saved configuration: a routine edited or deleted since the
    // lookup does not run.
    let claim = crate::scheduler::store::capture_execution(&job)
        .await
        .map_err(|_| Refusal::Gone)?;
    let mut run_job = job.clone();
    if let JobTarget::Agent { prompt, .. } = &mut run_job.target {
        *prompt = instructions;
    }
    events::record(id, EventOutcome::Started, Some(&event_id), bytes);
    let task = finish_run(job, run_job, claim, in_flight, event_id.clone());
    #[cfg(test)]
    let task = super::tests::inherit(task);
    tokio::spawn(task);
    Ok(event_id)
}

/// Raise the routine's usual approval request (one pending request per routine).
async fn raise_approval(job: &ScheduledJob) -> Result<(), Refusal> {
    #[cfg(test)]
    if let Some(raised) = super::tests::raise_approval(job) {
        return raised;
    }
    let engine = crate::approvals::global_engine().ok_or(Refusal::ApprovalUnavailable)?;
    let request = crate::approvals::ApprovalRequest::for_scheduled_job(job);
    match engine.request_deduped(request).await {
        Ok(_) => Ok(()),
        Err(error) => {
            tracing::warn!(
                "routine webhook: could not raise approval for '{}': {error:#}",
                job.id
            );
            Err(Refusal::ApprovalUnavailable)
        }
    }
}

/// Run `run_job` exactly as the tick runs a routine.
async fn run(run_job: &ScheduledJob) -> Result<Option<String>, String> {
    #[cfg(test)]
    if let Some(result) = super::tests::run(run_job).await {
        return result;
    }
    Box::pin(crate::scheduler::run_target_for_job(run_job)).await
}

/// The background part of an accepted request: run, then write the routine
/// history. `job` is the saved routine, `run_job` the same with the event data
/// appended to its instructions.
async fn finish_run(
    job: ScheduledJob,
    run_job: ScheduledJob,
    claim: crate::scheduler::store::ExecutionClaim,
    in_flight: crate::scheduler::InFlightGuard,
    event_id: String,
) {
    tracing::info!("routine webhook: starting '{}' ({})", job.name, job.id);
    let started_at = chrono::Utc::now().to_rfc3339();
    let result = run(&run_job).await;
    let finished_at = chrono::Utc::now().to_rfc3339();
    let (execution, outcome, run_id) = match result {
        Ok(run_id) => (
            ExecRecord {
                started_at,
                finished_at,
                outcome: ExecOutcome::Success,
                run_id: run_id.clone(),
                error: None,
            },
            EventOutcome::Succeeded,
            run_id,
        ),
        Err(error) => {
            tracing::warn!("routine webhook: run of '{}' failed: {error}", job.id);
            // Reported against the saved routine, so a corrected re-run never
            // carries the sender's data as instructions.
            crate::run_failures::report_job_failure(&job, &error);
            (
                ExecRecord {
                    started_at,
                    finished_at,
                    outcome: ExecOutcome::Failure,
                    run_id: None,
                    error: Some(error),
                },
                EventOutcome::Failed,
                None,
            )
        }
    };
    if let Err(error) = crate::scheduler::store::append_execution_claim(claim, execution).await {
        tracing::error!(
            "routine webhook: could not save the run of '{}': {error}",
            job.id
        );
    }
    // Released after the history write and before the request is listed as
    // finished, so whoever sees it finished can start the next run.
    drop(in_flight);
    events::finish(&job.id, &event_id, outcome, run_id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_refusal_maps_back_to_its_own_status() {
        use axum::http::StatusCode;
        assert_eq!(
            refusal_status(Refusal::RateLimited.message()),
            Some(StatusCode::TOO_MANY_REQUESTS)
        );
        assert_eq!(
            refusal_status(Refusal::TooLarge.message()),
            Some(StatusCode::PAYLOAD_TOO_LARGE)
        );
        assert_eq!(
            refusal_status(Refusal::Gone.message()),
            Some(StatusCode::NOT_FOUND)
        );
        for refusal in [Refusal::Paused, Refusal::Busy, Refusal::ApprovalUnavailable] {
            assert_eq!(
                refusal_status(&refusal.to_string()),
                Some(StatusCode::SERVICE_UNAVAILABLE),
                "{refusal:?}"
            );
        }
        // Messages are distinct, so one refusal is never read as another.
        for (index, refusal) in Refusal::ALL.into_iter().enumerate() {
            for other in Refusal::ALL.into_iter().skip(index + 1) {
                assert_ne!(refusal.message(), other.message());
            }
        }
        assert_eq!(refusal_status("workflow 'x' not found"), None);
    }

    #[test]
    fn a_paused_or_unentitled_node_starts_nothing() {
        assert_eq!(node_refusal(false, true), None);
        assert_eq!(node_refusal(true, true), Some(Refusal::Paused));
        assert_eq!(node_refusal(false, false), Some(Refusal::Paused));
    }
}
