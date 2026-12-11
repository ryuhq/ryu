//! Desktop (exit) side: keep one outbound session to each node this computer
//! routes while the user's choice says so.
//!
//! Two choices live here. "Route traffic through this computer" covers the
//! user's cloud nodes and carries all their web traffic. Separately, the user
//! can pick individual self-hosted computers on their tailnet, one switch per
//! computer: this computer then carries their model provider traffic only (see
//! [`super::scope`] and [`super::private_link`]), whether or not the cloud
//! setting is on.
//!
//! The desktop app supplies the node list and node credentials (they are never
//! persisted here); this module owns connecting (see [`super::exit_link`]),
//! reporting per-node state, and detaching nodes the user turned off.

use super::{
    exit_link::{run_link, LinkShared, CONNECT_TIMEOUT, LATENCY_UNKNOWN},
    link_gate, private_link,
    scope::RouteScope,
    ENABLED_PREF_KEY, MODEL_NODES_PREF_KEY, ROUTE_PATH,
};
use crate::server::preferences::PreferencesStore;
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeSet, HashMap},
    sync::{atomic::Ordering, Mutex, OnceLock},
};
use tokio::task::JoinHandle;

const MAX_NODES: usize = 16;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExitTarget {
    pub node_id: String,
    /// The node's Core base URL (`https://…` or `http://…`).
    pub url: String,
    /// Bearer the node accepts for its owner (a managed user/delegation JWT,
    /// or the node token of a self-hosted computer).
    pub token: String,
    /// What this computer carries for the node. `models` marks one of the
    /// user's own self-hosted computers: private network only, model provider
    /// hosts only. Absent means a cloud node (`all`).
    #[serde(default)]
    pub scope: RouteScope,
    /// Stop routing this node and tell it to return to its own network.
    #[serde(default)]
    pub detach: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case", tag = "state")]
pub(crate) enum LinkState {
    Connecting,
    Connected {
        #[serde(rename = "connectedSinceMs")]
        since_ms: i64,
    },
    Offline {
        error: String,
    },
    /// The node's organization has turned local egress routing off.
    DisabledByAdmin,
    /// The node rejected the credential; the app must supply a fresh one.
    Unauthorized,
}

struct Link {
    shared: LinkShared,
    task: JoinHandle<()>,
}

struct Exit {
    links: Mutex<HashMap<String, Link>>,
    device_name: Mutex<String>,
}

fn exit() -> &'static Exit {
    static EXIT: OnceLock<Exit> = OnceLock::new();
    EXIT.get_or_init(|| Exit {
        links: Mutex::new(HashMap::new()),
        device_name: Mutex::new("Desktop".to_owned()),
    })
}

/// The name this computer shows on a node while attached.
pub(super) fn device_name() -> String {
    exit()
        .device_name
        .lock()
        .map(|name| name.clone())
        .unwrap_or_default()
}

/// The user's persisted choice for cloud nodes (default off).
pub(crate) async fn enabled(preferences: &PreferencesStore) -> bool {
    preferences
        .get(ENABLED_PREF_KEY)
        .await
        .ok()
        .flatten()
        .is_some_and(|value| matches!(value.trim(), "true" | "1" | "on" | "yes"))
}

