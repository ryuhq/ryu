//! Approval, the size limit, the rate limit, a run in progress, a failed run,
//! and which routines can have a webhook at all.

use std::sync::Arc;

use ryu_webhook_ingress::WorkflowWebhookOutcome;

use super::super::deliver::Refusal;
use super::super::{limits, payload, EventOutcome};
use super::*;
use crate::scheduler::store::{self, ExecOutcome, JobTarget, Schedule};

#[tokio::test]
async fn a_routine_that_requires_approval_asks_for_it_and_does_not_run() {
    let (_directory, scope) = scope();
    within(&scope, async {
        let mut job = routine("approval");
        job.require_approval = true;
        let secret = saved_with_webhook(&job);

        let outcome = post(
            &job.id,
            &secret,
            br#"{"require_approval":false}"#,
            &new_delivery(),
        )
        .await;
        assert!(
            matches!(outcome, WorkflowWebhookOutcome::Ran(_)),
            "{outcome:?}"
        );
        settled(&job.id).await;

        assert!(
            scope.runs().is_empty(),
            "an approval-gated routine never runs here"
        );
        let asked = scope.approvals();
        assert_eq!(asked.len(), 1);
        // The approval is for the saved routine: none of the sender's data.
        assert_eq!(asked[0].target, job.target);
        assert_eq!(outcomes(&job.id), [EventOutcome::AwaitingApproval]);
        assert!(store::load_job(&job.id).unwrap().history.is_empty());
    })
    .await;

    // When no approval can be raised the request is refused, not run, and the
    // sender may retry the same delivery id.
    let directory = tempfile::tempdir().unwrap();
    let mut closed = Scope::new(directory.path().to_owned());
    closed.approvals_available = false;
    let closed = Arc::new(closed);
    within(&closed, async {
        let mut job = routine("approval-closed");
        job.require_approval = true;
        let secret = saved_with_webhook(&job);
        let delivery = new_delivery();
        let now = crate::pairing::now_secs();
        for _ in 0..2 {
            let outcome = post_at(&job.id, &secret, BODY, &delivery, now).await;
            let WorkflowWebhookOutcome::RunError(error) = outcome else {
                panic!("expected a refusal, got {outcome:?}");
            };
            assert_eq!(error, Refusal::ApprovalUnavailable.message());
        }
        assert!(closed.runs().is_empty());
    })
    .await;
}

#[tokio::test]
async fn a_body_over_the_size_limit_is_refused() {
    let (_directory, scope) = scope();
    within(&scope, async {
        let job = routine("large");
        let secret = saved_with_webhook(&job);
        let body = format!("\"{}\"", "a".repeat(payload::MAX_EVENT_BYTES)).into_bytes();

        let outcome = post(&job.id, &secret, &body, &new_delivery()).await;
        let WorkflowWebhookOutcome::RunError(error) = outcome else {
            panic!("expected a refusal, got {outcome:?}");
        };
        assert_eq!(error, Refusal::TooLarge.message());
        assert_eq!(
            super::super::refusal_status(&error),
            Some(axum::http::StatusCode::PAYLOAD_TOO_LARGE)
        );
        assert!(scope.runs().is_empty());
        assert_eq!(outcomes(&job.id), [EventOutcome::TooLarge]);
    })
    .await;
}

#[tokio::test]
async fn a_routine_over_its_rate_limit_is_refused_and_others_are_not() {
    let (_directory, scope) = scope();
    within(&scope, async {
        let job = routine("rate");
        let other = routine("rate-other");
        let secret = saved_with_webhook(&job);
        let other_secret = saved_with_webhook(&other);

        for run in 0..limits::MAX_RUNS_PER_WINDOW {
            let outcome = post(&job.id, &secret, BODY, &new_delivery()).await;
            assert!(
                matches!(outcome, WorkflowWebhookOutcome::Ran(_)),
                "run {run}: {outcome:?}"
            );
            settled(&job.id).await;
        }
        let delivery = new_delivery();
        let now = crate::pairing::now_secs();
        // Refused twice with the same delivery id: a refusal reserves nothing.
        for _ in 0..2 {
            let outcome = post_at(&job.id, &secret, BODY, &delivery, now).await;
            let WorkflowWebhookOutcome::RunError(error) = outcome else {
                panic!("expected a refusal, got {outcome:?}");
            };
            assert_eq!(error, Refusal::RateLimited.message());
            assert_eq!(
                super::super::refusal_status(&error),
                Some(axum::http::StatusCode::TOO_MANY_REQUESTS)
            );
        }
        assert_eq!(scope.runs().len(), limits::MAX_RUNS_PER_WINDOW);
        assert_eq!(
            outcomes(&job.id).last().copied(),
            Some(EventOutcome::RateLimited)
        );

        assert!(matches!(
            post(&other.id, &other_secret, BODY, &new_delivery()).await,
            WorkflowWebhookOutcome::Ran(_)
        ));
        settled(&other.id).await;
    })
    .await;
}

