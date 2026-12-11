//! Ending a listener on Shadow's port that Core does not trust, and the text a
//! person gets when it stays up.
//!
//! Two classes are not trusted (see "Verified peer" in `peer.rs`):
//!
//! - Ungated: it proved the token but not the capture consent gate. It is a
//!   Shadow, it may be recording without consent, and it holds the token
//!   already. Core asks it once to stop over the bearer-gated `/stop`, waits
//!   the stop grace, and then ends it through the PID file ([`stop_ungated`]).
//! - Unverified: it did not prove the token. It gets no token and no request,
//!   and Core ends it only through the PID file ([`reap_recorded`]).
//!
//! The PID file is the record an earlier Core left of the Shadow it spawned.
//! The process it names is signalled only while that process still runs
//! Shadow's own binary (`tools/orphan.rs`). Core never signals a process it
//! cannot identify, so a listener without such a record that does not exit on
//! its own stays up, and the caller reports it.

use std::path::Path;
use std::time::Duration;

use super::process::STOP_GRACE;
use super::{ShadowManager, ShadowProcess};

/// Whether anything accepts TCP connections on `127.0.0.1:<port>`.
async fn port_accepts_connections(port: u16) -> bool {
    tokio::time::timeout(
        Duration::from_millis(500),
        tokio::net::TcpStream::connect(("127.0.0.1", port)),
    )
    .await
    .is_ok_and(|connected| connected.is_ok())
}

/// Run the PID file reaper for the Shadow on `port`, then look at the port for
/// up to two seconds. The reaper sends the listener nothing: it ends the
/// process an earlier Core recorded, and only while that process still runs
/// `binary_path`. Returns whether the port is free.
pub(super) async fn reap_recorded(port: u16, binary_path: &Path) -> bool {
    ShadowProcess::new(binary_path.to_path_buf(), port)
        .cleanup_orphan()
        .await;
    for _ in 0..10 {
        if !port_accepts_connections(port).await {
            return true;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
    false
}

/// How long an ungated Shadow has to exit after the stop request before Core
/// goes on to the PID file reaper: [`STOP_GRACE`], so that it can close and
/// seal its open capture segments. Under test the wait is short, because a
/// fake Shadow exits at once or never.
pub(super) const fn ungated_stop_wait(under_test: bool) -> Duration {
    if under_test {
        Duration::from_millis(1500)
    } else {
        STOP_GRACE
    }
}

const UNGATED_STOP_WAIT: Duration = ungated_stop_wait(cfg!(test));

/// Stop a running Shadow that proved the token but not the capture consent
/// gate, when Core holds no handle of it. Call it only from the arm of a
/// `check_peer` that has just said `Ungated`, because the first step sends the
/// bearer. Core has two ways, the same on every platform:
///
/// 1. one `GET /stop` with the bearer, then up to [`UNGATED_STOP_WAIT`] for
///    it to stop answering. It has just proved that it holds the token, so the
///    bearer tells it nothing new, and a Shadow that stops on request closes
///    and seals its open segments first;
/// 2. the PID file reaper ([`reap_recorded`]), which ends it at once.
///
/// Returns whether the port is free.
pub(super) async fn stop_ungated(client: &reqwest::Client, port: u16, binary_path: &Path) -> bool {
    if ShadowManager::stop_external(client, port, UNGATED_STOP_WAIT).await {
        return true;
    }
    reap_recorded(port, binary_path).await
}

/// [`stop_ungated`] as `start` and `stop` use it: `Ok` when that Shadow is
/// gone, otherwise the error a person gets ([`ungated_still_running`]), which
/// is logged here as well.
pub(super) async fn end_ungated(
    client: &reqwest::Client,
    port: u16,
    reason: &str,
    binary_path: &Path,
) -> anyhow::Result<()> {
    if stop_ungated(client, port, binary_path).await {
        return Ok(());
    }
    let message = ungated_still_running(port, reason);
    tracing::error!("shadow: {message}");
    anyhow::bail!(message)
}

/// What a person has to know about a running Shadow that cannot prove the
/// capture consent gate. Part of the health reason of such a Shadow and of the
/// error of `start` and `stop` when Core could not end it.
pub(super) const UNGATED_RISK: &str = "It may be recording without consent and must be quit";

/// The error of `start` and `stop` for a Shadow that cannot prove the capture
/// consent gate and is still up. It is the text a person gets from the API, so
/// it says what the state means and what to do.
pub(super) fn ungated_still_running(port: u16, reason: &str) -> String {
    format!(
        "the Shadow on 127.0.0.1:{port} {reason}, and Core could not stop it. {UNGATED_RISK}. Core does not use it and does not send it the Shadow API token. Quit that Shadow process by hand, then start Shadow again"
    )
}
