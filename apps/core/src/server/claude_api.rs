//! Native Anthropic Messages transport for the managed Pi's Claude OAuth login.
//! The Pi process holds only a local placeholder; Core selects and refreshes the
//! sealed account before forwarding each request with that account's real bearer.

use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, HeaderValue, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use futures_util::StreamExt;
use serde_json::json;
use std::sync::{Mutex, OnceLock};

mod bindings;
mod ping;

use self::bindings::{bindings, Bindings, EligibleAccount, Selection};
pub(crate) use self::bindings::{clear_cooldown, peek_binding};
pub use self::ping::ping_account;

const UPSTREAM: &str = "https://api.anthropic.com/v1/messages";
const MAX_REQUEST_BYTES: usize = 8 * 1024 * 1024;
const MAX_POOL_ATTEMPTS: usize = 4;
const RATE_LIMIT_RESET_HEADERS: [&str; 4] = [
    "anthropic-ratelimit-requests-reset",
    "anthropic-ratelimit-tokens-reset",
    "anthropic-ratelimit-input-tokens-reset",
    "anthropic-ratelimit-output-tokens-reset",
];

fn session_id(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("x-ryu-session-id")
        .filter(|value| !value.is_empty() && value.len() <= 128)
        .and_then(|value| value.to_str().ok())
}

fn selected_account(
    vault: &crate::pi_config::accounts::AccountVault,
    bindings: &Mutex<Bindings>,
    session: &str,
) -> anyhow::Result<Selection> {
    selected_account_with_policy(
        vault,
        bindings,
        session,
        &crate::server::oauth_pool_policy::Policy::default(),
    )
}

fn selected_account_with_policy(
    vault: &crate::pi_config::accounts::AccountVault,
    bindings: &Mutex<Bindings>,
    session: &str,
    policy: &super::oauth_pool_policy::Policy,
) -> anyhow::Result<Selection> {
    let scope = crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY);
    let Some(active) = vault.active_info(&scope)? else {
        return Ok(Selection::NotConnected);
    };
    if active.kind != crate::pi_config::accounts::KIND_OAUTH {
        return Ok(Selection::NotConnected);
    }
    let mut eligible = Vec::new();
    for account in vault.list(&scope)? {
        if account.kind != crate::pi_config::accounts::KIND_OAUTH {
            continue;
        }
        if let Some(revision) = vault.credential_revision(&scope, &account.account_id)? {
            eligible.push(EligibleAccount {
                account_id: account.account_id,
                revision,
            });
        }
    }
    Ok(bindings
        .lock()
        .expect("Claude session binding mutex")
        .select_with_policy(session, &eligible, &active.account_id, policy))
}

/// Why Claude could not be reached. A route through the owner's desktop fails
/// closed while that computer is away, so say so instead of blaming Anthropic.
fn unreachable_message() -> &'static str {
    use crate::local_egress::providers::{route_required, ProviderRoute};
    if route_required(ProviderRoute::Claude) {
        "Claude traffic is routed through your computer, which could not carry it. Open Ryu on that computer, or turn off \"Route through your computer\" for Claude"
    } else {
        "Claude upstream could not be reached"
    }
}

/// The client for Claude upstream calls. `Err` when Claude must leave through
/// the owner's desktop but the route cannot carry it: the call is refused, not
/// sent from the cloud.
fn client() -> Result<&'static reqwest::Client, &'static str> {
    use crate::local_egress::providers::{self, ProviderRoute};
    static DIRECT: OnceLock<reqwest::Client> = OnceLock::new();
    static ROUTED: OnceLock<Option<reqwest::Client>> = OnceLock::new();
    let builder = || reqwest::Client::builder().redirect(reqwest::redirect::Policy::none());
    // On a cloud node whose owner routes Claude through their desktop. The
    // proxy endpoint is fixed for the process, so the routed client is cached.
    // A routed client that fails to build refuses too: a default client would
    // have no proxy and send the call from the cloud.
    if let Some(proxy) = providers::reqwest_proxy(ProviderRoute::Claude)? {
        return ROUTED
            .get_or_init(|| builder().proxy(proxy).build().ok())
            .as_ref()
            .ok_or(providers::ROUTE_UNAVAILABLE);
    }
    Ok(DIRECT.get_or_init(|| builder().build().unwrap_or_default()))
}

fn error(status: StatusCode, code: &str, message: &str) -> Response {
    (
        status,
        Json(json!({ "error": { "type": code, "message": message } })),
    )
        .into_response()
}

fn with_anthropic_headers(
    mut request: reqwest::RequestBuilder,
    headers: &HeaderMap,
) -> reqwest::RequestBuilder {
    for name in [
        "anthropic-version",
        "anthropic-beta",
        "accept",
        "user-agent",
        "x-app",
    ] {
        if let Some(value) = headers.get(name) {
            request = request.header(name, value.clone());
        }
    }
    request
}

