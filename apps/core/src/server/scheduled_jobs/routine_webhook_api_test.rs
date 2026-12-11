//! `/heartbeat/jobs/:id/webhook*` and the public webhook address, through the
//! real handlers: the secret is shown once, and each refusal has its status.

use std::sync::Arc;

use axum::extract::{Extension, Path, State};
use serde_json::Value;

use super::*;
use crate::scheduler::store::{self, JobTarget};
use crate::webhook_ingress_host::routine_webhooks::tests::{
    new_delivery, routine, settled, sign, within, Scope, INSTRUCTIONS,
};

struct Harness {
    _directory: tempfile::TempDir,
    state: ServerState,
    scope: Arc<Scope>,
}

fn harness() -> Harness {
    let directory = tempfile::tempdir().unwrap();
    Harness {
        state: isolated_plugin_hook_test_state(directory.path()),
        scope: Arc::new(Scope::new(directory.path().join("webhooks"))),
        _directory: directory,
    }
}

async fn read(response: axum::response::Response) -> (StatusCode, Value) {
    let code = response.status();
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    (code, serde_json::from_slice(&bytes).unwrap())
}

async fn call_enable(state: &ServerState, id: &str) -> (StatusCode, Value) {
    read(enable(State(state.clone()), Extension(None), Path(id.to_owned())).await).await
}

async fn call_status(state: &ServerState, id: &str) -> (StatusCode, Value) {
    read(status(State(state.clone()), Extension(None), Path(id.to_owned())).await).await
}

async fn call_rotate(state: &ServerState, id: &str) -> (StatusCode, Value) {
    read(rotate(State(state.clone()), Extension(None), Path(id.to_owned())).await).await
}

async fn call_disable(state: &ServerState, id: &str) -> (StatusCode, Value) {
    read(disable(State(state.clone()), Extension(None), Path(id.to_owned())).await).await
}

/// POST to the public address, signed with `secret`.
async fn post_signed(id: &str, secret: &str, body: &[u8], delivery: &str) -> (StatusCode, Value) {
    ryu_webhook_ingress::set_global_host(Arc::new(
        crate::webhook_ingress_host::CoreWebhookIngressHost,
    ));
    let timestamp = crate::pairing::now_secs().to_string();
    let mut headers = axum::http::HeaderMap::new();
    headers.insert("webhook-id", delivery.parse().unwrap());
    headers.insert("webhook-timestamp", timestamp.parse().unwrap());
    headers.insert(
        "webhook-signature",
        sign(secret, id, body, &timestamp, delivery)
            .parse()
            .unwrap(),
    );
    let (code, Json(value)) = workflow_webhook(
        Path(id.to_owned()),
        headers,
        axum::body::Bytes::copy_from_slice(body),
    )
    .await;
    (code, value)
}

fn secret_of(made: &Value) -> String {
    made["secret"].as_str().expect("a secret").to_owned()
}

const BODY: &[u8] = br#"{"event":"ping"}"#;

