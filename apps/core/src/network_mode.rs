//! Network mode: `open` (the default) or `sealed`.
//!
//! Sealed mode is the node-wide switch for an operator whose machine must not
//! connect out on its own. It is the first layer of the Ryu Blackbox design
//! (backlog item 17, PR 17-2) and it is useful to any self-hoster.
//!
//! ## What sealed mode does today (part 1)
//!
//! - The five privacy switches that send data out resolve to off, whatever the
//!   stored preference says ([`SEALED_OFF_PREF_KEYS`], enforced in
//!   `privacy::effective_boolean_privacy_preference`).
//! - Core does not start these background calls: the Ryu Cloud loops, the
//!   managed node registration, the webhook relay, cross-device sync, run push
//!   notifications, first-run downloads, the default agent install, the mesh
//!   client download, the managed Pi update, the default Marketplace packages
//!   and the system skills sync (the gates live in `boot/`).
//! - Every automatic local download is off, exactly as with
//!   `RYU_SKIP_LOCAL_STACK_INSTALL=1` ([`hold_back_automatic_downloads`]): the
//!   eager Shadow, Ghost and Island preinstalls and a lazy fetch such as the
//!   Needle runtime on a chat turn.
//! - `GET /api/update/check` answers "up to date" without asking GitHub.
//! - `GET /api/network/status` reports the mode ([`status_json`]).
//!
//! ## What it does not do yet
//!
//! Part 1 is not an egress block ([`SEALED_KNOWN_GAPS`] names what is left):
//!
//! - A call that follows from a client request (opening the Marketplace, a
//!   model download the user starts, a cloud provider) still goes out.
//! - One call Core starts on its own is not held back: the refresh of an agent
//!   registry cache older than six hours, which
//!   `sidecar::agents::acp_registry::load_registry_agents` starts when the
//!   registry is built at boot. Its file is over the staged size limit and is
//!   split before it is gated (PR 17-2b). The cold-start fetch is held back.
//! - A private network (mesh) the operator turned on still starts, and so does
//!   an external vault engine or a connector the operator configured.
//! - Agents, app sidecars, MCP servers, the Gateway and `npx` are child
//!   processes that no switch in this process binds.
//!
//! The allowlist in the shared HTTP client is part 2 (PR 17-3). Until then the
//! operator's own network isolation stays the real control, and the docs page
//! `security/network-calls.mdx` says so.
//!
//! ## Resolution
//!
//! One name, `RYU_NETWORK_MODE=sealed`, read once at boot by
//! `boot::runtime_hosts::install_runtime_hosts`. The read comes right after
//! `node-config.json` has filled the environment (so `settings.network.mode` in
//! that file counts, and a value in the real environment wins over the file),
//! and before crash reporting, the OTLP layer, any store or any task starts.
//! There is no preference tier, because a preference is writable by any client
//! that holds the node token, and who may leave sealed mode is a question for
//! Security.
//!
//! A value that is set but is neither `open` nor `sealed` refuses to start, and
//! so does an empty one. A typo such as `seald`, or a compose file whose
//! variable did not expand, must not leave a node open that its operator meant
//! to seal.

use std::sync::atomic::{AtomicU8, Ordering};

/// The environment variable that selects the mode.
pub const NETWORK_MODE_ENV: &str = "RYU_NETWORK_MODE";

/// The `error` text `GET /api/update/check` carries in sealed mode. A reason
/// for logs and for `ryu doctor`, clients read the field as a flag.
pub const SEALED_UPDATE_CHECK_REASON: &str = "update checks are off in sealed mode";

/// The node's network mode for this process run.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum NetworkMode {
    /// The default: every call the node is configured for may go out.
    Open,
    /// Telemetry is forced off and Core holds back the outbound calls it would
    /// start on its own, except what [`SEALED_KNOWN_GAPS`] names.
    Sealed,
}

impl NetworkMode {
    /// Stable lowercase name, the same word the environment variable takes.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Open => "open",
            Self::Sealed => "sealed",
        }
    }

    fn as_u8(self) -> u8 {
        match self {
            Self::Open => 0,
            Self::Sealed => 1,
        }
    }

    fn from_u8(value: u8) -> Self {
        match value {
            1 => Self::Sealed,
            _ => Self::Open,
        }
    }
}

/// The privacy switches sealed mode forces off: every boolean privacy
/// preference whose "on" sends data off the machine. The local support channel
/// (`support-access-local-enabled`) stays the user's choice, it opens nothing
/// outbound.
pub const SEALED_OFF_PREF_KEYS: [&str; 5] = [
    crate::privacy::PRODUCT_ANALYTICS_ENABLED_PREF_KEY,
    crate::privacy::CRASH_REPORTS_ENABLED_PREF_KEY,
    crate::privacy::DIAGNOSTICS_EXPORT_ENABLED_PREF_KEY,
    crate::privacy::COMMUNITY_STATS_ENABLED_PREF_KEY,
    crate::privacy::PROFILE_ACTIVITY_ENABLED_PREF_KEY,
];

/// What sealed mode does not hold back yet, as stable ids for
/// `GET /api/network/status`. A client must not claim "no outbound
/// connections" while this list is not empty. Each id is explained in the
/// module text above and on the docs page.
pub const SEALED_KNOWN_GAPS: [&str; 4] = [
    "requested-calls",
    "agent-registry-stale-refresh",
    "operator-configured-services",
    "child-processes",
];

/// Resolved once at boot, read everywhere. A process global, like the one of
/// `safe_mode` and for the same reason. The readers (the privacy resolvers,
/// the boot phases, the update route) are reached from paths that hold no
/// server state.
static MODE: AtomicU8 = AtomicU8::new(0);

