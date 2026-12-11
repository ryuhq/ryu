//! Readiness probes for a managed Pi generation.
// test-exempt: moved verbatim out of required_update_runtime.rs; tests in required_update_runtime/tests.rs.
use super::*;

/// Load engine modules and create an isolated local ACP session. No prompt or
/// provider request is sent by this probe.
pub(super) async fn validate(prefix: &Path) -> Result<()> {
    let versions = accepted_versions(prefix).with_context(|| {
        format!("managed Pi runtime is incomplete or older than {PI_PACKAGE}@{PI_VERSION} / {BRIDGE_PACKAGE}@{BRIDGE_VERSION}")
    })?;
    // `providers/all` is the surface the OAuth login bridge (`pi_oauth_login.mjs`)
    // drives, so an engine update that moves it is rejected here, not at sign-in.
    let mut imports = tokio::process::Command::new(tool("bun")?);
    imports.args(["-e", "await import('@earendil-works/pi-ai'); await import('@earendil-works/pi-coding-agent'); const { builtinProviders } = await import('@earendil-works/pi-ai/providers/all'); if (typeof builtinProviders !== 'function') throw new Error('builtinProviders missing');"])
        .current_dir(prefix).stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null())
        .kill_on_drop(true).no_window();
    checked_status(&mut imports, PROBE_TIMEOUT).await?;
    #[cfg(windows)]
    let mut launcher = tokio::process::Command::new(prefix.join("node_modules/.bin/pi.exe"));
    #[cfg(not(windows))]
    let mut launcher = tokio::process::Command::new(pi_launcher(prefix));
    launcher
        .arg("--version")
        .current_dir(prefix)
        .env("PI_CODING_AGENT_DIR", prefix.join("probe-config"))
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .no_window();
    prepare_command(&mut launcher);
    let mut child = launcher.spawn()?;
    let output = child.stdout.take().context("missing Pi version output")?;
    let scope = ContainedProcessLease::attach(&child)?;
    let launch_result = tokio::time::timeout(PROBE_TIMEOUT, async {
        let mut bytes = Vec::new();
        tokio::io::AsyncReadExt::read_to_end(
            &mut tokio::io::AsyncReadExt::take(output, 65537),
            &mut bytes,
        )
        .await?;
        ensure!(bytes.len() <= 65536, "oversized Pi version output");
        ensure!(
            String::from_utf8(bytes)?
                .split_whitespace()
                .any(|part| part.trim_start_matches('v') == versions.pi),
            "managed Pi launcher reports a different dependency version"
        );
        Ok::<(), anyhow::Error>(())
    })
    .await
    .context("managed Pi launcher validation timed out")
    .and_then(|result| result);
    scope.terminate_and_wait().context(UnverifiedProcessDrain)?;
    drop(scope);
    let status = child.wait().await?;
    launch_result?;
    ensure!(status.success(), "managed Pi launcher failed");
    check_shipped_extensions(prefix).await?;
    let probe_dir = tempfile::Builder::new()
        .prefix(".ryu runtime probe ")
        .tempdir_in(prefix)?;
    let probe_config = probe_dir.path().join("config");
    std::fs::create_dir_all(&probe_config)?;
    std::fs::write(probe_config.join("models.json"), br#"{"providers":{"ryu-probe":{"baseUrl":"http://127.0.0.1:1","api":"openai-completions","apiKey":"not-a-credential","models":[{"id":"probe","name":"Local readiness probe","reasoning":false,"input":["text"],"cost":{"input":0,"output":0,"cacheRead":0,"cacheWrite":0},"contextWindow":4096,"maxTokens":256}]}}}"#)?;
    std::fs::write(probe_config.join("settings.json"), br#"{"defaultProvider":"ryu-probe","defaultModel":"probe","quietStartup":true,"skills":["!**"]}"#)?;
    let mut command = tokio::process::Command::new(tool("node")?);
    command
        .arg(process_path_argument(&bridge_entry(prefix)))
        .current_dir(probe_dir.path())
        .env("PI_CODING_AGENT_DIR", process_path_argument(&probe_config))
        .env(
            "PI_ACP_PI_COMMAND",
            process_path_argument(&prefix.join("node_modules/.bin").join(if cfg!(windows) {
                "pi.cmd"
            } else {
                "pi"
            })),
        )
        .stdin(std::process::Stdio::piped())
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true)
        .no_window();
    prepare_command(&mut command);
    let mut child = command.spawn()?;
    let mut input = child.stdin.take().context("missing ACP probe stdin")?;
    let output = child.stdout.take().context("missing ACP probe stdout")?;
    let scope = ContainedProcessLease::attach(&child)?;
    let result = tokio::time::timeout(PROBE_TIMEOUT, async {
        input.write_all(b"{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\",\"params\":{\"protocolVersion\":1,\"clientCapabilities\":{},\"clientInfo\":{\"name\":\"ryu-update-probe\",\"version\":\"1\"}}}\n").await?;
        input.flush().await?;
        let mut output = BufReader::new(output);
        let mut line = Vec::new();
        let mut wanted_id = 1;
        loop {
            line.clear();
            // ACP is newline framed; bound diagnostic/output memory as well as time.
            let count = tokio::io::AsyncReadExt::take(&mut output, 65537).read_until(b'\n', &mut line).await?;
            ensure!(count != 0 && line.len() <= 65536, "missing or oversized ACP initialization response");
            let response: serde_json::Value = serde_json::from_slice(&line)?;
            if response.get("id").and_then(|id| id.as_u64()) == Some(wanted_id) {
                if wanted_id == 1 {
                    ensure!(valid_initialize_response(&response), "managed ACP bridge initialization failed");
                    let request = serde_json::json!({"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":process_path_argument(probe_dir.path()),"mcpServers":[]}});
                    input.write_all(format!("{request}\n").as_bytes()).await?;
                    input.flush().await?;
                    wanted_id = 2;
                } else {
                    ensure!(response.get("error").is_none() && response.pointer("/result/sessionId").and_then(|id| id.as_str()).is_some_and(|id| !id.is_empty()), "managed Pi/ACP session readiness failed: {response}");
                    // EOF invokes the pinned bridge's dispose path, stopping Pi.
                    input.shutdown().await?;
                    drop(input);
                    return Ok::<(), anyhow::Error>(());
                }
            }
        }
    }).await.context("managed ACP bridge initialization timed out").and_then(|result| result);
    if let Err(error) = scope.terminate_and_wait().context(UnverifiedProcessDrain) {
        return Err(retain_unverified_directory(probe_dir, error));
    }
    drop(scope);
    let _ = child.wait().await?;
    result
}

