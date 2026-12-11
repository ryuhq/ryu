//! A fake MCP registry for the tests: no network. It is mounted behind the
//! crate's host seam and answers each test under that test's own base URL, so
//! tests can run in parallel on the one process-wide host.

use std::collections::HashMap;
use std::future::Future;
use std::sync::{Arc, Mutex, OnceLock};
use std::task::{Context, Poll, Wake, Waker};

use anyhow::{anyhow, Result};
use serde_json::{json, Value};

use crate::{set_global_host, McpCatalogHost};

type Handler = Arc<dyn Fn(&str) -> Result<String> + Send + Sync>;

fn routes() -> &'static Mutex<HashMap<String, Handler>> {
    static ROUTES: OnceLock<Mutex<HashMap<String, Handler>>> = OnceLock::new();
    ROUTES.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The host every test shares. It hands a URL to the registry mounted at the
/// URL's base and fails for a base no test mounted.
struct FakeHost;

#[async_trait::async_trait]
impl McpCatalogHost for FakeHost {
    async fn guarded_get_bytes(&self, url: &str) -> Result<Vec<u8>> {
        let handler = {
            let mounted = routes().lock().expect("routes lock");
            mounted
                .iter()
                .find(|(base, _)| url.starts_with(base.as_str()))
                .map(|(_, handler)| Arc::clone(handler))
        };
        let handler = handler.ok_or_else(|| anyhow!("fake registry has no route for {url}"))?;
        handler(url).map(String::into_bytes)
    }
}

/// One test's registry: a base URL and the request paths it has served.
pub(super) struct FakeRegistry {
    pub(super) base: String,
    calls: Arc<Mutex<Vec<String>>>,
}

impl FakeRegistry {
    /// Mount `respond` under a base URL unique to `test`. `respond` gets the
    /// path and query of each request (for example
    /// `/v0.1/servers?limit=100&version=latest`) and returns the body, or the
    /// error the guarded fetch would return for a non-2xx answer.
    pub(super) fn mount(
        test: &str,
        respond: impl Fn(&str) -> Result<String> + Send + Sync + 'static,
    ) -> Self {
        set_global_host(Arc::new(FakeHost));
        let base = format!("https://{test}.registry.test");
        let calls: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
        let seen = Arc::clone(&calls);
        let prefix = base.clone();
        let handler: Handler = Arc::new(move |url: &str| {
            let path = url.strip_prefix(prefix.as_str()).unwrap_or(url).to_string();
            seen.lock().expect("calls lock").push(path.clone());
            // Like the real registry, refuse a page size above 100.
            if let Some(limit) = param(&path, "limit") {
                if limit.parse::<usize>().map_or(true, |n| n > 100) {
                    return Err(anyhow!(
                        "{url} returned HTTP 422 Unprocessable Entity (expected number <= 100)"
                    ));
                }
            }
            respond(&path)
        });
        routes()
            .lock()
            .expect("routes lock")
            .insert(format!("{base}/"), handler);
        Self { base, calls }
    }

    /// Every request path served so far, in order.
    pub(super) fn calls(&self) -> Vec<String> {
        self.calls.lock().expect("calls lock").clone()
    }
}

/// The raw (still percent-encoded) value of one query parameter of `path`.
pub(super) fn param(path: &str, key: &str) -> Option<String> {
    let (_, query) = path.split_once('?')?;
    query.split('&').find_map(|pair| {
        let (name, value) = pair.split_once('=')?;
        (name == key).then(|| value.to_string())
    })
}

/// True for a request to the list route, false for the by-name route.
pub(super) fn is_list(path: &str) -> bool {
    path == "/v0.1/servers" || path.starts_with("/v0.1/servers?")
}

/// One entry in the official wrapped shape: `{ server, _meta }` with the
/// lifecycle status under the registry's `_meta` key.
pub(super) fn entry(name: &str, version: &str, status: &str) -> Value {
    json!({
        "server": {
            "name": name,
            "description": format!("{name} description"),
            "version": version,
            "remotes": [{ "type": "streamable-http", "url": "https://mcp.vendor.test/mcp" }]
        },
        "_meta": {
            "io.modelcontextprotocol.registry/official": { "status": status, "isLatest": true }
        }
    })
}

/// A list page in the official shape, with `nextCursor` when there is one.
pub(super) fn page(entries: Vec<Value>, next: Option<&str>) -> String {
    let mut metadata = json!({ "count": entries.len() });
    if let Some(next) = next {
        metadata["nextCursor"] = json!(next);
    }
    json!({ "servers": entries, "metadata": metadata }).to_string()
}

struct NoopWake;

impl Wake for NoopWake {
    fn wake(self: Arc<Self>) {}
}

/// Drive a future to completion on the test thread. The fake host never
/// waits, so every poll makes progress and no runtime is needed.
pub(super) fn block_on<F: Future>(future: F) -> F::Output {
    let waker = Waker::from(Arc::new(NoopWake));
    let mut context = Context::from_waker(&waker);
    let mut future = Box::pin(future);
    for _ in 0..100_000 {
        if let Poll::Ready(output) = future.as_mut().poll(&mut context) {
            return output;
        }
    }
    panic!("the future did not complete");
}
