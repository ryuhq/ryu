//! Where the user was when an app update restarted Ryu, so the updated app can
//! put them back there once.
//!
//! The install path writes one small record just before it stops the runtime:
//! the main window's frame and the route the webview reported. The first launch
//! that the update guard ADMITS (the relaunch the install handed off to) reads
//! the record, restores the window frame, and hands the route to the webview,
//! which reopens the saved tabs regardless of the "On startup" preference. The
//! record is deleted as it is read, so it applies at most once.
//!
//! The record lives next to `update_schedule`'s, in the OS config dir
//! (`<os-config>/ryu{suffix}/`), never in the install directory: the installer
//! replaces that directory, and a per-user file must not be written into a
//! machine-wide install anyway.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::Manager;

pub const STATE_FILE: &str = "update-resume.json";
const SCHEMA_VERSION: u8 = 1;
/// A record older than this belongs to an update that never came back up (a
/// failed install, a machine switched off mid-way). Restoring a frame and tabs
/// from hours ago on some later launch would surprise more than it helps.
const MAX_AGE_MS: u64 = 6 * 60 * 60 * 1000;

/// The main window's outer frame in physical pixels.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WindowFrame {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub maximized: bool,
}

/// What the update restart saved.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateResume {
    pub schema: u8,
    /// The version being installed. The record only applies to that build.
    pub version: String,
    /// Epoch milliseconds when the record was written.
    pub saved_at: u64,
    /// The webview route at restart time, when the webview started the install.
    #[serde(default)]
    pub route: Option<String>,
    #[serde(default)]
    pub window: Option<WindowFrame>,
}

/// What the webview receives: the route to reopen. The window frame is applied
/// natively before the first paint and is not the renderer's concern.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateResumeView {
    pub route: Option<String>,
}

/// The record taken at startup, waiting for the webview to ask once.
#[derive(Default)]
pub struct UpdateResumeState(Mutex<Option<UpdateResume>>);

fn config_dir() -> Option<PathBuf> {
    dirs::config_dir().map(|d| d.join(format!("ryu{}", crate::profile::suffix())))
}

fn state_path() -> Option<PathBuf> {
    config_dir().map(|d| d.join(STATE_FILE))
}

fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| u64::try_from(d.as_millis()).unwrap_or(u64::MAX))
        .unwrap_or(0)
}

fn same_version(left: &str, right: &str) -> bool {
    let parse = |value: &str| semver::Version::parse(value.trim().trim_start_matches('v')).ok();
    match (parse(left), parse(right)) {
        (Some(left), Some(right)) => left == right,
        _ => false,
    }
}

/// Whether a saved record applies to this launch: the launch was admitted by
/// the update guard, the running build is the one the record was saved for, and
/// the record is recent. A rollback relaunch runs the previous build, so its
/// version does not match and the record is dropped.
pub(crate) fn resume_applies(
    record: &UpdateResume,
    admitted: bool,
    running_version: &str,
    now: u64,
) -> bool {
    admitted
        && record.schema == SCHEMA_VERSION
        && same_version(&record.version, running_version)
        && now >= record.saved_at
        && now - record.saved_at <= MAX_AGE_MS
}

/// Whether the saved frame still lands on a connected monitor. Monitors are
/// `(x, y, width, height)` in physical pixels. The frame counts as visible when
/// a 64 px square at its top-left corner (where the title bar is) overlaps a
/// monitor, so the window can always be dragged back.
pub(crate) fn frame_is_visible(frame: &WindowFrame, monitors: &[(i32, i32, u32, u32)]) -> bool {
    const GRIP: i64 = 64;
    if frame.width == 0 || frame.height == 0 {
        return false;
    }
    let (left, top) = (i64::from(frame.x), i64::from(frame.y));
    monitors.iter().any(|&(x, y, width, height)| {
        let (mx, my) = (i64::from(x), i64::from(y));
        left + GRIP > mx
            && left < mx + i64::from(width)
            && top + GRIP > my
            && top < my + i64::from(height)
    })
}

fn read_record(path: &Path) -> Option<UpdateResume> {
    let raw = std::fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn write_record(path: &Path, record: &UpdateResume) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let json = serde_json::to_vec_pretty(record).map_err(|error| error.to_string())?;
    let temporary = path.with_extension("json.tmp");
    std::fs::write(&temporary, json).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, path).map_err(|error| error.to_string())
}

fn main_window_frame(app: &tauri::AppHandle) -> Option<WindowFrame> {
    let window = app.get_webview_window("main")?;
    let maximized = window.is_maximized().unwrap_or(false);
    let position = window.outer_position().ok()?;
    let size = window.outer_size().ok()?;
    Some(WindowFrame {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized,
    })
}

/// Save where the user is, right before an update restart. Best effort: a
/// failure is logged and the update goes ahead without it.
pub(crate) fn save(app: &tauri::AppHandle, version: &str, route: Option<String>) {
    let Some(path) = state_path() else {
        return;
    };
    let record = UpdateResume {
        schema: SCHEMA_VERSION,
        version: version.to_owned(),
        saved_at: now_ms(),
        route: route.filter(|route| route.starts_with('/') && route.len() <= 2048),
        window: main_window_frame(app),
    };
    if let Err(error) = write_record(&path, &record) {
        tracing::warn!(error = %error, "update_resume save_failed");
    }
}

/// Drop a record whose install did not go ahead.
pub(crate) fn discard() {
    if let Some(path) = state_path() {
        let _ = std::fs::remove_file(path);
    }
}

