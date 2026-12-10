//! Routes only the person calls: device pairing, the answer to a chat
//! question, and the desktop traffic route. All of them are in the OpenAPI
//! document, so only the denylist keeps them from being CoreApi tools.

use super::*;
// Module-private items, reached through the module that owns them.
use crate::self_api::denylist::{DENIED_EXACT, DENIED_PREFIXES};
use crate::self_api::routes::slug;

/// The two pairing ticket routes of the OpenAPI document.
const TICKET_ROUTES: &[&str] = &["/api/pair/tickets", "/api/pair/redeem"];

/// The tool ids those routes had while the catalog offered them (PT-1).
const TICKET_TOOLS: &[&str] = &[
    "ryu_api.post_api_pair_tickets",
    "ryu_api.post_api_pair_redeem",
];

/// The desktop traffic routes of the OpenAPI document that answer a request.
/// `/route/ws` is a WebSocket and is also caught by the streaming rule.
const EGRESS_ROUTES: &[(&str, &str)] = &[
    ("get", "/api/local-egress/desktop"),
    ("put", "/api/local-egress/desktop"),
    ("get", "/api/local-egress/route"),
    ("delete", "/api/local-egress/route"),
    ("get", "/api/local-egress/route/providers"),
    ("put", "/api/local-egress/route/providers"),
];

/// The tool ids those routes had while the catalog offered them.
const EGRESS_TOOLS: &[&str] = &[
    "ryu_api.get_api_local_egress_desktop",
    "ryu_api.put_api_local_egress_desktop",
    "ryu_api.get_api_local_egress_route",
    "ryu_api.delete_api_local_egress_route",
    "ryu_api.get_api_local_egress_route_providers",
    "ryu_api.put_api_local_egress_route_providers",
];

/// The tool id the chat question answer had while the catalog offered it.
const QUESTION_TOOL: &str = "ryu_api.post_api_chat_question";

fn both_cases(method: &str) -> [String; 2] {
    [method.to_owned(), method.to_uppercase()]
}

fn spec() -> Value {
    serde_json::to_value(crate::server::openapi::api_doc()).unwrap()
}

/// A route as the catalog would hold it, for a call handed to the sender
/// without going through the catalog.
fn hand_built(method: &str, path: &str, has_body: bool) -> CoreApiRoute {
    CoreApiRoute {
        id: format!("ryu_api.{method}_{}", slug(path)),
        method: method.to_uppercase(),
        path_template: path.to_owned(),
        summary: String::new(),
        path_params: Vec::new(),
        query_params: Vec::new(),
        has_body,
        input_schema: json!({ "type": "object" }),
    }
}

async fn refusal_of(route: &CoreApiRoute, args: Value) -> String {
    send_request(
        &reqwest::Client::new(),
        "http://127.0.0.1:9",
        None,
        route,
        &args,
    )
    .await
    .unwrap_err()
    .to_string()
}

/// Pairing ends in a lasting device token, so every route below `/api/pair/`
/// is denied at every verb: the ticket routes, the older code routes and the
/// owner's approve, deny, list and revoke.
#[test]
fn pairing_routes_are_denied_for_every_verb() {
    assert!(DENIED_PREFIXES.contains(&"/api/pair/"));
    for path in TICKET_ROUTES.iter().copied().chain([
        "/api/pair/code",
        "/api/pair/token",
        "/api/pair/requests",
        "/api/pair/approve",
        "/api/pair/deny",
        "/api/pair/clients",
        "/api/pair/clients/{id}",
        "/api/pair/clients/device-1",
    ]) {
        for m in METHODS {
            for method in both_cases(m) {
                assert!(is_denied(path, &method), "{path} {method}");
            }
        }
    }
    // The rule ends at the segment, so a route that only begins with the same
    // letters is untouched. The managed bot's pairing has its own rule: a
    // credential write, with its reads allowed.
    assert!(!is_denied("/api/pairing-guide", "get"));
    assert!(is_denied("/api/channels/managed-bot/pair", "post"));
}

