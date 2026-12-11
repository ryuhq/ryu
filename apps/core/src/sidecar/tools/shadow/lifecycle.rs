//! Start, stop, health and uninstall of the managed Shadow: the [`Sidecar`]
//! implementation of [`ShadowManager`].

use std::sync::atomic::Ordering;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::Context;

use super::peer::{
    api_token, check_peer, ensure_api_token, local_base_url, rotate_api_token, ShadowPeer,
    PEER_PROOF_CACHE,
};
use super::untrusted::{end_ungated, reap_recorded, UNGATED_RISK};
use super::{data_dir, models_dir, ShadowDownloader, ShadowManager, ShadowProcess};
use crate::sidecar::{BoxFuture, HealthStatus, Sidecar};

fn shadow_binary_path() -> std::path::PathBuf {
    let name = if cfg!(target_os = "windows") {
        "shadow.exe"
    } else {
        "shadow"
    };
    crate::paths::bin_dir().join(name)
}

/// How long a freshly spawned Shadow has to become a verified peer.
const STARTUP_TIMEOUT: Duration = if cfg!(test) {
    Duration::from_secs(2)
} else {
    Duration::from_secs(30)
};

/// Wait until the child just spawned into `process` is a verified Shadow on
/// `port`, which means it proved the token and the capture consent gate over
/// HTTP. Being Core's own child earns no trust. Fails when the child exits (typically:
/// another process holds the port) or never gives both proofs; `start` then
/// stops the child.
pub(super) async fn wait_for_verified_child(
    client: &reqwest::Client,
    port: u16,
    process: &Arc<Mutex<Option<ShadowProcess>>>,
) -> anyhow::Result<()> {
    let base = local_base_url(port);
    let deadline = Instant::now() + STARTUP_TIMEOUT;
    let last = loop {
        let alive = process
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner)
            .as_mut()
            .is_some_and(ShadowProcess::is_running);
        if !alive {
            anyhow::bail!(
                "shadow exited during startup; another process may be holding 127.0.0.1:{port}"
            );
        }
        let token = api_token();
        let peer = check_peer(client, &base, token.as_deref()).await;
        if peer.is_trusted() {
            return Ok(());
        }
        if Instant::now() >= deadline {
            break peer;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    };
    match last {
        ShadowPeer::Ungated(reason) => {
            // The file passed the marker check, but the running child did
            // not prove the gate, and the marker in the file earns no trust.
            // Drop the install record so the next start downloads the current
            // binary.
            crate::sidecar::remove_from_version_store("shadow");
            anyhow::bail!(
                "shadow on 127.0.0.1:{port} {reason}; Core will not use it. The Shadow binary will be re-downloaded on the next start"
            )
        }
        ShadowPeer::Unverified(reason) => {
            // The child is alive and the port answers, but without a proof
            // of the token. Who owns the listener is not looked at: a child
            // that gives no proof is not used. Drop the install record so the
            // next start downloads the current binary.
            crate::sidecar::remove_from_version_store("shadow");
            anyhow::bail!(
                "shadow on 127.0.0.1:{port} {reason}; Core will not send it the API token. The Shadow binary will be re-downloaded on the next start"
            )
        }
        _ => anyhow::bail!("shadow did not start within {}s", STARTUP_TIMEOUT.as_secs()),
    }
}

/// Stop the Shadow on `port` that this Core holds no handle of (adopted,
/// dev-started, or orphaned), without killing a stranger PID. What Core does
/// depends on what the listener has just proved (`check_peer`):
///
/// - the token and the capture consent gate: one `GET /stop` with the bearer;
/// - the token but not the gate: the same request, the stop grace, then the
///   PID file reaper, and the error for a person when it is still up
///   ([`end_ungated`]);
/// - no proof of the token: neither the token nor a request, only the PID
///   file reaper ([`reap_recorded`]), as in `start`;
/// - no answer: nothing.
///
/// The reaper ends only the process an earlier Core recorded, and only while
/// that process still runs `binary_path`.
pub(super) async fn stop_unowned(
    client: &reqwest::Client,
    port: u16,
    binary_path: &std::path::Path,
) -> anyhow::Result<()> {
    let token = api_token();
    match check_peer(client, &local_base_url(port), token.as_deref()).await {
        ShadowPeer::Proven => {
            if let Some(token) = token {
                let url = format!("http://127.0.0.1:{port}/stop");
                if let Err(e) = client.get(&url).bearer_auth(token).send().await {
                    tracing::warn!("shadow external stop request failed: {e}");
                }
            }
        }
        // The one Core most wants gone.
        ShadowPeer::Ungated(reason) => end_ungated(client, port, reason, binary_path).await?,
        ShadowPeer::Unverified(reason) => {
            // It may be the orphan of an earlier Core, from before the peer
            // challenge. `start` ends such an orphan the same way.
            if !reap_recorded(port, binary_path).await {
                tracing::warn!(
                    "shadow: not asking 127.0.0.1:{port} to stop: it {reason}; the port is still held after the PID file reaper ran"
                );
            }
        }
        ShadowPeer::Absent => {}
    }
    Ok(())
}

