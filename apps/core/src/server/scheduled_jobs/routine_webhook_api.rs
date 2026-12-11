//! `/heartbeat/jobs/:id/webhook` - the webhook of an agent routine.
//!
//! Managing a webhook needs the same authority as running the routine on
//! demand: `agent.edit`, a routine the caller can see, and `agent.run` on its
//! agent. The secret is in exactly two responses, the one that makes it and the
//! one that rotates it; the status never contains it. Turning the webhook off
//! needs no `agent.run`, so a caller who lost access to the agent can still
//! close the address.

use crate::scheduler::store::ScheduledJob;
use crate::server::*;
use crate::webhook_ingress_host::routine_webhooks::{self, events, limits, payload, record};

/// The routine `id`, when the caller may manage its webhook. `needs_run` is
/// false only for turning the webhook off.
async fn managed_routine(
    state: &ServerState,
    caller: &Option<crate::identity_verify::VerifiedCaller>,
    id: &str,
    needs_run: bool,
) -> Result<ScheduledJob, axum::response::Response> {
    if enforce_permission(
        state,
        caller,
        crate::identity_verify::permissions::AGENT_EDIT,
    )
    .await
    .is_err()
    {
        return Err(json_error(
            StatusCode::FORBIDDEN,
            "insufficient permissions: agent.edit".to_owned(),
        ));
    }
    let not_found = || json_error(StatusCode::NOT_FOUND, "job not found".to_owned());
    let job = crate::scheduler::store::load_job(id).map_err(|_| not_found())?;
    if !scheduled_job_visible(&job, caller) {
        return Err(not_found());
    }
    let current = (!needs_run).then_some(&job.target);
    if let Err(error) = crate::server::scheduled_agent_access::authorize_scheduled_agent_target(
        state,
        caller,
        &job.target,
        needs_run,
        current,
    )
    .await
    {
        return Err(json_error(StatusCode::FORBIDDEN, error));
    }
    if let Err(error) = routine_webhooks::require_eligible(&job) {
        return Err(json_error(StatusCode::BAD_REQUEST, error));
    }
    Ok(job)
}

/// The webhook made for exactly this routine, if it has one.
fn webhook_of(job: &ScheduledJob) -> Option<record::WebhookRecord> {
    record::current(job).ok()
}

/// Everything a client may know about the routine's webhook. Never the secret.
fn describe(job: &ScheduledJob, webhook: Option<&record::WebhookRecord>) -> serde_json::Value {
    let path = crate::webhook_ingress::workflow_webhook_path(&job.id);
    // A path-forwarding origin when one is active, else the managed relay's
    // per-path address. `null` until the node is reachable from outside.
    let url = crate::webhook_ingress::public_base_url()
        .map(|base| format!("{base}{path}"))
        .or_else(|| crate::webhook_ingress::relay_inbound_url(&path));
    json!({
        "enabled": webhook.is_some(),
        "path": path,
        "url": url,
        "created_at": webhook.map(|webhook| webhook.created_at.clone()),
        "rotated_at": webhook.and_then(|webhook| webhook.rotated_at.clone()),
        "last_delivery": crate::webhook_ingress::last_delivery(&path),
        "signature": {
            "scheme": "v3",
            "headers": ["webhook-id", "webhook-timestamp", "webhook-signature"],
            "signed": "ryu-workflow-webhook-v3\\n<routine id>\\n<webhook-timestamp>\\n<webhook-id>\\n<raw body>",
            "format": "v3,<hex HMAC-SHA256 of the signed bytes with the secret>",
            "window_seconds": 300,
        },
        "limits": {
            "max_body_bytes": payload::MAX_EVENT_BYTES,
            "max_runs": limits::MAX_RUNS_PER_WINDOW,
            "window_seconds": limits::WINDOW.as_secs(),
        },
        "webhook_only_cron": routine_webhooks::WEBHOOK_ONLY_CRON,
        "events": events::list(&job.id),
    })
}

