//! One-server lookups against the fake registry: the by-name route, its list
//! fallback, and the refusals (unknown, deleted, wrong server).

use anyhow::anyhow;

use super::fake_registry::{block_on, entry, is_list, page, param, FakeRegistry};
use crate::cards::server_detail_json;
use crate::install::{plan_install, McpEntryPlan};
use crate::registry::{latest_versions_of, MAX_REGISTRY_PAGES};

/// The by-name path the client must ask for `com.notion/mcp`.
const NOTION_BY_NAME: &str = "/v0.1/servers/com.notion%2Fmcp/versions/latest";

#[test]
fn detail_reads_one_server_through_the_by_name_route() {
    let registry = FakeRegistry::mount("byname", |path| {
        if path == NOTION_BY_NAME {
            Ok(entry("com.notion/mcp", "1.2.0", "active").to_string())
        } else {
            Err(anyhow!("unexpected request {path}"))
        }
    });
    let detail = block_on(server_detail_json(
        Some(registry.base.as_str()),
        "com.notion/mcp",
    ))
    .expect("detail");

    assert_eq!(detail["card"]["id"], "com.notion/mcp");
    assert_eq!(detail["card"]["version"], "1.2.0");
    assert_eq!(detail["remotes"][0]["url"], "https://mcp.vendor.test/mcp");
    // One request, no walk over the list.
    assert_eq!(registry.calls(), vec![NOTION_BY_NAME.to_string()]);
}

#[test]
fn install_plan_comes_from_the_by_name_route() {
    let registry = FakeRegistry::mount("plan", |path| {
        if path == NOTION_BY_NAME {
            Ok(entry("com.notion/mcp", "1.2.0", "active").to_string())
        } else {
            Err(anyhow!("unexpected request {path}"))
        }
    });
    let plan = block_on(plan_install(Some(registry.base.as_str()), "com.notion/mcp"))
        .expect("a remote server plans without a package check");
    assert_eq!(plan.catalog_id, "com.notion/mcp");
    assert_eq!(plan.version.as_deref(), Some("1.2.0"));
    assert_eq!(
        plan.entry,
        McpEntryPlan::Remote {
            url: "https://mcp.vendor.test/mcp".to_string(),
        }
    );
}

#[test]
fn lookup_falls_back_to_the_filtered_list() {
    // A mirror without the by-name route: only the list answers.
    let registry = FakeRegistry::mount("fallback", |path| {
        if is_list(path) {
            Ok(page(
                vec![
                    entry("com.notion/mcp-extra", "9.0.0", "active"),
                    entry("com.notion/mcp", "1.2.0", "active"),
                ],
                None,
            ))
        } else {
            Err(anyhow!("{path} returned HTTP 404 Not Found"))
        }
    });
    let detail = block_on(server_detail_json(
        Some(registry.base.as_str()),
        "com.notion/mcp",
    ))
    .expect("the list fallback finds it");

    // The exact name wins, not the lookalike listed before it.
    assert_eq!(detail["card"]["id"], "com.notion/mcp");
    assert_eq!(detail["card"]["version"], "1.2.0");
    let calls = registry.calls();
    assert_eq!(calls.len(), 2);
    assert_eq!(calls[0], NOTION_BY_NAME);
    assert_eq!(
        param(&calls[1], "search").as_deref(),
        Some("com.notion%2Fmcp")
    );
    assert_eq!(param(&calls[1], "limit").as_deref(), Some("100"));
}