/// Both ticket routes stay in the OpenAPI document (the device and the
/// desktop call them), and neither is a tool an agent can find, describe or
/// reach through a route of the catalog.
#[test]
fn pairing_tools_are_absent_from_the_catalog() {
    let spec = spec();
    for path in TICKET_ROUTES {
        assert!(
            spec["paths"][path]["post"].is_object(),
            "{path} is not in the spec"
        );
    }
    for id in TICKET_TOOLS {
        assert!(route_for(id).is_none(), "{id} is in the catalog");
        assert!(describe(id).is_none(), "{id} can be described");
    }
    for r in routes() {
        assert!(
            !r.path_template.starts_with("/api/pair"),
            "a pairing route is in the catalog: {} {}",
            r.method,
            r.path_template
        );
    }
    assert!(
        !descriptors().iter().any(|d| d.id.contains("api_pair")),
        "a pairing tool is offered to tool search"
    );
}

/// Running a ticket tool by its id finds no such tool, so no request leaves
/// the process.
#[tokio::test]
async fn dispatch_does_not_know_the_pairing_tools() {
    for id in TICKET_TOOLS {
        let error = dispatch(
            &reqwest::Client::new(),
            id,
            json!({ "body": { "access": "chat" } }),
            None,
        )
        .await
        .unwrap_err();
        assert!(
            error.to_string().contains("unknown core-api tool"),
            "{id}: {error}"
        );
    }
}

/// A pairing route handed to the sender directly is refused by the denylist
/// check on the resolved path, before any request is made. This holds even if
/// a later change put such a route back into the catalog.
#[tokio::test]
async fn send_request_refuses_a_pairing_call() {
    for path in TICKET_ROUTES {
        let route = hand_built("post", path, true);
        let error = refusal_of(&route, json!({ "body": { "ticket": "t" } })).await;
        assert!(
            error.contains("resolved to a denied path"),
            "{path}: {error}"
        );
    }
    // A path parameter cannot be used to land below the prefix either.
    let mut revoke = hand_built("delete", "/api/pair/clients/{id}", false);
    revoke.path_params = vec!["id".to_owned()];
    let error = refusal_of(&revoke, json!({ "id": "device-1" })).await;
    assert!(error.contains("resolved to a denied path"), "{error}");
}

/// An agent does not answer the question it put to the person (CC-1). The
/// permission prompt beside it was denied already.
#[test]
fn the_chat_question_answer_is_not_a_tool() {
    assert!(DENIED_EXACT.contains(&"/api/chat/question"));
    for m in METHODS {
        for method in both_cases(m) {
            assert!(is_denied("/api/chat/question", &method), "{method}");
        }
    }
    assert!(
        spec()["paths"]["/api/chat/question"]["post"].is_object(),
        "/api/chat/question is not in the spec"
    );
    assert!(route_for(QUESTION_TOOL).is_none());
    assert!(describe(QUESTION_TOOL).is_none());
    assert!(!routes()
        .iter()
        .any(|r| r.path_template == "/api/chat/question"));
}

#[tokio::test]
async fn send_request_refuses_a_chat_question_answer() {
    let route = hand_built("post", "/api/chat/question", true);
    let error = refusal_of(&route, json!({ "body": { "answer": "yes" } })).await;
    assert!(error.contains("resolved to a denied path"), "{error}");
}

/// Where the node's traffic leaves is the person's setting, like the Gateway's
/// `egress` section: neither the reads nor the writes are tools.
#[test]
fn desktop_traffic_routes_are_denied_and_absent_from_the_catalog() {
    assert!(DENIED_PREFIXES.contains(&"/api/local-egress/"));
    let spec = spec();
    for &(method, path) in EGRESS_ROUTES {
        assert!(
            spec["paths"][path][method].is_object(),
            "{method} {path} is not in the spec"
        );
        for m in METHODS {
            for verb in both_cases(m) {
                assert!(is_denied(path, &verb), "{path} {verb}");
            }
        }
    }
    assert!(is_denied("/api/local-egress/route/ws", "get"));
    for id in EGRESS_TOOLS {
        assert!(route_for(id).is_none(), "{id} is in the catalog");
        assert!(describe(id).is_none(), "{id} can be described");
    }
    assert!(
        !routes()
            .iter()
            .any(|r| r.path_template.starts_with("/api/local-egress")),
        "a desktop traffic route is in the catalog"
    );
}

#[tokio::test]
async fn send_request_refuses_a_desktop_traffic_call() {
    for &(method, path) in EGRESS_ROUTES {
        let route = hand_built(method, path, method == "put");
        let error = refusal_of(&route, json!({ "body": { "enabled": true } })).await;
        assert!(
            error.contains("resolved to a denied path"),
            "{method} {path}: {error}"
        );
    }
}