/// `GET /heartbeat/jobs/:id/webhook` - address, limits and recent requests.
pub(in crate::server) async fn status(
    State(state): State<ServerState>,
    Extension(caller): Extension<Option<crate::identity_verify::VerifiedCaller>>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> axum::response::Response {
    let job = match managed_routine(&state, &caller, &id, true).await {
        Ok(job) => job,
        Err(refusal) => return refusal,
    };
    Json(json!({ "webhook": describe(&job, webhook_of(&job).as_ref()) })).into_response()
}

/// The response that shows a new secret, once.
fn issued(job: &ScheduledJob, webhook: &record::WebhookRecord) -> axum::response::Response {
    // Open the managed relay registration so the address resolves without a
    // Core restart. Spawned: the register can take seconds and is best effort.
    #[cfg(not(test))]
    tokio::spawn(crate::webhook_ingress::ensure_relay_started_after_save());
    Json(json!({
        "success": true,
        "webhook": describe(job, Some(webhook)),
        "secret": webhook.secret(),
    }))
    .into_response()
}

/// `POST /heartbeat/jobs/:id/webhook` - give the routine a webhook. The
/// response carries the secret; it is not readable again.
pub(in crate::server) async fn enable(
    State(state): State<ServerState>,
    Extension(caller): Extension<Option<crate::identity_verify::VerifiedCaller>>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> axum::response::Response {
    let job = match managed_routine(&state, &caller, &id, true).await {
        Ok(job) => job,
        Err(refusal) => return refusal,
    };
    match record::enable(&job) {
        Ok(webhook) => issued(&job, &webhook),
        Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => {
            json_error(StatusCode::CONFLICT, error.to_string())
        }
        Err(error) => json_error(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
    }
}

/// `POST /heartbeat/jobs/:id/webhook/rotate` - replace the secret. The old one
/// stops working at once; the response carries the new one.
pub(in crate::server) async fn rotate(
    State(state): State<ServerState>,
    Extension(caller): Extension<Option<crate::identity_verify::VerifiedCaller>>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> axum::response::Response {
    let job = match managed_routine(&state, &caller, &id, true).await {
        Ok(job) => job,
        Err(refusal) => return refusal,
    };
    match record::rotate(&job) {
        Ok(webhook) => issued(&job, &webhook),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            json_error(StatusCode::NOT_FOUND, error.to_string())
        }
        Err(error) => json_error(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
    }
}

/// `DELETE /heartbeat/jobs/:id/webhook` - turn the webhook off. Its address
/// answers 404 from then on.
pub(in crate::server) async fn disable(
    State(state): State<ServerState>,
    Extension(caller): Extension<Option<crate::identity_verify::VerifiedCaller>>,
    axum::extract::Path(id): axum::extract::Path<String>,
) -> axum::response::Response {
    let job = match managed_routine(&state, &caller, &id, false).await {
        Ok(job) => job,
        Err(refusal) => return refusal,
    };
    match record::disable(&job.id) {
        Ok(removed) => {
            events::forget(&job.id);
            Json(json!({ "success": true, "removed": removed })).into_response()
        }
        Err(error) => json_error(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
    }
}

/// The body "Send test event" posts when the caller gives none.
const TEST_EVENT: &str =
    r#"{"type":"ryu.test","message":"Test event sent from the routine editor."}"#;

/// `POST /heartbeat/jobs/:id/webhook/test` - send one signed test event.
///
/// Core signs the event with the routine's own secret and hands it to the same
/// ingress a sender's request reaches, so it proves the whole path (signature,
/// delivery id, limits, run) and counts against the same limits. An optional
/// JSON request body is used as the event instead of the sample; like any
/// event it reaches the agent only as data.
pub(in crate::server) async fn send_test_event(
    State(state): State<ServerState>,
    Extension(caller): Extension<Option<crate::identity_verify::VerifiedCaller>>,
    axum::extract::Path(id): axum::extract::Path<String>,
    body: axum::body::Bytes,
) -> axum::response::Response {
    use crate::webhook_ingress::WorkflowWebhookOutcome;
    let job = match managed_routine(&state, &caller, &id, true).await {
        Ok(job) => job,
        Err(refusal) => return refusal,
    };
    let webhook = match record::current(&job) {
        Ok(webhook) => webhook,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            return json_error(StatusCode::NOT_FOUND, error.to_string());
        }
        Err(error) => return json_error(StatusCode::INTERNAL_SERVER_ERROR, error.to_string()),
    };
    let event: &[u8] = if body.is_empty() {
        TEST_EVENT.as_bytes()
    } else {
        &body
    };
    let timestamp = crate::pairing::now_secs().to_string();
    let delivery = format!("test-{}", uuid::Uuid::new_v4().simple());
    let mut signed = format!(
        "ryu-workflow-webhook-v3\n{}\n{timestamp}\n{delivery}\n",
        job.id
    )
    .into_bytes();
    signed.extend_from_slice(event);
    let signature = format!(
        "v3,{}",
        crate::composio_triggers::hmac_sha256_hex(webhook.secret().as_bytes(), &signed)
    );
    let outcome = crate::webhook_ingress::deliver_workflow_webhook(
        &job.id,
        event,
        crate::webhook_ingress::InboundWebhookHeaders {
            signature: Some(&signature),
            webhook_id: Some(&delivery),
            webhook_timestamp: Some(&timestamp),
        },
    )
    .await;
    // 200 with `success: false` when the event was refused: the request was
    // served, and the result says why a sender would have been refused too.
    // A routine that is turned off answers 404 to senders, so it has a reason
    // code a client can show in its own words.
    let (success, detail) = match outcome {
        WorkflowWebhookOutcome::Ran(event_id) => (true, json!({ "event_id": event_id })),
        WorkflowWebhookOutcome::BadBody(error) | WorkflowWebhookOutcome::RunError(error) => {
            (false, json!({ "error": error }))
        }
        WorkflowWebhookOutcome::NotFound => (false, json!({ "reason": "routine_disabled" })),
        other => (false, json!({ "error": format!("{other:?}") })),
    };
    Json(json!({
        "success": success,
        "result": detail,
        "webhook": describe(&job, Some(&webhook)),
    }))
    .into_response()
}

#[cfg(test)]
#[path = "routine_webhook_api_test.rs"]
mod tests;
