//! A replaceable local dev listener forwards to a detached immutable execution host.
//! The host remains the sole store, agent, approval, tool and Gateway owner.
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::fs::{File, OpenOptions, TryLockError};
use std::io::Write;
use std::net::{Ipv4Addr, SocketAddr};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use sysinfo::{Pid, System};
use tokio::net::{TcpListener, TcpStream};
use tokio::process::Command;

mod activity;
mod facade;
#[cfg(target_os = "linux")]
mod group_signal;
mod identity;
mod peer;
#[cfg(target_os = "linux")]
mod process_group;
mod record;
mod relay;
mod restart;
mod spawn;
mod stop;

#[cfg(test)]
mod activity_test;
#[cfg(test)]
mod facade_test;
#[cfg(all(test, target_os = "linux"))]
mod group_signal_test;
#[cfg(test)]
mod identity_test;
#[cfg(test)]
mod peer_test;
#[cfg(all(test, target_os = "linux"))]
mod process_group_test;
#[cfg(test)]
mod record_test;
#[cfg(test)]
mod relay_test;
#[cfg(test)]
mod restart_test;
#[cfg(test)]
mod spawn_test;
#[cfg(test)]
mod stop_test;
#[cfg(test)]
mod tests;

pub use activity::*;
pub use facade::*;
#[cfg(target_os = "linux")]
use group_signal::*;
use identity::*;
pub use peer::*;
#[cfg(target_os = "linux")]
use process_group::*;
pub use record::*;
pub use relay::*;
pub use restart::*;
pub use spawn::*;
pub use stop::*;

const WORKER_ENV: &str = "RYU_EXECUTION_WORKER";
const RECORD_VERSION: u32 = 3;
const PROOF_ENV: &str = "RYU_EXECUTION_PROOF_KEY";
const BOOTSTRAP_ENV: &str = "RYU_EXECUTION_BOOTSTRAP_ADDR";
const BOOTSTRAP_NONCE_ENV: &str = "RYU_EXECUTION_BOOTSTRAP_NONCE";
const PUBLIC_BIND_ENV: &str = "RYU_EXECUTION_PUBLIC_BIND";
const STOP_FLAG: &str = "--stop-dev-execution";
const RESTART_FLAG: &str = "--restart-dev-execution";
/// With `--restart-dev-execution`: replace the host now instead of when idle.
const RESTART_NOW_FLAG: &str = "--now";
/// Launcher-only arguments a new host must never inherit.
const LIFECYCLE_FLAGS: [&str; 3] = [STOP_FLAG, RESTART_FLAG, RESTART_NOW_FLAG];
/// How long a restart waits for running turns before replacing the host anyway.
/// Boot recovery then re-runs whatever the replacement interrupted.
const RESTART_IDLE_WAIT_ENV: &str = "RYU_DEV_RESTART_MAX_WAIT_SECS";
const DEFAULT_RESTART_IDLE_WAIT: Duration = Duration::from_secs(30 * 60);
static EXECUTION_IDENTITY: std::sync::OnceLock<WorkerRecord> = std::sync::OnceLock::new();
#[derive(Debug, Clone)]
pub struct ExecutionConfig {
    pub data_dir: PathBuf,
    pub public_bind: SocketAddr,
    pub executable: PathBuf,
    pub args: Vec<OsString>,
}
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct WorkerRecord {
    pub version: u32,
    pub pid: u32,
    pub executable: PathBuf,
    pub start_time: u64,
    pub private_bind: SocketAddr,
    pub data_dir: PathBuf,
    pub public_bind: SocketAddr,
    #[serde(default)]
    pub proof_key: String,
}
/// `<data dir>/runtimes/dev-execution`, the dev execution host's own root.
fn execution_root(data_dir: &Path) -> PathBuf {
    ryu_sidecar_runtime::layout::runtime_dir(data_dir, "dev-execution")
}

fn record_path(data_dir: &Path) -> PathBuf {
    execution_root(data_dir).join("worker.json")
}
