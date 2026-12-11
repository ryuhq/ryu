//! Registry reads: the SSRF-guarded list fetch, the by-name lookup and the
//! update-check walk.

use std::collections::HashMap;

use anyhow::{anyhow, bail, Context, Result};

use crate::wire::{parse_server_entry, parse_server_list_envelope, ServerJson};
use crate::{host, registry_base, SERVERS_PATH};

// ── Registry fetch (SSRF-guarded) ───────────────────────────────────────────

/// Largest page the official registry serves. A larger `limit` is answered with
/// `422 expected number <= 100`, so every request is clamped to it.
pub(crate) const REGISTRY_MAX_PAGE_SIZE: usize = 100;

/// Shortest `search` value the registry accepts; a shorter one is not sent.
const REGISTRY_MIN_SEARCH_CHARS: usize = 3;

/// Pages one registry walk may follow. With [`REGISTRY_MAX_PAGE_SIZE`] entries
/// a page and one entry per server (`version=latest`) this covers 60,000
/// servers. It bounds a mirror whose cursor never ends; a walk that stops here
/// reports it ([`LatestVersions::truncated`], the `find_server` error text).
pub(crate) const MAX_REGISTRY_PAGES: usize = 600;

/// Pages the map-only update check ([`latest_versions`]) reads at most. Its
/// caller does not pass the installed names, so it cannot ask by name, and a
/// walk over the whole official registry is hundreds of requests, too many for
/// a check that runs when the app starts. It covers a small mirror in full and
/// says so when it stops early. [`latest_versions_of`] is the complete check.
pub(crate) const UPDATE_CHECK_MAX_PAGES: usize = 10;

/// Fetch one page of servers from the registry list endpoint. Returns the parsed
/// entries plus the next pagination cursor (when the registry supplies one).
///
/// Always asks for `version=latest`, because without it the registry lists one
/// record per published version and a server shows up once per release. `search` is the
/// registry's own substring match on the server name; it is sent when it has at
/// least [`REGISTRY_MIN_SEARCH_CHARS`] characters. Deleted entries never come
/// back from the parser.
pub(crate) async fn fetch_servers(
    base_url: Option<&str>,
    limit: usize,
    cursor: Option<&str>,
    search: Option<&str>,
) -> Result<(Vec<ServerJson>, Option<String>)> {
    let base = registry_base(base_url);
    let mut params: Vec<String> = Vec::new();
    if limit > 0 {
        params.push(format!("limit={}", limit.min(REGISTRY_MAX_PAGE_SIZE)));
    }
    params.push("version=latest".to_string());
    if let Some(s) = search
        .map(str::trim)
        .filter(|s| s.chars().count() >= REGISTRY_MIN_SEARCH_CHARS)
    {
        params.push(format!("search={}", urlencode(s)));
    }
    if let Some(c) = cursor.filter(|c| !c.is_empty()) {
        params.push(format!("cursor={}", urlencode(c)));
    }
    let url = format!("{base}{SERVERS_PATH}?{}", params.join("&"));
    // The registry base is operator/source supplied, so SSRF-guard the fetch:
    // resolve + screen IPs, pin the client, disable redirects. The guard lives
    // in Core (kernel); the primitive reaches it through the installed host.
    let body = host()
        .guarded_get_bytes(&url)
        .await
        .with_context(|| format!("fetching MCP registry {url}"))?;
    let envelope =
        parse_server_list_envelope(&body).with_context(|| format!("parsing MCP registry {url}"))?;
    Ok((envelope.servers, envelope.metadata.next_cursor))
}

/// Fetch the latest version of one server through the registry's by-name route
/// (`/v0.1/servers/{name}/versions/latest`), one request instead of a walk.
async fn fetch_server_by_name(base_url: Option<&str>, id: &str) -> Result<ServerJson> {
    let base = registry_base(base_url);
    let url = format!("{base}{SERVERS_PATH}/{}/versions/latest", urlencode(id));
    let body = host()
        .guarded_get_bytes(&url)
        .await
        .with_context(|| format!("fetching MCP registry {url}"))?;
    parse_server_entry(&body).with_context(|| format!("parsing MCP registry {url}"))
}