#[test]
fn unknown_server_is_not_found() {
    let registry = FakeRegistry::mount("unknown", |path| {
        if is_list(path) {
            Ok(r#"{"servers":[],"metadata":{"count":0}}"#.to_string())
        } else {
            Err(anyhow!("{path} returned HTTP 404 Not Found"))
        }
    });
    let error = block_on(server_detail_json(
        Some(registry.base.as_str()),
        "com.nobody/none",
    ))
    .expect_err("an unknown name is an error");
    assert!(
        error.to_string().contains("not found in registry"),
        "{error:#}"
    );
    assert_eq!(registry.calls().len(), 2);
}

#[test]
fn lookup_on_an_endless_mirror_stops_at_the_cap_and_says_so() {
    let registry = FakeRegistry::mount("endless", |path| {
        if !is_list(path) {
            return Err(anyhow!("{path} returned HTTP 404 Not Found"));
        }
        let seen: usize = param(path, "cursor")
            .and_then(|cursor| cursor.parse().ok())
            .unwrap_or(0);
        let next = (seen + 1).to_string();
        Ok(page(
            vec![entry("com.other/thing", "1.0.0", "active")],
            Some(next.as_str()),
        ))
    });
    let error = block_on(server_detail_json(
        Some(registry.base.as_str()),
        "com.nobody/none",
    ))
    .expect_err("never found");
    let text = error.to_string();
    assert!(text.contains("page cap reached"), "{text}");
    assert!(text.contains(&MAX_REGISTRY_PAGES.to_string()), "{text}");
    // One by-name request, then the capped walk.
    assert_eq!(registry.calls().len(), MAX_REGISTRY_PAGES + 1);
}

#[test]
fn registry_failure_on_lookup_reaches_the_caller() {
    let registry = FakeRegistry::mount("lookupdown", |path| {
        Err(anyhow!("{path} returned HTTP 503 Service Unavailable"))
    });
    let error = block_on(server_detail_json(
        Some(registry.base.as_str()),
        "com.notion/mcp",
    ))
    .expect_err("the registry is down");
    let text = format!("{error:#}");
    assert!(text.contains("HTTP 503"), "{text}");
    assert!(!text.contains("not found in registry"), "{text}");
}

#[test]
fn by_name_answer_for_another_server_is_refused() {
    let registry = FakeRegistry::mount("swap", |_| {
        Ok(entry("com.notion-official/mcp", "1.0.0", "active").to_string())
    });
    let error = block_on(plan_install(Some(registry.base.as_str()), "com.notion/mcp"))
        .expect_err("a different server must not be installed under the asked name");
    let text = error.to_string();
    assert!(text.contains("com.notion-official/mcp"), "{text}");
    assert!(text.contains("com.notion/mcp"), "{text}");
    assert_eq!(
        registry.calls().len(),
        1,
        "no fallback after a wrong answer"
    );
}

#[test]
fn deleted_server_is_refused() {
    let registry = FakeRegistry::mount("gone", |_| {
        Ok(entry("com.notion/mcp", "1.0.0", "deleted").to_string())
    });
    let error = block_on(plan_install(Some(registry.base.as_str()), "com.notion/mcp"))
        .expect_err("a deleted server cannot be installed");
    assert!(error.to_string().contains("deleted"), "{error:#}");
}

#[test]
fn update_check_by_name_reads_only_the_named_servers() {
    let registry = FakeRegistry::mount("versions", |path| {
        if path == NOTION_BY_NAME {
            Ok(entry("com.notion/mcp", "1.2.0", "active").to_string())
        } else {
            Err(anyhow!("{path} returned HTTP 404 Not Found"))
        }
    });
    let names = vec![
        "com.notion/mcp".to_string(),
        "com.removed/server".to_string(),
        "com.notion/mcp".to_string(),
    ];
    let lookup = block_on(latest_versions_of(Some(registry.base.as_str()), &names));

    assert_eq!(lookup.versions.len(), 1);
    assert_eq!(
        lookup.versions.get("com.notion/mcp").map(String::as_str),
        Some("1.2.0")
    );
    assert_eq!(lookup.failed.len(), 1);
    assert_eq!(lookup.failed[0].0, "com.removed/server");
    assert!(
        lookup.failed[0].1.contains("HTTP 404"),
        "{}",
        lookup.failed[0].1
    );
    // Two distinct names, two requests; the repeated name is not asked twice.
    assert_eq!(registry.calls().len(), 2);
}
