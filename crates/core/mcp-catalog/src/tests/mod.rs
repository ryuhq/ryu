use crate::cards::{server_to_card, server_to_detail};
use crate::install::{plan_from_server, McpEntryPlan};
use crate::provenance::has_mcp_name_marker;
use crate::registry::registry_version_is_newer;
use crate::validate::{
    sanitize_server_name, validate_package_identifier, validate_remote_url, validate_version,
};
use crate::wire::{parse_server_list, parse_server_list_envelope, ServerJson};
use crate::{registry_base, DEFAULT_REGISTRY_BASE};

mod fake_registry;
mod registry_lookup;
mod registry_walk;

const SAMPLE_LIST: &str = r#"{
    "servers": [
        {
            "name": "io.github.acme/files",
            "description": "Filesystem tools",
            "version": "1.4.0",
            "packages": [
                { "registry_type": "npm", "identifier": "@acme/mcp-files",
                  "version": "1.4.0", "transport": { "type": "stdio" } }
            ]
        },
        {
            "name": "io.github.acme/weather",
            "description": "Hosted weather server",
            "version": "2.0.0",
            "remotes": [
                { "type": "streamable-http", "url": "https://mcp.acme.com/weather" }
            ]
        },
        {
            "name": "io.github.acme/py-tool",
            "description": "A python MCP server",
            "packages": [
                { "registry_type": "pypi", "identifier": "acme-mcp",
                  "version": "0.3.1", "transport": { "type": "stdio" } }
            ]
        }
    ],
    "metadata": { "next_cursor": "abc123" }
}"#;

fn server_named(name: &str) -> ServerJson {
    let env = parse_server_list_envelope(SAMPLE_LIST.as_bytes()).expect("parse");
    env.servers
        .into_iter()
        .find(|s| s.name == name)
        .expect("server present")
}

fn verified_server_named(name: &str) -> ServerJson {
    let mut server = server_named(name);
    server.mark_package_provenance_verified();
    server
}

#[test]
fn parses_list_into_cards_and_detail() {
    let env = parse_server_list_envelope(SAMPLE_LIST.as_bytes()).expect("parse list");
    assert_eq!(env.servers.len(), 3);
    assert_eq!(env.metadata.next_cursor.as_deref(), Some("abc123"));

    // Card maps the surfaced fields.
    let files = &env.servers[0];
    let card = server_to_card(files);
    assert_eq!(card["id"], "io.github.acme/files");
    assert_eq!(card["version"], "1.4.0");
    assert_eq!(card["has_packages"], true);
    assert_eq!(card["has_remotes"], false);
    assert_eq!(card["transports"][0], "stdio");

    // Detail exposes packages + remotes.
    let detail = server_to_detail(files);
    assert_eq!(detail["packages"][0]["registry_type"], "npm");
    assert_eq!(detail["packages"][0]["identifier"], "@acme/mcp-files");
    assert_eq!(detail["packages"][0]["transport"], "stdio");

    let weather = &env.servers[1];
    let wdetail = server_to_detail(weather);
    assert_eq!(wdetail["remotes"][0]["url"], "https://mcp.acme.com/weather");
}

#[test]
fn rejects_malformed_list() {
    assert!(parse_server_list(b"not json").is_err());
    // A bare array of entries is accepted (resilience fallback).
    let arr = br#"[{ "name": "io.github.x/y" }]"#;
    let servers = parse_server_list(arr).expect("array fallback parses");
    assert_eq!(servers.len(), 1);
}

// The official v0.1 registry wraps each entry as `{ server, _meta }` and
// paginates with `nextCursor` (camelCase). Regression for the 502 that shape
// caused before the parser tolerated both wrapped and flat entries.
const WRAPPED_LIST: &str = r#"{
    "servers": [
        {
            "server": {
                "name": "io.github.acme/files",
                "description": "Filesystem tools",
                "version": "1.4.0",
                "remotes": [
                    { "type": "streamable-http", "url": "https://mcp.acme.com/files" }
                ]
            },
            "_meta": { "io.modelcontextprotocol.registry/official": { "id": "x" } }
        }
    ],
    "metadata": { "nextCursor": "next-page", "count": 1 }
}"#;

#[test]
fn parses_wrapped_registry_shape() {
    let env = parse_server_list_envelope(WRAPPED_LIST.as_bytes()).expect("parse wrapped");
    assert_eq!(env.servers.len(), 1);
    assert_eq!(env.servers[0].name, "io.github.acme/files");
    assert_eq!(env.metadata.next_cursor.as_deref(), Some("next-page"));
    let card = server_to_card(&env.servers[0]);
    assert_eq!(card["id"], "io.github.acme/files");
    assert_eq!(card["has_remotes"], true);
}

#[test]
fn parses_wrapped_bare_array() {
    // A bare array whose elements are wrapped also unwraps (resilience path).
    let arr = br#"[{ "server": { "name": "io.github.x/y" }, "_meta": {} }]"#;
    let servers = parse_server_list(arr).expect("wrapped array fallback parses");
    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].name, "io.github.x/y");
}

