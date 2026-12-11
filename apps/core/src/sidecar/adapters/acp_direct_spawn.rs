//! Start npm-distributed ACP agents directly instead of through `npx`, at the
//! exact version the agent lock file pins.
//!
//! Most ACP spawn declarations are `npx -y <package>@<version> …`, wrapped in
//! `cmd /c` on Windows. Every thread start through `npx` pays for two
//! `cmd.exe`s and an `npm exec` node process that stay resident as the agent's
//! parents (~80 MB and ~0.9 s of startup measured per Claude thread). This
//! module keeps one Ryu-owned install per package and rewrites the parsed stdio
//! declaration to `node <bin.js> …`.
//!
//! Which version runs is decided by the lock file
//! ([`pins`](crate::sidecar::agents::acp_registry::pins)), never by a `latest`
//! tag: a package with a lock row runs at that row's version, a package the ACP
//! registry names with an exact version runs at that version, and a floating
//! spec a user wrote for their own agent is left to `npx` exactly as declared
//! (Ryu neither installs nor pins it).
//!
//! The rewrite happens only on the structured stdio value right before spawn.
//! The declaration string that the rest of the adapter matches on
//! (`claude-agent-acp`, `pi-acp`, `PI_CODING_AGENT_DIR`, …) is never changed.
//!
//! An install is staged in a new folder, its tarball hash is compared with the
//! lock row, and the agent must answer ACP `initialize` before new sessions
//! start from it (`staged.rs`). Until that has happened a start uses the copy
//! that worked before (also one an older build installed), or, when there is
//! none, the declared `npx` launch at the pinned version.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, SystemTime};

use agent_client_protocol::schema::v1::{EnvVariable, McpServerStdio};

use crate::sidecar::agents::acp_registry::pins::{self, PinnedSpec};

mod install;
mod npm_steps;
mod parse;
mod staged;
mod store;

use install::*;
use npm_steps::*;
pub(crate) use npm_steps::{
    ProtocolMismatch, StepTimeout, FETCH_TIMEOUT, INSTALL_TIMEOUT, VALIDATE_TIMEOUT,
};
pub(crate) use parse::*;
use staged::*;
pub(crate) use staged::{AgentIdentity, HashMismatch, LaunchShape, SessionLease};
use store::*;

const CURRENT_FILE: &str = "current";

/// An `npx` invocation recovered from a parsed ACP stdio declaration.
#[derive(Debug, Clone, PartialEq, Eq)]
struct NpxInvocation {
    /// `set NAME=value&&` assignments from a Windows `cmd /c` wrapper.
    env: Vec<(String, String)>,
    spec: String,
    args: Vec<String>,
}

impl NpxInvocation {
    fn launch_shape(&self) -> LaunchShape {
        LaunchShape {
            args: self.args.clone(),
            env: self.env.clone(),
        }
    }
}

fn store_root() -> PathBuf {
    crate::paths::runtime_dir("acp-npm")
}

fn direct_spawn_disabled() -> bool {
    std::env::var_os("RYU_ACP_DIRECT_SPAWN").is_some_and(|value| value == "0")
}

/// Ryu will not start this package: what the registry served is not what the
/// lock file pins, and no earlier copy is installed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PinRefused {
    pub(crate) spec: String,
    pub(crate) reason: String,
}

impl std::fmt::Display for PinRefused {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "Ryu did not start {}: {}",
            self.spec, self.reason
        )
    }
}

impl std::error::Error for PinRefused {}

/// Rewrite an `npx`-launched ACP declaration to run Ryu's installed copy with
/// `node`, at the pinned version. A launch that is not an npm package Ryu pins
/// comes back unchanged. The only error is a package whose download did not
/// match its pinned hash and that has no earlier copy to run.
pub(crate) fn resolve_direct_stdio(stdio: McpServerStdio) -> anyhow::Result<McpServerStdio> {
    let Some(invocation) = parse_npx_invocation(&stdio) else {
        return Ok(stdio);
    };
    // A floating spec nothing pins is the user's own launch: left as declared.
    let Ok(pinned) = pins::resolve_npm_spec(&invocation.spec) else {
        return Ok(stdio);
    };
    let node = if direct_spawn_disabled() {
        None
    } else {
        node_binary()
    };
    let Some(node) = node else {
        return Ok(pin_declared_spec(stdio, &invocation, &pinned));
    };
    let root = store_root();
    resolve_in_store(stdio, &invocation, &pinned, &node, &root)
}

fn resolve_in_store(
    stdio: McpServerStdio,
    invocation: &NpxInvocation,
    pinned: &PinnedSpec,
    node: &Path,
    root: &Path,
) -> anyhow::Result<McpServerStdio> {
    let (choice, install) = choose_copy(root, pinned, now_secs(), &sessions_running);
    if install {
        schedule_install(
            root.to_path_buf(),
            pinned.clone(),
            invocation.launch_shape(),
        );
    }
    match choice {
        CopyChoice::Use(copy) => Ok(rewrite(stdio, invocation, node, &copy.install)),
        CopyChoice::Declared => Ok(pin_declared_spec(stdio, invocation, pinned)),
        CopyChoice::Refused(reason) => Err(anyhow::Error::new(PinRefused {
            spec: pinned.spec(),
            reason,
        })),
    }
}

/// Put the pinned `name@version` where the declaration named the package, so a
/// launch that still goes through `npx` cannot resolve a newer release.
fn pin_declared_spec(
    mut stdio: McpServerStdio,
    invocation: &NpxInvocation,
    pinned: &PinnedSpec,
) -> McpServerStdio {
    let exact = pinned.spec();
    if invocation.spec == exact {
        return stdio;
    }
    for arg in &mut stdio.args {
        if arg.split(' ').any(|token| token == invocation.spec) {
            *arg = arg
                .split(' ')
                .map(|token| {
                    if token == invocation.spec {
                        exact.as_str()
                    } else {
                        token
                    }
                })
                .collect::<Vec<_>>()
                .join(" ");
        }
    }
    stdio
}

