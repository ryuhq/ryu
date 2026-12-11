//! MCP servers of an OpenBot install: only enabled ones, names of env
//! variables and headers without their values, and none whose command line
//! or URL may carry a key.

use serde_json::json;

use super::super::openbot_fixture_tests::Install;
use super::*;

const ENV_MARKER: &str = "MARKER-env-value-7f3a9c";
const HEADER_MARKER: &str = "MARKER-header-value-2b8d1e";

fn offered(entry: &McpEntry) -> &McpServerConfig {
    match entry {
        McpEntry::Offered(_, config) => config,
        McpEntry::LeftOut(name) => panic!("{name} was left out"),
    }
}

#[test]
fn enabled_servers_come_over_with_names_only() {
    let install = Install::new();
    install.add_mcp(
        "files",
        "stdio",
        true,
        Some(" npx "),
        &[
            "-y",
            "@modelcontextprotocol/server-filesystem",
            "/home/me/docs",
        ],
        None,
        json!({ "API_TOKEN": ENV_MARKER, "DEBUG": "1" }),
        json!({}),
    );
    install.add_mcp(
        "search",
        "streamable-http",
        true,
        None,
        &[],
        Some("https://mcp.example.com/mcp"),
        json!({}),
        json!({ "Authorization": format!("Bearer {HEADER_MARKER}") }),
    );
    install.add_mcp(
        "switched-off",
        "stdio",
        false,
        Some("node"),
        &["server.js"],
        None,
        json!({}),
        json!({}),
    );
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let servers = db.mcp_servers();
    let names: Vec<&str> = servers.iter().map(McpEntry::name).collect();
    assert_eq!(names, vec!["files", "search"]);

    let files = offered(&servers[0]);
    assert_eq!(files.command.as_deref(), Some("npx"));
    assert_eq!(
        files.args,
        vec![
            "-y",
            "@modelcontextprotocol/server-filesystem",
            "/home/me/docs"
        ]
    );
    assert_eq!(files.transport.as_deref(), Some("stdio"));
    assert_eq!(files.url, None);
    assert_eq!(
        files.env.iter().collect::<Vec<_>>(),
        vec![
            (&"API_TOKEN".to_string(), &String::new()),
            (&"DEBUG".to_string(), &String::new())
        ]
    );
    assert!(files.headers.is_empty());

    let search = offered(&servers[1]);
    assert_eq!(search.url.as_deref(), Some("https://mcp.example.com/mcp"));
    assert_eq!(search.transport.as_deref(), Some("http"));
    assert_eq!(search.command, None);
    assert!(search.args.is_empty() && search.env.is_empty());
    assert_eq!(
        search.headers.keys().collect::<Vec<_>>(),
        vec!["Authorization"]
    );
    assert_eq!(search.headers["Authorization"], "");

    // No value of an env variable or a header left the database.
    let everything = format!("{servers:?}");
    assert!(!everything.contains("MARKER"), "{everything}");

    assert!(matches!(
        db.mcp_server("files"),
        Some(McpEntry::Offered(..))
    ));
    assert!(db.mcp_server("switched-off").is_none());
    assert!(db.mcp_server("unknown").is_none());
    assert!(db.unreadable.is_empty(), "{:?}", db.unreadable);
}

#[test]
fn a_server_whose_command_or_url_may_hold_a_key_is_left_out() {
    let install = Install::new();
    let stdio = |name: &str, args: &[&str]| {
        install.add_mcp(
            name,
            "stdio",
            true,
            Some("npx"),
            args,
            None,
            json!({}),
            json!({}),
        );
    };
    let remote = |name: &str, url: &str| {
        install.add_mcp(
            name,
            "http",
            true,
            None,
            &[],
            Some(url),
            json!({}),
            json!({}),
        );
    };
    stdio("a-flag", &["server", "--api-key", "short"]);
    stdio("b-pair", &["server", "--token=abc"]);
    stdio("c-opaque", &["server", "sk-live-4f9a8b7c6d5e4f3a2b1c"]);
    stdio("d-url-arg", &["server", "https://example.com/mcp?key=1"]);
    remote("e-query", "https://mcp.example.com/mcp?api_key=abc");
    remote("f-user", "https://user:pass@mcp.example.com/mcp");
    remote(
        "g-segment",
        "https://mcp.example.com/mcp/4f9a8b7c6d5e4f3a2b1c/sse",
    );
    remote("h-fragment", "https://mcp.example.com/mcp#abc");
    remote("i-not-a-url", "mcp.example.com/mcp");
    stdio("j-plain", &["-y", "some-server", "--port", "8080"]);
    remote("k-plain", "https://mcp.example.com/v1/mcp");
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let servers = db.mcp_servers();
    let left_out: Vec<&str> = servers
        .iter()
        .filter(|entry| matches!(entry, McpEntry::LeftOut(_)))
        .map(McpEntry::name)
        .collect();
    assert_eq!(
        left_out,
        vec![
            "a-flag",
            "b-pair",
            "c-opaque",
            "d-url-arg",
            "e-query",
            "f-user",
            "g-segment",
            "h-fragment",
            "i-not-a-url"
        ]
    );
    let kept: Vec<&str> = servers
        .iter()
        .filter(|entry| matches!(entry, McpEntry::Offered(..)))
        .map(McpEntry::name)
        .collect();
    assert_eq!(kept, vec!["j-plain", "k-plain"]);
    // A left out server is not there for a run either.
    assert!(matches!(
        db.mcp_server("e-query"),
        Some(McpEntry::LeftOut(_))
    ));
}

