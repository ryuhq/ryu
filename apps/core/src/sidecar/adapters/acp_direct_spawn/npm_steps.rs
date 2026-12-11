//! The real install steps: `npm pack`, `npm install` of the checked tarball,
//! and the ACP `initialize` probe. Every step has a time limit and runs in a
//! contained process tree, so a wedged registry or a hung agent ends the
//! install instead of holding it open.

use anyhow::Context as _;
use ryu_runtime_install::contained_process::{prepare_command, ContainedProcessLease};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use super::*;
use crate::sidecar::agents::acp_registry::pins::PinnedSpec;
use crate::win_process::NoWindow;

/// Download of one package tarball.
pub(crate) const FETCH_TIMEOUT: Duration = Duration::from_secs(120);
/// `npm install` of the tarball and its dependencies.
pub(crate) const INSTALL_TIMEOUT: Duration = Duration::from_secs(300);
/// The staged agent must answer `initialize` within this time.
pub(crate) const VALIDATE_TIMEOUT: Duration = Duration::from_secs(30);

const INITIALIZE_REQUEST: &[u8] = b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":1,\"clientCapabilities\":{},\"clientInfo\":{\"name\":\"ryu-install-probe\",\"version\":\"1\"}}}\n";
/// Upper bound for one line of agent output read by the probe.
const MAX_LINE: usize = 65536;

/// A step ran past its time limit.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct StepTimeout {
    pub(crate) step: String,
    pub(crate) seconds: u64,
}

impl std::fmt::Display for StepTimeout {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{} did not finish within {} seconds",
            self.step, self.seconds
        )
    }
}

impl std::error::Error for StepTimeout {}

/// The agent answered `initialize` with a protocol version Ryu does not speak.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProtocolMismatch {
    pub(crate) offered: String,
}

impl std::fmt::Display for ProtocolMismatch {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "the agent answered with ACP protocol version {}, Ryu speaks version 1",
            self.offered
        )
    }
}

impl std::error::Error for ProtocolMismatch {}

/// `sha512-<base64>` of a file, the form npm calls integrity.
pub(super) fn sha512_integrity(path: &Path) -> anyhow::Result<String> {
    use base64::Engine as _;
    use sha2::Digest as _;
    use std::io::Read as _;
    let mut file = std::fs::File::open(path)
        .with_context(|| format!("open the downloaded tarball {}", path.display()))?;
    let mut hasher = sha2::Sha512::new();
    let mut buffer = vec![0_u8; 64 * 1024];
    loop {
        let read = file.read(&mut buffer)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(format!(
        "sha512-{}",
        base64::engine::general_purpose::STANDARD.encode(hasher.finalize())
    ))
}

/// Read an `initialize` answer: the agent must not report an error and must
/// select protocol version 1. Its `agentInfo` is optional.
pub(super) fn parse_initialize_response(
    response: &serde_json::Value,
) -> anyhow::Result<AgentIdentity> {
    if let Some(error) = response.get("error") {
        anyhow::bail!("the agent refused initialize: {error}");
    }
    let offered = response.pointer("/result/protocolVersion");
    if offered.and_then(serde_json::Value::as_u64) != Some(1) {
        return Err(anyhow::Error::new(ProtocolMismatch {
            offered: offered.map_or_else(|| "none".to_owned(), ToString::to_string),
        }));
    }
    let field = |name: &str| {
        response
            .pointer(&format!("/result/agentInfo/{name}"))
            .and_then(serde_json::Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
            .map(str::to_owned)
    };
    Ok(AgentIdentity {
        name: field("name"),
        version: field("version"),
    })
}

/// Run `command` to its end inside a contained process tree, or stop the whole
/// tree at `timeout`.
async fn run_contained(
    mut command: tokio::process::Command,
    timeout: Duration,
    step: &str,
) -> anyhow::Result<()> {
    prepare_command(&mut command);
    let mut child = command.spawn().with_context(|| format!("start {step}"))?;
    let scope = ContainedProcessLease::attach(&child)?;
    let waited = tokio::time::timeout(timeout, async {
        while scope.active_processes()? != 0 {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        Ok::<(), anyhow::Error>(())
    })
    .await;
    let drained = scope.terminate_and_wait();
    drop(scope);
    let status = child.wait().await?;
    match waited {
        Err(_) => {
            return Err(anyhow::Error::new(StepTimeout {
                step: step.to_owned(),
                seconds: timeout.as_secs(),
            }))
        }
        Ok(result) => result?,
    }
    drained.with_context(|| format!("stop the process tree of {step}"))?;
    if !status.success() {
        anyhow::bail!("{step} failed: {status}");
    }
    Ok(())
}

fn error_tail(log: &Path) -> String {
    let text = std::fs::read_to_string(log).unwrap_or_default();
    let tail: Vec<&str> = text.lines().rev().take(3).collect();
    tail.into_iter().rev().collect::<Vec<_>>().join(" ")
}

/// `npm pack <spec>` into `dir`; returns the one tarball it wrote. For a
/// registry spec that file is the registry's own tarball, byte for byte.
pub(super) async fn npm_pack(spec: &str, dir: &Path, timeout: Duration) -> anyhow::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let log = dir.join("npm-pack.log");
    let mut command = npm_command();
    scrub_installer_env(&mut command, std::env::vars_os());
    command
        .arg("pack")
        .arg(spec)
        .arg("--pack-destination")
        .arg(dir)
        .args(["--ignore-scripts", "--loglevel=error"])
        .current_dir(dir)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::fs::File::create(&log)?);
    let mut command = tokio::process::Command::from(command);
    command.no_window();
    let step = format!("the download of {spec}");
    if let Err(error) = run_contained(command, timeout, &step).await {
        return Err(error.context(error_tail(&log)));
    }
    let mut tarballs = std::fs::read_dir(dir)?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|extension| extension == "tgz"));
    match (tarballs.next(), tarballs.next()) {
        (Some(tarball), None) => Ok(tarball),
        _ => anyhow::bail!("{step} did not leave exactly one tarball"),
    }
}

