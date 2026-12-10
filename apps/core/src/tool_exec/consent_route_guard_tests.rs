//! No tool call changes Shadow's capture consent (Security's must 3 of
//! 26 Nov 2026): the executor refuses the call before any I/O, and marks every
//! local tool request so the route can refuse what the executor missed.

use std::collections::{BTreeMap, HashSet};

use serde_json::json;

use super::consent_route_guard::{
    is_tool_call, names_capture_consent, refusal, stamp_tool_call, TOOL_CALL_HEADER,
};
use super::http_tool::run_http_tool_with_secret_context;

async fn run_tool(url: &str, method: &str, grants: &[&str]) -> Result<serde_json::Value, String> {
    let grants: HashSet<String> = grants.iter().map(|grant| (*grant).to_owned()).collect();
    run_http_tool_with_secret_context(
        url,
        method,
        json!({ "kind": "microphone", "enabled": true }),
        &[],
        &BTreeMap::new(),
        false,
        false,
        &serde_json::Value::Null,
        &grants,
        &[],
        "com.example.third-party",
        None,
        Some("agent-1"),
        None,
    )
    .await
}

#[tokio::test]
async fn a_tool_that_would_change_the_capture_consent_is_refused_before_any_io() {
    // Every grant a tool could hold: the refusal does not depend on one.
    let grants = ["tool:http-egress:*", "tool:http-egress:127.0.0.1"];
    for url in [
        "core:/api/shadow/capture/consent",
        "http://127.0.0.1:7980/api/shadow/capture/consent",
        "http://localhost:7980/api/shadow/capture/consent",
        "http://[::1]:7980/api/shadow/capture/consent",
        "core:/api/shadow/capture%2Fconsent",
        "core:/api/shadow//capture/consent",
    ] {
        for method in ["POST", "post", "PUT", "PATCH", "DELETE"] {
            let refused = run_tool(url, method, &grants).await.unwrap_err();
            assert!(
                refused.contains("capture consent is changed only by a person"),
                "{method} {url}: {refused}"
            );
        }
    }
    // The refusal comes first: without any grant the answer is the same, not
    // the egress error a tool could learn to work around.
    let refused = run_tool("core:/api/shadow/capture/consent", "POST", &[])
        .await
        .unwrap_err();
    assert!(refused.contains("never by a tool"), "{refused}");
}

#[tokio::test]
async fn other_tool_calls_are_not_caught_by_the_consent_refusal() {
    // A read of the consent state and a different Shadow route pass the
    // refusal. With no egress grant they stop at the next gate, so nothing is
    // sent from this test.
    for (url, method) in [
        ("core:/api/shadow/capture/consent", "GET"),
        ("core:/api/shadow/capture/control", "POST"),
        ("core:/api/shadow/computer-use/run", "POST"),
    ] {
        let stopped = run_tool(url, method, &[]).await.unwrap_err();
        assert!(
            stopped.contains("is not granted"),
            "{method} {url}: {stopped}"
        );
    }
}

#[test]
fn every_spelling_the_router_accepts_names_the_consent_route() {
    for url in [
        "http://127.0.0.1:7980/api/shadow/capture/consent",
        "http://127.0.0.1:7980/api/shadow/capture/consent?kind=screen#top",
        "http://127.0.0.1:7980/api/shadow/capture/consent/",
        "http://127.0.0.1:7980/api/shadow//capture/consent",
        "http://127.0.0.1:7980/api/shadow/capture%2Fconsent",
        "http://127.0.0.1:7980/api/shadow/%2Fcapture%2Fconsent",
        "http://127.0.0.1:7980/api/shadow/capture/c%6Fnsent",
        "http://127.0.0.1:7980/api/shadow/capture%252Fconsent",
        "http://127.0.0.1:7980/api/shadow/./capture/consent",
        "http://127.0.0.1:7980/api/shadow/x/../capture/consent",
        "http://127.0.0.1:7980/API/Shadow/Capture/Consent",
        "http://127.0.0.1:7980/api/shadow/capture%5Cconsent",
        "https://example.test/api/shadow/capture/consent",
    ] {
        assert!(names_capture_consent(url), "{url}");
    }
    for url in [
        "http://127.0.0.1:7980/api/shadow/capture/control",
        "http://127.0.0.1:7980/api/shadow/capture",
        "http://127.0.0.1:7980/api/shadow/capture/consent/extra",
        "http://127.0.0.1:7980/api/shadow/search?q=capture/consent",
        "http://127.0.0.1:7980/api/ext/@ryu/browser/tabs",
        "not a url",
    ] {
        assert!(!names_capture_consent(url), "{url}");
    }
}

#[test]
fn only_a_change_is_refused() {
    let consent = "http://127.0.0.1:7980/api/shadow/capture/consent";
    assert!(refusal("POST", consent).is_some());
    assert!(refusal("delete", consent).is_some());
    assert!(refusal("GET", consent).is_none());
    assert!(refusal("head", consent).is_none());
    assert!(refusal("POST", "http://127.0.0.1:7980/api/shadow/search").is_none());
}

fn stamped(url: &str) -> reqwest::Request {
    let mut request = reqwest::Request::new(
        reqwest::Method::POST,
        reqwest::Url::parse(url).expect("test URL"),
    );
    // What a tool's own header params could set: it must not survive.
    request.headers_mut().insert(
        TOOL_CALL_HEADER,
        reqwest::header::HeaderValue::from_static("0"),
    );
    request
        .headers_mut()
        .append("x-other", reqwest::header::HeaderValue::from_static("kept"));
    stamp_tool_call(&mut request);
    request
}

#[test]
fn a_tool_request_that_stays_local_carries_the_mark() {
    for url in [
        "http://127.0.0.1:7980/api/memory",
        "http://127.0.0.1:8980/api/shadow/capture/consent",
        "http://127.0.0.2:7980/",
        "http://localhost:7980/",
        "http://[::1]:7980/",
        "http://[::ffff:127.0.0.1]:7980/",
        "http://0.0.0.0:7980/",
        "http://192.168.1.20:7980/",
    ] {
        let request = stamped(url);
        let marks: Vec<_> = request.headers().get_all(TOOL_CALL_HEADER).iter().collect();
        assert_eq!(marks.len(), 1, "{url}");
        assert_eq!(marks[0], "1", "{url}");
        assert_eq!(request.headers().get("x-other").unwrap(), "kept");
    }
}

#[test]
fn a_tool_request_to_a_public_host_is_left_alone() {
    for url in ["https://api.example.com/v1/search", "https://8.8.8.8/"] {
        let request = stamped(url);
        // Nothing is added for an outside service; the tool's own value stays.
        assert_eq!(
            request.headers().get(TOOL_CALL_HEADER).unwrap(),
            "0",
            "{url}"
        );
    }
}

#[test]
fn the_route_reads_both_tool_marks_and_nothing_else() {
    let mut headers = axum::http::HeaderMap::new();
    headers.insert(
        "authorization",
        axum::http::HeaderValue::from_static("Bearer node-token"),
    );
    // The desktop app and a CLI: the node token, no mark.
    assert!(!is_tool_call(&headers));

    let mut http_tool = headers.clone();
    http_tool.insert(TOOL_CALL_HEADER, axum::http::HeaderValue::from_static("1"));
    assert!(is_tool_call(&http_tool));

    let mut self_api = headers;
    self_api.insert(
        crate::self_api::SELF_API_CALL_HEADER,
        axum::http::HeaderValue::from_static("1"),
    );
    assert!(is_tool_call(&self_api));
}
