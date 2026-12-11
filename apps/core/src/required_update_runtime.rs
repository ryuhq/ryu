//! Managed agent dependencies that must work before a provisional app commits.
use crate::sidecar::adapters::acp_direct_spawn::process_path_argument;
use crate::win_process::NoWindow;
use anyhow::{ensure, Context, Result};
use ryu_runtime_install::contained_process::{prepare_command, ContainedProcessLease};
use std::{
    path::{Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

mod install;
mod readiness;
#[cfg(test)]
mod tests;

pub use install::ensure_managed_pi;

/// Compiled baseline: the oldest engine/bridge pair this build accepts, and the
/// pair installed when the npm registry cannot be reached. Newer releases are
/// picked up by [`spawn_auto_update`] and the explicit agent update action.
pub const PI_VERSION: &str = "1.0.0";
pub const BRIDGE_VERSION: &str = "0.0.34";
pub const PI_PACKAGE: &str = "@earendil-works/pi-coding-agent";
pub const BRIDGE_PACKAGE: &str = "pi-acp";
const PROBE_TIMEOUT: Duration = Duration::from_secs(30);
const REGISTRY_TIMEOUT: Duration = Duration::from_secs(20);
/// Loads the given extension files with the candidate engine's own loader, which
/// is what Pi does at startup. Load errors or a skipped file land in `errors.txt`.
const EXTENSION_PROBE: &str = r#"import { writeFileSync } from "node:fs";
const { discoverAndLoadExtensions } = await import("@earendil-works/pi-coding-agent");
const [cwd, agentDir, ...files] = process.argv.slice(2);
const loaded = await discoverAndLoadExtensions(files, cwd, agentDir);
const errors = loaded.errors.map((entry) => `${entry.path}: ${entry.error}`);
for (const file of files) {
	if (!loaded.extensions.some((extension) => extension.resolvedPath === file)) {
		errors.push(`${file}: not loaded`);
	}
}
if (errors.length > 0) {
	writeFileSync("errors.txt", errors.join("\n"));
	process.exit(1);
}
"#;
/// Bound on the load-error detail carried into the readiness error.
const EXTENSION_ERROR_LIMIT: usize = 4096;

/// Same supply-chain quarantine as the repository's `bunfig.toml`: a release is
/// eligible only once it has been public this long.
const MINIMUM_RELEASE_AGE: chrono::TimeDelta = chrono::TimeDelta::days(7);
/// First background check waits for startup traffic to settle.
const AUTO_UPDATE_DELAY: Duration = Duration::from_secs(120);
const AUTO_UPDATE_INTERVAL: Duration = Duration::from_secs(6 * 60 * 60);
static READY: AtomicBool = AtomicBool::new(false);
static NONCE: std::sync::OnceLock<Option<String>> = std::sync::OnceLock::new();

#[derive(Debug)]
struct UnverifiedProcessDrain;

impl std::fmt::Display for UnverifiedProcessDrain {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("managed Pi runtime descendant drainage was not verified")
    }
}

fn retain_unverified_directory(
    directory: tempfile::TempDir,
    error: anyhow::Error,
) -> anyhow::Error {
    if error.downcast_ref::<UnverifiedProcessDrain>().is_some() {
        let path = directory.keep();
        error.context(format!(
            "managed Pi runtime data retained at {}",
            path.display()
        ))
    } else {
        error
    }
}

pub fn ready() -> bool {
    READY.load(Ordering::Acquire)
}
pub fn nonce() -> Option<&'static str> {
    NONCE.get().and_then(|nonce| nonce.as_deref())
}

/// Environment overrides are managed writable state too, so discovery and
/// admission must use the same absolute root before any settings are written.
pub fn pi_config_root(data: &Path, config: &Path) -> Result<PathBuf> {
    let root = crate::config_file::pi_agent_override_at(config)?
        .filter(|value| !value.trim().is_empty())
        .map(|value| PathBuf::from(value.trim()))
        .unwrap_or_else(|| ryu_sidecar_runtime::layout::runtime_dir(data, "pi-agent"));
    Ok(absolute_root(root)?)
}

fn absolute_root(root: PathBuf) -> std::io::Result<PathBuf> {
    if root.is_absolute() {
        Ok(root)
    } else {
        Ok(std::env::current_dir()?.join(root))
    }
}

pub fn lifecycle_roots(data: &Path, config: &Path) -> Result<Vec<PathBuf>> {
    Ok(vec![pi_config_root(data, config)?])
}

pub fn bridge_entry(prefix: &Path) -> PathBuf {
    prefix.join("node_modules/pi-acp/dist/ryu-index.js")
}

const BRIDGE_STORE_ORIGINAL: &str = "return join(homedir(), \".pi\", \"pi-acp\");";
const BRIDGE_STORE_SCOPED: &str = "return join(process.env.PI_CODING_AGENT_DIR, \".acp\");";

