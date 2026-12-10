//! A small HTTP harness for the pairing ticket route tests.
//!
//! The router holds the real handlers behind the real auth middleware
//! (`require_auth_with_token`, which applies the route policy), with the
//! redeem route outside it, the way `create_router` mounts the two tables.

use super::super::routes::{pair_ticket_create, pair_ticket_redeem};
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{header, Request, StatusCode};
use axum::routing::{delete, get, post};
use axum::{middleware, Router};
use serde_json::{json, Value};
use std::net::SocketAddr;
use tower::ServiceExt;

/// A made-up owner token for the test router. Not a real credential.
pub(in super::super) const OWNER: &str = "pair-ticket-routes-test-owner";
/// A route that the policy opens to a device with `chat:read`.
pub(in super::super) const CHAT_PROBE: &str = "/api/chat/pair-ticket-probe";

fn router() -> Router {
    let expected = Some(OWNER.to_owned());
    let protected = Router::new()
        .route("/api/pair/tickets", post(pair_ticket_create))
        .route("/api/pair/clients", get(crate::server::pair_clients))
        .route("/api/pair/clients/:id", delete(crate::server::pair_revoke))
        .route(CHAT_PROBE, get(|| async { "reached" }))
        .layer(middleware::from_fn(move |request, next| {
            let expected = expected.clone();
            async move { crate::server::require_auth_with_token(request, next, expected).await }
        }));
    Router::new()
        .route("/api/pair/redeem", post(pair_ticket_redeem))
        .merge(protected)
}

pub(in super::super) fn run<T>(future: impl std::future::Future<Output = T>) -> T {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .expect("a test runtime")
        .block_on(future)
}

pub(in super::super) struct Reply {
    pub(in super::super) status: StatusCode,
    pub(in super::super) cache_control: Option<String>,
    pub(in super::super) retry_after: Option<String>,
    pub(in super::super) body: String,
}

impl Reply {
    pub(in super::super) fn json(&self) -> Value {
        serde_json::from_str(&self.body).expect("the reply is JSON")
    }

    pub(in super::super) fn code(&self) -> String {
        self.json()["code"].as_str().unwrap_or_default().to_owned()
    }

    pub(in super::super) fn text(&self, field: &str) -> String {
        self.json()[field].as_str().unwrap_or_default().to_owned()
    }
}

/// One request. `bearer` is the credential, `source` the peer address the
/// server would have recorded for the connection.
pub(in super::super) struct Call<'a> {
    method: &'a str,
    path: &'a str,
    bearer: Option<&'a str>,
    language: Option<&'a str>,
    source: Option<&'a str>,
    body: Option<String>,
}

impl<'a> Call<'a> {
    pub(in super::super) fn new(method: &'a str, path: &'a str) -> Self {
        Self {
            method,
            path,
            bearer: None,
            language: None,
            source: None,
            body: None,
        }
    }

    pub(in super::super) fn bearer(mut self, token: &'a str) -> Self {
        self.bearer = Some(token);
        self
    }

    pub(in super::super) fn language(mut self, language: &'a str) -> Self {
        self.language = Some(language);
        self
    }

    pub(in super::super) fn source(mut self, source: &'a str) -> Self {
        self.source = Some(source);
        self
    }

    pub(in super::super) fn json(mut self, body: Value) -> Self {
        self.body = Some(body.to_string());
        self
    }

    pub(in super::super) fn raw(mut self, body: &str) -> Self {
        self.body = Some(body.to_owned());
        self
    }

    pub(in super::super) async fn send(self) -> Reply {
        let mut request = Request::builder().method(self.method).uri(self.path);
        if let Some(token) = self.bearer {
            request = request.header(header::AUTHORIZATION, format!("Bearer {token}"));
        }
        if let Some(language) = self.language {
            request = request.header(header::ACCEPT_LANGUAGE, language);
        }
        let body = match self.body {
            Some(body) => {
                request = request.header(header::CONTENT_TYPE, "application/json");
                Body::from(body)
            }
            None => Body::empty(),
        };
        let mut request = request.body(body).expect("a well formed request");
        if let Some(source) = self.source {
            let peer: SocketAddr = source.parse().expect("a socket address");
            request.extensions_mut().insert(ConnectInfo(peer));
        }
        let response = router().oneshot(request).await.expect("the router answers");
        let header_text = |name: header::HeaderName| {
            response
                .headers()
                .get(name)
                .and_then(|value| value.to_str().ok())
                .map(str::to_owned)
        };
        let status = response.status();
        let cache_control = header_text(header::CACHE_CONTROL);
        let retry_after = header_text(header::RETRY_AFTER);
        let bytes = axum::body::to_bytes(response.into_body(), 1024 * 1024)
            .await
            .expect("the body is read");
        Reply {
            status,
            cache_control,
            retry_after,
            body: String::from_utf8_lossy(&bytes).into_owned(),
        }
    }
}

pub(in super::super) async fn new_ticket(body: Value) -> String {
    let reply = Call::new("POST", "/api/pair/tickets")
        .bearer(OWNER)
        .json(body)
        .send()
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.json()["expires_in"], json!(120));
    reply.text("ticket")
}

pub(in super::super) async fn redeem(ticket: &str, name: &str) -> Reply {
    Call::new("POST", "/api/pair/redeem")
        .json(json!({ "ticket": ticket, "client_name": name }))
        .send()
        .await
}

pub(in super::super) async fn listed_clients() -> Vec<Value> {
    let reply = Call::new("GET", "/api/pair/clients")
        .bearer(OWNER)
        .send()
        .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    reply.json()["clients"]
        .as_array()
        .cloned()
        .unwrap_or_default()
}
