//! No tool changes Shadow's capture consent.
//!
//! `POST /api/shadow/capture/consent` decides which devices Shadow records
//! (screen, microphone, keyboard and mouse, activity). The route admits a
//! caller on this device that passes Core's auth. An app's `http` tool with a
//! `core:` address is dialled by Core itself at 127.0.0.1, with the node token
//! when the manifest may read it, so to the route it looks exactly like the
//! desktop app or a person's CLI. Two layers keep the tool path off it:
//!
//! - [`refusal`] refuses such a tool call before any I/O, whatever host it
//!   names and however the path is spelled.
//! - [`stamp_tool_call`] marks every tool request that stays on this device or
//!   its private network with [`TOOL_CALL_HEADER`], and the route refuses a
//!   marked change ([`is_tool_call`]), in case a spelling of the path or a
//!   later change of the router slips past the first layer.
//!
//! Reads stay allowed: showing the state turns nothing on.
//!
//! The mark only ever narrows what a request may do, so it needs no proof (the
//! same reasoning as [`crate::self_api::SELF_API_CALL_HEADER`]). Its absence
//! proves nothing: a plain local process (a shell command, an MCP server, any
//! program of the same user that holds the node token) is not a tool call of
//! this executor, carries no mark, and the route cannot tell it from the
//! desktop app.

/// Set on every request a tool sends to this device or its private network.
/// Only its presence counts. The desktop app and the CLI never send it.
pub(crate) const TOOL_CALL_HEADER: &str = "x-ryu-tool-call";

/// The path segments of the consent route.
const CONSENT_ROUTE: [&str; 4] = ["api", "shadow", "capture", "consent"];

/// How often a path is percent-decoded before it is compared.
const DECODE_ROUNDS: usize = 3;

/// Whether `url` addresses the capture consent route. The comparison ignores
/// case, empty segments, the query and the fragment, and decodes percent
/// escapes, so it names more spellings than the router accepts. Refusing a
/// few harmless URLs is the safe side.
pub(crate) fn names_capture_consent(url: &str) -> bool {
    let Ok(parsed) = reqwest::Url::parse(url) else {
        return false;
    };
    let mut path = parsed.path().to_owned();
    for _ in 0..DECODE_ROUNDS {
        let decoded =
            String::from_utf8_lossy(&urlencoding::decode_binary(path.as_bytes())).into_owned();
        if decoded == path {
            break;
        }
        path = decoded;
    }
    let segments: Vec<&str> = path
        .split(['/', '\\'])
        .filter(|segment| !segment.is_empty() && *segment != ".")
        .collect();
    segments.len() == CONSENT_ROUTE.len()
        && segments
            .iter()
            .zip(CONSENT_ROUTE)
            .all(|(segment, expected)| segment.eq_ignore_ascii_case(expected))
}

/// The error for a tool call that would change the capture consent, or `None`
/// when the call may go ahead. Reads (GET, HEAD) go ahead. Turning a kind off
/// is refused like turning one on: the record holds a person's decisions.
pub(crate) fn refusal(method: &str, url: &str) -> Option<String> {
    let read = method.eq_ignore_ascii_case("GET") || method.eq_ignore_ascii_case("HEAD");
    (!read && names_capture_consent(url)).then(|| {
        "http tool: Shadow's capture consent is changed only by a person in Ryu's settings, \
         never by a tool"
            .to_owned()
    })
}

/// Whether `url` is dialled on this device or its private network, where a
/// Core may be listening: an internal address literal or a local host name.
/// Any other name reaches the dialler only after the SSRF guard saw it resolve
/// to public addresses.
fn stays_local(url: &reqwest::Url) -> bool {
    let Some(host) = url.host_str() else {
        return false;
    };
    let bare = host.trim_start_matches('[').trim_end_matches(']');
    match bare.parse::<std::net::IpAddr>() {
        Ok(address) => ryu_egress::is_blocked_ip(address),
        Err(_) => ryu_egress::is_blocked_hostname(bare),
    }
}

/// Mark a built tool request as a tool call when it stays local. Replaces any
/// value the tool's own header params set. A request to a public host is left
/// alone, so outside services see no new header.
pub(crate) fn stamp_tool_call(request: &mut reqwest::Request) {
    if stays_local(request.url()) {
        request.headers_mut().insert(
            TOOL_CALL_HEADER,
            reqwest::header::HeaderValue::from_static("1"),
        );
    }
}

/// Whether one of Core's own tool paths made this request: an app's `http`
/// tool ([`stamp_tool_call`]) or the agent self-API loopback.
pub(crate) fn is_tool_call(headers: &axum::http::HeaderMap) -> bool {
    headers.contains_key(TOOL_CALL_HEADER) || crate::self_api::is_self_api_call(headers)
}
