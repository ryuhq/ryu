use super::bindings::{Bindings, EligibleAccount, Selection};
use super::{
    forward_messages, next_after_local_failure, next_after_response, selected_account,
    with_anthropic_headers,
};
use axum::{
    body::{to_bytes, Bytes},
    http::{HeaderMap, StatusCode},
    response::IntoResponse,
    routing::post,
    Router,
};
use serde_json::json;
use std::sync::{Arc, Mutex};

fn selected_id(selection: Selection) -> Option<String> {
    match selection {
        Selection::Account(id, _) => Some(id),
        _ => None,
    }
}

#[test]
fn peek_reports_a_binding_without_creating_or_refreshing_one() {
    let mut bindings = Bindings::default();
    assert_eq!(bindings.peek("thread"), None);
    assert!(bindings.sessions.is_empty());
    let eligible = [EligibleAccount {
        account_id: "first".to_owned(),
        revision: b"r".to_vec(),
    }];
    assert_eq!(
        selected_id(bindings.select("thread", &eligible, "first")).as_deref(),
        Some("first")
    );
    let last_used = bindings.sessions["thread"].last_used;
    assert_eq!(bindings.peek("thread").as_deref(), Some("first"));
    assert_eq!(bindings.sessions["thread"].last_used, last_used);
    assert_eq!(bindings.peek("other-thread"), None);
    assert_eq!(bindings.sessions.len(), 1);
}

#[test]
fn account_switch_keeps_an_existing_claude_session_on_its_sealed_login() {
    let vault = crate::pi_config::accounts::AccountVault::in_memory().expect("vault");
    let scope = crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY);
    for (id, access) in [("first", "token-one"), ("second", "token-two")] {
        vault
            .upsert(
                &scope,
                id,
                id,
                crate::pi_config::accounts::KIND_OAUTH,
                Some(json!({ "type": "oauth", "access": access })),
            )
            .expect("saved login");
    }
    vault.set_active(&scope, "first").expect("first active");
    let bindings = Mutex::new(Bindings::default());
    assert_eq!(
        selected_account(&vault, &bindings, "thread")
            .map(selected_id)
            .unwrap()
            .as_deref(),
        Some("first")
    );
    vault.set_active(&scope, "second").expect("second active");
    assert_eq!(
        selected_account(&vault, &bindings, "thread")
            .map(selected_id)
            .unwrap()
            .as_deref(),
        Some("first")
    );
    assert_eq!(
        selected_account(&vault, &bindings, "new-thread")
            .map(selected_id)
            .unwrap()
            .as_deref(),
        Some("second")
    );
    vault.remove(&scope, "first").expect("remove login");
    assert_eq!(
        selected_account(&vault, &bindings, "thread")
            .map(selected_id)
            .unwrap()
            .as_deref(),
        Some("second")
    );
}

#[test]
fn round_robin_preserves_an_existing_claude_session_binding() {
    let accounts = ["first", "second"].map(|id| EligibleAccount {
        account_id: id.to_owned(),
        revision: vec![1],
    });
    let mut bindings = Bindings::default();
    let policy = crate::server::oauth_pool_policy::Policy {
        strategy: crate::server::oauth_pool_policy::Strategy::RoundRobin,
        ..Default::default()
    };
    assert_eq!(
        selected_id(bindings.select_with_policy("warm", &accounts, "first", &policy)).as_deref(),
        Some("first")
    );
    assert_eq!(
        selected_id(bindings.select_with_policy("new", &accounts, "first", &policy)).as_deref(),
        Some("second")
    );
    assert_eq!(
        selected_id(bindings.select_with_policy("warm", &accounts, "second", &policy)).as_deref(),
        Some("first")
    );
}

#[test]
fn rate_limited_account_cools_and_another_account_takes_new_work() {
    let accounts = ["first", "second"].map(|id| EligibleAccount {
        account_id: id.to_owned(),
        revision: vec![1],
    });
    let mut pool = Bindings::default();
    assert_eq!(
        selected_id(pool.select("bound", &accounts, "first")).as_deref(),
        Some("first")
    );
    assert_eq!(
        selected_id(pool.select("healthy", &accounts, "first")).as_deref(),
        Some("first")
    );
    pool.record_failure(
        "bound",
        "first",
        &[1],
        StatusCode::TOO_MANY_REQUESTS,
        Some(&"30".parse().unwrap()),
        &[],
    );
    assert_eq!(
        selected_id(pool.select("bound", &accounts, "first")).as_deref(),
        Some("second")
    );
    assert_eq!(
        selected_id(pool.select("new", &accounts, "first")).as_deref(),
        Some("second")
    );
    assert_eq!(
        selected_id(pool.select("healthy", &accounts, "first")).as_deref(),
        Some("second")
    );
    pool.record_failure(
        "new",
        "second",
        &[1],
        StatusCode::TOO_MANY_REQUESTS,
        None,
        &[],
    );
    assert!(matches!(
        pool.select("later", &accounts, "first"),
        Selection::Cooling(_)
    ));
}

