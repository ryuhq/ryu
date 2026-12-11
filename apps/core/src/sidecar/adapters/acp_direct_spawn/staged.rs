//! Staged install of one pinned agent package.
//!
//! The steps mirror the managed Pi runtime: install into a new folder, check
//! the tarball hash against the lock file, check the installed tree, start the
//! agent and wait for its ACP `initialize` answer, and only then let new
//! sessions start from the folder. A failure leaves the copy that was running
//! before untouched. The folder is not switched while a session of the same
//! agent runs; it waits as `pending` and is switched at the next start.

use std::collections::{HashMap, HashSet};
use std::sync::Mutex;

use super::*;
use crate::sidecar::agents::acp_registry::pins::{version_at_least, PinnedSpec};

/// How the agent is started, so validation starts it the same way.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct LaunchShape {
    pub(crate) args: Vec<String>,
    /// Variables the launch declaration itself sets (`set NAME=value&&`).
    pub(crate) env: Vec<(String, String)>,
}

/// Who the agent said it is when it answered `initialize`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub(crate) struct AgentIdentity {
    pub(crate) name: Option<String>,
    pub(crate) version: Option<String>,
}

/// The parts of an install that touch the network or start a process. Tests
/// replace them; [`NpmSteps`] is the real set.
pub(super) trait InstallSteps {
    /// Download the package tarball into `dir` and return its path.
    fn fetch(&self, pinned: &PinnedSpec, dir: &Path) -> anyhow::Result<PathBuf>;
    /// Install the tarball and its dependencies under `prefix`.
    fn install(&self, prefix: &Path, tarball: &Path) -> anyhow::Result<()>;
    /// Start the installed agent and wait for its `initialize` answer.
    fn validate(
        &self,
        prefix: &Path,
        bin: &Path,
        launch: &LaunchShape,
    ) -> anyhow::Result<AgentIdentity>;
}

/// The downloaded tarball is not the one the lock file pins.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct HashMismatch {
    pub(crate) spec: String,
    pub(crate) expected: String,
    pub(crate) actual: String,
}

impl std::fmt::Display for HashMismatch {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{} does not match its pinned hash (expected {}, downloaded {})",
            self.spec, self.expected, self.actual
        )
    }
}

impl std::error::Error for HashMismatch {}

/// The package has no plain Node entry point, so it cannot be started directly.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct NoNodeBin(pub(super) String);

impl std::fmt::Display for NoNodeBin {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(formatter, "{} has no Node bin to run directly", self.0)
    }
}

impl std::error::Error for NoNodeBin {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum InstallOutcome {
    /// New sessions start from this copy.
    Activated(InstalledCopy),
    /// Validated, and waiting for the agent's running sessions to end.
    Pending(InstalledCopy),
}

fn live_sessions() -> &'static Mutex<HashMap<String, usize>> {
    static LIVE: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
    LIVE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Held by a running agent instance. While one exists for a package, a newly
/// installed copy of that package is not switched in.
#[derive(Debug)]
pub(crate) struct SessionLease {
    package: Option<String>,
}

impl SessionLease {
    /// A lease for the npm package `spawn_cmd` launches. Launches that are not
    /// an npm package Ryu installs hold nothing.
    pub(crate) fn for_spawn(spawn_cmd: &str) -> Self {
        Self::for_package(npm_launch_of(spawn_cmd).map(|(name, _)| name))
    }