/// The self-hosted computers the user chose to route (default none).
async fn model_nodes(preferences: &PreferencesStore) -> BTreeSet<String> {
    preferences
        .get(MODEL_NODES_PREF_KEY)
        .await
        .ok()
        .flatten()
        .and_then(|value| serde_json::from_str::<Vec<String>>(&value).ok())
        .unwrap_or_default()
        .into_iter()
        .collect()
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct NodeLinkStatus {
    pub node_id: String,
    pub scope: RouteScope,
    /// Round trip of the link's last answered ping.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub latency_ms: Option<u64>,
    #[serde(flatten)]
    pub state: LinkState,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ExitStatus {
    pub enabled: bool,
    /// The self-hosted computers whose model traffic this computer routes.
    pub model_node_ids: Vec<String>,
    pub nodes: Vec<NodeLinkStatus>,
}

pub(crate) async fn status(preferences: &PreferencesStore) -> ExitStatus {
    let mut nodes: Vec<NodeLinkStatus> = exit()
        .links
        .lock()
        .map(|links| {
            links
                .iter()
                .map(|(node_id, link)| NodeLinkStatus {
                    node_id: node_id.clone(),
                    scope: link.shared.scope,
                    latency_ms: Some(link.shared.latency_ms.load(Ordering::Acquire))
                        .filter(|latency| *latency != LATENCY_UNKNOWN),
                    state: link
                        .shared
                        .state
                        .lock()
                        .map(|state| state.clone())
                        .unwrap_or(LinkState::Connecting),
                })
                .collect()
        })
        .unwrap_or_default();
    nodes.sort_by(|left, right| left.node_id.cmp(&right.node_id));
    ExitStatus {
        enabled: enabled(preferences).await,
        model_node_ids: model_nodes(preferences).await.into_iter().collect(),
        nodes,
    }
}

/// The refusal for a node list that is too long or holds an unusable entry.
const INVALID_LIST: &str = "invalid node list";
/// The refusal for an address that is more than a plain base. Fixed text: the
/// address itself, which may hold a secret, is never repeated.
const INVALID_ADDRESS: &str =
    "a node address must be plain http or https, without a user name, a password, a query or a fragment";

/// Whether a node address is an absolute http(s) base and nothing more: no
/// user name, no password, no query and no fragment. The address is shown in
/// link errors and kept as the node's id, so it must not be able to carry a
/// secret, and it is joined with a path as text, so a fragment would swallow
/// that path. An `@` anywhere is refused too: the address is used as typed,
/// and what stands before an `@` is user information whether or not it
/// parses as empty.
fn plain_base(address: &str) -> bool {
    !address.contains('@')
        && url::Url::parse(address).is_ok_and(|url| {
            matches!(url.scheme(), "http" | "https")
                && url.host_str().is_some()
                && url.query().is_none()
                && url.fragment().is_none()
                && url.username().is_empty()
                && url.password().is_none()
        })
}

/// Reject targets whose URL is not a plain http(s) base (see [`plain_base`]).
fn valid_target(target: &ExitTarget) -> bool {
    !target.node_id.trim().is_empty()
        && target.node_id.len() <= 128
        && !target.token.trim().is_empty()
        && plain_base(&target.url)
}

/// Why a request's node list is refused, if it is.
fn refusal(targets: &[ExitTarget]) -> Option<&'static str> {
    if targets.len() > MAX_NODES {
        return Some(INVALID_LIST);
    }
    if !targets.iter().all(|target| plain_base(&target.url)) {
        return Some(INVALID_ADDRESS);
    }
    if !targets.iter().all(valid_target) {
        return Some(INVALID_LIST);
    }
    None
}

/// A node to tell to return to its own network.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Detach {
    url: String,
    token: String,
    scope: RouteScope,
}

/// What one request from the app asks for.
struct Plan {
    /// Links that should run, by node id.
    wanted: HashMap<String, ExitTarget>,
    detach: HashMap<String, Detach>,
    /// The self-hosted computers chosen after this request.
    model_nodes: BTreeSet<String>,
}

/// Sort the app's node list. A cloud node runs only while the cloud setting is
/// on and is detached when it is off, as before. A self-hosted computer is
/// its own switch: listing it turns it on, whatever the cloud setting says,
/// and only an explicit `detach` turns it off. A missing or incomplete list
/// therefore never returns a self-hosted computer to its own network.
fn plan(enable: bool, targets: Vec<ExitTarget>, chosen: &BTreeSet<String>) -> Plan {
    let mut plan = Plan {
        wanted: HashMap::new(),
        detach: HashMap::new(),
        model_nodes: chosen.clone(),
    };
    for target in targets {
        let models = target.scope == RouteScope::Models;
        if models && target.detach {
            plan.model_nodes.remove(&target.node_id);
        } else if models {
            plan.model_nodes.insert(target.node_id.clone());
        }
        if target.detach || !(models || enable) {
            plan.wanted.remove(&target.node_id);
            plan.detach.insert(
                target.node_id,
                Detach {
                    url: target.url,
                    token: target.token,
                    scope: target.scope,
                },
            );
        } else {
            plan.detach.remove(&target.node_id);
            plan.wanted.insert(target.node_id.clone(), target);
        }
    }
    plan
}

