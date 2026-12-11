//! List and walk behaviour against the fake registry: page size, cursor,
//! page cap, deleted entries, empty pages, search and registry errors.

use anyhow::anyhow;

use super::fake_registry::{block_on, entry, is_list, page, param, FakeRegistry};
use crate::cards::search_servers_json;
use crate::registry::{
    latest_versions, latest_versions_checked, MAX_REGISTRY_PAGES, REGISTRY_MAX_PAGE_SIZE,
    UPDATE_CHECK_MAX_PAGES,
};
use crate::wire::{parse_server_list, parse_server_list_envelope};

/// The registry's real answer to `limit=200` (recorded 28 Nov 2026).
const LIMIT_PROBLEM: &str = r#"{"title":"Unprocessable Entity","status":422,"detail":"validation failed","errors":[{"message":"expected number <= 100","location":"query.limit","value":200}]}"#;

/// The registry's real answer for a page with nothing on it.
const EMPTY_PAGE: &str = r#"{"servers":[],"metadata":{"count":0}}"#;

#[test]
fn page_size_is_clamped_to_what_the_registry_accepts() {
    let registry = FakeRegistry::mount("clamp", |_| Ok(EMPTY_PAGE.to_string()));
    let base = Some(registry.base.as_str());

    // The fake refuses `limit` above 100 exactly like the real registry, so
    // each call below fails unless the client clamps.
    block_on(search_servers_json(base, "", 200, None)).expect("a 200 request is clamped");
    block_on(search_servers_json(base, "", 40, None)).expect("a small page passes through");
    block_on(latest_versions_checked(base)).expect("the walk asks for an accepted size");

    let limits: Vec<Option<String>> = registry
        .calls()
        .iter()
        .map(|path| param(path, "limit"))
        .collect();
    assert_eq!(
        limits,
        vec![
            Some("100".to_string()),
            Some("40".to_string()),
            Some(REGISTRY_MAX_PAGE_SIZE.to_string()),
        ]
    );
    assert_eq!(REGISTRY_MAX_PAGE_SIZE, 100);
}

#[test]
fn every_list_request_asks_for_the_latest_version_only() {
    let registry = FakeRegistry::mount("latest", |_| Ok(EMPTY_PAGE.to_string()));
    let base = Some(registry.base.as_str());
    block_on(search_servers_json(base, "", 40, None)).expect("list");
    block_on(latest_versions_checked(base)).expect("walk");
    for path in registry.calls() {
        assert_eq!(param(&path, "version").as_deref(), Some("latest"), "{path}");
    }
}

#[test]
fn walk_follows_the_cursor_to_the_last_page() {
    let registry = FakeRegistry::mount("cursor", |path| {
        Ok(match param(path, "cursor").as_deref() {
            None => page(vec![entry("com.a/one", "1.0.0", "active")], Some("page 2")),
            Some("page%202") => page(vec![entry("com.b/two", "2.0.0", "active")], Some("p3")),
            Some("p3") => page(vec![entry("com.c/three", "3.0.0", "active")], None),
            Some(other) => return Err(anyhow!("unexpected cursor {other}")),
        })
    });
    let found = block_on(latest_versions_checked(Some(registry.base.as_str()))).expect("walk");

    assert_eq!(found.pages, 3);
    assert!(!found.truncated);
    assert_eq!(found.versions.len(), 3);
    assert_eq!(
        found.versions.get("com.a/one").map(String::as_str),
        Some("1.0.0")
    );
    assert_eq!(
        found.versions.get("com.c/three").map(String::as_str),
        Some("3.0.0")
    );
    assert_eq!(registry.calls().len(), 3);
}

#[test]
fn walk_stops_at_the_page_cap_and_reports_it() {
    // A registry whose cursor never ends: every page names a next one.
    let registry = FakeRegistry::mount("cap", |path| {
        let seen: usize = param(path, "cursor")
            .and_then(|cursor| cursor.parse().ok())
            .unwrap_or(0);
        let name = format!("com.loop/server-{seen}");
        let next = (seen + 1).to_string();
        Ok(page(
            vec![entry(&name, "1.0.0", "active")],
            Some(next.as_str()),
        ))
    });
    let found = block_on(latest_versions_checked(Some(registry.base.as_str()))).expect("walk");

    assert!(found.truncated, "the cap must be reported, not silent");
    assert_eq!(found.pages, MAX_REGISTRY_PAGES);
    assert_eq!(registry.calls().len(), MAX_REGISTRY_PAGES);
    assert_eq!(found.versions.len(), MAX_REGISTRY_PAGES);
}