/// Accept a by-name answer only when it is the server that was asked for and it
/// is not deleted. A registry that answers with another server must never have
/// that server installed under the requested name.
fn checked_by_name(server: ServerJson, id: &str) -> Result<ServerJson> {
    if server.name != id {
        bail!(
            "MCP registry answered with `{}` when asked for `{id}`",
            server.name
        );
    }
    if server.is_deleted() {
        bail!("MCP server `{id}` was deleted from the registry");
    }
    Ok(server)
}

/// Cursor state of one walk over the registry list.
struct PageWalk {
    cursor: Option<String>,
    pages: usize,
    max_pages: usize,
    finished: bool,
}

impl PageWalk {
    fn new(max_pages: usize) -> Self {
        Self {
            cursor: None,
            pages: 0,
            max_pages,
            finished: false,
        }
    }

    /// The next page, or `None` after the registry's last page or once
    /// `max_pages` pages were read. A fetch or parse failure is an error,
    /// never an empty page.
    async fn next_page(
        &mut self,
        base_url: Option<&str>,
        search: Option<&str>,
    ) -> Result<Option<Vec<ServerJson>>> {
        if self.finished || self.pages >= self.max_pages {
            return Ok(None);
        }
        let (servers, next) = fetch_servers(
            base_url,
            REGISTRY_MAX_PAGE_SIZE,
            self.cursor.as_deref(),
            search,
        )
        .await?;
        self.pages += 1;
        match next {
            // A cursor that repeats would loop on the same page; stop there.
            Some(c) if !c.is_empty() && self.cursor.as_deref() != Some(c.as_str()) => {
                self.cursor = Some(c);
            }
            _ => self.finished = true,
        }
        Ok(Some(servers))
    }

    /// True when the walk stopped at the page cap with pages left unread.
    fn truncated(&self) -> bool {
        !self.finished && self.pages >= self.max_pages
    }
}

/// Whether `candidate` is a newer registry version than `current`. Semver when
/// both parse; otherwise the later listing wins, which matches a registry that
/// lists versions oldest-first.
pub(crate) fn registry_version_is_newer(current: Option<&str>, candidate: Option<&str>) -> bool {
    let parse = |v: &str| semver::Version::parse(v.trim().trim_start_matches(['v', 'V'])).ok();
    match (current, candidate) {
        (_, None) => false,
        (None, Some(_)) => true,
        (Some(a), Some(b)) => match (parse(a), parse(b)) {
            (Some(a), Some(b)) => b > a,
            _ => true,
        },
    }
}

/// Fold one more registry entry into a `name → newest entry` choice.
fn keep_newest(best: &mut Option<ServerJson>, candidate: ServerJson) {
    let replace = match best {
        None => true,
        Some(current) => {
            registry_version_is_newer(current.version.as_deref(), candidate.version.as_deref())
        }
    };
    if replace {
        *best = Some(candidate);
    }
}

/// Find a server by its registry `name` (the catalog id).
///
/// Asks the by-name route first. When that fails (a mirror without the route,
/// or the official registry's 404 for an unknown name) it walks the list
/// filtered by the name and keeps the newest version listed under it. The walk
/// is bounded by [`MAX_REGISTRY_PAGES`]; hitting the bound is said in the error.
pub(crate) async fn find_server(base_url: Option<&str>, id: &str) -> Result<ServerJson> {
    let lookup_error = match fetch_server_by_name(base_url, id).await {
        Ok(server) => return checked_by_name(server, id),
        Err(error) => error,
    };
    let mut walk = PageWalk::new(MAX_REGISTRY_PAGES);
    let mut best: Option<ServerJson> = None;
    while let Some(servers) = walk
        .next_page(base_url, Some(id))
        .await
        .with_context(|| format!("by-name lookup of `{id}` failed first ({lookup_error:#})"))?
    {
        for server in servers.into_iter().filter(|s| s.name == id) {
            keep_newest(&mut best, server);
        }
    }
    match best {
        Some(server) => Ok(server),
        None if walk.truncated() => Err(anyhow!(
            "MCP server `{id}` not found in the first {} registry pages (page cap reached); by-name lookup failed ({lookup_error:#})",
            walk.pages
        )),
        None => Err(anyhow!("MCP server `{id}` not found in registry")),
    }
}