/// The pinned package and launch shape of a spawn declaration, when it is an
/// npm launch Ryu installs itself.
pub(crate) fn pinned_launch_of(spawn_cmd: &str) -> Option<(PinnedSpec, LaunchShape)> {
    let (_, invocation) = npm_launch_of(spawn_cmd)?;
    let pinned = pins::resolve_npm_spec(&invocation.spec).ok()?;
    Some((pinned, invocation.launch_shape()))
}

/// Stage and validate the pinned copy for `spawn_cmd` now, and wait for it.
/// `Ok(None)` when the launch is not an npm package Ryu installs. The install
/// runs on its own thread, so this may be awaited from any task.
pub(crate) async fn ensure_pinned_installed(spawn_cmd: &str) -> anyhow::Result<Option<String>> {
    let Some((pinned, launch)) = pinned_launch_of(spawn_cmd) else {
        return Ok(None);
    };
    let (done, result) = tokio::sync::oneshot::channel();
    let root = store_root();
    std::thread::Builder::new()
        .name("acp-npm-install".to_owned())
        .spawn(move || {
            let installed =
                install_if_needed(&root, &pinned, &launch, &NpmSteps).map(|copy| copy.version);
            let _ = done.send(installed);
        })?;
    result
        .await
        .map_err(|_| anyhow::anyhow!("the agent install stopped before it finished"))?
        .map(Some)
}

/// The version of Ryu's own copy of `package` that new sessions start from.
pub(crate) fn installed_version(package: &str) -> Option<String> {
    let root = store_root();
    let store = PackageStore::new(&root, package);
    store
        .current()
        .or_else(|| store.legacy(&root))
        .map(|copy| copy.version)
}

/// What the agent in Ryu's own copy of `package` called itself when the
/// install was validated.
pub(crate) fn installed_identity(package: &str) -> Option<AgentIdentity> {
    let store = PackageStore::new(&store_root(), package);
    let record = store.record(&store.current()?)?;
    Some(AgentIdentity {
        name: record.agent_name,
        version: record.agent_version,
    })
}

/// Read declared environment even when an npm install has not completed or
/// direct spawn is disabled. Reuse the same Windows wrapper parser as launch.
pub(crate) fn declared_environment(stdio: &McpServerStdio) -> Vec<(String, String)> {
    let mut environment: Vec<_> = stdio
        .env
        .iter()
        .map(|variable| (variable.name.clone(), variable.value.clone()))
        .collect();
    if let Some(invocation) = parse_npx_invocation(stdio) {
        environment.extend(invocation.env);
    }
    environment
}

fn rewrite(
    mut stdio: McpServerStdio,
    invocation: &NpxInvocation,
    node: &Path,
    install: &InstalledBin,
) -> McpServerStdio {
    stdio.command = node.to_path_buf();
    let mut args = Vec::with_capacity(invocation.args.len() + 1);
    args.push(process_path_argument(&install.bin));
    args.extend(invocation.args.iter().cloned());
    stdio.args = args;
    for (name, value) in &invocation.env {
        upsert_env(&mut stdio.env, name, value.clone());
    }
    // pi-acp passes this generated path to child_process.spawn. Windows
    // verbatim paths break its batch-shim handling just as they break Node's
    // script lookup. Other environment values remain literal.
    #[cfg(windows)]
    if let Some(variable) = stdio
        .env
        .iter_mut()
        .find(|variable| variable.name == "PI_ACP_PI_COMMAND")
    {
        variable.value = process_path_argument(Path::new(&variable.value));
    }
    // `npx` puts the package's `.bin` first on PATH; keep that for bins that
    // start sibling bins by name.
    let bin_dir = install.prefix.join("node_modules").join(".bin");
    let inherited = std::env::var_os("PATH").unwrap_or_default();
    let path =
        std::env::join_paths(std::iter::once(bin_dir).chain(std::env::split_paths(&inherited)))
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|_| inherited.to_string_lossy().into_owned());
    upsert_env(&mut stdio.env, "PATH", path);
    stdio
}

/// Keep Windows canonical paths inside Rust, but pass ordinary drive/UNC paths
/// to Node. Each path stays one argument, without shell quoting or splitting.
pub(crate) fn process_path_argument(path: &Path) -> String {
    let value = path.to_string_lossy();
    #[cfg(windows)]
    {
        normalize_windows_process_path(&value)
    }
    #[cfg(not(windows))]
    {
        value.into_owned()
    }
}

#[cfg(any(windows, test))]
fn normalize_windows_process_path(value: &str) -> String {
    if let Some(unc) = value.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{unc}");
    }
    if let Some(drive) = value.strip_prefix(r"\\?\") {
        let bytes = drive.as_bytes();
        if bytes.len() >= 3
            && bytes[0].is_ascii_alphabetic()
            && bytes[1] == b':'
            && bytes[2] == b'\\'
        {
            return drive.to_owned();
        }
    }
    value.to_owned()
}

fn upsert_env(env: &mut Vec<EnvVariable>, name: &str, value: String) {
    if let Some(existing) = env
        .iter_mut()
        .find(|entry| entry.name.eq_ignore_ascii_case(name))
    {
        existing.value = value;
    } else {
        env.push(EnvVariable::new(name, value));
    }
}

fn node_binary() -> Option<PathBuf> {
    static NODE: OnceLock<Option<PathBuf>> = OnceLock::new();
    NODE.get_or_init(|| super::acp::resolve_in_path("node"))
        .clone()
}

#[cfg(test)]
mod tests;
