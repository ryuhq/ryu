//! RUSTSEC-2026-0650: nested `$serde_json::private::RawValue` keys.
//!
//! serde_json before 1.0.157, with the `raw_value` feature that axum turns on,
//! parsed the string under that key again with a fresh depth limit. A body
//! nested about a hundred times overflowed the stack and aborted the whole
//! process, before any key was checked. `chat_completions` takes `Json<Value>`
//! ahead of `authenticate()`, so one request without a key was enough.
//!
//! The test drives the real router on a thread with tokio's default worker
//! stack (2 MiB, what the Gateway runs on), so a vulnerable serde_json aborts
//! the test binary instead of passing. A second request on the same router
//! proves the process is still serving.
use std::sync::Arc;

use axum::{
    body::{to_bytes, Body},
    extract::ConnectInfo,
    http::{Method, Request, StatusCode},
    Router,
};
use tower::ServiceExt;

use crate::state::AppState;

/// Tokio's default worker thread stack, the one the Gateway's runtime uses.
const WORKER_STACK: usize = 2 * 1024 * 1024;
/// Layers of the public payload shape. On 1.0.151 a 2 MiB stack already
/// overflowed at 60 layers in a release build.
const LAYERS: usize = 100;
/// Brackets around each layer, as in the published payload.
const BRACKETS: usize = 120;
const ROUTE: &str = "/v1/chat/completions";

/// The published payload: each layer is an object whose only key is the
/// RawValue marker and whose value is the previous layer as an escaped string.
fn nested_payload(layers: usize, brackets: usize) -> String {
    let mut nested = "1".to_owned();
    for _ in 0..layers {
        let text = format!("{}{nested}{}", "[".repeat(brackets), "]".repeat(brackets))
            .replace('\\', "\\u005c")
            .replace('"', "\\u0022");
        nested = format!("{{\"$serde_json::private::RawValue\":\"{text}\"}}");
    }
    nested
}

async fn post(app: &Router, body: String) -> StatusCode {
    let request = Request::builder()
        .method(Method::POST)
        .uri(ROUTE)
        .header("content-type", "application/json")
        .extension(ConnectInfo(std::net::SocketAddr::from((
            [203, 0, 113, 7],
            40_000,
        ))))
        .body(Body::from(body))
        .expect("request builds");
    let response = app.clone().oneshot(request).await.expect("router responds");
    let status = response.status();
    to_bytes(response.into_body(), usize::MAX)
        .await
        .expect("response body reads");
    status
}

/// Runs `work` on a fresh thread with the Gateway's worker stack and a
/// current-thread runtime, so the request is parsed on that stack.
fn on_worker_stack<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> T {
    std::thread::Builder::new()
        .name("nested-raw-value".to_owned())
        .stack_size(WORKER_STACK)
        .spawn(work)
        .expect("worker thread starts")
        .join()
        .expect("worker thread finishes")
}

#[test]
fn nested_raw_value_body_is_refused_without_killing_the_gateway() {
    let payload = nested_payload(LAYERS, BRACKETS);
    // Inside axum's default 2 MB body limit, so the parser really sees it.
    assert!(payload.len() < 2 * 1024 * 1024, "{} bytes", payload.len());

    let (attack, control) = on_worker_stack(move || {
        let runtime = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("runtime builds");
        runtime.block_on(async move {
            let app = crate::api::router(Arc::new(AppState::new_for_test_default()));
            let attack = post(&app, payload).await;
            let control = post(&app, "{}".to_owned()).await;
            (attack, control)
        })
    });

    // The JSON extractor refuses it (400 syntax or 422 data), before auth.
    assert!(
        matches!(
            attack,
            StatusCode::BAD_REQUEST | StatusCode::UNPROCESSABLE_ENTITY
        ),
        "nested body must be refused by the extractor, got {attack}"
    );
    // Getting here at all means the process lived; the second answer shows the
    // router still serves after the refusal.
    assert_ne!(
        control,
        StatusCode::INTERNAL_SERVER_ERROR,
        "control: {control}"
    );
}

#[test]
fn nested_raw_value_parse_returns_on_a_worker_stack() {
    // The library on its own, so a failure names serde_json and not the route.
    let payload = nested_payload(LAYERS, BRACKETS);
    // 1.0.157 stops at the first nested marker with an error instead of
    // parsing the string again.
    let refused = on_worker_stack(move || {
        serde_json::from_slice::<serde_json::Value>(payload.as_bytes()).is_err()
    });
    assert!(refused, "a nested RawValue key must be an error");
}

#[test]
fn payload_matches_the_published_shape() {
    // Guards the builder itself: one layer is a single RawValue-keyed object
    // whose string holds the escaped brackets.
    let one = nested_payload(1, 2);
    assert_eq!(one, r#"{"$serde_json::private::RawValue":"[[1]]"}"#);
    let two = nested_payload(2, 1);
    // Inner quotes are written as a backslash-u0022 escape, built here so no editor
    // or formatter can turn them back into plain quotes.
    let q = "\\u0022";
    let inner = format!("{q}$serde_json::private::RawValue{q}:{q}[1]{q}");
    assert_eq!(
        two,
        format!("{{\"$serde_json::private::RawValue\":\"[{{{inner}}}]\"}}")
    );
}
