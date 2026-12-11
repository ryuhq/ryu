//! Engines, personas, the agent catalog and runtime installs, and agent/prompt versioning: `list_agent_catalog` through `npx_row_label`.
// test-exempt: moved verbatim out of server/mod.rs; tests in server/tests/.

use crate::server::*;

/// Mirrors the model/skills catalog shape (`GET /api/{models,skills}/catalog`).
#[utoipa::path(
    get,
    path = "/api/agents/catalog",
    params(AgentCatalogQuery),
    tag = "Agents",
    summary = "List the agent catalog (detected CLIs)",
    responses((status = 200, description = "OK", body = serde_json::Value))
)]
pub(in crate::server) async fn list_agent_catalog(
    State(state): State<ServerState>,
    Query(params): Query<AgentCatalogQuery>,
) -> Json<serde_json::Value> {
    let registry = crate::registry::ProviderRegistry::load();
    let installed_set = state.agent_store.installed_ids().await.unwrap_or_default();
    let with_versions = params.with_versions();
    let tasks = state
        .agents
        .list_infos_with_default(&registry.default_agent_id)
        .into_iter()
        .map(|i| {
            let added = i.id == "ryu" || installed_set.contains(&i.id);
            let entry = state.agents.find_by_prefix(&i.id).cloned();
            let catalog = state.catalog.clone();
            tokio::spawn(async move {
                // `?versions=0` drops the version columns and, with them, every
                // network call this handler makes. See `AgentCatalogQuery`.
                let version_probe = if with_versions {
                    entry.as_ref().and_then(|e| e.version_probe.clone())
                } else {
                    None
                };
                let registry_id = entry.as_ref().and_then(|e| e.registry_id.clone());
                let registry_bridge_version = entry.as_ref().and_then(|e| e.bridge_version.clone());
                let icon_url = entry.as_ref().and_then(|e| e.icon_url.clone());
                // A registry agent with no host spawn plan is listed but not
                // one-click installable: its ACP transport carries an empty
                // spawn command. Non-ACP transports (OpenAI-compat) are always
                // available. Absent entries default to available.
                let runtime_available = entry.as_ref().is_none_or(|e| {
                    !matches!(
                        &e.transport,
                        crate::sidecar::adapters::acp::AgentTransport::Acp { spawn_cmd }
                            if spawn_cmd.trim().is_empty()
                    )
                });
                let policy_blocked = !crate::fleet::is_agent_available(&i.id);

                let (
                    installed_version,
                    latest_version,
                    installed_bridge_version,
                    latest_bridge_version,
                ) = match version_probe {
                    Some(probe) => {
                        let agent_installed = if i.installed == Some(true) {
                            match probe.binary {
                                Some(bin) => {
                                    crate::sidecar::adapters::acp::probe_cli_version_cached(bin)
                                        .await
                                }
                                None => None,
                            }
                        } else {
                            None
                        };
                        let agent_latest = match probe.npm_package.as_deref() {
                            Some(pkg) => resolve_npm_latest_for_agent(&catalog, pkg).await,
                            None => None,
                        };
                        // Catalog browsing must remain metadata-only: the
                        // bridge version is read from Ryu's own installed copy
                        // on disk, and nothing is fetched or started. A package
                        // the lock file pins is compared with its pinned
                        // version, the only one Ryu installs.
                        let bridge_installed = probe
                            .bridge_npm_package
                            .as_deref()
                            .and_then(installed_bridge_version);
                        let bridge_latest = match probe.bridge_npm_package.as_deref() {
                            Some(pkg) => match pinned_bridge_version(pkg) {
                                Some(version) => Some(version),
                                None => resolve_npm_latest_for_agent(&catalog, pkg).await,
                            },
                            None => registry_bridge_version.clone(),
                        };
                        (
                            agent_installed,
                            agent_latest,
                            bridge_installed,
                            bridge_latest,
                        )
                    }
                    None => (None, None, None, registry_bridge_version),
                };

                let version_status =
                    agent_version_status(installed_version.as_deref(), latest_version.as_deref());
                let bridge_version_status = agent_version_status(
                    installed_bridge_version.as_deref(),
                    latest_bridge_version.as_deref(),
                );
                json!({
                    "id": i.id,
                    "registry_id": registry_id,
                    "icon_url": icon_url,
                    "name": i.name,
                    "description": i.description,
                    "install_hint": i.install_hint,
                    "recommended": i.recommended,
                    "detected": i.installed,
                    "added": added,
                    "available": runtime_available && !policy_blocked,
                    "policy_blocked": policy_blocked,
                    "gateway_bypass": i.gateway_bypass,
                    "engine": i.engine,
                    "transport": i.transport,
                    "installed_version": installed_version,
                    "latest_version": latest_version,
                    "version_status": version_status,
                    "installed_bridge_version": installed_bridge_version,
                    "latest_bridge_version": latest_bridge_version,
                    "bridge_version_status": bridge_version_status,
                })
            })
        })
        .collect::<Vec<_>>();
    let mut agents = Vec::with_capacity(tasks.len());
    for task in tasks {
        if let Ok(agent) = task.await {
            agents.push(agent);
        }
    }
    Json(json!({ "agents": agents }))
}

