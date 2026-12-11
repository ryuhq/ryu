//! MCP servers of a local OpenBot install, from `projection_mcp_servers`.
//!
//! Read: `name`, `transport`, `enabled`, `command`, `args_json`, `url`, and
//! of `env_json` and `headers_json` the KEY NAMES only. The names are taken
//! inside SQLite (`json_each`), so a value of an environment variable or of a
//! header is never copied out of the database. `env_passthrough_json` and
//! `working_directory` are not read.
//!
//! Only servers that are enabled in OpenBot are offered, and every imported
//! server lands disabled in Ryu (`write_imported_mcp_entry`). A scan shows
//! the command, the arguments and the URL as they are, so a server whose
//! command line or URL may itself carry a key is left out and named in a
//! notice ([`McpServerConfig::command_or_url_may_carry_key`]).

use std::collections::BTreeMap;

use serde_json::Value;

use super::openbot_db::{capped, one_line, text_at, OpenBotDb, MAX_COLUMN_BYTES};
use crate::sidecar::mcp::McpServerConfig;

/// Most servers read from one install.
pub(super) const MAX_MCP_ROWS: usize = 50;
/// Most arguments, and most env or header names, kept per server.
const MAX_LIST: usize = 64;

/// One enabled server of the install.
#[derive(Debug, Clone)]
pub(super) enum McpEntry {
    /// Offered for import. Env variables and headers carry their names with
    /// empty values.
    Offered(String, McpServerConfig),
    /// Not offered: its command line or URL may carry a key.
    LeftOut(String),
}

impl McpEntry {
    pub(super) fn name(&self) -> &str {
        match self {
            Self::Offered(name, _) | Self::LeftOut(name) => name,
        }
    }
}

impl OpenBotDb {
    /// The servers that are enabled in OpenBot, by name, at most
    /// [`MAX_MCP_ROWS`]. A row with neither a command nor a URL is skipped.
    pub(super) fn mcp_servers(&mut self) -> Vec<McpEntry> {
        const TABLE: &str = "projection_mcp_servers";
        if !self.has_columns(TABLE, &["name", "enabled"]) {
            return Vec::new();
        }
        let mut column = |name: &str| {
            if self.has_column(TABLE, name) {
                capped(name, MAX_COLUMN_BYTES)
            } else {
                "NULL".to_string()
            }
        };
        let transport = column("transport");
        let command = column("command");
        let args = column("args_json");
        let url = column("url");
        let env = key_names_sql(&column("env_json"));
        let headers = key_names_sql(&column("headers_json"));
        let name = capped("name", 1024);
        let sql = format!(
            "SELECT {name}, {transport}, {command}, {args}, {url}, {env}, {headers} FROM {TABLE} WHERE enabled = 1 ORDER BY name LIMIT {MAX_MCP_ROWS}"
        );
        self.rows(TABLE, &sql, &[], |row| {
            let name = one_line(&text_at(row, 0)?, 120);
            if name.is_empty() {
                return None;
            }
            let trimmed = |index: usize| {
                text_at(row, index)
                    .map(|text| text.trim().to_string())
                    .filter(|text| !text.is_empty())
            };
            mcp_entry(
                name,
                trimmed(1),
                trimmed(2),
                string_list(text_at(row, 3)),
                trimmed(4),
                string_list(text_at(row, 5)),
                string_list(text_at(row, 6)),
            )
        })
    }

    /// The enabled server with this name, read again from the database.
    pub(super) fn mcp_server(&mut self, name: &str) -> Option<McpEntry> {
        self.mcp_servers()
            .into_iter()
            .find(|entry| entry.name() == name)
    }
}

/// SQL that turns a JSON object held by `value_sql` into a JSON array of its
/// key names. Anything that is not a JSON object gives `NULL`.
fn key_names_sql(value_sql: &str) -> String {
    format!(
        "(SELECT json_group_array(key) FROM json_each(CASE WHEN json_valid({value_sql}) THEN {value_sql} ELSE '{{}}' END) WHERE typeof(key) = 'text')"
    )
}

/// The strings of a JSON array, each one line, at most [`MAX_LIST`].
fn string_list(json: Option<String>) -> Vec<String> {
    json.and_then(|raw| serde_json::from_str::<Vec<Value>>(&raw).ok())
        .unwrap_or_default()
        .iter()
        .filter_map(Value::as_str)
        .map(|item| one_line(item, 2000))
        .filter(|item| !item.is_empty())
        .take(MAX_LIST)
        .collect()
}

/// Build the entry Ryu would register. `transport` decides which half of the
/// row counts: a remote server keeps its URL and header names, a local one
/// its command, arguments and env names.
pub(super) fn mcp_entry(
    name: String,
    transport: Option<String>,
    command: Option<String>,
    args: Vec<String>,
    url: Option<String>,
    env_names: Vec<String>,
    header_names: Vec<String>,
) -> Option<McpEntry> {
    let transport = transport.and_then(|raw| match raw.to_ascii_lowercase().as_str() {
        "streamable-http" | "streamable_http" | "http" => Some("http".to_string()),
        "sse" => Some("sse".to_string()),
        "stdio" => Some("stdio".to_string()),
        _ => None,
    });
    let remote = match transport.as_deref() {
        Some("http" | "sse") => true,
        Some(_) => false,
        None => command.is_none(),
    };
    let named = |names: Vec<String>| -> BTreeMap<String, String> {
        names
            .into_iter()
            .map(|name| (name, String::new()))
            .collect()
    };
    let config = if remote {
        McpServerConfig {
            transport,
            url: Some(url?),
            headers: named(header_names),
            ..McpServerConfig::default()
        }
    } else {
        McpServerConfig {
            transport,
            command: Some(command?),
            args,
            env: named(env_names),
            ..McpServerConfig::default()
        }
    };
    Some(if config.command_or_url_may_carry_key() {
        McpEntry::LeftOut(name)
    } else {
        McpEntry::Offered(name, config)
    })
}

#[cfg(test)]
#[path = "openbot_mcp_tests.rs"]
mod tests;