#[test]
fn credential_failure_quarantine_clears_only_after_that_account_changes() {
    let mut accounts = ["first", "second"].map(|id| EligibleAccount {
        account_id: id.to_owned(),
        revision: vec![1],
    });
    let mut pool = Bindings::default();
    assert_eq!(
        selected_id(pool.select("thread", &accounts, "first")).as_deref(),
        Some("first")
    );
    pool.record_failure("thread", "first", &[1], StatusCode::UNAUTHORIZED, None, &[]);
    assert_eq!(
        selected_id(pool.select("thread", &accounts, "first")).as_deref(),
        Some("second")
    );
    accounts[0].revision = vec![2];
    assert_eq!(
        selected_id(pool.select("new", &accounts, "first")).as_deref(),
        Some("first")
    );
    assert_eq!(
        selected_id(pool.select("thread", &accounts, "first")).as_deref(),
        Some("second")
    );
}

#[test]
fn reported_reset_deadline_controls_cooldown_when_retry_after_is_absent() {
    let accounts = [EligibleAccount {
        account_id: "first".to_owned(),
        revision: vec![1],
    }];
    let mut pool = Bindings::default();
    assert_eq!(
        selected_id(pool.select("thread", &accounts, "first")).as_deref(),
        Some("first")
    );
    let deadline = (chrono::Utc::now() + chrono::Duration::minutes(2)).to_rfc3339();
    let reset = deadline.parse().unwrap();
    pool.record_failure(
        "thread",
        "first",
        &[1],
        StatusCode::TOO_MANY_REQUESTS,
        None,
        &[Some(&reset)],
    );
    let Selection::Cooling(wait) = pool.select("thread", &accounts, "first") else {
        panic!("only account remains cooling");
    };
    assert!(wait.as_secs() >= 100);
    assert!(wait.as_secs() <= 120);
}

#[test]
fn token_limit_reset_outlasts_request_reset_without_retry_after() {
    let accounts = [EligibleAccount {
        account_id: "first".to_owned(),
        revision: vec![1],
    }];
    let mut pool = Bindings::default();
    let request_reset = (chrono::Utc::now() + chrono::Duration::seconds(30))
        .to_rfc3339()
        .parse()
        .unwrap();
    let token_reset = (chrono::Utc::now() + chrono::Duration::minutes(3))
        .to_rfc3339()
        .parse()
        .unwrap();
    pool.record_failure(
        "thread",
        "first",
        &[1],
        StatusCode::TOO_MANY_REQUESTS,
        None,
        &[Some(&request_reset), Some(&token_reset)],
    );
    let Selection::Cooling(wait) = pool.select("thread", &accounts, "first") else {
        panic!("only account remains cooling");
    };
    assert!(wait.as_secs() >= 160);
    assert!(wait.as_secs() <= 180);
}

#[test]
fn rejected_request_selects_one_other_sealed_account_in_the_same_call() {
    let vault = crate::pi_config::accounts::AccountVault::in_memory().unwrap();
    let scope = crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY);
    for id in ["first", "second"] {
        vault
            .upsert(
                &scope,
                id,
                id,
                crate::pi_config::accounts::KIND_OAUTH,
                Some(json!({ "type": "oauth", "access": format!("token-{id}") })),
            )
            .unwrap();
    }
    vault.set_active(&scope, "first").unwrap();
    let state = Mutex::new(Bindings::default());
    let Selection::Account(first, revision) = selected_account(&vault, &state, "thread").unwrap()
    else {
        panic!("first account selected");
    };
    let mut rejected = StatusCode::TOO_MANY_REQUESTS.into_response();
    rejected
        .headers_mut()
        .insert("retry-after", "30".parse().unwrap());
    let (second, second_revision) = next_after_response(
        &vault,
        &state,
        "thread",
        &(first, revision),
        &rejected,
        true,
        &crate::server::oauth_pool_policy::Policy::default(),
    )
    .expect("second account is available");
    assert_eq!(second, "second");
    assert!(next_after_response(
        &vault,
        &state,
        "thread",
        &(second, second_revision),
        &rejected,
        false,
        &crate::server::oauth_pool_policy::Policy::default(),
    )
    .is_none());
    assert!(state.lock().unwrap().sessions.is_empty());
}