/// `npm install` of a local tarball into `prefix`, with lifecycle scripts off
/// and a scrubbed environment.
pub(super) async fn npm_install_tarball(
    prefix: &Path,
    tarball: &Path,
    timeout: Duration,
) -> anyhow::Result<()> {
    std::fs::create_dir_all(prefix)?;
    let log = prefix.join("npm-install.log");
    let mut command =
        npm_install_command(prefix, &process_path_argument(tarball), std::env::vars_os());
    command
        .stdout(std::process::Stdio::null())
        .stderr(std::fs::File::create(&log)?);
    let mut command = tokio::process::Command::from(command);
    command.no_window();
    let result = run_contained(command, timeout, "the agent install").await;
    let detail = error_tail(&log);
    let _ = std::fs::remove_file(&log);
    result.map_err(|error| error.context(detail))
}

/// Start `node <bin> <args>` the way a session does, send `initialize`, and
/// return what the agent says it is. Nothing else is sent, and the whole
/// process tree is stopped afterwards.
pub(super) async fn acp_initialize_probe(
    node: &Path,
    bin: &Path,
    launch: &LaunchShape,
    prefix: &Path,
    timeout: Duration,
) -> anyhow::Result<AgentIdentity> {
    let cwd = tempfile::Builder::new()
        .prefix("ryu-probe-")
        .tempdir_in(prefix)?;
    let mut command = tokio::process::Command::new(node);
    command
        .arg(process_path_argument(bin))
        .args(&launch.args)
        .current_dir(cwd.path())
        .env_clear();
    for (name, value) in std::env::vars_os() {
        if name.to_str().is_some_and(installer_env_allowed) {
            command.env(name, value);
        }
    }
    for (name, value) in &launch.env {
        command.env(name, value);
    }
    let inherited = std::env::var_os("PATH").unwrap_or_default();
    let bin_dir = prefix.join("node_modules").join(".bin");
    if let Ok(path) =
        std::env::join_paths(std::iter::once(bin_dir).chain(std::env::split_paths(&inherited)))
    {
        command.env("PATH", path);
    }
    command
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .no_window();
    prepare_command(&mut command);
    let mut child = command.spawn().context("start the agent for validation")?;
    let mut input = child.stdin.take().context("missing probe stdin")?;
    let output = child.stdout.take().context("missing probe stdout")?;
    let scope = ContainedProcessLease::attach(&child)?;
    let answered: Result<anyhow::Result<AgentIdentity>, tokio::time::error::Elapsed> =
        tokio::time::timeout(timeout, async {
            input.write_all(INITIALIZE_REQUEST).await?;
            input.flush().await?;
            let mut output = BufReader::new(output);
            let mut line = Vec::new();
            loop {
                line.clear();
                let count = tokio::io::AsyncReadExt::take(&mut output, MAX_LINE as u64 + 1)
                    .read_until(b'\n', &mut line)
                    .await?;
                if count == 0 {
                    anyhow::bail!("the agent closed its output before it answered initialize");
                }
                if line.len() > MAX_LINE {
                    anyhow::bail!(
                        "the agent wrote an oversized line before it answered initialize"
                    );
                }
                // Agents may print banners; only the JSON-RPC answer to id 1 counts.
                let Ok(response) = serde_json::from_slice::<serde_json::Value>(&line) else {
                    continue;
                };
                if response.get("id").and_then(serde_json::Value::as_u64) == Some(1) {
                    return parse_initialize_response(&response);
                }
            }
        })
        .await;
    drop(input);
    let drained = scope.terminate_and_wait();
    drop(scope);
    let _ = child.wait().await;
    let identity = match answered {
        Err(_) => {
            return Err(anyhow::Error::new(StepTimeout {
                step: "the agent's answer to initialize".to_owned(),
                seconds: timeout.as_secs(),
            }))
        }
        Ok(identity) => identity?,
    };
    drained.context("stop the validated agent's process tree")?;
    Ok(identity)
}

pub(super) fn block_on<T>(
    future: impl std::future::Future<Output = anyhow::Result<T>>,
) -> anyhow::Result<T> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .context("start the install runtime")?
        .block_on(future)
}

/// The steps a real install runs. Call them from a plain thread, never from
/// inside an async task: each one drives its own small runtime.
pub(super) struct NpmSteps;

impl InstallSteps for NpmSteps {
    fn fetch(&self, pinned: &PinnedSpec, dir: &Path) -> anyhow::Result<PathBuf> {
        block_on(npm_pack(&pinned.spec(), dir, FETCH_TIMEOUT))
    }

    fn install(&self, prefix: &Path, tarball: &Path) -> anyhow::Result<()> {
        block_on(npm_install_tarball(prefix, tarball, INSTALL_TIMEOUT))
    }

    fn validate(
        &self,
        prefix: &Path,
        bin: &Path,
        launch: &LaunchShape,
    ) -> anyhow::Result<AgentIdentity> {
        let node = node_binary().context("node is required to validate an agent install")?;
        block_on(acp_initialize_probe(
            &node,
            bin,
            launch,
            prefix,
            VALIDATE_TIMEOUT,
        ))
    }
}
