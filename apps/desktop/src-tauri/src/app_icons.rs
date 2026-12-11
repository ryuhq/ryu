//! Native app icons for the Timeline: one PNG or SVG data URL per app of a
//! Shadow journal, looked up through the operating system and cached for the
//! life of the process.

use std::collections::{HashMap, HashSet};
use std::sync::{Mutex, OnceLock, PoisonError};

use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::{Deserialize, Serialize};

const MAX_KEY_BYTES: usize = 256;

#[derive(Debug, Clone, Deserialize)]
pub struct TimelineAppIconRequest {
    pub app_path: Option<String>,
    pub bundle_id: Option<String>,
    pub key: String,
    pub name: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct TimelineAppIconResult {
    pub icon_url: Option<String>,
    pub key: String,
}

static ICON_CACHE: OnceLock<Mutex<HashMap<String, Option<String>>>> = OnceLock::new();

fn icon_cache() -> &'static Mutex<HashMap<String, Option<String>>> {
    ICON_CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", STANDARD.encode(bytes))
}

fn valid_key(key: &str) -> Option<String> {
    let trimmed = key.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_KEY_BYTES || trimmed.contains('\0') {
        return None;
    }
    Some(trimmed.to_string())
}

/// One batch resolves at a time, as on the main thread before. A second
/// caller waits here and then reads the first one's results from the cache.
static RESOLVE_ORDER: Mutex<()> = Mutex::new(());

/// Resolve the icons of a journal's apps.
///
/// Async on purpose: a command without `async` runs on the main thread, and
/// an uncached icon costs a read of the app's executable plus a PNG encode.
/// A journal of 30 apps held the window (move, resize, every other IPC call)
/// for that whole time on the first Timeline open of a session.
#[tauri::command]
pub async fn resolve_timeline_app_icons(
    apps: Vec<TimelineAppIconRequest>,
) -> Result<Vec<TimelineAppIconResult>, String> {
    off_main_thread(move || resolve_batch(apps)).await
}

/// Run blocking work on the runtime's blocking pool and wait for its result.
async fn off_main_thread<T, F>(work: F) -> Result<T, String>
where
    F: FnOnce() -> T + Send + 'static,
    T: Send + 'static,
{
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| format!("app icon task failed: {error}"))
}

fn resolve_batch(apps: Vec<TimelineAppIconRequest>) -> Vec<TimelineAppIconResult> {
    // A poisoned lock only means an earlier batch panicked; it guards no data.
    let _order = RESOLVE_ORDER.lock().unwrap_or_else(PoisonError::into_inner);
    let mut native = NativeResolver::default();
    let mut seen = HashSet::new();
    let mut results = Vec::new();

    for app in apps {
        let Some(key) = valid_key(&app.key) else {
            continue;
        };
        if !seen.insert(key.clone()) {
            continue;
        }

        let icon_url = if let Ok(cache) = icon_cache().lock() {
            cache.get(&key).cloned()
        } else {
            None
        }
        .unwrap_or_else(|| {
            let icon_url = native.resolve(&app);
            if let Ok(mut cache) = icon_cache().lock() {
                cache.insert(key.clone(), icon_url.clone());
            }
            icon_url
        });

        results.push(TimelineAppIconResult { icon_url, key });
    }

    results
}

/// Native state shared by the icons of one batch. Only Windows keeps any, and
/// it is set up on first use, so a batch served from the cache makes no
/// native call.
#[derive(Default)]
struct NativeResolver {
    #[cfg(target_os = "windows")]
    session: Option<windows::Session>,
}

impl NativeResolver {
    fn resolve(&mut self, app: &TimelineAppIconRequest) -> Option<String> {
        #[cfg(target_os = "macos")]
        {
            return macos::resolve(app);
        }

        #[cfg(target_os = "windows")]
        {
            return self
                .session
                .get_or_insert_with(windows::Session::start)
                .resolve(app);
        }

        #[cfg(target_os = "linux")]
        {
            return linux::resolve(app);
        }

        #[allow(unreachable_code)]
        None
    }
}

#[cfg(target_os = "macos")]
mod macos;

#[cfg(target_os = "windows")]
mod windows;

#[cfg(target_os = "linux")]
mod linux;

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_blank_or_oversized_keys() {
        assert_eq!(valid_key("  "), None);
        assert_eq!(valid_key(&"x".repeat(MAX_KEY_BYTES + 1)), None);
        assert_eq!(
            valid_key("name:whatsapp"),
            Some("name:whatsapp".to_string())
        );
    }

    #[test]
    fn command_deduplicates_and_degrades_for_missing_apps() {
        let key = format!("missing-test-{}", std::process::id());
        let request = || TimelineAppIconRequest {
            app_path: Some("/definitely/missing/application".to_string()),
            bundle_id: None,
            key: key.clone(),
            name: "Missing app".to_string(),
        };
        let results = resolve_batch(vec![request(), request()]);
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].key, key);
        assert_eq!(results[0].icon_url, None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn resolves_an_installed_macos_app_icon() {
        let results = resolve_batch(vec![TimelineAppIconRequest {
            app_path: Some("/Applications/WhatsApp.app".to_string()),
            bundle_id: Some("com.whatsapp.WhatsApp".to_string()),
            key: "installed-whatsapp-proof".to_string(),
            name: "WhatsApp".to_string(),
        }]);

        assert_eq!(results.len(), 1);
        assert!(
            results[0]
                .icon_url
                .as_deref()
                .is_some_and(|url| url.starts_with("data:image/png;base64,")),
            "expected a PNG data URL for the installed WhatsApp app"
        );
    }

    #[test]
    fn command_runs_off_the_calling_thread_and_keeps_its_result() {
        let caller = std::thread::current().id();
        let worker =
            tauri::async_runtime::block_on(off_main_thread(|| std::thread::current().id()))
                .expect("the blocking task completes");
        assert_ne!(worker, caller);

        let key = format!("missing-async-test-{}", std::process::id());
        let results = tauri::async_runtime::block_on(resolve_timeline_app_icons(vec![
            TimelineAppIconRequest {
                app_path: Some("/definitely/missing/application".to_string()),
                bundle_id: None,
                key: key.clone(),
                name: "Missing app".to_string(),
            },
        ]))
        .expect("the icon task completes");
        assert_eq!(results.len(), 1);
        assert_eq!(results[0].key, key);
        assert_eq!(results[0].icon_url, None);
    }

    #[test]
    fn a_cached_batch_is_answered_in_request_order() {
        let first = format!("order-a-{}", std::process::id());
        let second = format!("order-b-{}", std::process::id());
        let request = |key: &str| TimelineAppIconRequest {
            app_path: Some("/definitely/missing/application".to_string()),
            bundle_id: None,
            key: key.to_string(),
            name: "Missing app".to_string(),
        };
        let cold = resolve_batch(vec![request(&second), request(&first)]);
        let warm = resolve_batch(vec![request(&second), request(&first), request("  ")]);
        let keys = |results: &[TimelineAppIconResult]| {
            results
                .iter()
                .map(|result| result.key.clone())
                .collect::<Vec<_>>()
        };
        assert_eq!(keys(&cold), vec![second.clone(), first.clone()]);
        assert_eq!(keys(&warm), keys(&cold));
    }

    #[test]
    fn data_urls_are_csp_safe() {
        assert_eq!(data_url("image/png", &[0, 1]), "data:image/png;base64,AAE=");
    }
}