#[test]
fn rejected_oauth_login_retries_another_account_without_replaying_other_errors() {
    let vault = crate::pi_config::accounts::AccountVault::in_memory().unwrap();
    let scope = crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY);
    for id in ["first", "second"] {
        vault
            .upsert(
                &scope,
                id,
                id,
                crate::pi_config::accounts::KIND_OAUTH,
                Some(json!({ "type": "oauth", "access": format!("token-{id}") })),
            )
            .unwrap();
    }
    vault.set_active(&scope, "first").unwrap();
    for status in [StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN] {
        let state = Mutex::new(Bindings::default());
        let Selection::Account(first, revision) =
            selected_account(&vault, &state, "thread").unwrap()
        else {
            panic!("active account selected");
        };
        let rejected = status.into_response();
        let (next, _) = next_after_response(
            &vault,
            &state,
            "thread",
            &(first, revision),
            &rejected,
            true,
            &crate::server::oauth_pool_policy::Policy::default(),
        )
        .expect("a different connected login is available");
        assert_eq!(next, "second");
        assert_eq!(
            state
                .lock()
                .unwrap()
                .sessions
                .get("thread")
                .unwrap()
                .account_id,
            "second"
        );
    }
    let state = Mutex::new(Bindings::default());
    let Selection::Account(first, revision) = selected_account(&vault, &state, "thread").unwrap()
    else {
        panic!("active account selected");
    };
    assert!(next_after_response(
        &vault,
        &state,
        "thread",
        &(first, revision),
        &StatusCode::BAD_REQUEST.into_response(),
        true,
        &crate::server::oauth_pool_policy::Policy::default(),
    )
    .is_none());
}

#[test]
fn failed_local_refresh_uses_a_backup_without_sticking_to_the_unusable_login() {
    let vault = crate::pi_config::accounts::AccountVault::in_memory().unwrap();
    let scope = crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY);
    for id in ["first", "second"] {
        vault
            .upsert(
                &scope,
                id,
                id,
                crate::pi_config::accounts::KIND_OAUTH,
                Some(json!({ "type": "oauth", "access": format!("token-{id}") })),
            )
            .unwrap();
    }
    vault.set_active(&scope, "first").unwrap();
    let state = Mutex::new(Bindings::default());
    let Selection::Account(first, revision) = selected_account(&vault, &state, "thread").unwrap()
    else {
        panic!("first account selected");
    };
    let (second, _) = next_after_local_failure(
        &vault,
        &state,
        "thread",
        &(first, revision),
        StatusCode::SERVICE_UNAVAILABLE,
        true,
        &crate::server::oauth_pool_policy::Policy::default(),
    )
    .expect("backup account available");
    assert_eq!(second, "second");
    assert_eq!(
        selected_account(&vault, &state, "another-thread")
            .map(selected_id)
            .unwrap()
            .as_deref(),
        Some("second")
    );
}