    pub(super) fn for_package(package: Option<String>) -> Self {
        if let Some(name) = package.as_ref() {
            if let Ok(mut live) = live_sessions().lock() {
                *live.entry(name.clone()).or_insert(0) += 1;
            }
        }
        Self { package }
    }
}

impl Drop for SessionLease {
    fn drop(&mut self) {
        let Some(name) = self.package.take() else {
            return;
        };
        if let Ok(mut live) = live_sessions().lock() {
            let ended = match live.get_mut(&name) {
                Some(count) => {
                    *count = count.saturating_sub(1);
                    *count == 0
                }
                None => false,
            };
            if ended {
                live.remove(&name);
            }
        }
    }
}

pub(super) fn sessions_running(package: &str) -> bool {
    live_sessions()
        .lock()
        .is_ok_and(|live| live.get(package).is_some_and(|count| *count > 0))
}

/// The npm package and launch shape of a spawn declaration, when it is an
/// `npx -y <spec>` launch.
pub(super) fn npm_launch_of(spawn_cmd: &str) -> Option<(String, NpxInvocation)> {
    use std::str::FromStr as _;
    let spawn = crate::sidecar::adapters::acp_spawn::AcpSpawn::from_str(spawn_cmd).ok()?;
    let agent_client_protocol::schema::v1::McpServer::Stdio(stdio) = spawn.into_server() else {
        return None;
    };
    let invocation = parse_npx_invocation(&stdio)?;
    let name = package_name(&invocation.spec)?.to_owned();
    Some((name, invocation))
}

fn classify(error: &anyhow::Error) -> FailureKind {
    if error.downcast_ref::<HashMismatch>().is_some() {
        FailureKind::HashMismatch
    } else if error.downcast_ref::<NoNodeBin>().is_some() {
        FailureKind::NoNodeBin
    } else {
        FailureKind::Other
    }
}

fn check_requirements(prefix: &Path, pinned: &PinnedSpec) -> anyhow::Result<()> {
    for required in &pinned.requires {
        let found = package_version(prefix, &required.package);
        let accepted = found
            .as_deref()
            .is_some_and(|version| version_at_least(version, &required.min_version));
        if !accepted {
            anyhow::bail!(
                "{} needs {} {} or newer, found {}",
                pinned.spec(),
                required.package,
                required.min_version,
                found.as_deref().unwrap_or("none")
            );
        }
    }
    Ok(())
}

/// Stage `pinned` in a new folder and switch to it when it passes every check.
/// The copy that was current before stays in place on any failure.
pub(super) fn install_pinned(
    root: &Path,
    pinned: &PinnedSpec,
    launch: &LaunchShape,
    steps: &dyn InstallSteps,
    sessions_running: &dyn Fn(&str) -> bool,
) -> anyhow::Result<InstallOutcome> {
    let store = PackageStore::new(root, &pinned.name);
    let stamp = now_secs();
    let folder = format!("v{}-{stamp}", pinned.version);
    let prefix = store.dir.join(&folder);
    let download = store.dir.join(format!("{folder}.download"));
    let staged = (|| -> anyhow::Result<()> {
        std::fs::create_dir_all(&prefix)?;
        std::fs::create_dir_all(&download)?;
        let tarball = steps.fetch(pinned, &download)?;
        let integrity = sha512_integrity(&tarball)?;
        if let Some(expected) = pinned.integrity.as_deref() {
            if integrity != expected {
                return Err(anyhow::Error::new(HashMismatch {
                    spec: pinned.spec(),
                    expected: expected.to_owned(),
                    actual: integrity,
                }));
            }
        }
        steps.install(&prefix, &tarball)?;
        let installed = package_version(&prefix, &pinned.name);
        if installed.as_deref() != Some(pinned.version.as_str()) {
            anyhow::bail!(
                "the install holds {} {}, not the pinned {}",
                pinned.name,
                installed.as_deref().unwrap_or("nothing"),
                pinned.version
            );
        }
        check_requirements(&prefix, pinned)?;
        let bin = resolve_package_bin(&prefix, &pinned.name)
            .ok_or_else(|| anyhow::Error::new(NoNodeBin(pinned.name.clone())))?;
        let identity = steps.validate(&prefix, &bin, launch)?;
        PackageStore::write_record(
            &prefix,
            &PinRecord {
                package: pinned.name.clone(),
                version: pinned.version.clone(),
                integrity,
                hash_checked: pinned.integrity.is_some(),
                agent_name: identity.name,
                agent_version: identity.version,
                installed_at: stamp,
            },
        )
    })();
    let _ = std::fs::remove_dir_all(&download);
    if let Err(error) = staged {
        let _ = std::fs::remove_dir_all(&prefix);
        store.record_failure(&FailureRecord {
            version: pinned.version.clone(),
            kind: classify(&error),
            reason: format!("{error:#}"),
            at: stamp,
        });
        return Err(error);
    }
    store.clear_failure();
    if sessions_running(&pinned.name) {
        store.set_pending(&folder)?;
        let copy = store
            .pending()
            .ok_or_else(|| anyhow::anyhow!("the staged copy of {} is unreadable", pinned.spec()))?;
        return Ok(InstallOutcome::Pending(copy));
    }
    store.activate(&folder)?;
    store.prune();
    let copy = store
        .current()
        .ok_or_else(|| anyhow::anyhow!("the installed copy of {} is unreadable", pinned.spec()))?;
    Ok(InstallOutcome::Activated(copy))
}

/// What a start may use while the pinned version is, or is not, installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) enum CopyChoice {
    /// Start from this copy.
    Use(InstalledCopy),
    /// Nothing usable is installed; the declared `npx` launch runs, at the
    /// exact pinned version.
    Declared,
    /// The registry served a tarball that is not the pinned one and no earlier
    /// copy can run instead.
    Refused(String),
}