pub(in crate::server) fn agent_version_status(
    current: Option<&str>,
    latest: Option<&str>,
) -> Option<&'static str> {
    let (Some(current), Some(latest)) = (current, latest) else {
        return current.or(latest).map(|_| "unknown");
    };
    let current = semver::Version::parse(current).ok()?;
    let latest = semver::Version::parse(latest).ok()?;
    Some(if current < latest {
        "behind_latest"
    } else {
        "current"
    })
}

pub(in crate::server) async fn resolve_npm_latest_for_agent(
    catalog: &crate::catalog::CatalogManager,
    package: &str,
) -> Option<String> {
    let package = crate::sidecar::agents::acp_registry::npm_package_name(package);
    catalog
        .npm_latest_cached(&format!("agent:npm:{package}"), &package)
        .await
}

#[derive(serde::Deserialize)]
pub(in crate::server) struct AgentCatalogAction {
    pub(in crate::server) id: String,
    #[serde(rename = "dryRun", default)]
    pub(in crate::server) dry_run: bool,
}

/// Extract the npm package from an `npx -y [--] <pkg> [args]` spawn command,
/// skipping env-var prefixes (`FOO=bar`), `npx` flags, and the `--` separator.
/// Returns `None` for non-npx commands (uvx self-fetch, managed binaries).
pub(in crate::server) fn npx_package_of(spawn_cmd: &str) -> Option<String> {
    let tokens: Vec<&str> = spawn_cmd.split_whitespace().collect();
    let npx_idx = tokens.iter().position(|t| *t == "npx")?;
    let raw = tokens.iter().skip(npx_idx + 1).find_map(|t| {
        if *t == "-y" || *t == "--yes" || *t == "--" || t.starts_with('-') {
            None
        } else {
            Some((*t).to_string())
        }
    })?;
    Some(crate::sidecar::agents::acp_registry::npm_package_name(&raw))
}

/// The version of Ryu's own installed copy of an agent's npm bridge. Read from
/// disk; nothing is fetched or started.
pub(in crate::server) fn installed_bridge_version(pkg: &str) -> Option<String> {
    let base = crate::sidecar::agents::acp_registry::npm_package_name(pkg);
    crate::sidecar::adapters::acp_direct_spawn::installed_version(&base)
}

/// The version the agent lock file pins for a bridge package, when it has a row.
pub(in crate::server) fn pinned_bridge_version(pkg: &str) -> Option<String> {
    let base = crate::sidecar::agents::acp_registry::npm_package_name(pkg);
    crate::sidecar::agents::acp_registry::pins::npm_pin(&base).map(|pin| pin.version.clone())
}

/// Stage Ryu's own copy of the npm package `spawn_cmd` launches, at its pinned
/// version, tracked as a row in the global download center. `Ok(None)` when
/// the launch is not an npm package Ryu installs.
///
/// This IS the install for every npm-distributed agent (Claude, Codex, Gemini,
/// the Pi bridge and the registry's npx agents), and it is the slow part: the
/// download, the dependency install and the handshake check each have their
/// own time limit. Untracked, clicking Install in the store or the composer's
/// agent picker produced no row anywhere while npm downloaded.
///
/// One row per package. The id is the package name, so a second install lands
/// on the same row instead of stacking.
///
/// A subprocess reports no byte counts, so this is an INDETERMINATE task: it
/// shows active, then done or failed, without a progress bar.
pub(in crate::server) async fn install_pinned_agent_tracked(
    downloads: &crate::downloads::DownloadCenter,
    spawn_cmd: &str,
) -> anyhow::Result<Option<String>> {
    let Some((pinned, _)) = crate::sidecar::adapters::acp_direct_spawn::pinned_launch_of(spawn_cmd)
    else {
        return Ok(None);
    };
    downloads
        .register_indeterminate(
            format!("npx:{}", pinned.name),
            crate::downloads::DownloadKind::Agent,
            npx_row_label(&pinned.spec()),
            crate::sidecar::adapters::acp_direct_spawn::ensure_pinned_installed(spawn_cmd),
        )
        .await
}

/// The display name for an npx package row: the bare package name, without the
/// version or the npm scope, which reads as noise in a list of
/// downloads ("`@zed-industries/claude-code-acp`" → "claude-code-acp").
pub(in crate::server) fn npx_row_label(pkg_with_tag: &str) -> String {
    let base = pkg_with_tag
        .rsplit_once('@')
        .map(|(name, _tag)| name)
        .filter(|name| !name.is_empty())
        .unwrap_or(pkg_with_tag);
    base.rsplit('/').next().unwrap_or(base).to_string()
}
