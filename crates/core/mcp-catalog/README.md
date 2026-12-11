# ryu-mcp-catalog

MCP-server **catalog** primitive: browse and install MCP servers from the official
Model Context Protocol registry (`registry.modelcontextprotocol.io`) and sibling
sources (Smithery, Ryu-hosted). All logic lives here so desktop/mobile/extension are
pure GUI over one Core HTTP API — the sibling of `ryu-model-catalog` and `ryu-skills`.

## Role in the decomposition

An extracted **Core capability crate**, compiled into `apps/core` as the in-process
default (no IPC). Discovering *what could run* and installing it (writing a server
entry into `~/.ryu/mcp.json`) is *what runs* → **Core**, not Gateway.

The crate has **zero dependency on `apps/core`**. Its one cross-cutting coupling —
the SSRF-guarded remote fetch (registry base URLs are operator/source supplied) —
inverts through the narrow **`McpCatalogHost`** trait. Core implements it in
`apps/core/src/mcp_catalog_host.rs` and installs it once at boot via
`set_global_host` before the first catalog call; production `host()` panics if unset
rather than silently dropping the SSRF guard. **That trait is the swap seam.**

## Key surface

- `McpCatalogHost` — the inverted kernel seam: `guarded_get_bytes` (https-only,
  resolved-IP screening, pinned IPs / anti DNS-rebind, redirects disabled).
- Tolerant `server.json` wire parser — reads the subset of the paginated
  `/v0.1/servers` envelope that matters (`packages[]` npm/pypi/oci with a stdio/http
  transport → launch command; `remotes[]` → hosted URL), ignoring unknown fields.
- Catalog card/detail shaping + SSRF-safe cursor pagination.
- Registry reads that match the official API: pages of at most 100 (a larger `limit`
  is a 422), `version=latest` (one record per server), the registry's own `search`
  filter, the by-name route for one server, a page cap that is reported when it cuts
  a walk short, entries marked `deleted` dropped, and a registry failure returned as
  an error (never as an empty list). `latest_versions_of` checks named servers with
  one request each; `latest_versions_checked` walks the whole registry; the map-only
  `latest_versions` reads at most 10 pages, so on the official registry it is
  incomplete and says so on stderr.
- Security-hardened **install-plan builder**: validates/normalizes the package
  identifier + exact version, verifies npm/PyPI ownership metadata, requires OCI
  digests, and validates remote URLs (no shell metacharacters, no path traversal);
  the installed entry is written **disabled** so install never auto-launches. A
  freshly installed server lands in the same `~/.ryu/mcp.json` the sidecar
  `McpRegistry` reads, so its tools are listable after a hot-reload.

## Consumed as

Compiled-into-Core crate; served over Core's `/api/mcp/*` catalog routes.

Deps: anyhow, serde/serde_json, async-trait, url. Package metadata verification uses
the Core-provided SSRF-guarded fetch seam; install never downloads or executes a
package, and launch remains the sidecar's job.
