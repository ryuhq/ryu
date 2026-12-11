//! Routine webhooks end to end: a real signed request through the shared
//! ingress (`ryu_webhook_ingress::deliver_workflow_webhook`) and Core's real
//! ingress host, down to the run stage. Only the agent turn itself and the
//! approval inbox are replaced, by the scope below, so the tests can count
//! runs and read the instructions a run was given.

use std::future::Future;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::{Arc, Mutex};

use ryu_webhook_ingress::WorkflowWebhookOutcome;

use super::deliver::Refusal;
use super::{events, record, EventOutcome};
use crate::scheduler::store::{self, JobTarget, Schedule, ScheduledJob};

mod delivery;
mod refusals;

// ── Test scope (read by the cfg(test) seams in `record` and `deliver`) ────────

/// What the seams use instead of the data directory, the agent runner and the
/// approval engine while a test runs.
pub(crate) struct Scope {
    records: PathBuf,
    /// Every job the run stage executed, as it was handed to the runner.
    runs: Mutex<Vec<ScheduledJob>>,
    /// Every job an approval request was raised for.
    approvals: Mutex<Vec<ScheduledJob>>,
    /// Whether an approval request can be raised.
    approvals_available: bool,
    /// When set, a run parks until a permit is added.
    gate: Option<Arc<tokio::sync::Semaphore>>,
    /// The error every run ends with, when set.
    run_error: Option<String>,
}

impl Scope {
    pub(crate) fn new(records: PathBuf) -> Self {
        Self {
            records,
            runs: Mutex::default(),
            approvals: Mutex::default(),
            approvals_available: true,
            gate: None,
            run_error: None,
        }
    }

    pub(crate) fn runs(&self) -> Vec<ScheduledJob> {
        self.runs.lock().unwrap().clone()
    }

    fn approvals(&self) -> Vec<ScheduledJob> {
        self.approvals.lock().unwrap().clone()
    }
}

tokio::task_local! {
    static SCOPE: Arc<Scope>;
}

/// Seam of `record::directory`.
pub(super) fn records_directory() -> Option<PathBuf> {
    SCOPE.try_with(|scope| scope.records.clone()).ok()
}

/// Seam of `deliver::run`.
pub(super) async fn run(job: &ScheduledJob) -> Option<Result<Option<String>, String>> {
    let scope = SCOPE.try_with(Arc::clone).ok()?;
    if let Some(gate) = &scope.gate {
        gate.acquire().await.expect("gate").forget();
    }
    scope.runs.lock().unwrap().push(job.clone());
    Some(match &scope.run_error {
        Some(error) => Err(error.clone()),
        None => Ok(Some(format!("agentrun_test_{}", job.id))),
    })
}

/// Seam of `deliver::raise_approval`.
pub(super) fn raise_approval(job: &ScheduledJob) -> Option<Result<(), Refusal>> {
    let scope = SCOPE.try_with(Arc::clone).ok()?;
    if !scope.approvals_available {
        return Some(Err(Refusal::ApprovalUnavailable));
    }
    scope.approvals.lock().unwrap().push(job.clone());
    Some(Ok(()))
}

/// Carry the scope and the test jobs directory into a spawned run.
pub(super) fn inherit<F>(future: F) -> Pin<Box<dyn Future<Output = F::Output> + Send>>
where
    F: Future + Send + 'static,
    F::Output: Send,
{
    let future = store::inherit_test_jobs_directory(future);
    match SCOPE.try_with(Arc::clone) {
        Ok(scope) => Box::pin(SCOPE.scope(scope, future)),
        Err(_) => future,
    }
}

/// Run `future` with webhook records under `directory` (record tests).
pub(super) async fn with_records_directory<F: Future>(directory: PathBuf, future: F) -> F::Output {
    SCOPE.scope(Arc::new(Scope::new(directory)), future).await
}

/// Run `future` with `scope`, and with routines stored under its directory.
pub(crate) async fn within<F: Future>(scope: &Arc<Scope>, future: F) -> F::Output {
    let jobs = scope.records.join("jobs");
    SCOPE
        .scope(
            Arc::clone(scope),
            store::with_test_jobs_directory(jobs, future),
        )
        .await
}