#[test]
fn map_only_update_check_reads_a_bounded_number_of_pages() {
    // The check Core runs when the app starts must not walk a whole registry.
    let registry = FakeRegistry::mount("bounded", |path| {
        let seen: usize = param(path, "cursor")
            .and_then(|cursor| cursor.parse().ok())
            .unwrap_or(0);
        let name = format!("com.loop/server-{seen}");
        let next = (seen + 1).to_string();
        Ok(page(
            vec![entry(&name, "1.0.0", "active")],
            Some(next.as_str()),
        ))
    });
    let versions = block_on(latest_versions(Some(registry.base.as_str())));

    assert_eq!(registry.calls().len(), UPDATE_CHECK_MAX_PAGES);
    assert_eq!(versions.len(), UPDATE_CHECK_MAX_PAGES);
    assert!(UPDATE_CHECK_MAX_PAGES < MAX_REGISTRY_PAGES);
}

#[test]
fn walk_stops_when_the_cursor_repeats() {
    let registry = FakeRegistry::mount("repeat", |_| {
        Ok(page(
            vec![entry("com.a/one", "1.0.0", "active")],
            Some("same"),
        ))
    });
    let found = block_on(latest_versions_checked(Some(registry.base.as_str()))).expect("walk");
    // Page 1 (no cursor), page 2 (cursor `same`), then the cursor repeats.
    assert_eq!(found.pages, 2);
    assert!(!found.truncated);
}

#[test]
fn deleted_entries_are_skipped_and_deprecated_ones_are_marked() {
    let registry = FakeRegistry::mount("deleted", |_| {
        Ok(page(
            vec![
                entry("com.a/live", "1.0.0", "active"),
                entry("com.b/gone", "1.0.0", "deleted"),
                entry("com.c/old", "1.0.0", "deprecated"),
            ],
            None,
        ))
    });
    let base = Some(registry.base.as_str());

    let listed = block_on(search_servers_json(base, "", 40, None)).expect("list");
    let cards = listed["servers"].as_array().expect("servers array");
    let ids: Vec<&str> = cards
        .iter()
        .filter_map(|card| card["id"].as_str())
        .collect();
    assert_eq!(ids, vec!["com.a/live", "com.c/old"]);
    assert_eq!(cards[0]["deprecated"], false);
    assert_eq!(cards[1]["deprecated"], true);

    let found = block_on(latest_versions_checked(base)).expect("walk");
    assert!(!found.versions.contains_key("com.b/gone"));
    assert_eq!(found.versions.len(), 2);
}

#[test]
fn deleted_status_is_read_from_the_flat_shape_too() {
    let flat = br#"[
        { "name": "com.a/live", "status": "active" },
        { "name": "com.b/gone", "status": "deleted" },
        { "name": "com.c/plain" }
    ]"#;
    let servers = parse_server_list(flat).expect("flat list parses");
    let names: Vec<&str> = servers.iter().map(|server| server.name.as_str()).collect();
    assert_eq!(names, vec!["com.a/live", "com.c/plain"]);
}

#[test]
fn status_of_an_unknown_shape_does_not_fail_the_page() {
    let odd = br#"[
        { "name": "com.a/object", "status": { "state": "deleted" } },
        { "name": "com.b/number", "status": 3 },
        { "name": "com.c/null", "status": null }
    ]"#;
    let servers = parse_server_list(odd).expect("an odd status is no status");
    assert_eq!(servers.len(), 3);
}