/// Forward Pi's native Messages request with one sealed account credential.
pub async fn messages(
    State(state): State<super::ServerState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if body.len() > MAX_REQUEST_BYTES {
        return error(
            StatusCode::PAYLOAD_TOO_LARGE,
            "request_too_large",
            "request body is too large",
        );
    }
    let session = session_id(&headers);
    let policy = super::oauth_pool_policy::load(&state.preferences, "claude-pro-max").await;
    super::oauth_pool_usage::warm_in_background("claude-pro-max", &policy);
    let mut selected = match (session, crate::pi_config::accounts::global()) {
        (Some(session), Some(vault)) => {
            match selected_account_with_policy(vault, bindings(), session, &policy) {
                Ok(Selection::Account(account, revision)) => Some((account, revision)),
                Ok(Selection::NotConnected) => {
                    return error(
                        StatusCode::UNAUTHORIZED,
                        "authentication_error",
                        "Claude is not connected",
                    );
                }
                Ok(Selection::Cooling(wait)) => {
                    let mut response = error(
                        StatusCode::TOO_MANY_REQUESTS,
                        "rate_limit_error",
                        "All connected Claude accounts are cooling down",
                    );
                    if let Ok(value) = HeaderValue::from_str(&wait.as_secs().max(1).to_string()) {
                        response.headers_mut().insert("retry-after", value);
                    }
                    return response;
                }
                Ok(Selection::Disabled) => {
                    return error(
                        StatusCode::CONFLICT,
                        "account_pool_disabled",
                        "All connected Claude accounts are disabled in account routing",
                    );
                }
                Ok(Selection::NeedsReauth) => {
                    return error(
                        StatusCode::UNAUTHORIZED,
                        "authentication_error",
                        "Connected Claude accounts need a new login",
                    );
                }
                Err(_) => {
                    return error(
                        StatusCode::BAD_GATEWAY,
                        "credential_error",
                        "Claude account could not be resolved",
                    );
                }
            }
        }
        _ => None,
    };
    for attempt in 0..MAX_POOL_ATTEMPTS {
        let response = match forward_selected(&headers, body.clone(), session, &mut selected).await
        {
            Ok(response) => response,
            Err(response) => {
                if let (Some(session), Some(vault), Some(current)) = (
                    session,
                    crate::pi_config::accounts::global(),
                    selected.as_ref(),
                ) {
                    if let Some(next) = next_after_local_failure(
                        vault,
                        bindings(),
                        session,
                        current,
                        response.status(),
                        attempt + 1 < MAX_POOL_ATTEMPTS,
                        &policy,
                    ) {
                        selected = Some(next);
                        continue;
                    }
                }
                return response;
            }
        };
        let next = match (
            session,
            crate::pi_config::accounts::global(),
            selected.as_ref(),
        ) {
            (Some(session), Some(vault), Some(current)) => next_after_response(
                vault,
                bindings(),
                session,
                current,
                &response,
                attempt + 1 < MAX_POOL_ATTEMPTS,
                &policy,
            ),
            _ => None,
        };
        if !matches!(response.status().as_u16(), 401 | 403 | 429)
            || attempt + 1 == MAX_POOL_ATTEMPTS
        {
            return response;
        }
        match next {
            Some(next) => selected = Some(next),
            None => return response,
        }
    }
    StatusCode::BAD_GATEWAY.into_response()
}

fn next_after_local_failure(
    vault: &crate::pi_config::accounts::AccountVault,
    state: &Mutex<Bindings>,
    session: &str,
    current: &(String, Vec<u8>),
    status: StatusCode,
    allow_retry: bool,
    policy: &super::oauth_pool_policy::Policy,
) -> Option<(String, Vec<u8>)> {
    // An explicit refresh rejection can cool down; revoked/uncertain refresh
    // needs reauthentication. Unknown local errors do not imply rate limiting.
    if !matches!(status.as_u16(), 401 | 503) {
        return None;
    }
    state
        .lock()
        .expect("Claude session binding mutex")
        .record_failure(session, &current.0, &current.1, status, None, &[]);
    if !allow_retry {
        return None;
    }
    match selected_account_with_policy(vault, state, session, policy) {
        Ok(Selection::Account(next, revision)) if next != current.0 => Some((next, revision)),
        _ => None,
    }
}

fn next_after_response(
    vault: &crate::pi_config::accounts::AccountVault,
    state: &Mutex<Bindings>,
    session: &str,
    current: &(String, Vec<u8>),
    response: &Response,
    allow_retry: bool,
    policy: &super::oauth_pool_policy::Policy,
) -> Option<(String, Vec<u8>)> {
    if matches!(response.status().as_u16(), 401 | 403 | 429) {
        state
            .lock()
            .expect("Claude session binding mutex")
            .record_failure(
                session,
                &current.0,
                &current.1,
                response.status(),
                response.headers().get("retry-after"),
                &RATE_LIMIT_RESET_HEADERS.map(|name| response.headers().get(name)),
            );
    }
    if !matches!(response.status().as_u16(), 401 | 403 | 429) || !allow_retry {
        return None;
    }
    match selected_account_with_policy(vault, state, session, policy) {
        Ok(Selection::Account(next, revision)) if next != current.0 => Some((next, revision)),
        _ => None,
    }
}

