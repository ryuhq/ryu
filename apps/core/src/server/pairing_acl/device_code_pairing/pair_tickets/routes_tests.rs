//! Tests of the two pairing ticket routes over HTTP.
//!
//! The router here holds the real handlers behind the real auth middleware
//! (`require_auth_with_token`, which applies the route policy), with the
//! redeem route outside it, the way `create_router` mounts the two tables.
//! Each test is a plain `#[test]` that drives its own runtime, so the test
//! lock is never held across an await.

use super::routes::{
    CODE_EXPIRY_IN_PAST, CODE_INVALID, CODE_OWNER_DEVICE_UNAVAILABLE, CODE_RATE_LIMITED,
    CODE_SCOPES_NOT_ALLOWED, CODE_TOO_MANY_PENDING,
};
use super::tests::http::{listed_clients, new_ticket, redeem, run, Call, CHAT_PROBE, OWNER};
use super::tests::support::{assert_holds_no_secret, capture_logs, PairedDevices};
use super::*;
use axum::http::StatusCode;
use serde_json::{json, Value};

#[test]
fn a_ticket_redeemed_twice_makes_exactly_one_device() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    run(async {
        let ticket = new_ticket(json!({ "access": "chat" })).await;
        let name = format!("Route test phone {}", uuid::Uuid::new_v4().simple());

        let first = redeem(&ticket, &name).await;
        assert_eq!(first.status, StatusCode::OK);
        devices.track(&first.text("client_id"));
        assert!(first.text("token").starts_with("ryup_"));
        assert_eq!(first.cache_control.as_deref(), Some("no-store"));
        assert_eq!(first.json()["expires_at"], Value::Null);
        assert_eq!(
            first.json()["granted_scopes"]
                .as_array()
                .map(|scopes| scopes.len()),
            Some(12)
        );

        let second = redeem(&ticket, &name).await;
        assert_eq!(second.status, StatusCode::BAD_REQUEST);
        assert_eq!(second.code(), CODE_INVALID);
        assert!(second.json().get("token").is_none());

        let mine: Vec<Value> = listed_clients()
            .await
            .into_iter()
            .filter(|client| client["name"] == json!(name))
            .collect();
        assert_eq!(mine.len(), 1, "exactly one device for one ticket");
        assert_eq!(mine[0]["id"], json!(first.text("client_id")));
        // The list serves no token material.
        let listed = mine[0].to_string();
        assert_holds_no_secret(&listed, &first.text("token"), "the device token");
        assert!(!listed.contains("token_sha256"));
    });
}

#[test]
fn only_the_owner_can_make_a_ticket() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    run(async {
        let anonymous = Call::new("POST", "/api/pair/tickets")
            .json(json!({}))
            .send()
            .await;
        assert_eq!(anonymous.status, StatusCode::UNAUTHORIZED);

        let wrong = Call::new("POST", "/api/pair/tickets")
            .bearer("not-the-owner-token")
            .json(json!({}))
            .send()
            .await;
        assert_eq!(wrong.status, StatusCode::UNAUTHORIZED);
        assert_eq!(with_tickets(|tickets| tickets.len()), 0);

        // A device paired through a ticket cannot pair further devices.
        let ticket = new_ticket(json!({})).await;
        let device = redeem(&ticket, "Phone").await;
        assert_eq!(device.status, StatusCode::OK);
        devices.track(&device.text("client_id"));
        let token = device.text("token");
        let by_device = Call::new("POST", "/api/pair/tickets")
            .bearer(&token)
            .json(json!({}))
            .send()
            .await;
        assert_eq!(by_device.status, StatusCode::FORBIDDEN);
        assert_eq!(with_tickets(|tickets| tickets.len()), 0);
        let list_by_device = Call::new("GET", "/api/pair/clients")
            .bearer(&token)
            .send()
            .await;
        assert_eq!(list_by_device.status, StatusCode::FORBIDDEN);
    });
}