/// Pick the copy a start uses, and whether an install should be started.
/// Switches to a pending copy first when no session of the agent runs.
pub(super) fn choose_copy(
    root: &Path,
    pinned: &PinnedSpec,
    now: u64,
    sessions_running: &dyn Fn(&str) -> bool,
) -> (CopyChoice, bool) {
    let store = PackageStore::new(root, &pinned.name);
    if !sessions_running(&pinned.name) {
        store.activate_pending();
    }
    let current = store.current();
    if let Some(copy) = current.as_ref() {
        if store.is_pinned_copy(copy, pinned) {
            return (CopyChoice::Use(copy.clone()), false);
        }
    }
    let waiting = store
        .pending()
        .is_some_and(|copy| store.is_pinned_copy(&copy, pinned));
    let install = !waiting && store.should_install(&pinned.version, now);
    let fallback = [current, store.previous(), store.legacy(root)]
        .into_iter()
        .flatten()
        .find(|copy| pinned.accepts(&copy.version));
    if let Some(copy) = fallback {
        return (CopyChoice::Use(copy), install);
    }
    match store.failure() {
        Some(failure)
            if failure.kind == FailureKind::HashMismatch && failure.version == pinned.version =>
        {
            (CopyChoice::Refused(failure.reason), install)
        }
        _ => (CopyChoice::Declared, install),
    }
}

fn installs_in_flight() -> &'static Mutex<HashSet<String>> {
    static IN_FLIGHT: OnceLock<Mutex<HashSet<String>>> = OnceLock::new();
    IN_FLIGHT.get_or_init(|| Mutex::new(HashSet::new()))
}

/// One install at a time: they are heavy, and two for the same package would
/// stage the same folder twice.
fn install_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

/// Install `pinned` unless a checked copy of it is already current or pending.
pub(super) fn install_if_needed(
    root: &Path,
    pinned: &PinnedSpec,
    launch: &LaunchShape,
    steps: &dyn InstallSteps,
) -> anyhow::Result<InstalledCopy> {
    let _guard = install_lock()
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let store = PackageStore::new(root, &pinned.name);
    for copy in [store.current(), store.pending()].into_iter().flatten() {
        if store.is_pinned_copy(&copy, pinned) {
            return Ok(copy);
        }
    }
    match install_pinned(root, pinned, launch, steps, &sessions_running)? {
        InstallOutcome::Activated(copy) | InstallOutcome::Pending(copy) => Ok(copy),
    }
}

/// Install in the background for the next start. Tests never reach the network
/// through this path; they call [`install_pinned`] with their own steps.
pub(super) fn schedule_install(root: PathBuf, pinned: PinnedSpec, launch: LaunchShape) {
    if cfg!(test) {
        return;
    }
    let key = spec_key(&pinned.name);
    let claimed = installs_in_flight()
        .lock()
        .map(|mut in_flight| in_flight.insert(key.clone()))
        .unwrap_or(false);
    if !claimed {
        return;
    }
    let release_key = key.clone();
    let spawned = std::thread::Builder::new()
        .name("acp-npm-install".to_owned())
        .spawn(move || {
            let spec = pinned.spec();
            match install_if_needed(&root, &pinned, &launch, &NpmSteps) {
                Ok(copy) => {
                    tracing::info!(%spec, bin = %copy.install.bin.display(), "installed pinned ACP agent");
                }
                Err(error) => {
                    tracing::warn!(%spec, error = %format!("{error:#}"), "pinned ACP agent install failed; the previous copy stays in use");
                }
            }
            if let Ok(mut in_flight) = installs_in_flight().lock() {
                in_flight.remove(&key);
            }
        });
    if spawned.is_err() {
        if let Ok(mut in_flight) = installs_in_flight().lock() {
            in_flight.remove(&release_key);
        }
    }
}
