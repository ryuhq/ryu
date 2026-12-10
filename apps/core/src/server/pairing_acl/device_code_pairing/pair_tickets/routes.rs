//! HTTP handlers of the pairing ticket routes.
//!
//! Each success reply carries a secret exactly once (the ticket, then the
//! device token), so every reply of these routes is sent with
//! `Cache-Control: no-store`.
//!
//! A refusal is `{ "error": <sentence>, "code": <stable code> }`. The sentence
//! is in the language the request asks for with `Accept-Language`, English
//! otherwise. A refusal never repeats what the caller sent, and nothing here
//! writes a ticket or a token to the log.

use super::rate_limit::{REDEEM_LIMITER, REDEEM_WINDOW_SECS};
use super::{
    create_ticket, grant_for, redeem_ticket, CreateTicketError, PairTicketRequest, RedeemError,
    PAIR_TICKET_TTL_SECS,
};
use crate::i18n::{messages, Message, Template};
use axum::extract::ConnectInfo;
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Json;
use serde_json::json;
use std::net::SocketAddr;

/// Stable code of the one answer for a wrong, an expired and a used ticket.
pub(super) const CODE_INVALID: &str = "pair_ticket_invalid";
pub(super) const CODE_RATE_LIMITED: &str = "pair_ticket_rate_limited";
pub(super) const CODE_TOO_MANY_PENDING: &str = "pair_ticket_too_many_pending";
pub(super) const CODE_OWNER_DEVICE_UNAVAILABLE: &str = "pair_ticket_owner_device_unavailable";
pub(super) const CODE_SCOPES_NOT_ALLOWED: &str = "pair_ticket_scopes_not_allowed";
pub(super) const CODE_EXPIRY_IN_PAST: &str = "pair_ticket_expiry_in_past";
pub(super) const CODE_NOT_SAVED: &str = "pair_ticket_not_saved";

/// The language a refusal is written in.
fn request_locale(headers: &HeaderMap) -> &'static str {
    headers
        .get(header::ACCEPT_LANGUAGE)
        .and_then(|value| value.to_str().ok())
        .and_then(crate::i18n::locale::from_accept_language)
        .unwrap_or("en")
}

fn reply(status: StatusCode, body: serde_json::Value) -> Response {
    (
        status,
        [(header::CACHE_CONTROL, HeaderValue::from_static("no-store"))],
        Json(body),
    )
        .into_response()
}

fn refusal(status: StatusCode, code: &'static str, template: Template, locale: &str) -> Response {
    reply(
        status,
        json!({ "error": Message::new(template).render(locale), "code": code }),
    )
}

fn create_refusal(error: CreateTicketError, locale: &str) -> Response {
    match error {
        CreateTicketError::OwnerDeviceUnavailable => refusal(
            StatusCode::BAD_REQUEST,
            CODE_OWNER_DEVICE_UNAVAILABLE,
            messages::PAIRING_TICKET_OWNER_DEVICE_UNAVAILABLE_MESSAGE,
            locale,
        ),
        CreateTicketError::ScopesNotAllowed => refusal(
            StatusCode::BAD_REQUEST,
            CODE_SCOPES_NOT_ALLOWED,
            messages::PAIRING_TICKET_SCOPES_NOT_ALLOWED_MESSAGE,
            locale,
        ),
        CreateTicketError::ExpiryInPast => refusal(
            StatusCode::BAD_REQUEST,
            CODE_EXPIRY_IN_PAST,
            messages::PAIRING_TICKET_EXPIRY_IN_PAST_MESSAGE,
            locale,
        ),
        CreateTicketError::TooManyPending => refusal(
            StatusCode::TOO_MANY_REQUESTS,
            CODE_TOO_MANY_PENDING,
            messages::PAIRING_TICKET_TOO_MANY_PENDING_MESSAGE,
            locale,
        ),
    }
}

