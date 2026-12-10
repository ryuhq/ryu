//! The replaceable public listener that forwards each connection to the live host.
use super::*;

/// The host this facade forwards to. It changes only when the current host is
/// gone: replaced by `--restart-dev-execution`, or crashed and respawned.
pub(super) struct ForwardTarget {
    pub(super) config: ExecutionConfig,
    pub(super) current: tokio::sync::Mutex<WorkerRecord>,
    pub(super) respawn: std::sync::Mutex<RespawnBackoff>,
}
/// Starting a host copies the whole debug binary, so a build that crashes at
/// boot must not be restarted for every health poll. Adopting a host that a
/// restart already started is never delayed.
#[derive(Default)]
pub(super) struct RespawnBackoff {
    not_before: Option<tokio::time::Instant>,
    /// Replacements that failed or died soon after starting, in a row.
    pub(super) failures: u32,
    last_started: Option<tokio::time::Instant>,
}
pub(super) const RESPAWN_BACKOFF: Duration = Duration::from_secs(3);
pub(super) const MAX_RESPAWN_BACKOFF: Duration = Duration::from_secs(5 * 60);
/// A replacement that lives at least this long counts as healthy.
pub(super) const RESPAWN_HEALTHY_AFTER: Duration = Duration::from_secs(60);
impl RespawnBackoff {
    pub(super) fn allows(&self, now: tokio::time::Instant) -> bool {
        self.not_before.is_none_or(|not_before| now >= not_before)
    }
    /// Called before a replacement attempt: the previous replacement, if any,
    /// has just been found dead.
    pub(super) fn record_attempt(&mut self, now: tokio::time::Instant) {
        if self
            .last_started
            .is_some_and(|started| now.duration_since(started) < RESPAWN_HEALTHY_AFTER)
        {
            self.failures = self.failures.saturating_add(1);
        } else {
            self.failures = 0;
        }
        self.last_started = Some(now);
        let delay = RESPAWN_BACKOFF
            .saturating_mul(2u32.saturating_pow(self.failures.min(16)))
            .min(MAX_RESPAWN_BACKOFF);
        self.not_before = Some(now + delay);
    }
}
impl ForwardTarget {
    pub(super) async fn live_worker(self: &std::sync::Arc<Self>) -> Result<WorkerRecord> {
        {
            let current = self.current.lock().await;
            if worker_is_alive(&current) {
                return Ok(current.clone());
            }
        }
        // Its own task: the caller's connect timeout must not drop a respawn
        // halfway, which would kill the new host before it publishes ownership.
        let target = std::sync::Arc::clone(self);
        tokio::spawn(async move { target.replace_stopped_worker().await })
            .await
            .context("execution reattach task")?
    }
    async fn replace_stopped_worker(&self) -> Result<WorkerRecord> {
        let mut current = self.current.lock().await;
        if worker_is_alive(&current) {
            return Ok(current.clone());
        }
        let now = tokio::time::Instant::now();
        let respawn = match self.respawn.lock() {
            Ok(mut backoff) if backoff.allows(now) => {
                backoff.record_attempt(now);
                Respawn::AfterCrash
            }
            _ => Respawn::Never,
        };
        let record = reattach_worker(&self.config, respawn).await?;
        crate::log_rotation::write_diagnostic(format!(
            "[dev] Core listener {} reattached to execution PID {} at {}",
            self.config.public_bind, record.pid, record.private_bind
        ));
        *current = record.clone();
        Ok(record)
    }
}