#[test]
fn rows_are_capped_and_odd_values_do_not_break_the_list() {
    let install = Install::new();
    for index in 0..MAX_MCP_ROWS + 5 {
        install.add_mcp(
            &format!("server-{index:03}"),
            "stdio",
            true,
            Some("node"),
            &["server.js"],
            None,
            json!({}),
            json!({}),
        );
    }
    let mut db = OpenBotDb::open(&install.root).unwrap();
    assert_eq!(db.mcp_servers().len(), MAX_MCP_ROWS);

    let odd = Install::new();
    // Neither a command nor a URL: skipped.
    odd.add_mcp(
        "empty",
        "stdio",
        true,
        None,
        &[],
        None,
        json!({}),
        json!({}),
    );
    // Env and headers that are not JSON objects give no names.
    odd.exec(
        "INSERT INTO projection_mcp_servers
         (name, transport, enabled, command, args_json, env_json, headers_json)
         VALUES ('odd', NULL, 1, 'node', 'not json', '[\"a\", \"b\"]', 'not json')",
        &[],
    );
    // An unknown transport with a URL and no command reads as remote.
    odd.exec(
        "INSERT INTO projection_mcp_servers (name, transport, enabled, url)
         VALUES ('later-kind', 'websocket', 1, 'https://mcp.example.com/ws')",
        &[],
    );
    let many_names: serde_json::Map<String, serde_json::Value> = (0..200)
        .map(|index| (format!("NAME_{index:03}"), json!("v")))
        .collect();
    odd.add_mcp(
        "many",
        "stdio",
        true,
        Some("node"),
        &["a"; 100],
        None,
        serde_json::Value::Object(many_names),
        json!({}),
    );
    let mut db = OpenBotDb::open(&odd.root).unwrap();
    let servers = db.mcp_servers();
    let names: Vec<&str> = servers.iter().map(McpEntry::name).collect();
    assert_eq!(names, vec!["later-kind", "many", "odd"]);
    let later = offered(&servers[0]);
    assert_eq!(later.url.as_deref(), Some("https://mcp.example.com/ws"));
    assert_eq!(later.transport, None);
    let many = offered(&servers[1]);
    assert_eq!(many.args.len(), 64);
    assert_eq!(many.env.len(), 64);
    let odd_server = offered(&servers[2]);
    assert_eq!(odd_server.command.as_deref(), Some("node"));
    assert!(odd_server.args.is_empty());
    assert!(odd_server.env.is_empty() && odd_server.headers.is_empty());
}

#[test]
fn a_table_without_the_optional_columns_still_lists_its_servers() {
    let install = Install::with_schema(
        "CREATE TABLE projection_mcp_servers (name TEXT, enabled INTEGER, command TEXT);",
    );
    install.exec(
        "INSERT INTO projection_mcp_servers (name, enabled, command) VALUES ('plain', 1, 'node')",
        &[],
    );
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let servers = db.mcp_servers();
    assert_eq!(servers.len(), 1);
    assert_eq!(offered(&servers[0]).command.as_deref(), Some("node"));
    assert!(db.unreadable.is_empty());

    let missing = Install::with_schema("CREATE TABLE projection_mcp_servers (name TEXT);");
    let mut db = OpenBotDb::open(&missing.root).unwrap();
    assert!(db.mcp_servers().is_empty());
    assert_eq!(db.unreadable, vec!["projection_mcp_servers.enabled"]);
}

#[test]
fn the_transport_decides_which_half_of_a_row_counts() {
    let entry = |transport: Option<&str>, command: Option<&str>, url: Option<&str>| {
        mcp_entry(
            "x".to_string(),
            transport.map(str::to_string),
            command.map(str::to_string),
            vec!["arg".to_string()],
            url.map(str::to_string),
            vec!["ENV_NAME".to_string()],
            vec!["Header-Name".to_string()],
        )
    };
    // A remote row keeps its URL and header names, never the command.
    let remote = entry(Some("SSE"), Some("node"), Some("https://example.com/sse")).unwrap();
    let remote = offered(&remote);
    assert_eq!(remote.transport.as_deref(), Some("sse"));
    assert_eq!((remote.command.as_deref(), remote.args.len()), (None, 0));
    assert!(remote.env.is_empty());
    assert!(remote.headers.contains_key("Header-Name"));
    // A local row keeps its command and env names, never the URL.
    let local = entry(Some("stdio"), Some("node"), Some("https://example.com")).unwrap();
    let local = offered(&local);
    assert_eq!((local.url.as_deref(), local.headers.len()), (None, 0));
    assert!(local.env.contains_key("ENV_NAME"));
    // No transport: a command makes it local.
    assert!(offered(&entry(None, Some("node"), None).unwrap())
        .command
        .is_some());
    // A row without the half its transport needs is no server.
    assert!(entry(Some("http"), Some("node"), None).is_none());
    assert!(entry(Some("stdio"), None, Some("https://example.com")).is_none());
    assert!(entry(None, None, None).is_none());
}
