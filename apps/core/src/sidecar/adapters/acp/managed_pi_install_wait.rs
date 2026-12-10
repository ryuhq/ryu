//! Lets a turn wait for an install of Ryu's managed Pi that is running now.
//!
//! On a first start Core installs the managed Pi in the background while it
//! already answers requests. A turn for an agent on Ryu's engine that arrived
//! in that window took the fallback route, the user's own `pi` on PATH. A clean
//! machine has none, so the first message failed with "Could not start pi:
//! executable not found". Such a turn now waits for the running install and
//! then takes the managed route.
//!
//! Only a running install is waited for. When none runs (it failed, or the
//! node is offline) the turn falls back at once, as before.

use std::time::Duration;

use tokio::sync::watch;

use super::managed_pi_binary;

/// How long a turn waits for a running install before it falls back. A first
/// install downloads the engine and its bridge, which takes minutes on a slow
/// line.
const MANAGED_PI_INSTALL_WAIT: Duration = Duration::from_secs(180);

/// Counts the managed Pi installs that run now.
pub(super) struct InstallTracker {
    running: watch::Sender<usize>,
}

/// Keeps one install counted as running until it is dropped.
#[must_use = "the install counts as running only while this guard lives"]
pub(super) struct InstallRunning {
    running: watch::Sender<usize>,
}

impl Drop for InstallRunning {
    fn drop(&mut self) {
        self.running
            .send_modify(|count| *count = count.saturating_sub(1));
    }
}

/// What a turn found when it asked for the managed Pi.
#[derive(Debug, PartialEq, Eq)]
pub(super) enum InstallWait {
    /// The agent does not run on the managed Pi, or it is already installed.
    NotNeeded,
    /// No install runs any more (none ran, or the running one ended).
    Idle,
    /// An install still ran when the limit passed.
    StillRunning,
}

impl InstallTracker {
    pub(super) fn new() -> Self {
        Self {
            running: watch::channel(0).0,
        }
    }

    /// Count one install as running, from now until the guard is dropped.
    pub(super) fn begin(&self) -> InstallRunning {
        self.running.send_modify(|count| *count += 1);
        InstallRunning {
            running: self.running.clone(),
        }
    }

    /// Wait until no install runs, at most `limit`. `needs_managed_pi` and
    /// `installed` decide whether the turn has anything to wait for.
    pub(super) async fn wait(
        &self,
        needs_managed_pi: bool,
        installed: impl Fn() -> bool,
        limit: Duration,
    ) -> InstallWait {
        if !needs_managed_pi || installed() {
            return InstallWait::NotNeeded;
        }
        let mut running = self.running.subscribe();
        let idle = tokio::time::timeout(limit, running.wait_for(|count| *count == 0))
            .await
            .is_ok_and(|seen| seen.is_ok());
        if idle {
            InstallWait::Idle
        } else {
            InstallWait::StillRunning
        }
    }
}

/// The installs of this process, started through [`super::ensure_managed_pi`]
/// and [`super::update_managed_pi`].
pub(super) fn managed_pi_installs() -> &'static InstallTracker {
    static INSTALLS: std::sync::LazyLock<InstallTracker> =
        std::sync::LazyLock::new(InstallTracker::new);
    &INSTALLS
}

/// Whether a turn for this agent takes the managed Pi route: `ryu`, a built-in
/// on Ryu's engine, or a limited custom agent on the "Ryu" engine. Mirrors the
/// first two branches of `agent_route_with_user_jwt`.
fn runs_on_managed_pi(
    agent_id: &str,
    engine: Option<&str>,
    provider_access: Option<&[String]>,
) -> bool {
    agent_id == "ryu"
        || crate::agents::runs_on_ryu_engine(agent_id)
        || crate::agents::runs_limited_on_managed_pi(agent_id, engine, provider_access)
}

/// Before a turn picks its route: when the agent runs on the managed Pi and it
/// is not installed yet, wait for the install that runs now.
pub async fn wait_for_managed_pi_install(
    agent_id: Option<&str>,
    engine: Option<&str>,
    provider_access: Option<&[String]>,
) {
    let needs_managed_pi =
        agent_id.is_some_and(|id| runs_on_managed_pi(id, engine, provider_access));
    let outcome = managed_pi_installs()
        .wait(
            needs_managed_pi,
            || managed_pi_binary().exists(),
            MANAGED_PI_INSTALL_WAIT,
        )
        .await;
    if outcome == InstallWait::StillRunning {
        tracing::warn!(
            waited_secs = MANAGED_PI_INSTALL_WAIT.as_secs(),
            "managed Pi is still installing; this turn takes the fallback route"
        );
    }
}

#[cfg(test)]
mod tests {
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;

    use super::*;

    const LONG: Duration = Duration::from_secs(30);

    #[tokio::test]
    async fn a_turn_waits_until_the_running_install_ends() {
        let tracker = InstallTracker::new();
        let install = tracker.begin();
        let ended = Arc::new(AtomicBool::new(false));
        let ended_by_install = Arc::clone(&ended);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(100)).await;
            ended_by_install.store(true, Ordering::SeqCst);
            drop(install);
        });

        let outcome = tracker.wait(true, || false, LONG).await;

        assert_eq!(outcome, InstallWait::Idle);
        assert!(
            ended.load(Ordering::SeqCst),
            "the turn went on before the install ended"
        );
    }

    #[tokio::test]
    async fn a_turn_waits_for_every_running_install() {
        let tracker = InstallTracker::new();
        let first = tracker.begin();
        let second = tracker.begin();
        drop(first);

        let still = tracker
            .wait(true, || false, Duration::from_millis(50))
            .await;
        assert_eq!(still, InstallWait::StillRunning);

        drop(second);
        assert_eq!(tracker.wait(true, || false, LONG).await, InstallWait::Idle);
    }

    #[tokio::test]
    async fn a_turn_does_not_wait_when_no_install_runs() {
        let tracker = InstallTracker::new();
        let started = std::time::Instant::now();

        let outcome = tracker.wait(true, || false, LONG).await;

        assert_eq!(outcome, InstallWait::Idle);
        assert!(started.elapsed() < Duration::from_secs(5));
    }

    #[tokio::test]
    async fn a_turn_gives_up_at_the_limit() {
        let tracker = InstallTracker::new();
        let _install = tracker.begin();

        let outcome = tracker
            .wait(true, || false, Duration::from_millis(50))
            .await;

        assert_eq!(outcome, InstallWait::StillRunning);
    }

    #[tokio::test]
    async fn an_installed_engine_or_another_agent_never_waits() {
        let tracker = InstallTracker::new();
        let _install = tracker.begin();

        assert_eq!(
            tracker.wait(true, || true, LONG).await,
            InstallWait::NotNeeded
        );
        assert_eq!(
            tracker.wait(false, || false, LONG).await,
            InstallWait::NotNeeded
        );
    }

    #[test]
    fn only_agents_on_ryus_engine_run_on_the_managed_pi() {
        let limited = vec!["openai".to_owned()];

        assert!(runs_on_managed_pi("ryu", None, None));
        assert!(runs_on_managed_pi(
            "my-agent",
            Some("acp:pi"),
            Some(limited.as_slice())
        ));
        // An unrestricted custom agent on `acp:pi` keeps the user's own Pi.
        assert!(!runs_on_managed_pi("my-agent", Some("acp:pi"), None));
        assert!(!runs_on_managed_pi("acp:pi", Some("acp:pi"), None));
        assert!(!runs_on_managed_pi("acp:claude", Some("acp:claude"), None));
    }
}
