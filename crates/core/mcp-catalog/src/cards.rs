//! Catalog card and detail JSON: what the clients list and review.

use anyhow::Result;
use serde_json::{json, Value};

use crate::registry::{fetch_servers, find_server};
use crate::wire::{PackageJson, ServerJson};

// ── Public catalog API (card + detail JSON) ─────────────────────────────────

/// Search the registry, returning a `{ servers, next_cursor }` envelope of
/// catalog cards, one per server (its latest version), deleted entries left out.
///
/// `query` is sent to the registry as its `search` filter (a substring match on
/// the server name over the WHOLE registry) when it has at least 3 characters.
/// The page that comes back is also filtered here by name/description, which
/// is all a shorter query or a mirror without `search` gets. `limit` is clamped
/// to the registry's maximum page size; `cursor` paginates and must be followed
/// with the same `query`. A registry failure is an error, never an empty list.
pub async fn search_servers_json(
    base_url: Option<&str>,
    query: &str,
    limit: usize,
    cursor: Option<&str>,
) -> Result<Value> {
    let (servers, next_cursor) = fetch_servers(base_url, limit, cursor, Some(query)).await?;
    let needle = query.trim().to_ascii_lowercase();
    let cards: Vec<Value> = servers
        .iter()
        .filter(|s| {
            if needle.is_empty() {
                return true;
            }
            s.name.to_ascii_lowercase().contains(&needle)
                || s.description
                    .as_deref()
                    .is_some_and(|d| d.to_ascii_lowercase().contains(&needle))
        })
        .map(server_to_card)
        .collect();
    Ok(json!({
        "servers": cards,
        "next_cursor": next_cursor,
    }))
}

/// Fetch a single server's detail payload (card + its packages + remotes), so a
/// client can show what installing it would launch (the command) before
/// committing.
pub async fn server_detail_json(base_url: Option<&str>, id: &str) -> Result<Value> {
    let server = find_server(base_url, id).await?;
    Ok(server_to_detail(&server))
}

/// Map a server into the catalog-card JSON the desktop list renders.
///
/// `pub(crate)` so sibling Mcp sources that parse into [`ServerJson`] reuse the
/// exact card shape with no client change (#465).
pub fn server_to_card(s: &ServerJson) -> Value {
    let transports: Vec<String> = s
        .packages
        .iter()
        .map(PackageJson::transport_str)
        .chain(s.remotes.iter().map(|r| {
            r.transport_type
                .clone()
                .unwrap_or_else(|| "http".to_string())
        }))
        .collect();
    json!({
        "id": s.name,
        "name": s.name,
        "description": s.description,
        "version": s.version,
        "has_packages": !s.packages.is_empty(),
        "has_remotes": !s.remotes.is_empty(),
        "deprecated": s.is_deprecated(),
        "transports": transports,
        "installed": false,
    })
}

/// Map a server into the detail JSON exposing its packages + remotes so the user
/// can review the launch command before installing.
///
/// `pub(crate)` so sibling Mcp sources reuse the exact detail shape (#465).
pub fn server_to_detail(s: &ServerJson) -> Value {
    let packages: Vec<Value> = s
        .packages
        .iter()
        .map(|p| {
            json!({
                "registry_type": p.registry_type,
                "registry_base_url": p.registry_base_url,
                "identifier": p.identifier,
                "version": p.version,
                "file_sha256": p.file_sha256,
                "transport": p.transport_str(),
            })
        })
        .collect();
    let remotes: Vec<Value> = s
        .remotes
        .iter()
        .map(|r| {
            json!({
                "transport_type": r.transport_type,
                "url": r.url,
            })
        })
        .collect();
    json!({
        "card": server_to_card(s),
        "packages": packages,
        "remotes": remotes,
    })
}
