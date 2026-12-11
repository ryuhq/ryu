//! Wire types: the subset of the registry's `server.json` documents this crate
//! reads, and the tolerant list parser.

use anyhow::{anyhow, Result};
use serde::Deserialize;
use serde_json::Value;

use crate::NPM_REGISTRY_BASE;

// ── Wire types (the subset of server.json we read) ──────────────────────────

/// The list envelope returned by `/v0.1/servers`.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct ServerListEnvelope {
    #[serde(default, deserialize_with = "deserialize_server_entries")]
    pub(crate) servers: Vec<ServerJson>,
    #[serde(default)]
    pub(crate) metadata: ListMetadata,
}

/// Pagination metadata; only the forward cursor is surfaced. The official
/// registry sends `nextCursor` (camelCase); older mirrors/fixtures use
/// `next_cursor` — accept both.
#[derive(Debug, Clone, Default, Deserialize)]
pub(crate) struct ListMetadata {
    #[serde(default, alias = "nextCursor")]
    pub(crate) next_cursor: Option<String>,
}

/// One element of the registry's `servers[]` array. The official v0.1 registry
/// wraps each server as `{ "server": { … }, "_meta": { … } }`; older mirrors and
/// our test fixtures use the flat `{ name, … }` shape. Accept both so a registry
/// shape change never blanks the catalog (the old flat parse returned 502).
#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum ServerEntry {
    Wrapped {
        server: ServerJson,
        /// Registry-owned metadata next to the server. Kept as loose JSON so
        /// an unexpected shape never fails the page.
        #[serde(default, rename = "_meta")]
        meta: Option<Value>,
    },
    Flat(ServerJson),
}

/// The `_meta` key under which the official registry reports an entry's
/// lifecycle (a `status` of `active`, `deprecated` or `deleted`).
const OFFICIAL_META_KEY: &str = "io.modelcontextprotocol.registry/official";

impl ServerEntry {
    /// Flatten to the server, carrying the registry's lifecycle status. The
    /// wrapper's status wins over a `status` field inside the server document.
    fn into_server(self) -> ServerJson {
        match self {
            ServerEntry::Wrapped { mut server, meta } => {
                let status = meta
                    .as_ref()
                    .and_then(|meta| meta.get(OFFICIAL_META_KEY))
                    .and_then(|official| official.get("status"))
                    .and_then(Value::as_str);
                if let Some(status) = status {
                    server.status = Some(status.to_string());
                }
                server
            }
            ServerEntry::Flat(server) => server,
        }
    }
}

/// Flatten parsed entries and drop the ones the registry marks deleted, so a
/// deleted server is never listed, matched or installed.
fn live_servers(entries: Vec<ServerEntry>) -> Vec<ServerJson> {
    entries
        .into_iter()
        .map(ServerEntry::into_server)
        .filter(|server| !server.is_deleted())
        .collect()
}

/// Deserialize a `servers[]` array of mixed wrapped/flat entries into flat
/// [`ServerJson`]s, so the rest of the pipeline stays shape-agnostic. Entries
/// marked deleted are left out. A `null` list (how some servers write an empty
/// one) is an empty list.
fn deserialize_server_entries<'de, D>(deserializer: D) -> Result<Vec<ServerJson>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let entries = Option::<Vec<ServerEntry>>::deserialize(deserializer)?;
    Ok(live_servers(entries.unwrap_or_default()))
}

/// Read a lifecycle status leniently: a string is kept, anything else (a
/// missing field, `null`, an object from a mirror with its own shape) is no
/// status. A status of an unknown shape must not fail the whole page.
fn deserialize_status<'de, D>(deserializer: D) -> Result<Option<String>, D::Error>
where
    D: serde::Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    Ok(value.as_str().map(str::to_string))
}

/// One server entry in the registry, following the `server.json` schema. Only
/// the fields we surface are read; everything else is ignored.
///
/// `pub(crate)` so sibling Mcp sources (Smithery / Ryu-hosted #465) map their own
/// parsed data into this shape and reuse [`plan_from_server`] for the same
/// validation (no hand-built launch commands).
#[derive(Debug, Clone, Deserialize)]
pub struct ServerJson {
    /// Reverse-DNS server name (also the catalog id), e.g. `io.github.acme/srv`.
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub(crate) version: Option<String>,
    #[serde(default)]
    pub(crate) packages: Vec<PackageJson>,
    #[serde(default)]
    pub(crate) remotes: Vec<RemoteJson>,
    /// Registry lifecycle status (`active`, `deprecated`, `deleted`). Read from
    /// the entry's `_meta` wrapper, or from the document itself on mirrors that
    /// still use the older flat shape.
    #[serde(default, deserialize_with = "deserialize_status")]
    pub(crate) status: Option<String>,
    /// Set only after the caller has independently verified the package's
    /// registry metadata. A parsed catalog document is untrusted data and must
    /// never become a launch command without this explicit provenance bit.
    #[serde(skip)]
    pub(crate) package_provenance_verified: bool,
}