/// Minimal percent-encoding for a cursor value's reserved characters. The cursor
/// is registry-supplied and opaque; we only escape what would break the query.
pub(crate) fn urlencode(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

/// Result of one walk over the registry list ([`latest_versions_checked`]).
#[derive(Debug, Clone, Default)]
pub struct LatestVersions {
    /// Registry server name (catalog id) → its newest listed version.
    pub versions: HashMap<String, String>,
    /// List pages read.
    pub pages: usize,
    /// True when the walk stopped at its page cap, so `versions` is incomplete.
    pub truncated: bool,
}

/// Map of registry server name (catalog id) → current version, from a walk over
/// the whole registry (hundreds of requests on the official one). A fetch or
/// parse failure is returned as an error, and a walk cut short by the page cap
/// is flagged in [`LatestVersions::truncated`]. To check the installed servers,
/// [`latest_versions_of`] is much cheaper.
pub async fn latest_versions_checked(base_url: Option<&str>) -> Result<LatestVersions> {
    walk_latest_versions(base_url, MAX_REGISTRY_PAGES).await
}

/// Walk the list for at most `max_pages` pages and keep each server's newest
/// version.
async fn walk_latest_versions(base_url: Option<&str>, max_pages: usize) -> Result<LatestVersions> {
    let mut walk = PageWalk::new(max_pages);
    let mut versions: HashMap<String, String> = HashMap::new();
    while let Some(servers) = walk.next_page(base_url, None).await? {
        for s in servers {
            let Some(v) = s.version else {
                continue;
            };
            // A mirror can list one entry per published version; keep the
            // newest rather than whichever happened to come last.
            let current = versions.get(&s.name).map(String::as_str);
            if registry_version_is_newer(current, Some(&v)) {
                versions.insert(s.name, v);
            }
        }
    }
    Ok(LatestVersions {
        versions,
        pages: walk.pages,
        truncated: walk.truncated(),
    })
}

/// The update check for callers that only take the map and do not name the
/// installed servers. It reads at most [`UPDATE_CHECK_MAX_PAGES`] pages, so on
/// the official registry it is incomplete by design; [`latest_versions_of`] is
/// the complete check. A failed or cut short walk is written to stderr and
/// yields what the caller can still trust: nothing after a failure, the
/// partial map after the page cap.
pub async fn latest_versions(base_url: Option<&str>) -> HashMap<String, String> {
    match walk_latest_versions(base_url, UPDATE_CHECK_MAX_PAGES).await {
        Ok(found) => {
            if found.truncated {
                eprintln!(
                    "ryu-mcp-catalog: registry walk stopped at the page cap after {} pages; the update check is incomplete",
                    found.pages
                );
            }
            found.versions
        }
        Err(error) => {
            eprintln!("ryu-mcp-catalog: registry update check failed: {error:#}");
            HashMap::new()
        }
    }
}

/// Result of a by-name version check ([`latest_versions_of`]).
#[derive(Debug, Clone, Default)]
pub struct VersionLookup {
    /// Registry server name (catalog id) → its latest version.
    pub versions: HashMap<String, String>,
    /// Names the registry gave no usable answer for, each with the reason
    /// (unknown name, deleted server, fetch failure).
    pub failed: Vec<(String, String)>,
}

/// Latest registry version of each named server, one by-name request per name.
/// The cheap update check: it reads only the servers that are installed.
pub async fn latest_versions_of(base_url: Option<&str>, names: &[String]) -> VersionLookup {
    let mut lookup = VersionLookup::default();
    for name in names {
        if lookup.versions.contains_key(name) || lookup.failed.iter().any(|(n, _)| n == name) {
            continue;
        }
        let answer = match fetch_server_by_name(base_url, name).await {
            Ok(server) => checked_by_name(server, name),
            Err(error) => Err(error),
        };
        match answer {
            Ok(server) => match server.version {
                Some(version) => {
                    lookup.versions.insert(name.clone(), version);
                }
                None => lookup
                    .failed
                    .push((name.clone(), "the registry lists no version".to_string())),
            },
            Err(error) => lookup.failed.push((name.clone(), format!("{error:#}"))),
        }
    }
    lookup
}