#[test]
fn accepts_current_camel_case_package_fields() {
    let json = br#"{
        "servers": [{
            "name": "io.github.acme/files",
            "packages": [{
                "registryType": "npm",
                "registryBaseUrl": "https://registry.npmjs.org",
                "identifier": "@acme/mcp-files",
                "version": "1.4.0",
                "fileSha256": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                "transport": { "type": "stdio" }
            }]
        }]
    }"#;
    let servers = parse_server_list(json).expect("camelCase package fields parse");
    let detail = server_to_detail(&servers[0]);
    assert_eq!(detail["packages"][0]["registry_type"], "npm");
    assert_eq!(
        detail["packages"][0]["registry_base_url"],
        "https://registry.npmjs.org"
    );
    assert_eq!(
        detail["packages"][0]["file_sha256"].as_str().map(str::len),
        Some(64)
    );
}

#[test]
fn stdio_npm_package_builds_npx_entry() {
    let plan = plan_from_server(&verified_server_named("io.github.acme/files")).expect("plan");
    assert_eq!(plan.server_name, "io.github.acme/files");
    assert_eq!(
        plan.entry,
        McpEntryPlan::Stdio {
            command: "npx".to_string(),
            args: vec![
                "--ignore-scripts".to_string(),
                "-y".to_string(),
                "@acme/mcp-files@1.4.0".to_string(),
            ],
        }
    );
}

#[test]
fn stdio_pypi_package_builds_uvx_entry() {
    let plan = plan_from_server(&verified_server_named("io.github.acme/py-tool")).expect("plan");
    assert_eq!(
        plan.entry,
        McpEntryPlan::Stdio {
            command: "uvx".to_string(),
            args: vec!["acme-mcp==0.3.1".to_string()],
        }
    );
}

#[test]
fn remote_server_builds_url_entry() {
    let plan = plan_from_server(&server_named("io.github.acme/weather")).expect("plan");
    assert_eq!(
        plan.entry,
        McpEntryPlan::Remote {
            url: "https://mcp.acme.com/weather".to_string(),
        }
    );
}

#[test]
fn registry_versions_keep_the_newest_by_semver() {
    assert!(registry_version_is_newer(Some("1.2.0"), Some("1.10.0")));
    assert!(!registry_version_is_newer(Some("1.10.0"), Some("1.2.0")));
    assert!(!registry_version_is_newer(Some("1.2.0"), None));
    assert!(registry_version_is_newer(None, Some("0.1.0")));
    assert!(!registry_version_is_newer(Some("v2.0.0"), Some("2.0.0")));
}

#[test]
fn rejects_shell_metacharacters_in_identifier() {
    // A malicious package identifier carrying a shell injection is rejected
    // before it can become a launch command.
    assert!(validate_package_identifier("@acme/pkg; rm -rf /").is_err());
    assert!(validate_package_identifier("pkg$(whoami)").is_err());
    assert!(validate_package_identifier("pkg`id`").is_err());
    assert!(validate_package_identifier("pkg && curl evil").is_err());
    assert!(validate_package_identifier("../../etc/passwd").is_err());
    // Real package names pass.
    assert!(validate_package_identifier("@modelcontextprotocol/server-filesystem").is_ok());
    assert!(validate_package_identifier("mcp-server-git").is_ok());
    assert!(validate_package_identifier("ghcr.io/acme/mcp:1.0").is_ok());
}

#[test]
fn executable_packages_require_verified_provenance() {
    let error = plan_from_server(&server_named("io.github.acme/files"))
        .expect_err("unverified package must not become a launch command");
    assert!(error.to_string().contains("verified registry provenance"));
}

#[test]
fn rejects_bad_version_and_name() {
    assert!(validate_version("1.2.3").is_ok());
    assert!(validate_version("1.2.3-rc.1").is_ok());
    assert!(validate_version("latest").is_err());
    assert!(validate_version("next").is_err());
    assert!(validate_version("main").is_err());
    assert!(validate_version("1.2.3; rm").is_err());

    assert!(sanitize_server_name("io.github.acme/files").is_ok());
    assert!(sanitize_server_name("bad.name").is_ok());
    assert!(sanitize_server_name("bad__name").is_err());
    assert!(sanitize_server_name("has space").is_err());
    assert!(sanitize_server_name("   ").is_err());
}

#[test]
fn rejects_floating_or_unpinned_oci_packages() {
    let mut server = ServerJson::npm_stdio(
        "io.github.acme/container",
        None,
        "ghcr.io/acme/mcp",
        Some("1.0.0".to_string()),
    );
    server.packages[0].registry_type = Some("oci".to_string());
    server.mark_package_provenance_verified();
    let error = plan_from_server(&server).expect_err("OCI tags are mutable");
    assert!(error.to_string().contains("@sha256"));
}

#[test]
fn package_ownership_markers_are_boundary_aware() {
    assert!(has_mcp_name_marker(
        "<!-- mcp-name: io.acme/weather -->",
        "io.acme/weather"
    ));
    assert!(!has_mcp_name_marker(
        "mcp-name: io.acme/weather.evil",
        "io.acme/weather"
    ));
}

#[test]
fn remote_url_must_be_http_s() {
    assert!(validate_remote_url("https://example.com/mcp").is_ok());
    assert!(validate_remote_url("http://localhost:3000/mcp").is_ok());
    assert!(validate_remote_url("file:///etc/passwd").is_err());
    assert!(validate_remote_url("not a url").is_err());
}

#[test]
fn registry_base_trims_and_defaults() {
    assert_eq!(registry_base(None), DEFAULT_REGISTRY_BASE);
    assert_eq!(
        registry_base(Some("https://mirror.example/")),
        "https://mirror.example"
    );
}