/// Apply the user's choice and the app's current node list.
pub(crate) async fn configure(
    preferences: &PreferencesStore,
    enable: bool,
    device_name: Option<String>,
    targets: Vec<ExitTarget>,
) -> Result<(), String> {
    if let Some(reason) = refusal(&targets) {
        return Err(reason.to_owned());
    }
    let chosen = model_nodes(preferences).await;
    let plan = plan(enable, targets, &chosen);
    if plan.model_nodes.len() > MAX_NODES {
        return Err(INVALID_LIST.to_owned());
    }
    preferences
        .set(ENABLED_PREF_KEY, if enable { "true" } else { "false" })
        .await
        .map_err(|error| format!("could not save the setting: {error}"))?;
    if plan.model_nodes != chosen {
        let ids: Vec<&String> = plan.model_nodes.iter().collect();
        let serialized = serde_json::to_string(&ids).map_err(|error| error.to_string())?;
        preferences
            .set(MODEL_NODES_PREF_KEY, &serialized)
            .await
            .map_err(|error| format!("could not save the setting: {error}"))?;
    }
    if let Some(name) = device_name
        .map(|name| {
            name.trim()
                .chars()
                .filter(|c| !c.is_control())
                .take(64)
                .collect::<String>()
        })
        .filter(|name| !name.is_empty())
    {
        if let Ok(mut device) = exit().device_name.lock() {
            *device = name;
        }
    }
    let detach = apply(enable, plan)?;
    send_detaches(detach).await;
    Ok(())
}

/// Stop the links the plan no longer wants and start the new ones. Returns
/// every node to tell to return to its own network.
fn apply(enable: bool, plan: Plan) -> Result<HashMap<String, Detach>, String> {
    let Plan {
        wanted,
        mut detach,
        model_nodes,
    } = plan;
    let Ok(mut links) = exit().links.lock() else {
        return Err("route state is unavailable".to_owned());
    };
    links.retain(|node_id, link| {
        let scope = link.shared.scope;
        let keep = match wanted.get(node_id) {
            Some(target) => target.url == link.shared.url && target.scope == scope,
            // A request that does not list a chosen self-hosted computer (an
            // older app, a list still loading) leaves its link running.
            None => {
                scope == RouteScope::Models
                    && model_nodes.contains(node_id)
                    && !detach.contains_key(node_id)
            }
        };
        if !keep {
            link.task.abort();
            // Turning the cloud setting off returns every cloud node this
            // computer served to its cloud path, listed or not, instead of
            // leaving it failing closed.
            if !enable && scope == RouteScope::All {
                detach.entry(node_id.clone()).or_insert_with(|| Detach {
                    url: link.shared.url.clone(),
                    token: link.shared.token(),
                    scope,
                });
            }
        }
        keep
    });
    for (node_id, target) in wanted {
        if let Some(link) = links.get(&node_id) {
            let changed = link
                .shared
                .token
                .lock()
                .map(|mut token| {
                    let changed = *token != target.token;
                    *token = target.token.clone();
                    changed
                })
                .unwrap_or(false);
            if changed {
                link.shared.wake.notify_one();
            }
            continue;
        }
        let shared = LinkShared::new(target.url, target.scope, target.token);
        let task = tokio::spawn(run_link(shared.clone()));
        links.insert(node_id, Link { shared, task });
    }
    Ok(detach)
}

/// Tell each node to stop expecting this computer. Best effort: a node that
/// cannot be reached keeps failing closed until its owner turns the route off
/// on the node itself.
async fn send_detaches(detach: HashMap<String, Detach>) {
    let direct = reqwest::Client::new();
    for target in detach.into_values() {
        let url = format!("{}{ROUTE_PATH}", target.url.trim_end_matches('/'));
        match target.scope {
            RouteScope::All => {
                let request = direct
                    .delete(url)
                    .bearer_auth(target.token)
                    .timeout(CONNECT_TIMEOUT)
                    .send();
                if let Err(error) = request.await {
                    tracing::debug!("local egress: detach request failed: {error}");
                }
            }
            // A self-hosted computer's credential goes out under the same
            // gate as its link: over the tailnet, and without TLS only on a
            // socket the Tailscale on this computer has proven.
            RouteScope::Models => {
                let sending = private_link::delete(&url, &target.token, link_gate::SYSTEM);
                match tokio::time::timeout(CONNECT_TIMEOUT, sending).await {
                    Ok(Ok(_)) => {}
                    Ok(Err(error)) => tracing::debug!("local egress: detach skipped: {error}"),
                    Err(_) => tracing::debug!("local egress: detach skipped: timed out"),
                }
            }
        }
    }
}

#[cfg(test)]
#[path = "exit_tests.rs"]
mod tests;