impl Default for ShadowManager {
    fn default() -> Self {
        Self::new()
    }
}

impl Sidecar for ShadowManager {
    fn name(&self) -> &'static str {
        "shadow"
    }

    fn is_required(&self) -> bool {
        false
    }

    fn start(&self) -> BoxFuture<anyhow::Result<()>> {
        self.ensure_liveness_probe();
        let process = Arc::clone(&self.process);
        let adopted_external = Arc::clone(&self.adopted_external);
        let external_alive = Arc::clone(&self.external_alive);
        let client = self.client.clone();
        let port = self.port;
        let downloads = self.downloads.clone();
        Box::pin(async move {
            let binary_path = shadow_binary_path();
            // Adopt an already-running Shadow server (e.g. started by `bun run
            // dev`, or an orphan surviving a Core restart) instead of spawning a
            // competing process that would fail to bind the port — but only
            // once it proved it holds the token. A bare `/health` 200 is not
            // evidence: anyone can bind the port and answer it.
            let token = api_token().or_else(|| ensure_api_token().ok());
            match check_peer(&client, &local_base_url(port), token.as_deref()).await {
                peer if peer.is_trusted() => {
                    // Only a Shadow that seals what it captures is adopted
                    // (`sealing: ok` in its health). One without a key (or an
                    // older build) would refuse capture or write plaintext, so
                    // Core asks it to exit and restarts Shadow itself,
                    // delivering Shadow's key.
                    let sealing = Self::sealing_state(&client, port).await;
                    if adoptable(sealing.as_deref()) {
                        adopted_external.store(true, Ordering::Relaxed);
                        external_alive.store(true, Ordering::Relaxed);
                        tracing::info!(
                            "shadow already running on 127.0.0.1:{port} and verified — adopting existing server"
                        );
                        return Ok(());
                    }
                    tracing::warn!(
                        sealing = sealing.as_deref().unwrap_or("unknown"),
                        "shadow on 127.0.0.1:{port} does not seal its capture; restarting it under Core"
                    );
                    if !Self::stop_external(&client, port, Duration::from_secs(10)).await {
                        anyhow::bail!(
                            "a Shadow server that does not seal its capture (sealing: {}) is running on \
                             port {port} and did not stop; quit it so Ryu can restart Shadow with \
                             encryption",
                            sealing.as_deref().unwrap_or("unknown")
                        );
                    }
                    PEER_PROOF_CACHE.forget();
                }
                ShadowPeer::Ungated(reason) => {
                    // It holds the token, so it is a Shadow, but it cannot
                    // prove the capture consent gate: a build from before the
                    // gate, which opens the devices at start without asking
                    // (typically the orphan of an older Core after an upgrade).
                    // Never adopt it. Ask it once to stop, with the bearer it
                    // has just proved it holds, then end it through the PID
                    // file when an earlier Core recorded its process, and go
                    // on to the checked binary.
                    adopted_external.store(false, Ordering::Relaxed);
                    external_alive.store(false, Ordering::Relaxed);
                    tracing::warn!(
                        "shadow on 127.0.0.1:{port} {reason}; not adopting it, asking it to stop"
                    );
                    end_ungated(&client, port, reason, &binary_path).await?;
                    PEER_PROOF_CACHE.forget();
                }
                ShadowPeer::Unverified(reason) => {
                    // An orphan from an earlier Core may be an old Shadow that
                    // gives no proof. Reap it through the PID file (identity
                    // checked), then look at the port again. It gets no token
                    // and no request.
                    if !reap_recorded(port, &binary_path).await {
                        adopted_external.store(false, Ordering::Relaxed);
                        external_alive.store(false, Ordering::Relaxed);
                        tracing::warn!(
                            "shadow: 127.0.0.1:{port} is held by a process that {reason}; not adopting it"
                        );
                        // It may have collected the token from an older Core.
                        rotate_api_token();
                        anyhow::bail!(
                            "127.0.0.1:{port} is held by a process that {reason}. Core will not adopt it or send it the Shadow API token. Stop that process, then start Shadow again"
                        );
                    }
                }
                _ => {}
            }
            adopted_external.store(false, Ordering::Relaxed);

            // Download binary if not already installed.
            let downloads = downloads.expect("shadow manager: download center not wired (main.rs)");
            ShadowDownloader::new()
                .ensure_installed(&downloads)
                .await
                .context("installing shadow binary")?;

            // Ensure the shadow working directory exists.
            let shadow_dir = data_dir();
            tokio::fs::create_dir_all(&shadow_dir)
                .await
                .context("creating the Shadow data dir")?;

            tracing::info!("shadow sidecar starting");
            let mut proc = ShadowProcess::new(binary_path, port);
            proc.start().await.context("spawning shadow process")?;
            *process
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner) = Some(proc);

            // Wait for the child to prove the token and the gate (30 s). A
            // child that does not is stopped as a process (it gets no stop
            // request with the token), and the start fails.
            if let Err(error) = wait_for_verified_child(&client, port, &process).await {
                let failed = process
                    .lock()
                    .unwrap_or_else(std::sync::PoisonError::into_inner)
                    .take();
                if let Some(mut failed) = failed {
                    let _ = failed.stop().await;
                }
                return Err(error);
            }

            external_alive.store(true, Ordering::Relaxed);
            tracing::info!("shadow sidecar started on port {}", port);
            Ok(())
        })
    }

    fn stop(&self) -> BoxFuture<anyhow::Result<()>> {
        let process = Arc::clone(&self.process);
        let adopted_external = Arc::clone(&self.adopted_external);
        let external_alive = Arc::clone(&self.external_alive);
        let client = self.client.clone();
        let port = self.port;
        Box::pin(async move {
            // Take the process out to avoid holding the mutex across awaits.
            let proc = process
                .lock()
                .unwrap_or_else(std::sync::PoisonError::into_inner)
                .take();
            let stopped = if let Some(mut p) = proc {
                // We spawned it, so stop the process we own.
                if let Err(e) = p.stop().await {
                    tracing::warn!("shadow stop error: {e}");
                }
                Ok(())
            } else {
                // We don't own the process (adopted, dev-started, or orphaned).
                adopted_external.store(false, Ordering::Relaxed);
                stop_unowned(&client, port, &shadow_binary_path()).await
            };
            PEER_PROOF_CACHE.forget();
            // Reflect the stop immediately; the liveness probe will reconcile.
            external_alive.store(false, Ordering::Relaxed);
            // The error of a Shadow without the gate that is still up.
            stopped
        })
    }

    fn health_check(&self) -> BoxFuture<HealthStatus> {
        let client = self.client.clone();
        let port = self.port;
        Box::pin(async move {
            let token = api_token();
            match check_peer(&client, &local_base_url(port), token.as_deref()).await {
                ShadowPeer::Proven => {
                    match Self::sealing_state(&client, port).await.as_deref() {
                        Some("ok") => HealthStatus::Healthy,
                        Some(state) => HealthStatus::Degraded(format!(
                            "capture writes refused (sealing: {state})"
                        )),
                        None => HealthStatus::Degraded(
                            "this Shadow build does not report sealing; update Shadow".into(),
                        ),
                    }
                }
                ShadowPeer::Ungated(reason) => HealthStatus::Unhealthy(format!(
                    "the Shadow on 127.0.0.1:{port} {reason}. {UNGATED_RISK}. Core does not use it; start Shadow again after that process has ended"
                )),
                ShadowPeer::Unverified(reason) => HealthStatus::Unhealthy(format!(
                    "127.0.0.1:{port} is held by a process that {reason}"
                )),
                ShadowPeer::Absent => {
                    HealthStatus::Unhealthy(format!("shadow is not answering on 127.0.0.1:{port}"))
                }
            }
        })
    }

    fn is_running(&self) -> bool {
        // Lazily ensure the liveness probe is running (covers managers built
        // before a Tokio runtime existed, then queried under one).
        self.ensure_liveness_probe();
        let owned = {
            let mut guard = self.process.lock().unwrap();
            guard.as_mut().map(|p| p.is_running()).unwrap_or(false)
        };
        // Liveness reflects reality: Shadow is "running" if we own a live child
        // OR the port is reachable (dev-started, adopted, or orphaned instance).
        owned || self.external_alive.load(Ordering::Relaxed)
    }

    fn uninstall(&self, delete_data: bool) -> crate::sidecar::BoxFuture<anyhow::Result<()>> {
        Box::pin(async move {
            crate::sidecar::remove_ryu_binary("shadow").await;
            crate::sidecar::remove_from_version_store("shadow");

            if delete_data {
                // Remove Shadow's data (services/shadow) and its models.
                crate::sidecar::remove_dir(&data_dir()).await;
                crate::sidecar::remove_dir(&models_dir()).await;
            }

            tracing::info!("shadow uninstalled");
            Ok(())
        })
    }
}

/// Whether Core may adopt an externally started Shadow: only one that reports
/// `sealing: ok`.
pub(super) fn adoptable(sealing: Option<&str>) -> bool {
    sealing == Some("ok")
}