#[cfg(test)]
thread_local! {
    /// The mode of the running test's own thread. Unit tests share one process,
    /// so a test never writes [`MODE`]: it seals its own thread (see
    /// [`SealedForTest`]) and leaves every other test open.
    static TEST_MODE: std::cell::Cell<Option<NetworkMode>> =
        const { std::cell::Cell::new(None) };
}

/// The mode this process runs in (`Open` until boot has resolved it).
pub fn mode() -> NetworkMode {
    #[cfg(test)]
    {
        if let Some(mode) = TEST_MODE.with(|cell| cell.get()) {
            return mode;
        }
    }
    NetworkMode::from_u8(MODE.load(Ordering::Acquire))
}

/// Whether sealed mode is active for this process run.
pub fn is_sealed() -> bool {
    mode() == NetworkMode::Sealed
}

/// Publish the boot-resolved mode. Called once, from [`resolve_from_env`]. A
/// later flip would be a lie, because the tasks the mode holds back are decided
/// at boot.
fn set_resolved(mode: NetworkMode) {
    MODE.store(mode.as_u8(), Ordering::Release);
}

/// Seals the calling test's thread until it is dropped, then restores what was
/// there. Works for `#[test]` and for the default (current thread)
/// `#[tokio::test]`; a test on a multi-thread runtime must not rely on it.
#[cfg(test)]
pub(crate) struct SealedForTest(Option<NetworkMode>);

#[cfg(test)]
impl SealedForTest {
    pub(crate) fn on_this_thread() -> Self {
        Self(TEST_MODE.with(|cell| cell.replace(Some(NetworkMode::Sealed))))
    }
}

#[cfg(test)]
impl Drop for SealedForTest {
    fn drop(&mut self) {
        let previous = self.0;
        TEST_MODE.with(|cell| cell.set(previous));
    }
}

/// Parse the value of `RYU_NETWORK_MODE`. `None` means the name is not set.
///
/// Not set is `Open`, so an existing install does not change. `open` and
/// `sealed` are matched trimmed and without regard to case. Anything else,
/// including an empty value, is an error and the caller refuses to start.
pub fn parse(value: Option<&str>) -> Result<NetworkMode, String> {
    let Some(raw) = value else {
        return Ok(NetworkMode::Open);
    };
    match raw.trim().to_ascii_lowercase().as_str() {
        "open" => Ok(NetworkMode::Open),
        "sealed" => Ok(NetworkMode::Sealed),
        "" => Err(format!(
            "{NETWORK_MODE_ENV} is set but empty; use open or sealed, or remove it"
        )),
        _ => Err(format!(
            "{NETWORK_MODE_ENV} accepts open or sealed, not {raw:?}"
        )),
    }
}

/// Read `RYU_NETWORK_MODE`, publish the mode and return it.
///
/// A value that is not valid Unicode cannot be `open` or `sealed`, so it fails
/// like any other unrecognised value instead of being read as unset.
pub fn resolve_from_env() -> Result<NetworkMode, String> {
    let mode = match std::env::var_os(NETWORK_MODE_ENV) {
        None => NetworkMode::Open,
        Some(raw) => {
            let raw = raw.to_string_lossy();
            parse(Some(raw.as_ref()))?
        }
    };
    set_resolved(mode);
    Ok(mode)
}

/// Turn every automatic local download off for this process run.
///
/// Every automatic download site asks
/// `sidecar::onboarding::local_stack_auto_install_skipped`, which reads
/// `RYU_SKIP_LOCAL_STACK_INSTALL`. Sealed mode sets that name to `1` at boot,
/// over whatever the operator wrote there, so one switch covers the sites that
/// exist and the ones added later. Called once from
/// `boot::runtime_hosts::install_runtime_hosts`, at the same point where the
/// node config file writes the environment and before any task reads it.
pub fn hold_back_automatic_downloads() {
    std::env::set_var(
        crate::sidecar::onboarding::SKIP_LOCAL_STACK_INSTALL_ENV,
        "1",
    );
}

/// Whether `mode` forces the boolean privacy preference `pref_key` off.
pub fn forces_off_in(mode: NetworkMode, pref_key: &str) -> bool {
    mode == NetworkMode::Sealed && SEALED_OFF_PREF_KEYS.contains(&pref_key)
}

/// Whether this process run forces the boolean privacy preference `pref_key`
/// off. The one call `privacy::effective_boolean_privacy_preference` makes, so
/// every resolver and the preferences route agree.
pub fn forces_off(pref_key: &str) -> bool {
    forces_off_in(mode(), pref_key)
}

/// The body of `GET /api/network/status` for `mode`.
///
/// `holds_back_background_calls` says that the boot gates are active, not that
/// nothing leaves: `known_gaps` lists what sealed mode does not cover yet and
/// `blocks_requested_calls` is `false` in both modes, because part 1 does not
/// refuse a call a client asks for. A client must not show "no outbound
/// connections" on `sealed` alone.
pub fn status_json(mode: NetworkMode) -> serde_json::Value {
    let sealed = mode == NetworkMode::Sealed;
    let forced_off: &[&str] = if sealed { &SEALED_OFF_PREF_KEYS } else { &[] };
    let known_gaps: &[&str] = if sealed { &SEALED_KNOWN_GAPS } else { &[] };
    serde_json::json!({
        "mode": mode.as_str(),
        "sealed": sealed,
        "forced_off_preferences": forced_off,
        "holds_back_background_calls": sealed,
        "automatic_downloads_off": sealed,
        "known_gaps": known_gaps,
        "blocks_requested_calls": false,
    })
}

#[cfg(test)]
#[path = "network_mode_tests.rs"]
mod tests;
