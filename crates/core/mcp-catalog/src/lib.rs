//! MCP catalog — browse and install MCP servers from the **official MCP
//! registry** (`https://registry.modelcontextprotocol.io`). **All logic lives
//! here in Core** so the desktop, mobile, and extension are pure GUI layers over
//! one HTTP API, exactly like the model ([`crate::model_catalog`]) and skill
//! ([`crate::skills_catalog`]) catalogs.
//!
//! Placement rationale (Core vs Gateway, see CLAUDE.md section 1): discovering an
//! MCP server is "what could run" and installing it (writing a server entry into
//! `~/.ryu/mcp.json`) is "what runs" (orchestration), so both belong in Core. A
//! freshly installed server lands in the same `~/.ryu/mcp.json` the
//! [`crate::sidecar::mcp::McpRegistry`] reads, so after a hot-reload its tools
//! are listable via `POST /api/mcp/tools/call`.
//!
//! ## Security (the seam was just hardened, this module reuses it)
//!
//! - Every remote fetch goes through [`crate::server::guarded_get`]: https-only,
//!   resolved IPs screened, pinned to the validated IPs (anti DNS-rebind), with
//!   redirects disabled. A registry base URL is operator/source supplied, so it
//!   must be SSRF-guarded at fetch time, not just at add time.
//! - A registry-supplied package spec becomes a launch **command** the moment
//!   the server is enabled and started. We therefore treat it as untrusted:
//!   install requires an exact version, verifies npm/PyPI ownership metadata or
//!   an immutable OCI digest, validates the identifier (no shell metacharacters
//!   or path traversal), and writes the entry **disabled**. Install never
//!   downloads or launches a package. The user surfaces and enables it through
//!   the existing explicit start path.
//!
//! ## The official `server.json` shape we parse
//!
//! The registry's list endpoint (`/v0.1/servers`) returns a paginated envelope
//! whose `servers[]` entries follow the MCP `server.json` schema. We read the
//! subset that matters for surfacing + installing a server (unknown fields are
//! ignored):
//!
//! ```json
//! {
//!   "servers": [
//!     {
//!       "name": "io.github.owner/server",
//!       "description": "…",
//!       "version": "1.2.3",
//!       "packages": [
//!         { "registry_type": "npm", "identifier": "@scope/pkg",
//!           "version": "1.2.3", "transport": { "type": "stdio" } }
//!       ],
//!       "remotes": [
//!         { "type": "streamable-http", "url": "https://example.com/mcp" }
//!       ]
//!     }
//!   ],
//!   "metadata": { "next_cursor": "…" }
//! }
//! ```
//!
//! - `packages[]` describes a runnable package (npm/pypi/oci) with a transport
//!   (`stdio` or `http`/`streamable-http`/`sse`). A verified stdio package maps
//!   to a launch command (`npx`/`uvx`/`docker`).
//! - `remotes[]` describes an already-hosted endpoint (a URL); installing one
//!   writes a remote URL entry, no local command.
//!
//! ## How the registry is read (`registry.rs`)
//!
//! - A page holds at most 100 entries; the registry answers a larger `limit`
//!   with a 422, so every request is clamped.
//! - Every list request carries `version=latest` (one record per server, not
//!   one per published version) and, for a query of 3 or more characters, the
//!   registry's own `search` filter.
//! - One server is read through the by-name route, with the filtered list as
//!   the fallback. A walk follows the cursor to the last page, is bounded by a
//!   page cap, and says so when the cap cut it short.
//! - The official registry wraps each entry as `{ "server": …, "_meta": … }`
//!   and reports its lifecycle under `_meta`. Entries marked `deleted` are
//!   dropped by the parser; `deprecated` ones are flagged on the card.
//! - A registry failure reaches the caller as an error. It is never turned
//!   into an empty list.

use std::sync::{Arc, OnceLock};

use anyhow::Result;

mod cards;
mod install;
mod provenance;
mod registry;
mod validate;
mod wire;

#[cfg(test)]
mod tests;

pub use cards::{search_servers_json, server_detail_json, server_to_card, server_to_detail};
pub use install::{plan_from_server, plan_install, verify_and_plan, InstallPlan, McpEntryPlan};
pub use registry::{
    latest_versions, latest_versions_checked, latest_versions_of, LatestVersions, VersionLookup,
};
pub use wire::{parse_server_list, ServerJson};

// ── Kernel seam (the one coupling this primitive inverts back into Core) ─────

/// The narrow kernel seam this extracted primitive inverts back into Core.
///
/// The catalog itself is pure orchestration (wire parsing, card/detail shaping,
/// install-plan validation), but one coupling is process-global Core state: the
/// **SSRF-guarded registry fetch**. A registry base URL is operator/source
/// supplied, so every remote fetch must go through Core's `guarded_get_bytes`
/// (https-only, resolved-IP screening, redirect-disabled) rather than a raw
/// client. Core implements this once (`apps/core/src/mcp_catalog_host.rs`) and
/// installs it at boot via [`set_global_host`], BEFORE the first catalog call.
/// Production [`host`] is strict: it panics if the host was never installed
/// rather than silently dropping the SSRF guard.
#[async_trait::async_trait]
pub trait McpCatalogHost: Send + Sync {
    /// Fetch a URL's bytes through Core's SSRF-guarded client (https-only,
    /// resolved IPs screened + pinned against DNS-rebind, redirects disabled).
    async fn guarded_get_bytes(&self, url: &str) -> Result<Vec<u8>>;
}

fn host_slot() -> &'static OnceLock<Arc<dyn McpCatalogHost>> {
    static HOST: OnceLock<Arc<dyn McpCatalogHost>> = OnceLock::new();
    &HOST
}

/// Install the process-wide [`McpCatalogHost`]. Called once at Core boot, before
/// any catalog route can run. Idempotent-friendly for tests (first install wins).
pub fn set_global_host(host: Arc<dyn McpCatalogHost>) {
    let _ = host_slot().set(host);
}

/// Fetch the installed host. Strict by design: panics if [`set_global_host`] was
/// never called, rather than silently issuing an un-guarded fetch.
pub(crate) fn host() -> Arc<dyn McpCatalogHost> {
    host_slot().get().cloned().expect(
        "ryu-mcp-catalog host not installed — call ryu_mcp_catalog::set_global_host at boot",
    )
}

/// Default official MCP registry base. Swappable via `RYU_MCP_REGISTRY_URL` so
/// the source stays unhardcoded ("nothing hardcoded"); a custom Mcp source can
/// also carry its own `base_url`.
pub(crate) const DEFAULT_REGISTRY_BASE: &str = "https://registry.modelcontextprotocol.io";
pub(crate) const NPM_REGISTRY_BASE: &str = "https://registry.npmjs.org";
pub(crate) const PYPI_REGISTRY_BASE: &str = "https://pypi.org";

/// The list endpoint path on the registry (the `v0.1` API surface).
pub(crate) const SERVERS_PATH: &str = "/v0.1/servers";

/// Resolve the registry base URL: an explicit `base_url` override (a custom
/// source), else `RYU_MCP_REGISTRY_URL`, else the official default. The trailing
/// slash is trimmed so path joins are clean.
pub fn registry_base(base_url: Option<&str>) -> String {
    let raw = base_url
        .map(str::to_string)
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            std::env::var("RYU_MCP_REGISTRY_URL")
                .ok()
                .filter(|s| !s.trim().is_empty())
        })
        .unwrap_or_else(|| DEFAULT_REGISTRY_BASE.to_string());
    raw.trim_end_matches('/').to_string()
}
