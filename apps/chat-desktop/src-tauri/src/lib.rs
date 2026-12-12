//! Ryu for Windows and macOS: https://chat.ryuhq.com in its own window.
//!
//! The window loads the live web app; there is no bundled frontend. Link policy:
//! - The main window stays on chat.ryuhq.com, plus the sign-in hosts below so a
//!   redirect-based sign-in can complete. A link to any other site opens in the
//!   system browser.
//! - `window.open` to ryuhq.com or a sign-in provider (the "Sign in with Ryu"
//!   approval page, OAuth popups) opens a child window inside the app that shares
//!   the same cookie store, so the page that opened it keeps a working handle (it
//!   polls for the result and closes it). Any other popup opens in the system
//!   browser.
//! - A sign-in child window may follow redirects anywhere (Google, GitHub,
//!   Discord, an organization's SSO provider), because that is what sign-in does.
//!
//! The webview keeps its default persistent profile (cookies, local storage) in
//! the per-app data directory, so a session survives restarts.

use std::sync::atomic::{AtomicU32, Ordering};

use tauri::webview::{NewWindowFeatures, NewWindowResponse};
use tauri::{AppHandle, Manager, Runtime, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

const APP_URL: &str = "https://chat.ryuhq.com";
const APP_HOST: &str = "chat.ryuhq.com";
const MAIN_LABEL: &str = "main";

// WKWebView's default user agent has no `Version/x Safari/x` token, and Google
// refuses OAuth in agents that look embedded. Present as Safari on macOS.
#[cfg(target_os = "macos")]
const MAC_USER_AGENT: &str = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15";

// Plain clicks on links to another site become `window.open`, which the
// new-window handler sends to the system browser (or, for sign-in hosts, a child
// window). On macOS the navigation callback also fires for subframes, so it
// cannot tell a link click from an embedded frame; routing clicks here keeps
// both working. Runs in the main frame only.
const LINK_SCRIPT: &str = r#"
document.addEventListener("click", function (event) {
  if (event.defaultPrevented || event.button !== 0) return;
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  var target = event.target;
  var anchor = target && target.closest ? target.closest("a[href]") : null;
  if (!anchor || anchor.hasAttribute("download")) return;
  var url;
  try { url = new URL(anchor.href, location.href); } catch (_) { return; }
  if (url.origin === location.origin) return;
  if (!/^(https?|mailto|tel):$/.test(url.protocol)) return;
  event.preventDefault();
  window.open(url.href, "_blank");
}, false);
"#;

static CHILD_COUNTER: AtomicU32 = AtomicU32::new(0);

/// The Ryu hosts the app really uses: the chat app (and app.ryuhq.com, which
/// redirects to it), the site that signs you in and approves devices (with its
/// www alias), and the API that finishes OAuth. An explicit list, not every
/// `*.ryuhq.com`, so no other subdomain can load inside the app.
const RYU_HOSTS: [&str; 5] = [
    APP_HOST,
    "app.ryuhq.com",
    "ryuhq.com",
    "www.ryuhq.com",
    "api.ryuhq.com",
];

fn is_ryu_host(host: &str) -> bool {
    RYU_HOSTS.contains(&host)
}

/// Hosts a sign-in flow passes through. These may load inside the app.
fn is_sign_in_url(url: &Url) -> bool {
    if url.scheme() != "https" {
        return false;
    }
    let Some(host) = url.host_str() else {
        return false;
    };
    let path = url.path();
    is_ryu_host(host)
        || host == "accounts.google.com"
        || host == "appleid.apple.com"
        || host == "login.microsoftonline.com"
        || host == "login.live.com"
        || (host == "github.com"
            && (path.starts_with("/login") || path.starts_with("/sessions") || path == "/session"))
        || (host == "discord.com"
            && (path.starts_with("/oauth2")
                || path.starts_with("/login")
                || path.starts_with("/api/oauth2")))
}

fn is_app_url(url: &Url) -> bool {
    url.scheme() == "https" && url.host_str() == Some(APP_HOST)
}

/// Non-network documents the webview may create on its own.
fn is_local_document(url: &Url) -> bool {
    matches!(url.scheme(), "about" | "blob" | "data")
}

fn open_in_browser(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
    }
}