/// `POST /api/pair/tickets` - make a ticket for one new device. PROTECTED and
/// owner only (the route policy of `/api/pair*`).
///
/// Body, every field optional - `access` (`"chat"`, the default;
/// `"owner_device"` is refused for now), `scopes` (may narrow the chat access,
/// never widen it), `constraints`, `expires_at` (Unix seconds at which the
/// device token stops working) and `client_hint` (a name for the device when
/// it sends none).
#[utoipa::path(
    post,
    path = "/api/pair/tickets",
    tag = "Nodes",
    summary = "Create a single-use pairing ticket for a new device",
    request_body = serde_json::Value,
    responses(
        (status = 200, description = "The ticket, returned once, and its lifetime in seconds", body = serde_json::Value),
        (status = 400, description = "The requested access cannot be granted", body = serde_json::Value),
        (status = 429, description = "Too many tickets are waiting to be used", body = serde_json::Value)
    )
)]
pub(in crate::server) async fn pair_ticket_create(
    headers: HeaderMap,
    Json(body): Json<PairTicketRequest>,
) -> Response {
    let locale = request_locale(&headers);
    let now = crate::pairing::now_secs();
    match grant_for(body, now).and_then(|grant| create_ticket(grant, now)) {
        Ok(ticket) => reply(
            StatusCode::OK,
            json!({ "ticket": ticket, "expires_in": PAIR_TICKET_TTL_SECS }),
        ),
        Err(error) => create_refusal(error, locale),
    }
}

/// Body of `POST /api/pair/redeem`. Deliberately not `Debug`, so the ticket
/// cannot end up in a log line or a panic message by accident.
#[derive(serde::Deserialize)]
struct PairRedeemBody {
    ticket: String,
    /// Self-declared, display-only name of the device.
    #[serde(default)]
    client_name: Option<String>,
}

fn invalid_ticket(locale: &str) -> Response {
    refusal(
        StatusCode::BAD_REQUEST,
        CODE_INVALID,
        messages::PAIRING_TICKET_INVALID_MESSAGE,
        locale,
    )
}

/// `POST /api/pair/redeem` - trade a ticket for a device token. PUBLIC: the
/// device has no credential yet.
///
/// The body is read as raw bytes instead of through the JSON extractor, so a
/// body that cannot be read gets the same answer as a wrong ticket and no
/// parser message can repeat part of it. The attempt limit is counted before
/// the body is looked at.
#[utoipa::path(
    post,
    path = "/api/pair/redeem",
    tag = "Nodes",
    summary = "Redeem a pairing ticket for a device token",
    request_body = serde_json::Value,
    responses(
        (status = 200, description = "The device token, returned once", body = serde_json::Value),
        (status = 400, description = "The ticket is wrong, expired or already used", body = serde_json::Value),
        (status = 429, description = "Too many attempts from this address", body = serde_json::Value),
        (status = 503, description = "The device could not be saved; the ticket can be tried again", body = serde_json::Value)
    )
)]
pub(in crate::server) async fn pair_ticket_redeem(
    connection: Option<ConnectInfo<SocketAddr>>,
    headers: HeaderMap,
    body: axum::body::Bytes,
) -> Response {
    let locale = request_locale(&headers);
    let now = crate::pairing::now_secs();
    let source = connection.map(|ConnectInfo(peer)| peer.ip());
    if !REDEEM_LIMITER.allow(source, now) {
        tracing::debug!("pairing: a redeem was refused, too many attempts from one source");
        let mut response = refusal(
            StatusCode::TOO_MANY_REQUESTS,
            CODE_RATE_LIMITED,
            messages::PAIRING_TICKET_RATE_LIMITED_MESSAGE,
            locale,
        );
        response
            .headers_mut()
            .insert(header::RETRY_AFTER, HeaderValue::from(REDEEM_WINDOW_SECS));
        return response;
    }
    let Ok(body) = serde_json::from_slice::<PairRedeemBody>(&body) else {
        return invalid_ticket(locale);
    };
    match redeem_ticket(&body.ticket, body.client_name.as_deref(), now) {
        Ok(device) => reply(
            StatusCode::OK,
            json!({
                "token": device.token,
                "client_id": device.client_id,
                "granted_scopes": device
                    .scopes
                    .iter()
                    .map(|scope| scope.as_str())
                    .collect::<Vec<_>>(),
                "expires_at": device.expires_at,
            }),
        ),
        Err(RedeemError::Invalid) => invalid_ticket(locale),
        Err(RedeemError::NotSaved) => refusal(
            StatusCode::SERVICE_UNAVAILABLE,
            CODE_NOT_SAVED,
            messages::PAIRING_TICKET_NOT_SAVED_MESSAGE,
            locale,
        ),
    }
}