/// Byte-transparent, backpressured transport for HTTP, streaming and WebSockets.
/// The normal host middleware continues to authenticate every request. The one
/// exception is a leading `/api/health/identity` challenge, which is tagged
/// with the address this listener accepted the client on so the worker proves
/// the address the client dialed (`core_identity.rs`), not its private one.
pub async fn serve(
    listener: TcpListener,
    worker: WorkerRecord,
    config: ExecutionConfig,
) -> Result<()> {
    if !worker.private_bind.ip().is_loopback() || worker.proof_key.len() != 64 {
        bail!("execution forwarding requires loopback");
    }
    let target = std::sync::Arc::new(ForwardTarget {
        config,
        current: tokio::sync::Mutex::new(worker),
        respawn: std::sync::Mutex::new(RespawnBackoff::default()),
    });
    loop {
        let (mut client, _) = listener.accept().await?;
        let target = std::sync::Arc::clone(&target);
        tokio::spawn(async move {
            let connect = async {
                let worker = target.live_worker().await?;
                if !worker.private_bind.ip().is_loopback() || worker.proof_key.len() != 64 {
                    bail!("execution forwarding requires loopback");
                }
                let mut stream = TcpStream::connect(worker.private_bind).await?;
                verify_peer_identity(&mut stream, &worker.proof_key, Some(&worker)).await?;
                Ok::<_, anyhow::Error>((stream, worker.proof_key))
            };
            match tokio::time::timeout(Duration::from_secs(2), connect).await {
                Ok(Ok((mut execution, proof_key))) => {
                    use tokio::io::AsyncWriteExt;
                    let _ = client.set_nodelay(true);
                    let _ = execution.set_nodelay(true);
                    let local = client.local_addr().ok();
                    let Ok(first) = first_request(&mut client, local, &proof_key).await else {
                        return;
                    };
                    if execution.write_all(&first).await.is_err() {
                        return;
                    }
                    let _ = tokio::io::copy_bidirectional(&mut client, &mut execution).await;
                }
                _ => {
                    use tokio::io::AsyncWriteExt;
                    let _ = client.write_all(b"HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").await;
                }
            }
        });
    }
}
pub async fn run_if_enabled() -> Result<bool> {
    let args: Vec<OsString> = std::env::args_os().skip(1).collect();
    let stop_requested = args.iter().any(|argument| argument == STOP_FLAG);
    let restart_requested = !stop_requested && args.iter().any(|argument| argument == RESTART_FLAG);
    if !stop_requested && (!cfg!(debug_assertions) || crate::profile::profile() != "dev") {
        if restart_requested {
            bail!("{RESTART_FLAG} needs a debug build on the dev profile");
        }
        return Ok(false);
    }
    let data_dir = crate::paths::ryu_dir();
    if stop_requested && !data_dir.exists() {
        return Ok(true);
    }
    std::fs::create_dir_all(&data_dir)?;
    let data_dir = std::fs::canonicalize(data_dir)?;
    if !stop_requested && !restart_requested && std::env::var(WORKER_ENV).as_deref() == Ok("1") {
        let identity =
            tokio::time::timeout(Duration::from_secs(5), publish_worker_identity(&data_dir))
                .await
                .context("execution bootstrap publication timed out")??;
        // If the spawning facade dies before publication, exit before opening stores.
        let deadline = tokio::time::Instant::now() + Duration::from_secs(10);
        loop {
            if read_record(&data_dir)?
                .is_some_and(|record| record == identity && worker_is_alive(&record))
            {
                EXECUTION_IDENTITY
                    .set(identity)
                    .map_err(|_| anyhow::anyhow!("execution identity already initialized"))?;
                std::env::remove_var(BOOTSTRAP_ENV);
                std::env::remove_var(BOOTSTRAP_NONCE_ENV);
                std::env::remove_var(PUBLIC_BIND_ENV);
                return Ok(false);
            }
            if tokio::time::Instant::now() >= deadline {
                bail!("execution ownership was not published");
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    let bind = args
        .iter()
        .find_map(|argument| {
            argument
                .to_str()?
                .strip_prefix("--bind=")
                .map(str::to_owned)
        })
        .or_else(|| std::env::var("RYU_BIND").ok())
        .unwrap_or_else(|| format!("127.0.0.1:{}", crate::profile::port(7980)));
    let public_bind: SocketAddr = bind
        .parse()
        .context("dev listener requires an IP address and port")?;
    if !public_bind.ip().is_loopback() {
        bail!("independent dev execution requires a loopback listener");
    }
    let config = ExecutionConfig {
        data_dir,
        public_bind,
        executable: std::env::current_exe()?,
        args,
    };
    if stop_requested {
        stop_worker(&config).await?;
        return Ok(true);
    }
    if restart_requested {
        let idle_wait = if config.args.iter().any(|arg| arg == RESTART_NOW_FLAG) {
            Duration::ZERO
        } else {
            restart_idle_wait()
        };
        restart_worker(&config, idle_wait).await?;
        return Ok(true);
    }
    let listener = TcpListener::bind(public_bind)
        .await
        .context("bind replaceable dev listener")?;
    let record = ensure_worker(&config).await?;
    crate::log_rotation::write_diagnostic(format!(
        "[dev] Core listener {public_bind} attached to execution PID {} at {}; listener reload preserves turns",
        record.pid, record.private_bind
    ));
    serve(listener, record, config).await?;
    Ok(true)
}