/// One runnable package for a server (npm/pypi/oci + transport).
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct PackageJson {
    /// Package ecosystem: `npm`, `pypi`, `oci` (`registry_name` is the older
    /// field name; accept both).
    #[serde(default, alias = "registry_name", alias = "registryType")]
    pub(crate) registry_type: Option<String>,
    /// Package registry base URL from the current camelCase server.json schema.
    #[serde(default, alias = "registry_base_url", alias = "registryBaseUrl")]
    pub(crate) registry_base_url: Option<String>,
    /// Package identifier (npm name, pypi name, oci image ref).
    #[serde(default, alias = "name")]
    pub(crate) identifier: Option<String>,
    #[serde(default)]
    pub(crate) version: Option<String>,
    /// Optional package-file digest from the server.json schema. It is surfaced
    /// for review, but execution still requires registry provenance below.
    #[serde(default, alias = "file_sha256", alias = "fileSha256")]
    pub(crate) file_sha256: Option<String>,
    /// Transport descriptor. May be a `{ "type": "stdio" }` object (newer) or a
    /// bare `transport_type` string sibling (older); both are normalized.
    #[serde(default)]
    pub(crate) transport: Option<TransportJson>,
    #[serde(default)]
    pub(crate) transport_type: Option<String>,
}

/// Transport object (`{ "type": "stdio" | "http" | "streamable-http" | "sse", … }`).
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct TransportJson {
    #[serde(default, rename = "type")]
    pub(crate) transport_type: Option<String>,
    #[serde(default)]
    pub(crate) url: Option<String>,
}

/// A hosted remote endpoint for a server.
#[derive(Debug, Clone, Deserialize)]
pub(crate) struct RemoteJson {
    #[serde(default, rename = "type", alias = "transport_type")]
    pub(crate) transport_type: Option<String>,
    #[serde(default)]
    pub(crate) url: Option<String>,
}

impl ServerJson {
    /// Construct a remote-only server (a hosted MCP endpoint reached by URL).
    /// Used by sibling Mcp sources (Smithery #465) that map a hosted server into
    /// the canonical [`ServerJson`] shape so [`plan_from_server`] validates the
    /// URL and sanitizes the name with no duplicated logic.
    pub fn remote(
        name: impl Into<String>,
        description: Option<String>,
        url: impl Into<String>,
    ) -> Self {
        Self {
            name: name.into(),
            description,
            version: None,
            packages: Vec::new(),
            remotes: vec![RemoteJson {
                transport_type: Some("streamable-http".to_string()),
                url: Some(url.into()),
            }],
            status: None,
            package_provenance_verified: false,
        }
    }

    /// Construct an npm-package stdio server. Used by sibling sources that expose
    /// a launchable npm package (Smithery stdio connection #465); the identifier
    /// + version are validated by [`plan_from_server`].
    pub fn npm_stdio(
        name: impl Into<String>,
        description: Option<String>,
        identifier: impl Into<String>,
        version: Option<String>,
    ) -> Self {
        Self {
            name: name.into(),
            description,
            version: version.clone(),
            packages: vec![PackageJson {
                registry_type: Some("npm".to_string()),
                registry_base_url: Some(NPM_REGISTRY_BASE.to_string()),
                identifier: Some(identifier.into()),
                version,
                file_sha256: None,
                transport: Some(TransportJson {
                    transport_type: Some("stdio".to_string()),
                    url: None,
                }),
                transport_type: None,
            }],
            remotes: Vec::new(),
            status: None,
            package_provenance_verified: false,
        }
    }

    /// Mark package metadata as verified by a trusted source. Callers must only
    /// use this after checking the package registry's exact name/version and
    /// ownership marker, not merely because a catalog document parsed.
    pub fn mark_package_provenance_verified(&mut self) {
        self.package_provenance_verified = true;
    }

    /// True when the registry marks this entry deleted.
    pub(crate) fn is_deleted(&self) -> bool {
        self.has_status("deleted")
    }

    /// True when the registry marks this entry deprecated by its publisher.
    pub(crate) fn is_deprecated(&self) -> bool {
        self.has_status("deprecated")
    }