#[test]
fn null_server_list_is_an_empty_list() {
    let envelope = parse_server_list_envelope(br#"{"servers":null,"metadata":{"count":0}}"#)
        .expect("a null list parses");
    assert!(envelope.servers.is_empty());
}

#[test]
fn empty_page_is_an_empty_list_not_an_error() {
    let envelope = parse_server_list_envelope(EMPTY_PAGE.as_bytes()).expect("empty page parses");
    assert!(envelope.servers.is_empty());
    assert!(envelope.metadata.next_cursor.is_none());

    let registry = FakeRegistry::mount("empty", |_| Ok(EMPTY_PAGE.to_string()));
    let listed = block_on(search_servers_json(
        Some(registry.base.as_str()),
        "nothing-matches",
        40,
        None,
    ))
    .expect("an empty answer is a list");
    assert_eq!(listed["servers"].as_array().map(Vec::len), Some(0));
    assert!(listed["next_cursor"].is_null());
}

#[test]
fn registry_error_reaches_the_caller() {
    let registry = FakeRegistry::mount("down", |path| {
        Err(anyhow!("{path} returned HTTP 503 Service Unavailable"))
    });
    let base = Some(registry.base.as_str());

    let list_error = block_on(search_servers_json(base, "", 40, None))
        .expect_err("a failed fetch is an error, not an empty list");
    assert!(
        format!("{list_error:#}").contains("HTTP 503"),
        "{list_error:#}"
    );

    let walk_error = block_on(latest_versions_checked(base)).expect_err("the walk fails too");
    assert!(
        format!("{walk_error:#}").contains("HTTP 503"),
        "{walk_error:#}"
    );

    // The map-only wrapper cannot return the error; it must not invent data.
    assert!(block_on(latest_versions(base)).is_empty());
}

#[test]
fn walk_that_fails_midway_is_an_error_not_a_partial_result() {
    let registry = FakeRegistry::mount("midway", |path| match param(path, "cursor") {
        None => Ok(page(
            vec![entry("com.a/one", "1.0.0", "active")],
            Some("p2"),
        )),
        Some(_) => Err(anyhow!("{path} returned HTTP 500 Internal Server Error")),
    });
    let error =
        block_on(latest_versions_checked(Some(registry.base.as_str()))).expect_err("page 2 failed");
    assert!(format!("{error:#}").contains("HTTP 500"), "{error:#}");
    assert_eq!(registry.calls().len(), 2);
}

#[test]
fn error_document_is_reported_with_the_registrys_own_words() {
    // A problem document is not a list, even when it arrives with a 200.
    let error = parse_server_list_envelope(LIMIT_PROBLEM.as_bytes())
        .expect_err("an error document is not an empty list");
    let text = error.to_string();
    assert!(text.contains("422"), "{text}");
    assert!(text.contains("expected number <= 100"), "{text}");

    let registry = FakeRegistry::mount("problem", |_| Ok(LIMIT_PROBLEM.to_string()));
    let listed = block_on(search_servers_json(
        Some(registry.base.as_str()),
        "",
        40,
        None,
    ));
    let text = format!("{:#}", listed.expect_err("the list call fails"));
    assert!(text.contains("expected number <= 100"), "{text}");

    assert!(parse_server_list_envelope(br#"{"unrelated":true}"#).is_err());
}

#[test]
fn error_text_from_the_registry_is_bounded() {
    let long = "x".repeat(5000);
    let document = format!(r#"{{"title":"Bad","status":500,"detail":"{long}"}}"#);
    let error = parse_server_list_envelope(document.as_bytes()).expect_err("an error document");
    let text = error.to_string();
    assert!(text.contains("500: Bad: xxx"), "{}", &text[..40]);
    assert!(text.len() < 400, "{} characters", text.len());
}

#[test]
fn search_is_sent_to_the_registry_and_short_queries_stay_local() {
    let registry = FakeRegistry::mount("search", |path| {
        assert!(is_list(path), "{path}");
        Ok(page(
            vec![
                entry("com.notion/mcp", "1.0.0", "active"),
                entry("com.other/notes", "1.0.0", "active"),
            ],
            None,
        ))
    });
    let base = Some(registry.base.as_str());

    let hit = block_on(search_servers_json(base, " Notion ", 40, None)).expect("search");
    assert_eq!(hit["servers"].as_array().map(Vec::len), Some(1));
    assert_eq!(hit["servers"][0]["id"], "com.notion/mcp");

    // Two characters are below the registry's minimum: no `search` is sent and
    // the page is filtered here.
    let short = block_on(search_servers_json(base, "no", 40, None)).expect("short query");
    assert_eq!(short["servers"].as_array().map(Vec::len), Some(2));

    let calls = registry.calls();
    assert_eq!(param(&calls[0], "search").as_deref(), Some("Notion"));
    assert_eq!(param(&calls[1], "search"), None);
}