#[test]
fn local_refresh_errors_preserve_uncertain_revoked_and_unknown_classification() {
    use crate::pi_config::accounts::RefreshFailure;
    for failure in [RefreshFailure::Uncertain, RefreshFailure::Revoked] {
        assert_eq!(
            super::local_refresh_failure(&failure.into()).0,
            StatusCode::UNAUTHORIZED
        );
    }
    assert_eq!(
        super::local_refresh_failure(&RefreshFailure::Transient.into()).0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(
        super::local_refresh_failure(&anyhow::anyhow!("unknown fixture error")).0,
        StatusCode::BAD_GATEWAY
    );
}

#[test]
fn proxy_forwards_anthropic_protocol_headers_without_the_placeholder_bearer() {
    let mut headers = HeaderMap::new();
    headers.insert("anthropic-version", "2023-06-01".parse().unwrap());
    headers.insert(
        "anthropic-beta",
        "claude-code-20250219,oauth-2025-04-20".parse().unwrap(),
    );
    headers.insert("user-agent", "claude-cli/2.0".parse().unwrap());
    headers.insert("x-app", "cli".parse().unwrap());
    let request = with_anthropic_headers(
        reqwest::Client::new()
            .post("http://localhost/v1/messages")
            .bearer_auth("real-token"),
        &headers,
    )
    .build()
    .expect("request");
    assert_eq!(request.headers()["authorization"], "Bearer real-token");
    assert_eq!(request.headers()["anthropic-version"], "2023-06-01");
    assert_eq!(
        request.headers()["anthropic-beta"],
        "claude-code-20250219,oauth-2025-04-20"
    );
    assert_eq!(request.headers()["user-agent"], "claude-cli/2.0");
    assert_eq!(request.headers()["x-app"], "cli");
}

#[tokio::test]
async fn native_messages_stream_reaches_a_mock_upstream_with_the_sealed_bearer() {
    let seen = Arc::new(Mutex::new(None));
    let mock_seen = Arc::clone(&seen);
    let router = Router::new().route(
        "/v1/messages",
        post(move |headers: HeaderMap, body: Bytes| {
            let seen = Arc::clone(&mock_seen);
            async move {
                *seen.lock().expect("seen request") = Some((headers, body));
                (
                    StatusCode::OK,
                    [("content-type", "text/event-stream")],
                    "event: message_stop\ndata: {}\n\n",
                )
            }
        }),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        axum::serve(listener, router).await.expect("mock server");
    });

    let mut headers = HeaderMap::new();
    headers.insert("anthropic-version", "2023-06-01".parse().unwrap());
    headers.insert(
        "anthropic-beta",
        "claude-code-20250219,oauth-2025-04-20".parse().unwrap(),
    );
    headers.insert("user-agent", "claude-cli/2.0".parse().unwrap());
    headers.insert("x-app", "cli".parse().unwrap());
    headers.insert(
        "authorization",
        "Bearer sk-ant-oat-ryu-local-proxy".parse().unwrap(),
    );
    let response = forward_messages(
        &headers,
        Bytes::from_static(br#"{"model":"claude-fable-5","messages":[]}"#),
        "sealed-account-access",
        &format!("http://{address}/v1/messages"),
    )
    .await;
    assert_eq!(response.status(), StatusCode::OK);
    assert_eq!(response.headers()["content-type"], "text/event-stream");
    assert_eq!(
        to_bytes(response.into_body(), 1024).await.unwrap(),
        "event: message_stop\ndata: {}\n\n"
    );
    let (sent_headers, sent_body) = seen.lock().unwrap().take().expect("upstream request");
    assert_eq!(
        sent_headers["authorization"],
        "Bearer sealed-account-access"
    );
    assert_eq!(sent_headers["anthropic-version"], "2023-06-01");
    assert_eq!(
        sent_headers["anthropic-beta"],
        "claude-code-20250219,oauth-2025-04-20"
    );
    assert_eq!(sent_headers["user-agent"], "claude-cli/2.0");
    assert_eq!(sent_headers["x-app"], "cli");
    assert_eq!(
        sent_body,
        Bytes::from_static(br#"{"model":"claude-fable-5","messages":[]}"#)
    );
    server.abort();
}

#[test]
fn clearing_a_cooldown_brings_the_account_back_and_keeps_a_refused_login() {
    let accounts = ["first", "second"].map(|id| EligibleAccount {
        account_id: id.to_owned(),
        revision: vec![1],
    });
    let mut pool = Bindings::default();
    pool.record_failure(
        "thread",
        "first",
        &[1],
        StatusCode::TOO_MANY_REQUESTS,
        None,
        &[],
    );
    pool.record_failure(
        "thread",
        "second",
        &[1],
        StatusCode::UNAUTHORIZED,
        None,
        &[],
    );
    assert!(matches!(
        pool.select("thread", &accounts, "first"),
        Selection::Cooling(_)
    ));
    // A refused login is not a cooldown and stays.
    assert!(!pool.clear_cooldown("second"));
    assert!(pool.clear_cooldown("first"));
    assert!(!pool.clear_cooldown("first"));
    assert_eq!(
        selected_id(pool.select("thread", &accounts, "first")).as_deref(),
        Some("first")
    );
    assert_eq!(
        selected_id(pool.select("new", &accounts, "second")).as_deref(),
        Some("first")
    );
}