#[test]
fn a_device_token_works_until_the_owner_revokes_it() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    run(async {
        let ticket = new_ticket(json!({})).await;
        let device = redeem(&ticket, "Phone").await;
        assert_eq!(device.status, StatusCode::OK);
        let client_id = device.text("client_id");
        devices.track(&client_id);
        let token = device.text("token");

        // The ticket is not a credential, the token is.
        let with_ticket = Call::new("GET", CHAT_PROBE).bearer(&ticket).send().await;
        assert_eq!(with_ticket.status, StatusCode::UNAUTHORIZED);
        let with_token = Call::new("GET", CHAT_PROBE).bearer(&token).send().await;
        assert_eq!(with_token.status, StatusCode::OK, "{}", with_token.body);

        let revoke_path = format!("/api/pair/clients/{client_id}");
        let revoked = Call::new("DELETE", &revoke_path).bearer(OWNER).send().await;
        assert_eq!(revoked.status, StatusCode::OK, "{}", revoked.body);

        let after = Call::new("GET", CHAT_PROBE).bearer(&token).send().await;
        assert_eq!(after.status, StatusCode::UNAUTHORIZED);
    });
}

#[test]
fn wrong_expired_used_and_unreadable_tickets_get_one_answer() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    run(async {
        let wrong_ticket = format!("{TICKET_PREFIX}{}", "0".repeat(64));
        let wrong = redeem(&wrong_ticket, "Phone").await;

        let used_ticket = new_ticket(json!({})).await;
        let paired = redeem(&used_ticket, "Phone").await;
        devices.track(&paired.text("client_id"));
        let used = redeem(&used_ticket, "Phone").await;

        // A ticket made 120 seconds ago, put in the table directly.
        let now = crate::pairing::now_secs();
        let expired_ticket = super::tests::chat_ticket(now - PAIR_TICKET_TTL_SECS);
        let expired = redeem(&expired_ticket, "Phone").await;

        let not_json = Call::new("POST", "/api/pair/redeem")
            .raw(&format!("\"{used_ticket}\""))
            .send()
            .await;
        let no_ticket = Call::new("POST", "/api/pair/redeem")
            .json(json!({ "client_name": "Phone" }))
            .send()
            .await;
        let empty = Call::new("POST", "/api/pair/redeem").send().await;

        assert_eq!(wrong.status, StatusCode::BAD_REQUEST);
        assert_eq!(wrong.code(), CODE_INVALID);
        assert_eq!(wrong.cache_control.as_deref(), Some("no-store"));
        for other in [&used, &expired, &not_json, &no_ticket, &empty] {
            assert_eq!(other.status, wrong.status);
            assert_eq!(
                other.body, wrong.body,
                "the answers are byte for byte the same"
            );
        }
        // The refusal repeats nothing the caller sent.
        assert_holds_no_secret(&not_json.body, &used_ticket, "the ticket");
        assert_holds_no_secret(&used.body, &used_ticket, "the ticket");
        assert_holds_no_secret(&wrong.body, &wrong_ticket, "the ticket");
    });
}

#[test]
fn redeem_attempts_are_limited_per_source_address() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    run(async {
        let wrong_ticket = format!("{TICKET_PREFIX}{}", "1".repeat(64));
        let attempt = |source: &'static str, ticket: String| async move {
            Call::new("POST", "/api/pair/redeem")
                .source(source)
                .json(json!({ "ticket": ticket }))
                .send()
                .await
        };
        for _ in 0..rate_limit::REDEEM_ATTEMPTS_PER_WINDOW {
            let reply = attempt("203.0.113.7:40000", wrong_ticket.clone()).await;
            assert_eq!(reply.code(), CODE_INVALID);
        }

        // Over the limit even a correct ticket is refused, and it is not spent.
        let ticket = new_ticket(json!({})).await;
        let limited = attempt("203.0.113.7:40001", ticket.clone()).await;
        assert_eq!(limited.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(limited.code(), CODE_RATE_LIMITED);
        assert_eq!(limited.retry_after.as_deref(), Some("60"));
        assert!(limited.json().get("token").is_none());
        assert_holds_no_secret(&limited.body, &ticket, "the ticket");

        // Another address is not affected and can still use that ticket.
        let other = attempt("203.0.113.8:40000", ticket.clone()).await;
        assert_eq!(other.status, StatusCode::OK, "{}", other.body);
        devices.track(&other.text("client_id"));
    });
}