async fn forward_selected(
    headers: &HeaderMap,
    body: Bytes,
    session: Option<&str>,
    selected: &mut Option<(String, Vec<u8>)>,
) -> Result<Response, Response> {
    let credential = if let Some((account_id, _)) = selected.as_ref() {
        crate::pi_config::subscription_request_credential_for_account("claude-pro-max", account_id)
            .await
            .map(Some)
    } else {
        crate::pi_config::subscription_request_credential("claude-pro-max").await
    };
    let credential = match credential {
        Ok(Some(value)) => value,
        result => {
            if let (Some(session), Some((account, _))) = (session, selected.as_ref()) {
                bindings()
                    .lock()
                    .expect("Claude session binding mutex")
                    .release_if_matches(session, account);
            }
            let (status, code, message) = match result {
                Err(error) => local_refresh_failure(&error),
                _ => (
                    StatusCode::UNAUTHORIZED,
                    "authentication_error",
                    "Claude account needs a new login",
                ),
            };
            return Err(error(status, code, message));
        }
    };
    if let (Some((account_id, revision)), Some(vault)) =
        (selected.as_mut(), crate::pi_config::accounts::global())
    {
        let current = vault.credential_revision(
            &crate::pi_config::accounts::provider_scope(crate::pi_config::CLAUDE_AUTH_KEY),
            account_id,
        );
        match current {
            Ok(Some(current)) => *revision = current,
            _ => {
                return Err(error(
                    StatusCode::UNAUTHORIZED,
                    "authentication_error",
                    "Claude account was removed before this request",
                ));
            }
        }
    }
    let Some(access) = credential
        .get("access")
        .or_else(|| credential.get("access_token"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|access| !access.is_empty())
    else {
        return Err(error(
            StatusCode::UNAUTHORIZED,
            "authentication_error",
            "Claude account has no access token",
        ));
    };
    Ok(forward_messages(headers, body, access, UPSTREAM).await)
}

fn local_refresh_failure(error: &anyhow::Error) -> (StatusCode, &'static str, &'static str) {
    use crate::pi_config::accounts::RefreshFailure;
    match error.downcast_ref::<RefreshFailure>() {
        Some(RefreshFailure::Transient) => (
            StatusCode::SERVICE_UNAVAILABLE,
            "refresh_temporarily_unavailable",
            "Claude refresh is temporarily unavailable; try again later",
        ),
        Some(RefreshFailure::Revoked | RefreshFailure::Uncertain) => (
            StatusCode::UNAUTHORIZED,
            "authentication_error",
            "Claude account needs a new login",
        ),
        None => (
            StatusCode::BAD_GATEWAY,
            "credential_error",
            "Could not read Claude account credentials",
        ),
    }
}

async fn forward_messages(headers: &HeaderMap, body: Bytes, access: &str, url: &str) -> Response {
    let client = match client() {
        Ok(client) => client,
        Err(reason) => {
            return error(
                StatusCode::SERVICE_UNAVAILABLE,
                "provider_route_unavailable",
                reason,
            )
        }
    };
    let request = client
        .post(url)
        .bearer_auth(access)
        .header("content-type", "application/json")
        .body(body);
    let upstream = match with_anthropic_headers(request, &headers).send().await {
        Ok(response) => response,
        Err(_) => {
            return error(
                StatusCode::BAD_GATEWAY,
                "upstream_unreachable",
                unreachable_message(),
            );
        }
    };
    let status = upstream.status();
    let content_type = upstream
        .headers()
        .get("content-type")
        .cloned()
        .unwrap_or_else(|| HeaderValue::from_static("application/json"));
    let retry_after = upstream.headers().get("retry-after").cloned();
    let reset_headers: Vec<_> = RATE_LIMIT_RESET_HEADERS
        .iter()
        .filter_map(|name| {
            upstream
                .headers()
                .get(*name)
                .cloned()
                .map(|value| (*name, value))
        })
        .collect();
    let stream = upstream.bytes_stream().map(|chunk| {
        chunk.map_err(|error| std::io::Error::other(format!("Claude stream: {error}")))
    });
    let mut response = Response::builder()
        .status(status)
        .header("content-type", content_type)
        .body(Body::from_stream(stream))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response());
    if let Some(value) = retry_after {
        response.headers_mut().insert("retry-after", value);
    }
    for (name, value) in reset_headers {
        response.headers_mut().insert(name, value);
    }
    response
}

#[cfg(test)]
mod tests;
