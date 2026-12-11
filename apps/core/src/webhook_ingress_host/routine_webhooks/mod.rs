//! Agent routines started by a signed webhook.
//!
//! A routine (a scheduled job whose target is an agent) can be given a webhook.
//! A signed `POST /api/workflows/<routine id>/webhook` then starts one run of
//! that routine, with the request body handed to the agent as data.
//!
//! The address, the signature check, the five minute replay window and the
//! durable delivery id guard are the workflow webhook's own
//! (`ryu_webhook_ingress::deliver_workflow_webhook`). Core's ingress host
//! resolves the id as a workflow first and as a routine second, so both kinds
//! share one verifier and one ledger. This module owns only what is specific
//! to routines:
//!
//! - [`record`] - the sealed per-routine record holding the secret Core made.
//! - [`payload`] - the marked data block the body is placed in, and its size limit.
//! - [`limits`] - the per-routine rate limit.
//! - [`events`] - the recent requests of each routine, including refused ones.
//! - [`deliver`] - the secret lookup and the run stage the ingress host calls.
//!
//! The webhook is not a schedule kind and not a field of the routine: the
//! routine file is unchanged, and a routine that should only run from its
//! webhook keeps a cron expression that never matches ([`WEBHOOK_ONLY_CRON`]).
//!
//! Safety rules. Each one has a test in the `tests/` folder.
//!
//! - The body is untrusted. It is appended to the saved instructions inside a
//!   marked block, cannot close that block, and cannot change the agent, the
//!   model, the tools or the approval setting of the routine.
//! - A routine that requires approval raises the usual approval request and
//!   does not run from the webhook.
//! - A disabled or deleted routine answers exactly like an unknown id.
//! - The secret is made by Core, stored sealed, returned once and never logged.

pub(crate) mod deliver;
pub(crate) mod events;
pub(crate) mod limits;
pub(crate) mod payload;
pub(crate) mod record;

#[cfg(test)]
pub(crate) mod tests;

pub(crate) use deliver::{note_rejected, refusal_status, secret_for_delivery, start_run};
pub(crate) use events::EventOutcome;

/// A cron expression that parses and never matches (30 February). A routine
/// that should run only from its webhook is saved with this schedule.
pub(crate) const WEBHOOK_ONLY_CRON: &str = "0 0 30 2 *";

/// Whether `job` may have a webhook: an agent routine that no app owns. An
/// app-owned routine follows its app (the tick stops it while the app is off),
/// and a workflow routine has the workflow's own webhook trigger.
pub(crate) fn eligible(job: &crate::scheduler::store::ScheduledJob) -> bool {
    job.owner_app.is_none()
        && matches!(job.target, crate::scheduler::store::JobTarget::Agent { .. })
}

/// [`eligible`] as a check. The error is what the manage routes answer.
pub(crate) fn require_eligible(job: &crate::scheduler::store::ScheduledJob) -> Result<(), String> {
    if eligible(job) {
        Ok(())
    } else {
        Err("only an agent routine that no app owns can have a webhook".to_owned())
    }
}

/// Whether any routine on this node has a webhook. One of the signals that
/// opens the managed relay subscription.
pub(crate) fn any_enabled() -> bool {
    record::any()
}
