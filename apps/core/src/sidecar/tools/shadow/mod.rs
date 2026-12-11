pub mod downloader;
mod gate_proof;
mod lifecycle;
mod peer;
pub mod process;
mod untrusted;

pub use downloader::ShadowDownloader;
pub use peer::{api_token, base_url, verified_api_token};
pub(crate) use peer::{api_token_file, ensure_api_token};
pub use process::ShadowProcess;

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use peer::{check_peer, local_base_url};

/// How often the background liveness probe re-checks Shadow's HTTP port.
const LIVENESS_PROBE_INTERVAL: Duration = Duration::from_secs(5);

/// Resolve the data directory shared by Core's settings surface and the Shadow
/// process. Deployment overrides win; managed runs otherwise use the active Ryu
/// profile so dev and release state stay isolated.
pub fn data_dir() -> std::path::PathBuf {
    std::env::var_os("SHADOW_DATA_DIR")
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| crate::paths::service_dir("shadow"))
}

/// Shadow's downloaded models: `<data dir>/models/vision/shadow`. Exported to
/// Shadow as `SHADOW_MODELS_DIR`.
pub fn models_dir() -> std::path::PathBuf {
    ryu_sidecar_runtime::layout::model_family_dir(
        &crate::paths::ryu_dir(),
        ryu_sidecar_runtime::layout::Modality::Vision,
        "shadow",
    )
}

/// Lifecycle manager for the Shadow sidecar process.
///
/// Shadow's liveness is reported from **reachability of its HTTP port**, not
/// merely from process ownership. Shadow is opt-in (not in `startup_order`) and
/// is frequently started outside this Core process — by `bun run dev`
/// (`shadow start`), or as an orphan that survives a Core restart
/// (`ShadowProcess` uses `kill_on_drop(false)`). In both cases the managed
/// `child` is `None`, so an ownership-only `is_running()` would report "stopped"
/// while Shadow happily answers on `:3030`. A background probe keeps
/// `external_alive` in sync with the real port so `/api/sidecar/status` — and
/// every client that reads it (desktop Apps page, island, CLI) — tells the truth.
pub struct ShadowManager {
    process: Arc<Mutex<Option<ShadowProcess>>>,
    /// `true` when a Shadow server was already answering on the port when we
    /// tried to start it (adopted external). We did not spawn it, so `stop`
    /// asks it to exit over HTTP rather than killing a process we don't own.
    adopted_external: Arc<AtomicBool>,
    /// Cached reachability of Shadow's HTTP port, refreshed by a background
    /// probe. This is the source of truth for `is_running()` regardless of who
    /// spawned Shadow.
    external_alive: Arc<AtomicBool>,
    /// Ensures the background liveness probe is spawned at most once.
    probe_started: Arc<AtomicBool>,
    client: reqwest::Client,
    port: u16,
    downloads: Option<crate::downloads::DownloadCenter>,
}

impl ShadowManager {
    pub fn new() -> Self {
        let manager = Self {
            process: Arc::new(Mutex::new(None)),
            adopted_external: Arc::new(AtomicBool::new(false)),
            external_alive: Arc::new(AtomicBool::new(false)),
            probe_started: Arc::new(AtomicBool::new(false)),
            client: reqwest::Client::builder()
                .user_agent("ryu-core/0.1")
                .timeout(Duration::from_secs(3))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .expect("reqwest client"),
            // Profile-aware Shadow port (release 3030, dev 4030, …). Every Shadow
            // CLIENT (`server/clips`, `sidecar/mcp/shadow`, `meetings`) dials the
            // same port via the `RYU_SHADOW_URL` env default that
            // `profile::apply_env_defaults` seeds, so spawn and clients agree.
            port: crate::profile::port(3030),
            downloads: None,
        };
        manager.ensure_liveness_probe();
        manager
    }

    pub fn with_port(mut self, port: u16) -> Self {
        self.port = port;
        self
    }

    pub fn with_downloads(mut self, downloads: crate::downloads::DownloadCenter) -> Self {
        self.downloads = Some(downloads);
        self
    }

    fn health_url(&self) -> String {
        format!("http://127.0.0.1:{}/health", self.port)
    }

    /// Returns `true` if Shadow is answering a successful `/health` on its port.
    async fn server_reachable(client: &reqwest::Client, port: u16) -> bool {
        let url = format!("http://127.0.0.1:{port}/health");
        client
            .get(&url)
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false)
    }

    /// The `sealing` field of a reachable Shadow's `/health` (`ok`, `no-key`,
    /// `mismatch`), or `None` when it does not answer or predates sealing.
    async fn sealing_state(client: &reqwest::Client, port: u16) -> Option<String> {
        let url = format!("http://127.0.0.1:{port}/health");
        let response = client.get(&url).send().await.ok()?;
        if !response.status().is_success() {
            return None;
        }
        let body: serde_json::Value = response.json().await.ok()?;
        sealing_of(&body)
    }

    /// Ask a Shadow Core did not start to exit (bearer-gated `/stop`) and wait
    /// up to `wait` for its port to close. Returns whether it closed. Sends the
    /// bearer, so call it only for a peer that has just proved it holds the
    /// token: one that also proved the capture consent gate, or one that did
    /// not and is asked to stop for that reason (`untrusted.rs`). A listener
    /// that did not prove the token never gets this request.
    async fn stop_external(client: &reqwest::Client, port: u16, wait: Duration) -> bool {
        let mut request = client.get(format!("http://127.0.0.1:{port}/stop"));
        if let Some(token) = api_token() {
            request = request.bearer_auth(token);
        }
        if let Err(error) = request.send().await {
            tracing::warn!("shadow: stop request to the external server failed: {error}");
        }
        let deadline = tokio::time::Instant::now() + wait;
        while tokio::time::Instant::now() < deadline {
            if !Self::server_reachable(client, port).await {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        !Self::server_reachable(client, port).await
    }

    /// Spawn the background liveness probe once. Requires a Tokio runtime; in
    /// non-async contexts (e.g. unit tests constructing the manager) this is a
    /// no-op and `external_alive` stays `false`, preserving ownership-only
    /// behaviour there. Only a verified Shadow counts as alive, so a squatter on
    /// the port never shows up as "running".
    fn ensure_liveness_probe(&self) {
        if tokio::runtime::Handle::try_current().is_err() {
            return;
        }
        if self.probe_started.swap(true, Ordering::SeqCst) {
            return;
        }
        let alive = Arc::clone(&self.external_alive);
        let client = self.client.clone();
        let port = self.port;
        tokio::spawn(async move {
            loop {
                let token = api_token();
                let peer = check_peer(&client, &local_base_url(port), token.as_deref()).await;
                alive.store(peer.is_trusted(), Ordering::Relaxed);
                tokio::time::sleep(LIVENESS_PROBE_INTERVAL).await;
            }
        });
    }
}

/// The `sealing` field of a Shadow `/health` body.
fn sealing_of(body: &serde_json::Value) -> Option<String> {
    body.get("sealing")
        .and_then(|value| value.as_str())
        .map(str::to_owned)
}

#[cfg(test)]
mod tests;
