//! The loopback HTTP fixture standing in for every web provider origin in the
//! canonical web matrix (`web_capabilities_runtime`). It records each request
//! and answers in the provider's own response shape, or with a 503 while
//! `unavailable` is set.
use super::web_capabilities_runtime_providers::raw_item;
use axum::{
    body::Body,
    extract::State,
    http::{Request, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::Value;
use std::sync::Arc;

#[derive(Default)]
pub(super) struct WebFixture {
    pub(super) requests: Vec<Value>,
    pub(super) unavailable: bool,
}
pub(super) type Shared = Arc<tokio::sync::Mutex<WebFixture>>;

pub(super) async fn web_fixture(State(state): State<Shared>, request: Request<Body>) -> Response {
    let (parts, body) = request.into_parts();
    let bytes = axum::body::to_bytes(body, 1024 * 1024).await.unwrap();
    let body = if bytes.is_empty() {
        Value::Null
    } else {
        serde_json::from_slice(&bytes).unwrap()
    };
    let query = parts
        .uri
        .query()
        .map(|query| {
            serde_json::to_value(
                url::form_urlencoded::parse(query.as_bytes())
                    .into_owned()
                    .collect::<std::collections::BTreeMap<_, _>>(),
            )
            .unwrap()
        })
        .unwrap_or(Value::Null);
    let mut guard = state.lock().await;
    guard.requests.push(serde_json::json!({"method":parts.method.as_str(),"path":parts.uri.path(),"query":query,"body":body,"authorization":parts.headers.get("authorization").and_then(|value| value.to_str().ok()),"provider_key":parts.headers.get("x-api-key").or_else(|| parts.headers.get("x-subscription-token")).and_then(|value| value.to_str().ok())}));
    if guard.unavailable {
        return (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"fixture unavailable"})),
        )
            .into_response();
    }
    drop(guard);
    let path = parts.uri.path();
    let package = path.split('/').nth(1).unwrap();
    let extract = path.contains(".extract") || path.contains(".scrape") || path.contains(".fetch");
    let item = raw_item(
        package,
        if extract || path.contains(".crawl") {
            "web.extract"
        } else {
            "web.search"
        },
    );
    let payload = if path.contains(".crawl_start") {
        serde_json::json!({"success":true,"id":"fixture-job"})
    } else if path.contains(".crawl_status") {
        serde_json::json!({"success":true,"status":"completed","total":1,"data":[item]})
    } else {
        match package {
            "brave" => serde_json::json!({"web":{"results":[item]}}),
            "serper" | "deepseek" if extract => item,
            "serper" => serde_json::json!({"organic":[item]}),
            "firecrawl" if extract => serde_json::json!({"success":true,"data":item}),
            "firecrawl" => serde_json::json!({"success":true,"data":{"web":[item]}}),
            "cloudflare-search" => serde_json::json!({
                "items":[item],
                "metadata":{"query":"fixture","requestId":"fixture-request","latencyMs":1}
            }),
            _ => serde_json::json!({"results":[item]}),
        }
    };
    Json(payload).into_response()
}