/// Make sure a validated managed Pi generation is active.
///
/// `update == false` keeps any complete generation at or above the compiled
/// baseline and only installs when none exists. `update == true` resolves the
/// newest published engine and bridge and stages them unless the active
/// generation already holds that exact pair. A staged generation is published
/// only after [`validate`] passes, so a broken release leaves the previous
/// generation running.
/// Reject an engine that cannot load every Pi extension Ryu ships. An update
/// that removes or renames an extension API would otherwise only surface when a
/// conversation starts.
async fn check_shipped_extensions(prefix: &Path) -> Result<()> {
    check_extensions(prefix, crate::pi_config::shipped_pi_extensions()).await
}

pub(super) async fn check_extensions(prefix: &Path, extensions: Vec<(String, &str)>) -> Result<()> {
    let probe_dir = tempfile::Builder::new()
        .prefix(".ryu extension probe ")
        .tempdir_in(prefix)?;
    let result = async {
        let root = probe_dir.path();
        let config = root.join("config");
        let cwd = root.join("cwd");
        std::fs::create_dir_all(&config)?;
        std::fs::create_dir_all(&cwd)?;
        let mut files = Vec::new();
        for (index, (name, source)) in extensions.into_iter().enumerate() {
            let directory = root.join("extensions").join(index.to_string());
            std::fs::create_dir_all(&directory)?;
            let file = directory.join(name);
            std::fs::write(&file, source)?;
            files.push(process_path_argument(&file));
        }
        let script = root.join("probe.mjs");
        std::fs::write(&script, EXTENSION_PROBE)?;
        let mut command = tokio::process::Command::new(tool("node")?);
        command
            .arg(process_path_argument(&script))
            .arg(process_path_argument(&cwd))
            .arg(process_path_argument(&config))
            .args(files)
            .current_dir(root)
            .env("PI_CODING_AGENT_DIR", process_path_argument(&config))
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .kill_on_drop(true)
            .no_window();
        if let Err(error) = checked_status(&mut command, PROBE_TIMEOUT).await {
            let mut detail = std::fs::read_to_string(root.join("errors.txt")).unwrap_or_default();
            if detail.len() > EXTENSION_ERROR_LIMIT {
                let end = detail.floor_char_boundary(EXTENSION_ERROR_LIMIT);
                detail.truncate(end);
            }
            return Err(error.context(format!(
                "managed Pi cannot load Ryu's Pi extensions: {}",
                detail.trim()
            )));
        }
        Ok::<(), anyhow::Error>(())
    }
    .await;
    result.map_err(|error| retain_unverified_directory(probe_dir, error))
}