// ── Fixtures ──────────────────────────────────────────────────────────────────

pub(crate) const INSTRUCTIONS: &str = "Summarise the event and file it.";

/// An enabled agent routine with a unique id, not yet saved.
pub(crate) fn routine(label: &str) -> ScheduledJob {
    ScheduledJob {
        id: format!("routine-{label}-{}", uuid::Uuid::new_v4().simple()),
        name: format!("Webhook {label}"),
        schedule: Schedule::Cron {
            expr: super::WEBHOOK_ONLY_CRON.to_owned(),
            tz: None,
        },
        target: JobTarget::Agent {
            agent_id: "agent-saved".to_owned(),
            prompt: INSTRUCTIONS.to_owned(),
            model: Some("model-saved".to_owned()),
            conversation_id: None,
        },
        enabled: true,
        require_approval: false,
        owner_app: None,
        owner_user_id: None,
        org_id: None,
        created_at: "2026-11-17T00:00:00Z".to_owned(),
        updated_at: "2026-11-17T00:00:00Z".to_owned(),
        last_run_at: None,
        last_outcome: None,
        history: Vec::new(),
    }
}

/// Save `job` and give it a webhook; returns the secret.
pub(crate) fn saved_with_webhook(job: &ScheduledJob) -> String {
    store::save_job(job).expect("save routine");
    record::enable(job)
        .expect("enable webhook")
        .secret()
        .to_owned()
}

/// The `webhook-signature` value for these exact bytes.
pub(crate) fn sign(secret: &str, id: &str, body: &[u8], timestamp: &str, delivery: &str) -> String {
    let mut signed =
        format!("ryu-workflow-webhook-v3\n{id}\n{timestamp}\n{delivery}\n").into_bytes();
    signed.extend_from_slice(body);
    format!(
        "v3,{}",
        crate::composio_triggers::hmac_sha256_hex(secret.as_bytes(), &signed)
    )
}

pub(crate) fn new_delivery() -> String {
    format!("delivery-{}", uuid::Uuid::new_v4().simple())
}

fn install_host() {
    ryu_webhook_ingress::set_global_host(Arc::new(
        crate::webhook_ingress_host::CoreWebhookIngressHost,
    ));
}

/// Deliver `body` to routine `id` with exactly these header values.
async fn raw(
    id: &str,
    body: &[u8],
    signature: Option<&str>,
    delivery: &str,
    timestamp: Option<&str>,
) -> WorkflowWebhookOutcome {
    install_host();
    ryu_webhook_ingress::deliver_workflow_webhook(
        id,
        body,
        ryu_webhook_ingress::InboundWebhookHeaders {
            signature,
            webhook_id: Some(delivery),
            webhook_timestamp: timestamp,
        },
    )
    .await
}

/// Deliver `body` to routine `id`, signed with `secret` at `timestamp`.
async fn post_at(
    id: &str,
    secret: &str,
    body: &[u8],
    delivery: &str,
    timestamp: u64,
) -> WorkflowWebhookOutcome {
    let timestamp = timestamp.to_string();
    let signature = sign(secret, id, body, &timestamp, delivery);
    raw(id, body, Some(&signature), delivery, Some(&timestamp)).await
}

async fn post(id: &str, secret: &str, body: &[u8], delivery: &str) -> WorkflowWebhookOutcome {
    post_at(id, secret, body, delivery, crate::pairing::now_secs()).await
}

/// Wait until routine `id` has no run in progress.
pub(crate) async fn settled(id: &str) {
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(10);
    while events::list(id)
        .iter()
        .any(|event| event.outcome == EventOutcome::Started)
    {
        assert!(std::time::Instant::now() < deadline, "the run did not end");
        tokio::time::sleep(std::time::Duration::from_millis(10)).await;
    }
}

fn outcomes(id: &str) -> Vec<EventOutcome> {
    events::list(id)
        .into_iter()
        .map(|event| event.outcome)
        .collect()
}

fn scope() -> (tempfile::TempDir, Arc<Scope>) {
    let directory = tempfile::tempdir().unwrap();
    let scope = Arc::new(Scope::new(directory.path().to_owned()));
    (directory, scope)
}

const BODY: &[u8] = br#"{"event":"invoice.paid","amount":42}"#;