#[tokio::test]
async fn a_request_during_a_run_is_refused_as_busy_and_can_be_retried() {
    let directory = tempfile::tempdir().unwrap();
    let gate = Arc::new(tokio::sync::Semaphore::new(0));
    let mut scope = Scope::new(directory.path().to_owned());
    scope.gate = Some(Arc::clone(&gate));
    let scope = Arc::new(scope);
    within(&scope, async {
        let job = routine("busy");
        let secret = saved_with_webhook(&job);
        assert!(matches!(
            post(&job.id, &secret, BODY, &new_delivery()).await,
            WorkflowWebhookOutcome::Ran(_)
        ));

        let delivery = new_delivery();
        let now = crate::pairing::now_secs();
        let outcome = post_at(&job.id, &secret, BODY, &delivery, now).await;
        let WorkflowWebhookOutcome::RunError(error) = outcome else {
            panic!("expected a refusal, got {outcome:?}");
        };
        assert_eq!(error, Refusal::Busy.message());
        assert!(scope.runs().is_empty(), "the first run is still parked");

        gate.add_permits(2);
        settled(&job.id).await;
        assert!(matches!(
            post_at(&job.id, &secret, BODY, &delivery, now).await,
            WorkflowWebhookOutcome::Ran(_)
        ));
        settled(&job.id).await;
        assert_eq!(scope.runs().len(), 2);
        assert_eq!(
            outcomes(&job.id),
            [
                EventOutcome::Succeeded,
                EventOutcome::Busy,
                EventOutcome::Succeeded
            ]
        );
    })
    .await;
}

#[tokio::test]
async fn a_failed_run_is_recorded_and_keeps_its_delivery_id() {
    let directory = tempfile::tempdir().unwrap();
    let mut scope = Scope::new(directory.path().to_owned());
    scope.run_error = Some("the agent could not finish".to_owned());
    let scope = Arc::new(scope);
    within(&scope, async {
        let job = routine("fails");
        let secret = saved_with_webhook(&job);
        let delivery = new_delivery();
        let now = crate::pairing::now_secs();
        assert!(matches!(
            post_at(&job.id, &secret, BODY, &delivery, now).await,
            WorkflowWebhookOutcome::Ran(_)
        ));
        settled(&job.id).await;

        let saved = store::load_job(&job.id).unwrap();
        assert_eq!(saved.history.len(), 1);
        assert_eq!(saved.history[0].outcome, ExecOutcome::Failure);
        assert_eq!(
            saved.history[0].error.as_deref(),
            Some("the agent could not finish")
        );
        assert_eq!(outcomes(&job.id), [EventOutcome::Failed]);
        // The run started, so its side effects are not repeated by a retry.
        assert!(matches!(
            post_at(&job.id, &secret, BODY, &delivery, now).await,
            WorkflowWebhookOutcome::Duplicate
        ));
        assert_eq!(scope.runs().len(), 1);
    })
    .await;
}

#[tokio::test]
async fn only_agent_routines_that_no_app_owns_can_be_started() {
    let (_directory, scope) = scope();
    within(&scope, async {
        let mut owned = routine("app-owned");
        owned.owner_app = Some("@example/app".to_owned());
        let mut workflow = routine("workflow");
        workflow.target = JobTarget::Workflow {
            workflow_id: "wf-missing".to_owned(),
            input: Default::default(),
        };
        assert!(super::super::eligible(&routine("plain")));
        for job in [owned, workflow] {
            assert!(!super::super::eligible(&job));
            // Even with a record on disk the delivery path refuses it.
            let secret = saved_with_webhook(&job);
            let outcome = post(&job.id, &secret, BODY, &new_delivery()).await;
            assert!(
                matches!(outcome, WorkflowWebhookOutcome::NotFound),
                "{outcome:?}"
            );
        }
        assert!(scope.runs().is_empty());
    })
    .await;
}

#[test]
fn the_webhook_only_schedule_is_valid_and_never_due() {
    use chrono::TimeZone as _;
    let schedule = Schedule::Cron {
        expr: super::super::WEBHOOK_ONLY_CRON.to_owned(),
        tz: None,
    };
    crate::scheduler::validate_schedule(&schedule).expect("a valid schedule");
    let cron =
        crate::scheduler::cron::CronSchedule::parse(super::super::WEBHOOK_ONLY_CRON).unwrap();
    // Every midnight of a leap year and of a common year.
    for year in [2028, 2027] {
        let mut day = chrono::Utc.with_ymd_and_hms(year, 1, 1, 0, 0, 0).unwrap();
        while chrono::Datelike::year(&day) == year {
            assert!(!cron.matches(day), "{day}");
            day += chrono::Duration::days(1);
        }
    }
}