fn scoped_bridge_source(prefix: &Path) -> Result<String> {
    let source = std::fs::read_to_string(prefix.join("node_modules/pi-acp/dist/index.js"))?;
    ensure!(
        source.matches(BRIDGE_STORE_ORIGINAL).count() == 1,
        "pi-acp session-store implementation changed; this bridge release cannot be scoped"
    );
    Ok(source.replacen(BRIDGE_STORE_ORIGINAL, BRIDGE_STORE_SCOPED, 1))
}

fn bridge_scoped(prefix: &Path) -> bool {
    scoped_bridge_source(prefix).ok().is_some_and(|expected| {
        std::fs::read_to_string(bridge_entry(prefix)).is_ok_and(|actual| actual == expected)
    })
}

fn pi_launcher(prefix: &Path) -> PathBuf {
    prefix
        .join("node_modules/.bin")
        .join(if cfg!(windows) { "pi.cmd" } else { "pi" })
}

fn launcher_present(prefix: &Path) -> bool {
    #[cfg(windows)]
    {
        prefix.join("node_modules/.bin/pi.exe").is_file()
            && std::fs::read(pi_launcher(prefix))
                .is_ok_and(|bytes| bytes == b"@\"%~dp0pi.exe\" %*\r\n")
    }
    #[cfg(not(windows))]
    {
        pi_launcher(prefix).is_file()
    }
}

/// The exact engine/bridge pair one runtime generation holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RuntimeVersions {
    pub pi: String,
    pub bridge: String,
}

impl RuntimeVersions {
    pub fn baseline() -> Self {
        Self {
            pi: PI_VERSION.to_owned(),
            bridge: BRIDGE_VERSION.to_owned(),
        }
    }

    fn specs(&self) -> [String; 2] {
        [
            format!("{PI_PACKAGE}@{}", self.pi),
            format!("{BRIDGE_PACKAGE}@{}", self.bridge),
        ]
    }

    /// Neither package may be older than this build's compiled baseline.
    fn meets_baseline(&self) -> bool {
        version_at_least(&self.pi, PI_VERSION) && version_at_least(&self.bridge, BRIDGE_VERSION)
    }
}

fn version_at_least(version: &str, floor: &str) -> bool {
    match (
        semver::Version::parse(version),
        semver::Version::parse(floor),
    ) {
        (Ok(version), Ok(floor)) => version >= floor,
        _ => false,
    }
}

fn installed_package_version(prefix: &Path, package: &str) -> Option<String> {
    let path = prefix
        .join("node_modules")
        .join(package)
        .join("package.json");
    let bytes = std::fs::read(path).ok()?;
    let value = serde_json::from_slice::<serde_json::Value>(&bytes).ok()?;
    if value.get("name").and_then(|v| v.as_str()) != Some(package) {
        return None;
    }
    let version = value.get("version").and_then(|v| v.as_str())?;
    semver::Version::parse(version).ok()?;
    Some(version.to_owned())
}

/// The complete, patched engine/bridge pair in `prefix`, or `None` when any
/// part of the generation is missing or unpatched.
fn installed_versions(prefix: &Path) -> Option<RuntimeVersions> {
    let versions = RuntimeVersions {
        pi: installed_package_version(prefix, PI_PACKAGE)?,
        bridge: installed_package_version(prefix, BRIDGE_PACKAGE)?,
    };
    (bridge_entry(prefix).is_file() && bridge_scoped(prefix) && launcher_present(prefix))
        .then_some(versions)
}

/// Like [`installed_versions`], but also rejects a generation below the baseline.
fn accepted_versions(prefix: &Path) -> Option<RuntimeVersions> {
    installed_versions(prefix).filter(RuntimeVersions::meets_baseline)
}

fn tool(name: &str) -> Result<PathBuf> {
    crate::sidecar::manifest_sidecar::which_on_path(name)
        .with_context(|| format!("{name} is required to validate the managed Pi runtime"))
}

