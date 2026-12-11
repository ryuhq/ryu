//! Headless sessions: hosts with no desktop for the automation stack to see or
//! drive. Ghost's input code refuses physical input there, and Core does not
//! start the Ghost sidecar there (a server image has no display to capture).

/// Env flag that marks a session as headless (no physical input, no desktop).
pub const HEADLESS_ENV: &str = "RYU_GHOST_HEADLESS";

fn env_set(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.trim().is_empty())
}

/// Pure core of [`headless_session`]: the flag is `1`/`true` (case-insensitive),
/// or on Linux neither display variable is set.
fn headless_from(
    flag: Option<&str>,
    display: Option<&str>,
    wayland_display: Option<&str>,
    linux: bool,
) -> bool {
    let flagged = flag.is_some_and(|v| {
        let v = v.trim();
        v == "1" || v.eq_ignore_ascii_case("true")
    });
    flagged || (linux && display.is_none() && wayland_display.is_none())
}

/// True if env `RYU_GHOST_HEADLESS` is `1`/`true`, or (Linux) neither `DISPLAY`
/// nor `WAYLAND_DISPLAY` is set.
pub fn headless_session() -> bool {
    headless_from(
        env_set(HEADLESS_ENV).as_deref(),
        env_set("DISPLAY").as_deref(),
        env_set("WAYLAND_DISPLAY").as_deref(),
        cfg!(target_os = "linux"),
    )
}

#[cfg(test)]
mod tests {
    use super::headless_from;

    #[test]
    fn headless_from_honours_flag_and_linux_displays() {
        assert!(headless_from(Some("1"), Some(":0"), None, true));
        assert!(headless_from(Some("TRUE"), None, None, false));
        assert!(!headless_from(Some("0"), Some(":0"), None, true));
        assert!(!headless_from(None, Some(":0"), None, true));
        assert!(!headless_from(None, None, Some("wayland-0"), true));
        assert!(headless_from(None, None, None, true));
        // Off Linux, missing display variables mean nothing.
        assert!(!headless_from(None, None, None, false));
    }
}
