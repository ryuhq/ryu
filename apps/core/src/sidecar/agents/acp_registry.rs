//! Official ACP registry loader (`https://cdn.agentclientprotocol.com/registry/v1/latest`).
//!
//! Fetches the curated agent list published by the Agent Client Protocol project,
//! caches it under `~/.ryu/cache/acp-registry.json`, and converts each entry into
//! spawn/install metadata Core can run. Ryu-specific agents (the flagship `ryu`,
//! OpenClaw, ZeroClaw, Hermes) are merged separately in `AcpAgentRegistry::new`.

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

pub const REGISTRY_URL: &str =
    "https://cdn.agentclientprotocol.com/registry/v1/latest/registry.json";

const CACHE_MAX_AGE_SECS: u64 = 6 * 60 * 60;

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegistryFile {
    pub version: String,
    pub agents: Vec<RegistryAgent>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegistryAgent {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    /// Brand icon URL from the official registry CDN (e.g. `…/claude-acp.svg`).
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub distribution: RegistryDistribution,
}

/// Default icon URL for a registry agent id on the ACP CDN.
pub fn default_icon_url(registry_id: &str) -> String {
    format!("https://cdn.agentclientprotocol.com/registry/v1/latest/{registry_id}.svg")
}

/// Resolved icon URL for a registry row (explicit `icon` field or CDN default).
pub fn icon_url_for_agent(agent: &RegistryAgent) -> String {
    agent
        .icon
        .clone()
        .unwrap_or_else(|| default_icon_url(&agent.id))
}

#[derive(Debug, Clone, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryDistribution {
    #[serde(default)]
    pub npx: Option<RegistryNpx>,
    #[serde(default)]
    pub uvx: Option<RegistryUvx>,
    #[serde(default)]
    pub binary: Option<HashMap<String, RegistryBinaryPlatform>>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegistryNpx {
    pub package: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegistryUvx {
    pub package: String,
    #[serde(default)]
    pub args: Vec<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RegistryBinaryPlatform {
    pub archive: String,
    pub cmd: String,
    #[serde(default)]
    pub args: Vec<String>,
}

/// Resolved binary distribution for the current host platform.
#[derive(Debug, Clone)]
pub struct DirectArchiveDist {
    pub registry_id: String,
    pub archive_url: String,
    /// Path inside the extracted archive root (e.g. `./goose`, `./bin/devin`).
    pub cmd: String,
    pub args: Vec<String>,
    /// `<data dir>/runtimes/acp-agents/<id>` — full archive is extracted here; spawn uses `cmd`.
    pub install_dir: PathBuf,
}

fn cache_path() -> PathBuf {
    crate::paths::cache_path("acp-registry.json")
}

fn cache_meta_path() -> PathBuf {
    crate::paths::cache_path("acp-registry.fetched")
}

fn cache_age_secs() -> Option<u64> {
    let meta = std::fs::read_to_string(cache_meta_path()).ok()?;
    let fetched: u64 = meta.trim().parse().ok()?;
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
    now.checked_sub(fetched)
}

fn read_cache() -> Option<RegistryFile> {
    let raw = std::fs::read_to_string(cache_path()).ok()?;
    serde_json::from_str(&raw).ok()
}

/// Keep a small, stable ACP catalog available when the CDN and its cache are
/// both unavailable. The full registry is still preferred and merged ahead of
/// these rows; this only keeps a cold/offline install from losing the agents
/// that the Store advertises in its first-run catalog.
fn bundled_fallback_agents() -> Vec<RegistryAgent> {
    let npx = |id: &str, name: &str, package: &str, args: &[&str]| RegistryAgent {
        id: id.to_owned(),
        name: name.to_owned(),
        version: "0.0.0".to_owned(),
        description: format!("{name} ACP agent (offline catalog fallback)"),
        icon: None,
        distribution: RegistryDistribution {
            npx: Some(RegistryNpx {
                package: package.to_owned(),
                args: args.iter().map(|arg| (*arg).to_owned()).collect(),
                env: HashMap::new(),
            }),
            ..RegistryDistribution::default()
        },
    };
    let uvx = |id: &str, name: &str, package: &str, args: &[&str]| RegistryAgent {
        id: id.to_owned(),
        name: name.to_owned(),
        version: "0.0.0".to_owned(),
        description: format!("{name} ACP agent (offline catalog fallback)"),
        icon: None,
        distribution: RegistryDistribution {
            uvx: Some(RegistryUvx {
                package: package.to_owned(),
                args: args.iter().map(|arg| (*arg).to_owned()).collect(),
            }),
            ..RegistryDistribution::default()
        },
    };
    vec![
        npx("cline", "Cline", "cline", &["--acp"]),
        npx("auggie", "Auggie CLI", "@augmentcode/auggie", &["--acp"]),
        npx(
            "qwen-code",
            "Qwen Code",
            "@qwen-code/qwen-code",
            &["--acp", "--experimental-skills"],
        ),
        npx(
            "github-copilot-cli",
            "GitHub Copilot",
            "@github/copilot",
            &["--acp"],
        ),
        npx(
            "grok-build",
            "Grok Build",
            "@xai-official/grok",
            &["agent", "stdio"],
        ),
        uvx("fast-agent", "fast-agent", "fast-agent-acp", &["-x"]),
        uvx("minion-code", "Minion Code", "minion-code", &["acp"]),
    ]
}

fn merge_bundled_fallback_agents(mut agents: Vec<RegistryAgent>) -> Vec<RegistryAgent> {
    let mut seen: HashSet<String> = agents.iter().map(|agent| agent.id.clone()).collect();
    for fallback in bundled_fallback_agents() {
        if seen.insert(fallback.id.clone()) {
            agents.push(fallback);
        }
    }
    agents
}

fn write_cache(file: &RegistryFile) -> Result<()> {
    let path = cache_path();
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)?;
    }
    std::fs::write(&path, serde_json::to_string_pretty(file)?)?;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    std::fs::write(cache_meta_path(), now.to_string())?;
    Ok(())
}

async fn fetch_remote() -> Result<RegistryFile> {
    let client = crate::sidecar::download_manager::build_http_client();
    let file: RegistryFile = client
        .get(REGISTRY_URL)
        .send()
        .await
        .context("GET ACP registry")?
        .error_for_status()
        .context("ACP registry HTTP error")?
        .json()
        .await
        .context("parse ACP registry JSON")?;
    Ok(file)
}

/// Load the registry: fresh CDN fetch when cache is stale, else disk cache.
///
/// This is a *sync* function reached from both plain-sync callers (before the
/// runtime exists) and from inside async code (`AcpAgentRegistry::new` at
/// startup). Spinning a nested `Runtime` inside a running Tokio runtime panics
/// ("Cannot start a runtime from within a runtime"), so when a runtime is
/// already driving this thread we must NOT block on the network here: serve the
/// disk cache immediately and kick the refresh onto a background task so the
/// next boot is fresh. Only the pure-sync path blocks on a fresh fetch.
pub fn load_registry_agents() -> Vec<RegistryAgent> {
    let stale = cache_age_secs().is_none_or(|age| age > CACHE_MAX_AGE_SECS);
    if stale && !crate::offline_test_bootstrap::is_active() {
        match tokio::runtime::Handle::try_current() {
            // Inside a Tokio runtime: never block on the network here. Refresh
            // in the background and fall through to the disk cache.
            Ok(handle) => {
                // Guard against a thundering herd: many sync callers hit this on
                // a cold boot, and each would otherwise spawn an identical CDN
                // GET. Let exactly one refresh run at a time.
                static REFRESHING: AtomicBool = AtomicBool::new(false);
                if REFRESHING
                    .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                    .is_ok()
                {
                    handle.spawn(async {
                        match fetch_remote().await {
                            Ok(file) => {
                                let count = file.agents.len();
                                if write_cache(&file).is_ok() {
                                    tracing::info!(
                                        count,
                                        "refreshed ACP registry from CDN (background)"
                                    );
                                }
                            }
                            Err(e) => {
                                tracing::warn!(error = %e, "ACP registry background refresh failed")
                            }
                        }
                        REFRESHING.store(false, Ordering::Release);
                    });
                }
            }
            // No runtime yet (pure sync context): safe to block on a fresh fetch.
            Err(_) => {
                if let Ok(rt) = tokio::runtime::Runtime::new() {
                    match rt.block_on(fetch_remote()) {
                        Ok(file) => {
                            let agents = file.agents.clone();
                            if write_cache(&file).is_ok() {
                                tracing::info!(
                                    count = agents.len(),
                                    "refreshed ACP registry from CDN"
                                );
                            }
                            return merge_bundled_fallback_agents(agents);
                        }
                        Err(e) => {
                            tracing::warn!(error = %e, "ACP registry fetch failed; using cache")
                        }
                    }
                }
            }
        }
    }
    if let Some(file) = read_cache() {
        tracing::debug!(count = file.agents.len(), "loaded ACP registry from cache");
        return merge_bundled_fallback_agents(file.agents);
    }
    tracing::warn!("ACP registry unavailable (no cache); using bundled fallback agents");
    merge_bundled_fallback_agents(Vec::new())
}

/// Bounded fetch used by [`ensure_registry_cached`]. A cold first launch must not
/// hang boot behind an unreachable CDN, so the wait is capped and failure is
/// non-fatal (we fall through to the bundled fallback agents).
const COLD_START_FETCH_TIMEOUT: Duration = Duration::from_secs(8);

/// Populate the on-disk registry cache **before** the process builds its
/// in-memory [`crate::sidecar::adapters::acp::AcpAgentRegistry`].
///
/// Why this exists: `AcpAgentRegistry::new()` is built exactly once, at boot, and
/// its `entries` are frozen into an `Arc` for the process lifetime. It reaches
/// [`load_registry_agents`] from *inside* the Tokio runtime, where that function
/// deliberately refuses to block on the network — it kicks a background refresh
/// and serves the disk cache. On a cold first launch there is no disk cache, so
/// the registry froze with only the hardcoded curated agents; the background
/// refresh then wrote a perfectly good 38-agent cache that nothing re-read. The
/// Store's Agents tab therefore showed ~8 agents *for the rest of that process's
/// life*, and only a restart fixed it — which is exactly the "the other agents
/// vanished" report.
///
/// Awaiting the first fetch here closes that window: by the time the registry is
/// constructed the cache exists, so the frozen snapshot is complete. Only the
/// genuinely-cold case pays the wait (cache absent or unreadable); a warm boot
/// returns immediately and leaves staleness to the existing background refresh —
/// a stale cache still yields the full agent list, it just lags CDN *additions*
/// by one restart.
pub async fn ensure_registry_cached() {
    if read_cache().is_some() {
        return;
    }
    match tokio::time::timeout(COLD_START_FETCH_TIMEOUT, fetch_remote()).await {
        Ok(Ok(file)) => {
            let count = file.agents.len();
            match write_cache(&file) {
                Ok(()) => tracing::info!(count, "seeded ACP registry cache on cold start"),
                Err(e) => tracing::warn!(error = %e, "could not write ACP registry cache"),
            }
        }
        Ok(Err(e)) => {
            tracing::warn!(error = %e, "cold-start ACP registry fetch failed; using bundled fallback agents until the next refresh");
        }
        Err(_) => {
            tracing::warn!(
                timeout_secs = COLD_START_FETCH_TIMEOUT.as_secs(),
                "cold-start ACP registry fetch timed out; using bundled fallback agents until the next refresh"
            );
        }
    }
}

/// Map a registry id to Ryu's stable internal catalog id (preserves installs).
pub fn canonical_agent_id(registry_id: &str) -> String {
    match registry_id {
        "claude-acp" => "acp:claude".into(),
        "codex-acp" => "acp:codex".into(),
        "gemini" => "acp:gemini".into(),
        "pi-acp" => "acp:pi".into(),
        "qwen-code" => "acp:qwen".into(),
        "github-copilot-cli" => "acp:copilot".into(),
        "codebuddy-code" => "acp:codebuddy".into(),
        "grok-build" => "acp:grok".into(),
        "factory-droid" => "acp:droid".into(),
        "glm-acp-agent" => "acp:glm".into(),
        "agoragentic-acp" => "acp:agoragentic".into(),
        "minion-code" => "acp:minion".into(),
        other => format!("acp:{other}"),
    }
}

fn host_platform_key() -> &'static str {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    return "darwin-aarch64";
    #[cfg(all(target_os = "macos", not(target_arch = "aarch64")))]
    return "darwin-x86_64";
    #[cfg(all(target_os = "linux", target_arch = "aarch64"))]
    return "linux-aarch64";
    #[cfg(all(target_os = "linux", target_arch = "x86_64"))]
    return "linux-x86_64";
    #[cfg(target_os = "windows")]
    return "windows-x86_64";
    #[cfg(not(any(target_os = "macos", target_os = "linux", target_os = "windows")))]
    return "linux-x86_64";
}

pub mod pins;
mod spawn_plan;

pub use spawn_plan::*;

#[cfg(test)]
mod tests;
