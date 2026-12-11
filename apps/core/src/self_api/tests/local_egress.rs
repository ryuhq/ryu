//! The desktop traffic routing routes (`/api/local-egress/`) are not CoreApi tools.

use super::*;
// Module-private items, reached through the module that owns them.
use crate::self_api::denylist::DENIED_PREFIXES;

/// The prefix every desktop traffic routing route sits under.
const LOCAL_EGRESS_PREFIX: &str = "/api/local-egress/";

/// Every operation the OpenAPI document has under the prefix.
const LOCAL_EGRESS_OPERATIONS: &[(&str, &str)] = &[
    ("get", "/api/local-egress/desktop"),
    ("put", "/api/local-egress/desktop"),
    ("get", "/api/local-egress/route"),
    ("delete", "/api/local-egress/route"),
    ("get", "/api/local-egress/route/providers"),
    ("put", "/api/local-egress/route/providers"),
    ("get", "/api/local-egress/route/ws"),
];

/// The tool ids those operations map to. The catalog offered the first six
/// until the prefix was denied; the WebSocket route was already kept out by
/// the streaming rule.
const LOCAL_EGRESS_TOOLS: &[&str] = &[
    "ryu_api.get_api_local_egress_desktop",
    "ryu_api.put_api_local_egress_desktop",
    "ryu_api.get_api_local_egress_route",
    "ryu_api.delete_api_local_egress_route",
    "ryu_api.get_api_local_egress_route_providers",
    "ryu_api.put_api_local_egress_route_providers",
    "ryu_api.get_api_local_egress_route_ws",
];

/// These routes choose which computer carries a node's traffic, so the whole
/// prefix is denied, for every verb, reads included.
#[test]
fn local_egress_routes_are_denied_for_every_verb() {
    assert!(DENIED_PREFIXES.contains(&LOCAL_EGRESS_PREFIX));
    for path in [
        "/api/local-egress/desktop",
        "/api/local-egress/route",
        "/api/local-egress/route/providers",
        "/api/local-egress/route/ws",
        // A route added below the prefix later is denied without a new entry.
        "/api/local-egress/route/{id}",
    ] {
        for m in METHODS {
            assert!(is_denied(path, m), "{path} {m}");
            // A route stores its method in uppercase, and the sender checks
            // that form.
            assert!(is_denied(path, &m.to_uppercase()), "{path} {m}");
        }
    }
    // The rule ends at the segment, so other routes keep their own rules.
    assert!(!is_denied("/api/local-egress-report", "get"));
    assert!(!is_denied("/api/quests", "get"));
    assert!(!is_denied("/api/quests", "post"));
}

/// Every operation is in the OpenAPI document, so only the denylist keeps
/// these tools out of the list an agent searches, describes and calls.
#[test]
fn local_egress_tools_are_absent_from_the_catalog() {
    let spec = serde_json::to_value(crate::server::openapi::api_doc()).unwrap();
    for &(method, path) in LOCAL_EGRESS_OPERATIONS {
        assert!(
            spec["paths"][path][method].is_object(),
            "{method} {path} is not in the spec"
        );
    }
    // The tool list, built from the spec the way production builds it: no
    // tool of any verb has a path under the prefix.
    let built: Vec<String> = build_routes(&spec)
        .iter()
        .filter(|r| r.path_template.starts_with(LOCAL_EGRESS_PREFIX))
        .map(|r| format!("{} {}", r.method, r.path_template))
        .collect();
    assert!(built.is_empty(), "built from the spec: {built:?}");
    // The same for the cached list that search, describe and execute read.
    assert!(!routes().is_empty(), "the catalog is empty");
    let offered: Vec<String> = routes()
        .iter()
        .filter(|r| r.path_template.starts_with(LOCAL_EGRESS_PREFIX))
        .map(|r| format!("{} {}", r.method, r.path_template))
        .collect();
    assert!(offered.is_empty(), "in the catalog: {offered:?}");
    // A descriptor is named "<METHOD> <path>".
    let listed: Vec<String> = descriptors()
        .into_iter()
        .filter(|d| d.name.contains(LOCAL_EGRESS_PREFIX))
        .map(|d| d.id)
        .collect();
    assert!(listed.is_empty(), "in the search list: {listed:?}");
    for &id in LOCAL_EGRESS_TOOLS {
        assert!(route_for(id).is_none(), "{id} is in the catalog");
        assert!(describe(id).is_none(), "{id} can be described");
    }
}

/// A desktop traffic routing route handed to the sender directly is refused
/// before any request is made.
#[tokio::test]
async fn send_request_refuses_a_local_egress_call() {
    for &(method, path) in LOCAL_EGRESS_OPERATIONS {
        let call = route(&method.to_uppercase(), path);
        let error = send_request(
            &reqwest::Client::new(),
            "http://127.0.0.1:9",
            None,
            &call,
            &json!({}),
        )
        .await
        .unwrap_err();
        assert!(
            error.to_string().contains("resolved to a denied path"),
            "{method} {path}: {error}"
        );
    }
}