    fn has_status(&self, wanted: &str) -> bool {
        self.status
            .as_deref()
            .is_some_and(|status| status.trim().eq_ignore_ascii_case(wanted))
    }
}

impl PackageJson {
    /// The transport string, normalized (`stdio` is the default when unstated —
    /// a package with no transport is assumed stdio-launchable).
    pub(crate) fn transport_str(&self) -> String {
        self.transport
            .as_ref()
            .and_then(|t| t.transport_type.clone())
            .or_else(|| self.transport_type.clone())
            .unwrap_or_else(|| "stdio".to_string())
            .to_ascii_lowercase()
    }

    pub(crate) fn is_stdio(&self) -> bool {
        self.transport_str() == "stdio"
    }
}

/// Parse a registry list document, returning just the servers. Accepts the
/// documented `{ servers, metadata }` envelope and a bare `[ … ]` array.
///
/// `pub(crate)` so the Ryu-hosted source (#465) parses a server.json-shaped
/// hosted index with the exact same tolerant parser (never panics on bad input).
pub fn parse_server_list(bytes: &[u8]) -> Result<Vec<ServerJson>> {
    Ok(parse_server_list_envelope(bytes)?.servers)
}

/// Parse a registry list document into the full envelope (servers + pagination).
/// Accepts the documented `{ servers, metadata }` envelope, and also a bare
/// `[ … ]` array for resilience. It never panics on bad input: a parse failure
/// is a clear error, not a crash.
///
/// An envelope with no servers is a real answer (the last page, or a search
/// with no match) and parses to an empty list. A document without a `servers`
/// key is not a list: a registry error document is reported with its own
/// title and detail instead of being read as "no servers".
pub(crate) fn parse_server_list_envelope(bytes: &[u8]) -> Result<ServerListEnvelope> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|e| anyhow!("registry response is not valid JSON: {e}"))?;
    if value.is_array() {
        // A bare array of server entries (wrapped or flat).
        let entries: Vec<ServerEntry> = serde_json::from_value(value)
            .map_err(|e| anyhow!("registry server array did not parse: {e}"))?;
        return Ok(ServerListEnvelope {
            servers: live_servers(entries),
            metadata: ListMetadata::default(),
        });
    }
    if value.get("servers").is_some() {
        return serde_json::from_value::<ServerListEnvelope>(value)
            .map_err(|e| anyhow!("registry servers envelope did not parse: {e}"));
    }
    Err(anyhow!("{}", describe_non_list(&value)))
}

/// Parse the answer of the by-name route: one entry, wrapped or flat. The
/// entry keeps its lifecycle status so the caller can refuse a deleted server.
pub(crate) fn parse_server_entry(bytes: &[u8]) -> Result<ServerJson> {
    let value: Value = serde_json::from_slice(bytes)
        .map_err(|e| anyhow!("registry response is not valid JSON: {e}"))?;
    if value.get("server").is_none() && value.get("name").is_none() {
        return Err(anyhow!("{}", describe_non_list(&value)));
    }
    let entry: ServerEntry = serde_json::from_value(value)
        .map_err(|e| anyhow!("registry server entry did not parse: {e}"))?;
    Ok(entry.into_server())
}

/// Say what a JSON document is when it is not a server list. The registry
/// reports errors as a problem document (`title`, `status`, `detail`,
/// `errors[].message`); its text is passed on so the caller sees the cause.
fn describe_non_list(value: &Value) -> String {
    let title = value.get("title").and_then(Value::as_str);
    let detail = value.get("detail").and_then(Value::as_str);
    let status = value.get("status").and_then(Value::as_u64);
    let first_message = value
        .get("errors")
        .and_then(Value::as_array)
        .and_then(|errors| errors.first())
        .and_then(|entry| entry.get("message"))
        .and_then(Value::as_str);
    if title.is_none() && detail.is_none() && status.is_none() {
        return "registry response is neither a servers envelope nor an array".to_string();
    }
    let mut out = String::from("registry answered with an error");
    if let Some(status) = status {
        out.push_str(&format!(" {status}"));
    }
    for part in [title, detail, first_message].into_iter().flatten() {
        out.push_str(": ");
        // The words are the registry's, so they are untrusted: bound them.
        out.extend(part.chars().take(MAX_ERROR_PART_CHARS));
    }
    out
}

/// Characters of each registry-supplied part of an error text that are passed
/// on to the caller.
const MAX_ERROR_PART_CHARS: usize = 200;