/// Main window navigation policy.
fn main_navigation(url: &Url) -> bool {
    if is_local_document(url) || is_app_url(url) || is_sign_in_url(url) {
        return true;
    }
    // WebView2 reports top-level navigations only: send the page to the browser.
    #[cfg(windows)]
    {
        open_in_browser(url);
        false
    }
    // WKWebView also reports embedded frames here. Link clicks are routed by
    // LINK_SCRIPT, so let frames load; other schemes (mailto:) go to the system.
    #[cfg(not(windows))]
    {
        if matches!(url.scheme(), "http" | "https") {
            true
        } else {
            open_in_browser(url);
            false
        }
    }
}

/// Sign-in child windows: http(s) may go anywhere (SSO providers vary); other
/// schemes (mailto:, app links) go to the system.
fn child_navigation(url: &Url) -> bool {
    if is_local_document(url) || matches!(url.scheme(), "http" | "https") {
        return true;
    }
    open_in_browser(url);
    false
}

fn new_window_request<R: Runtime>(
    app: &AppHandle<R>,
    url: Url,
    features: NewWindowFeatures,
) -> NewWindowResponse<R> {
    let in_app = is_local_document(&url) || is_app_url(&url) || is_sign_in_url(&url);
    if !in_app {
        open_in_browser(&url);
        return NewWindowResponse::Deny;
    }
    match build_child_window(app, features) {
        Ok(window) => NewWindowResponse::Create { window },
        Err(_) => {
            open_in_browser(&url);
            NewWindowResponse::Deny
        }
    }
}

fn build_child_window<R: Runtime>(
    app: &AppHandle<R>,
    features: NewWindowFeatures,
) -> tauri::Result<WebviewWindow<R>> {
    let label = format!("signin-{}", CHILD_COUNTER.fetch_add(1, Ordering::Relaxed));
    let handle = app.clone();
    // The webview starts blank and the engine then loads the requested URL into
    // it, which keeps `window.opener` and the opener's handle connected.
    let builder = WebviewWindowBuilder::new(
        app,
        label,
        WebviewUrl::External("about:blank".parse().expect("valid url")),
    )
    .title("Ryu")
    .inner_size(480.0, 760.0)
    .min_inner_size(360.0, 480.0)
    .center()
    .window_features(features)
    .on_navigation(child_navigation)
    .on_new_window(move |url, features| new_window_request(&handle, url, features))
    .on_document_title_changed(|window, title| {
        let title = title.trim();
        let _ = window.set_title(if title.is_empty() { "Ryu" } else { title });
    });
    #[cfg(target_os = "macos")]
    let builder = builder.user_agent(MAC_USER_AGENT);
    builder.build()
}

fn focus_main<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(MAIN_LABEL) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub fn run() {
    tauri::Builder::default()
        // Registered first: a second launch hands over to the running app.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            focus_main(app);
        }))
        .setup(|app| {
            let handle = app.handle().clone();
            let builder = WebviewWindowBuilder::new(
                app,
                MAIN_LABEL,
                WebviewUrl::External(APP_URL.parse().expect("valid url")),
            )
            .title("Ryu")
            .inner_size(1200.0, 800.0)
            .min_inner_size(380.0, 600.0)
            .center()
            .resizable(true)
            .zoom_hotkeys_enabled(true)
            .initialization_script(LINK_SCRIPT)
            .on_navigation(main_navigation)
            .on_new_window(move |url, features| new_window_request(&handle, url, features));
            #[cfg(target_os = "macos")]
            let builder = builder.user_agent(MAC_USER_AGENT);
            builder.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Ryu");
}