#[tokio::test]
async fn the_secret_is_shown_once_and_rotation_replaces_it() {
    let harness = harness();
    let (state, scope) = (&harness.state, &harness.scope);
    within(scope, async {
        let job = routine("api-secret");
        store::save_job(&job).unwrap();

        let (code, before) = call_status(state, &job.id).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(before["webhook"]["enabled"], false);

        let (code, made) = call_enable(state, &job.id).await;
        assert_eq!(code, StatusCode::OK, "{made}");
        let secret = secret_of(&made);
        assert!(secret.starts_with("whsec_"));
        assert_eq!(made["webhook"]["enabled"], true);
        assert_eq!(
            made["webhook"]["path"],
            format!("/api/workflows/{}/webhook", job.id)
        );
        assert!(!made["webhook"].to_string().contains(&secret));

        // Never again: not in the status, not in a second enable.
        let (code, shown) = call_status(state, &job.id).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(shown["webhook"]["enabled"], true);
        assert!(!shown.to_string().contains(&secret), "{shown}");
        let (code, again) = call_enable(state, &job.id).await;
        assert_eq!(code, StatusCode::CONFLICT);
        assert!(again.get("secret").is_none());
        assert!(!again.to_string().contains(&secret));

        let (code, ran) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::OK, "{ran}");
        settled(&job.id).await;

        // Rotation: a new secret, shown once; the old one is refused at once.
        let (code, rotated) = call_rotate(state, &job.id).await;
        assert_eq!(code, StatusCode::OK);
        let new_secret = secret_of(&rotated);
        assert_ne!(new_secret, secret);
        assert!(rotated["webhook"]["rotated_at"].is_string());
        let (code, _) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::UNAUTHORIZED);
        let (code, _) = post_signed(&job.id, &new_secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::OK);
        settled(&job.id).await;

        let (_, shown) = call_status(state, &job.id).await;
        let text = shown.to_string();
        assert!(!text.contains(&secret) && !text.contains(&new_secret));
        let listed: Vec<&str> = shown["webhook"]["events"]
            .as_array()
            .unwrap()
            .iter()
            .map(|event| event["outcome"].as_str().unwrap())
            .collect();
        assert_eq!(listed, ["succeeded", "bad_signature", "succeeded"]);
        assert_eq!(scope.runs().len(), 2);
    })
    .await;
}

#[tokio::test]
async fn the_public_address_gives_each_refusal_its_status() {
    let harness = harness();
    let (state, scope) = (&harness.state, &harness.scope);
    within(scope, async {
        let job = routine("api-status");
        store::save_job(&job).unwrap();
        let secret = secret_of(&call_enable(state, &job.id).await.1);

        // Unknown, and turned off: the same 404 with the same wording.
        let (code, unknown) = post_signed("routine-nowhere", &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::NOT_FOUND);
        let mut off = job.clone();
        off.enabled = false;
        let off = store::update_job_if_current(job.clone(), off)
            .await
            .unwrap();
        let (code, disabled) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::NOT_FOUND);
        assert_eq!(
            disabled["error"].as_str().unwrap().replace(&job.id, "ID"),
            unknown["error"]
                .as_str()
                .unwrap()
                .replace("routine-nowhere", "ID")
        );
        assert!(scope.runs().is_empty());
        let mut on = off.clone();
        on.enabled = true;
        store::update_job_if_current(off, on).await.unwrap();

        let (code, _) = post_signed(&job.id, "whsec_wrong", BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::UNAUTHORIZED);

        let large = format!("\"{}\"", "a".repeat(64 * 1024)).into_bytes();
        let (code, _) = post_signed(&job.id, &secret, &large, &new_delivery()).await;
        assert_eq!(code, StatusCode::PAYLOAD_TOO_LARGE);
        assert!(scope.runs().is_empty());

        // One run, then the same delivery id again: 200, marked as a duplicate.
        let delivery = new_delivery();
        let (code, first) = post_signed(&job.id, &secret, BODY, &delivery).await;
        assert_eq!(code, StatusCode::OK);
        assert!(first["run_id"].as_str().unwrap().starts_with("whevt_"));
        settled(&job.id).await;
        let (code, second) = post_signed(&job.id, &secret, BODY, &delivery).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(second["duplicate"], true);
        assert_eq!(scope.runs().len(), 1);

        // Past the rate limit: 429, and nothing more runs.
        let allowed = crate::webhook_ingress_host::routine_webhooks::limits::MAX_RUNS_PER_WINDOW;
        for _ in 1..allowed {
            let (code, _) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
            assert_eq!(code, StatusCode::OK);
            settled(&job.id).await;
        }
        let (code, limited) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::TOO_MANY_REQUESTS, "{limited}");
        assert_eq!(scope.runs().len(), allowed);
    })
    .await;
}