async fn checked_status(command: &mut tokio::process::Command, timeout: Duration) -> Result<()> {
    prepare_command(command);
    let mut child = command.spawn()?;
    let scope = ContainedProcessLease::attach(&child)?;
    let result = tokio::time::timeout(timeout, async {
        while scope.active_processes()? != 0 {
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        Ok::<(), anyhow::Error>(())
    })
    .await
    .context("managed Pi runtime command timed out")
    .and_then(|result| result);
    scope.terminate_and_wait().context(UnverifiedProcessDrain)?;
    drop(scope);
    let status = child.wait().await?;
    result?;
    ensure!(
        status.success(),
        "managed Pi runtime command failed: {status}"
    );
    Ok(())
}

fn valid_initialize_response(value: &serde_json::Value) -> bool {
    value.get("id").and_then(|id| id.as_u64()) == Some(1)
        && value.get("error").is_none()
        && value
            .pointer("/result/protocolVersion")
            .and_then(|v| v.as_u64())
            == Some(1)
}

/// The newest settled engine and bridge, never below the compiled baseline.
/// This is exactly the pair an update installs, so update checks compare
/// against it rather than the unquarantined `latest` dist-tag.
pub async fn latest_versions() -> Result<RuntimeVersions> {
    let client = reqwest::Client::builder()
        .timeout(REGISTRY_TIMEOUT)
        .build()?;
    let (pi, bridge) = tokio::try_join!(
        settled_release(&client, PI_PACKAGE),
        settled_release(&client, BRIDGE_PACKAGE),
    )?;
    Ok(newest_of(pi, bridge))
}

async fn settled_release(client: &reqwest::Client, package: &str) -> Result<String> {
    let url = format!(
        "https://registry.npmjs.org/{}",
        urlencoding::encode(package)
    );
    let packument: serde_json::Value = client
        .get(url)
        .header("Accept", "application/json")
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    newest_settled(&packument, chrono::Utc::now())
        .with_context(|| format!("{package} has no release older than the minimum release age"))
}

/// Newest stable, non-deprecated version published at least
/// [`MINIMUM_RELEASE_AGE`] before `now` and not above the `latest` dist-tag.
fn newest_settled(
    packument: &serde_json::Value,
    now: chrono::DateTime<chrono::Utc>,
) -> Option<String> {
    let latest = semver::Version::parse(packument.pointer("/dist-tags/latest")?.as_str()?).ok()?;
    let times = packument.get("time")?.as_object()?;
    let versions = packument.get("versions")?.as_object()?;
    let cutoff = now - MINIMUM_RELEASE_AGE;
    versions
        .iter()
        .filter(|(_, manifest)| manifest.get("deprecated").is_none())
        .filter_map(|(raw, _)| {
            let version = semver::Version::parse(raw).ok()?;
            let published = times.get(raw)?.as_str()?;
            let published = chrono::DateTime::parse_from_rfc3339(published).ok()?;
            (version.pre.is_empty() && version <= latest && published <= cutoff).then_some(version)
        })
        .max()
        .map(|version| version.to_string())
}

fn newest_of(pi: String, bridge: String) -> RuntimeVersions {
    let pick = |published: String, floor: &str| {
        if version_at_least(&published, floor) {
            published
        } else {
            floor.to_owned()
        }
    };
    RuntimeVersions {
        pi: pick(pi, PI_VERSION),
        bridge: pick(bridge, BRIDGE_VERSION),
    }
}

/// Engine/bridge pair of the active generation, if one is complete.
pub fn active_versions() -> Option<RuntimeVersions> {
    let root = crate::paths::runtime_dir("pi");
    let active = ryu_runtime_install::RuntimeGenerations::new(root)
        .active_dir()
        .ok()?;
    installed_versions(&active)
}

/// Whether a managed Pi runtime was ever installed, complete or not.
fn runtime_present() -> bool {
    let root = crate::paths::runtime_dir("pi");
    root.join("active.json").exists() || root.join("node_modules").exists()
}

/// An installed runtime whose active generation is incomplete, damaged, or
/// below this build's baseline. The update action repairs it.
pub fn needs_repair() -> bool {
    runtime_present()
        && active_versions()
            .filter(RuntimeVersions::meets_baseline)
            .is_none()
}

fn auto_update_disabled() -> bool {
    std::env::var("RYU_PI_AUTO_UPDATE")
        .is_ok_and(|value| matches!(value.trim(), "0" | "off" | "false"))
}

/// Keep the managed Pi engine and its ACP bridge on their newest releases, the
/// way registry ACP bridges re-resolve `@latest` on every spawn. Only an
/// already-installed runtime is updated, or repaired when its active generation
/// is damaged; first install stays with onboarding.
pub fn spawn_auto_update() {
    if auto_update_disabled() {
        tracing::info!("managed Pi: auto-update disabled by RYU_PI_AUTO_UPDATE");
        return;
    }
    tokio::spawn(async {
        tokio::time::sleep(AUTO_UPDATE_DELAY).await;
        loop {
            if runtime_present() {
                if let Err(error) = ensure_managed_pi(true).await {
                    tracing::warn!(error = %format!("{error:#}"), "managed Pi: auto-update skipped; keeping the active runtime");
                }
            }
            tokio::time::sleep(AUTO_UPDATE_INTERVAL).await;
        }
    });
}

/// Remove generations that are neither active nor the rollback target. Run at
/// startup only, before any Pi process can hold a retired generation open.
pub fn prune_generations() {
    let root = crate::paths::runtime_dir("pi");
    match ryu_runtime_install::RuntimeGenerations::new(root).prune_inactive() {
        Ok(0) => {}
        Ok(removed) => tracing::info!(removed, "managed Pi: pruned inactive runtime generations"),
        Err(error) => {
            tracing::warn!(%error, "managed Pi: could not prune inactive runtime generations")
        }
    }
}

pub async fn initialize(nonce: Option<String>) -> Result<()> {
    let provisional = nonce.is_some();
    let _ = NONCE.set(nonce);
    if provisional {
        ensure_managed_pi(false).await?;
    }
    READY.store(true, Ordering::Release);
    Ok(())
}