#[test]
fn a_ticket_request_is_checked_before_a_ticket_is_made() {
    let _lock = lock_tickets_for_test();
    run(async {
        let post = |body: Value| async move {
            Call::new("POST", "/api/pair/tickets")
                .bearer(OWNER)
                .json(body)
                .send()
                .await
        };
        let owner_device = post(json!({ "access": "owner_device" })).await;
        assert_eq!(owner_device.status, StatusCode::BAD_REQUEST);
        assert_eq!(owner_device.code(), CODE_OWNER_DEVICE_UNAVAILABLE);
        assert!(owner_device.text("error").contains("Full access"));
        assert!(owner_device.json().get("ticket").is_none());

        let wider = post(json!({ "scopes": ["chat:read", "vault:write"] })).await;
        assert_eq!(wider.status, StatusCode::BAD_REQUEST);
        assert_eq!(wider.code(), CODE_SCOPES_NOT_ALLOWED);

        let past = post(json!({ "expires_at": 1 })).await;
        assert_eq!(past.status, StatusCode::BAD_REQUEST);
        assert_eq!(past.code(), CODE_EXPIRY_IN_PAST);

        assert_eq!(with_tickets(|tickets| tickets.len()), 0);

        for _ in 0..MAX_PENDING_TICKETS {
            new_ticket(json!({})).await;
        }
        let full = post(json!({})).await;
        assert_eq!(full.status, StatusCode::TOO_MANY_REQUESTS);
        assert_eq!(full.code(), CODE_TOO_MANY_PENDING);
        assert_eq!(full.cache_control.as_deref(), Some("no-store"));
    });
}

#[test]
fn a_refusal_is_written_in_the_language_the_request_asks_for() {
    let _lock = lock_tickets_for_test();
    run(async {
        let wrong_ticket = format!("{TICKET_PREFIX}{}", "2".repeat(64));
        let call = |language: Option<&'static str>, ticket: String| async move {
            let mut call = Call::new("POST", "/api/pair/redeem").json(json!({ "ticket": ticket }));
            if let Some(language) = language {
                call = call.language(language);
            }
            call.send().await
        };
        let english = call(None, wrong_ticket.clone()).await;
        let source =
            crate::i18n::Message::new(crate::i18n::messages::PAIRING_TICKET_INVALID_MESSAGE);
        assert_eq!(english.text("error"), source.render("en"));
        assert!(english
            .text("error")
            .starts_with("This pairing code is not valid."));

        let german = call(Some("de-DE,de;q=0.9"), wrong_ticket.clone()).await;
        assert_eq!(german.text("error"), source.render("de"));
        // The code is the same in every language.
        assert_eq!(german.code(), english.code());
        assert_eq!(german.status, english.status);
    });
}

#[test]
fn the_log_of_both_routes_never_holds_a_ticket_or_a_token() {
    let _lock = lock_tickets_for_test();
    let mut devices = PairedDevices::default();
    let ((ticket, token, client_id), log) = capture_logs(|| {
        run(async {
            let ticket = new_ticket(json!({ "client_hint": "Phone" })).await;
            let wrong_ticket = format!("{TICKET_PREFIX}{}", "3".repeat(64));
            assert_eq!(redeem(&wrong_ticket, "Phone").await.code(), CODE_INVALID);
            let device = redeem(&ticket, "Phone").await;
            assert_eq!(device.status, StatusCode::OK, "{}", device.body);
            assert_eq!(redeem(&ticket, "Phone").await.code(), CODE_INVALID);
            (ticket, device.text("token"), device.text("client_id"))
        })
    });
    devices.track(&client_id);
    assert!(
        log.contains("ticket redeemed"),
        "the capture saw the line written for a redeem, so an empty log is not the reason this passes"
    );
    assert_holds_no_secret(&log, &ticket, "the ticket");
    assert_holds_no_secret(&log, &token, "the device token");
}

#[test]
fn the_route_tables_mount_redeem_as_public_and_tickets_as_protected() {
    let table = |file: &str| {
        crate::server::tests::source_text::SERVER_SOURCES
            .iter()
            .find(|(path, _)| *path == file)
            .map(|(_, text)| *text)
            .unwrap_or_default()
    };
    let public = table("http_router/public_table.rs");
    let protected = table("http_router/protected_3.rs");
    assert!(public.contains(r#".route("/api/pair/redeem", post(pair_ticket_redeem))"#));
    assert!(protected.contains(r#".route("/api/pair/tickets", post(pair_ticket_create))"#));
    assert!(!public.contains("/api/pair/tickets\""));
    assert!(!public.contains("pair_ticket_create"));
    assert!(!protected.contains("/api/pair/redeem\""));

    // The policy the auth layer applies to the protected half.
    assert_eq!(
        crate::server::route_policy(&axum::http::Method::POST, "/api/pair/tickets"),
        crate::authorization::RoutePolicy::OwnerOnly
    );
}