#[tokio::test]
async fn only_an_agent_routine_that_no_app_owns_gets_a_webhook() {
    let harness = harness();
    let (state, scope) = (&harness.state, &harness.scope);
    within(scope, async {
        let mut owned = routine("api-owned");
        owned.owner_app = Some("@example/app".to_owned());
        let mut workflow = routine("api-workflow");
        workflow.target = JobTarget::Workflow {
            workflow_id: "wf-none".to_owned(),
            input: Default::default(),
        };
        for job in [owned, workflow] {
            store::save_job(&job).unwrap();
            let (code, refused) = call_enable(state, &job.id).await;
            assert_eq!(code, StatusCode::BAD_REQUEST, "{refused}");
            assert!(refused.get("secret").is_none());
        }
        let (code, _) = call_enable(state, "routine-nowhere").await;
        assert_eq!(code, StatusCode::NOT_FOUND);
        let (code, _) = call_rotate(state, "routine-nowhere").await;
        assert_eq!(code, StatusCode::NOT_FOUND);
        // Rotating needs a webhook to rotate.
        let plain = routine("api-plain");
        store::save_job(&plain).unwrap();
        let (code, _) = call_rotate(state, &plain.id).await;
        assert_eq!(code, StatusCode::NOT_FOUND);
    })
    .await;
}

#[tokio::test]
async fn a_test_event_runs_the_routine_through_the_signed_path() {
    let harness = harness();
    let (state, scope) = (&harness.state, &harness.scope);
    within(scope, async {
        ryu_webhook_ingress::set_global_host(Arc::new(
            crate::webhook_ingress_host::CoreWebhookIngressHost,
        ));
        let job = routine("api-test-event");
        store::save_job(&job).unwrap();
        let send = |body: &'static [u8]| {
            send_test_event(
                State(state.clone()),
                Extension(None),
                Path(job.id.clone()),
                axum::body::Bytes::from_static(body),
            )
        };

        let (code, _) = read(send(b"").await).await;
        assert_eq!(code, StatusCode::NOT_FOUND, "no webhook yet");

        let secret = secret_of(&call_enable(state, &job.id).await.1);
        let (code, sent) = read(send(b"").await).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(sent["success"], true, "{sent}");
        assert!(!sent.to_string().contains(&secret));
        settled(&job.id).await;

        let runs = scope.runs();
        assert_eq!(runs.len(), 1);
        let JobTarget::Agent { prompt, .. } = &runs[0].target else {
            panic!("an agent run");
        };
        assert!(prompt.starts_with(INSTRUCTIONS));
        assert!(prompt.contains("ryu.test"));

        // A body that is not JSON is refused like a sender's would be.
        let (code, bad) = read(send(b"not json").await).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(bad["success"], false, "{bad}");
        assert_eq!(scope.runs().len(), 1);

        // A routine that is turned off answers senders 404; the test says why.
        let saved = store::load_job(&job.id).unwrap();
        let mut off = saved.clone();
        off.enabled = false;
        store::update_job_if_current(saved, off).await.unwrap();
        let (code, refused) = read(send(b"").await).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(refused["success"], false, "{refused}");
        assert_eq!(refused["result"]["reason"], "routine_disabled");
        assert_eq!(scope.runs().len(), 1);
    })
    .await;
}

#[tokio::test]
async fn turning_the_webhook_off_closes_the_address() {
    let harness = harness();
    let (state, scope) = (&harness.state, &harness.scope);
    within(scope, async {
        let job = routine("api-off");
        store::save_job(&job).unwrap();
        let secret = secret_of(&call_enable(state, &job.id).await.1);

        let (code, off) = call_disable(state, &job.id).await;
        assert_eq!(code, StatusCode::OK);
        assert_eq!(off["removed"], true);
        let (code, _) = post_signed(&job.id, &secret, BODY, &new_delivery()).await;
        assert_eq!(code, StatusCode::NOT_FOUND);
        let (_, shown) = call_status(state, &job.id).await;
        assert_eq!(shown["webhook"]["enabled"], false);
        assert_eq!(call_disable(state, &job.id).await.1["removed"], false);

        // Turning it on again makes a different secret.
        let again = secret_of(&call_enable(state, &job.id).await.1);
        assert_ne!(again, secret);
        assert!(scope.runs().is_empty());
    })
    .await;
}
