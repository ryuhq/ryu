//! Attaching to the recorded execution host, or starting a new one.
use super::*;

pub(super) struct StartupChild {
    child: tokio::process::Child,
    detached: bool,
}
impl std::ops::Deref for StartupChild {
    type Target = tokio::process::Child;
    fn deref(&self) -> &Self::Target {
        &self.child
    }
}
impl std::ops::DerefMut for StartupChild {
    fn deref_mut(&mut self) -> &mut Self::Target {
        &mut self.child
    }
}
impl Drop for StartupChild {
    fn drop(&mut self) {
        if !self.detached {
            let _ = self.child.start_kill();
        }
    }
}
/// Caller binds the public listener first; the lease also serializes shutdown.
pub async fn ensure_worker(config: &ExecutionConfig) -> Result<WorkerRecord> {
    attach_or_spawn(config, Respawn::Always, Duration::from_secs(15)).await
}
/// When a facade whose host is gone may start a new one.
#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Respawn {
    /// Launch: no receipt, or a dead one, starts a host.
    Always,
    /// A dead host whose receipt remains crashed and is replaced. An explicit
    /// stop removed the receipt and stays stopped: a data-folder move or reset
    /// must not race a host the facade started on its own.
    AfterCrash,
    /// Only adopt a newer live host; never start one.
    Never,
}
/// A running facade whose host is gone. A newer live host (from
/// `--restart-dev-execution`) is adopted; see [`Respawn`] for the rest.
pub(super) async fn reattach_worker(
    config: &ExecutionConfig,
    respawn: Respawn,
) -> Result<WorkerRecord> {
    attach_or_spawn(config, respawn, Duration::from_secs(2)).await
}
pub(super) async fn attach_or_spawn(
    config: &ExecutionConfig,
    respawn: Respawn,
    lease_timeout: Duration,
) -> Result<WorkerRecord> {
    let _lease = lifecycle_lease(&config.data_dir, lease_timeout).await?;
    let record = read_record(&config.data_dir)?;
    if record.is_none() && respawn != Respawn::Always {
        bail!("execution host was stopped explicitly; restart Core to start a new one");
    }
    if let Some(record) = record {
        validate_record(&record, config)?;
        if record.version != RECORD_VERSION && process_generation(record.pid).is_some() {
            bail!("legacy execution host is still running; stop it with the matching previous Core build before upgrading; ownership retained");
        }
        #[cfg(target_os = "linux")]
        if !worker_is_alive(&record) && process_group_has_live_members(record.pid)? {
            bail!("execution leader exited but its process group remains; stop the specific development child tools using operating-system process controls; ownership retained");
        }
        if worker_is_alive(&record) {
            if record.version != RECORD_VERSION {
                bail!(
                    "legacy execution host requires an explicit --stop-dev-execution before upgrading peer authentication"
                );
            }
            // A failed health check never authorizes replacing a busy live host.
            authenticate_worker(&record).await?;
            return Ok(record);
        }
        if respawn == Respawn::Never {
            bail!("execution host stopped; waiting before starting a replacement");
        }
    }
    let root = execution_root(&config.data_dir);
    std::fs::create_dir_all(&root)?;
    let version_dir = root.join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&version_dir)?;
    // Every early return below removes the copy: a start that never publishes
    // ownership must not leave a full executable behind for each crash respawn.
    let mut version_guard = VersionDirGuard(Some(version_dir.clone()));
    let binary = version_dir.join(if cfg!(windows) {
        "ryu-execution-host.exe"
    } else {
        "ryu-execution-host"
    });
    std::fs::copy(&config.executable, &binary).context("copy immutable execution binary")?;
    let binary = std::fs::canonicalize(binary)?;
    let reservation = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let private_bind = reservation.local_addr()?;
    drop(reservation);
    let proof_key = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let bootstrap = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).await?;
    let bootstrap_nonce = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    // The worker logs through Core's rotating, redacting writer
    // (`RYU_CORE_LOG_PATH`); its raw stderr (panics, early failures) appends to
    // the same owner-only file. Nothing else reaches the file unredacted.
    let log_path = root.join("execution.log");
    let stderr_log = crate::log_rotation::open_private_log(&log_path)?;
    let mut command = Command::new(&binary);
    command
        .args(config.args.iter().filter(|argument| {
            let argument = argument.to_string_lossy();
            !argument.starts_with("--bind=") && !LIFECYCLE_FLAGS.contains(&argument.as_ref())
        }))
        .env(WORKER_ENV, "1")
        .env(PROOF_ENV, &proof_key)
        .env(BOOTSTRAP_ENV, bootstrap.local_addr()?.to_string())
        .env(BOOTSTRAP_NONCE_ENV, &bootstrap_nonce)
        .env(PUBLIC_BIND_ENV, config.public_bind.to_string())
        .env("RYU_DIR", &config.data_dir)
        .env("RYU_BIND", private_bind.to_string())
        .env("RYU_CORE_URL", format!("http://{private_bind}"))
        .env("RYU_CORE_LOG_PATH", &log_path)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::from(stderr_log))
        .kill_on_drop(false);
    #[cfg(windows)]
    command.creation_flags(0x08000000 | 0x00000200);
    #[cfg(unix)]
    command.process_group(0);
    let mut child = StartupChild {
        child: command
            .spawn()
            .context("spawn independent execution host")?,
        detached: false,
    };
    let pid = child.id().context("execution PID")?;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
    let start_time = loop {
        if let Some(generation) = process_generation(pid) {
            break generation;
        }
        if tokio::time::Instant::now() >= deadline {
            let _ = child.kill().await;
            bail!("could not verify execution host identity");
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    };
    let record = WorkerRecord {
        version: RECORD_VERSION,
        pid,
        executable: binary,
        start_time,
        private_bind,
        data_dir: config.data_dir.clone(),
        public_bind: config.public_bind,
        proof_key,
    };
    let verified = tokio::time::timeout(
        Duration::from_secs(5),
        accept_worker_identity(&bootstrap, &record, &bootstrap_nonce),
    )
    .await;
    match verified {
        Ok(Ok(())) => {}
        result => {
            let _ = child.kill().await;
            let _ = child.wait().await;
            return match result {
                Ok(Err(error)) => Err(error),
                Err(error) => Err(error).context("execution bootstrap timed out"),
                Ok(Ok(())) => unreachable!(),
            };
        }
    }
    if let Err(error) = persist_record(&record) {
        let _ = child.kill().await;
        return Err(error);
    }
    version_guard.0 = None;
    prune_stale_versions(&root, &version_dir);
    // Bootstrap has completed; no socket/pipe ties execution to this facade.
    child.detached = true;
    drop(child);
    Ok(record)
}
/// Removes a version directory unless disarmed (`.0 = None`) once its host owns
/// the receipt.
pub(super) struct VersionDirGuard(Option<PathBuf>);

impl Drop for VersionDirGuard {
    fn drop(&mut self) {
        if let Some(path) = self.0.take() {
            let _ = std::fs::remove_dir_all(path);
        }
    }
}

/// Every host start copies the whole executable, so delete the copies of
/// earlier hosts once a new one owns the receipt. A host is only started when
/// the recorded one is gone (and on Linux its process group is empty), so no
/// other copy is running; one that is still locked is left for the next start.
pub(super) fn prune_stale_versions(root: &Path, keep: &Path) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let is_version = entry.file_type().is_ok_and(|kind| kind.is_dir())
            && path
                .file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| uuid::Uuid::parse_str(name).is_ok());
        if is_version && path != keep {
            let _ = std::fs::remove_dir_all(&path);
        }
    }
}