fn apply_frame(app: &tauri::AppHandle, frame: &WindowFrame) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let monitors: Vec<(i32, i32, u32, u32)> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let position = monitor.position();
            let size = monitor.size();
            (position.x, position.y, size.width, size.height)
        })
        .collect();
    if !frame_is_visible(frame, &monitors) {
        return;
    }
    let _ = window.set_position(tauri::PhysicalPosition::new(frame.x, frame.y));
    let _ = window.set_size(tauri::PhysicalSize::new(frame.width, frame.height));
    if frame.maximized {
        let _ = window.maximize();
    }
}

/// Read and delete the record at startup. When it applies to this launch, put
/// the main window back and keep the route for the webview's one request.
pub(crate) fn restore_at_startup(app: &tauri::AppHandle) {
    let Some(path) = state_path() else {
        return;
    };
    let Some(record) = read_record(&path) else {
        return;
    };
    let _ = std::fs::remove_file(&path);
    let admitted = app
        .state::<crate::update_recovery::UpdateStartupState>()
        .admission
        .is_some();
    let running = app.package_info().version.to_string();
    if !resume_applies(&record, admitted, &running, now_ms()) {
        return;
    }
    if let Some(frame) = &record.window {
        apply_frame(app, frame);
    }
    if let Ok(mut slot) = app.state::<UpdateResumeState>().0.lock() {
        *slot = Some(record);
    }
}

/// The webview's one request for the update restart's route. `None` on every
/// launch but the first one after an update, and on every later call.
#[tauri::command]
pub fn take_update_resume(
    window: tauri::Window,
    state: tauri::State<'_, UpdateResumeState>,
) -> Option<UpdateResumeView> {
    if window.label() != "main" {
        return None;
    }
    let record = state.0.lock().ok()?.take()?;
    Some(UpdateResumeView {
        route: record.route,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn record(version: &str, saved_at: u64) -> UpdateResume {
        UpdateResume {
            schema: SCHEMA_VERSION,
            version: version.into(),
            saved_at,
            route: Some("/chat/abc".into()),
            window: Some(WindowFrame {
                x: 100,
                y: 80,
                width: 1280,
                height: 800,
                maximized: false,
            }),
        }
    }

    #[test]
    fn applies_once_on_the_admitted_launch_of_the_saved_version() {
        let saved = record("0.6.0", 1_000);
        assert!(resume_applies(&saved, true, "0.6.0", 1_000 + 60_000));
        assert!(resume_applies(&saved, true, "v0.6.0", 1_000));
    }

    #[test]
    fn ignored_without_update_admission() {
        assert!(!resume_applies(
            &record("0.6.0", 1_000),
            false,
            "0.6.0",
            2_000
        ));
    }

    #[test]
    fn ignored_after_a_rollback_to_the_previous_build() {
        assert!(!resume_applies(
            &record("0.6.0", 1_000),
            true,
            "0.5.1",
            2_000
        ));
        assert!(!resume_applies(
            &record("not-a-version", 1_000),
            true,
            "0.6.0",
            2_000
        ));
    }

    #[test]
    fn ignored_when_stale_or_from_the_future() {
        let saved = record("0.6.0", 10_000);
        assert!(!resume_applies(
            &saved,
            true,
            "0.6.0",
            10_000 + MAX_AGE_MS + 1
        ));
        assert!(!resume_applies(&saved, true, "0.6.0", 9_999));
        assert!(resume_applies(&saved, true, "0.6.0", 10_000 + MAX_AGE_MS));
    }

    #[test]
    fn ignored_for_an_unknown_schema() {
        let mut saved = record("0.6.0", 1_000);
        saved.schema = SCHEMA_VERSION + 1;
        assert!(!resume_applies(&saved, true, "0.6.0", 2_000));
    }

    #[test]
    fn a_frame_restores_only_onto_a_connected_monitor() {
        let frame = record("0.6.0", 0).window.unwrap();
        let laptop = (0, 0, 1920, 1080);
        let right = (1920, 0, 2560, 1440);
        assert!(frame_is_visible(&frame, &[laptop]));
        let on_right = WindowFrame { x: 2000, ..frame };
        assert!(frame_is_visible(&on_right, &[laptop, right]));
        assert!(!frame_is_visible(&on_right, &[laptop]));
        // A title bar just above the top edge can still be grabbed.
        let nudged = WindowFrame { y: -30, ..frame };
        assert!(frame_is_visible(&nudged, &[laptop]));
        let empty = WindowFrame { width: 0, ..frame };
        assert!(!frame_is_visible(&empty, &[laptop]));
    }

    #[test]
    fn the_record_round_trips_and_tolerates_missing_optional_fields() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join(STATE_FILE);
        let saved = record("0.6.0", 42);
        write_record(&path, &saved).unwrap();
        assert_eq!(read_record(&path), Some(saved));
        std::fs::write(&path, r#"{"schema":1,"version":"0.6.0","savedAt":1}"#).unwrap();
        let minimal = read_record(&path).unwrap();
        assert_eq!(minimal.route, None);
        assert_eq!(minimal.window, None);
        std::fs::write(&path, "not json").unwrap();
        assert_eq!(read_record(&path), None);
    }

    #[test]
    fn the_record_is_never_in_the_install_directory() {
        let path = state_path().expect("config dir");
        let executable = std::env::current_exe().unwrap();
        let install = executable.parent().unwrap();
        assert!(!path.starts_with(install));
        assert_eq!(path.file_name().unwrap(), STATE_FILE);
    }
}
