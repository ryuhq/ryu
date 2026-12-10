//! "Accounts for subagents" through the real middleware: child sessions get
//! accounts of their own inside the accounts their agent may use, the
//! conversation that started them keeps its account, a limit moves only the
//! children of that account, and a child never leaves its pool.
use std::sync::{Arc, Mutex};

use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{HeaderMap, Request, StatusCode},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::post,
    Extension, Json, Router,
};
use serde_json::{json, Value};
use tower::ServiceExt;

use super::model::PoolAccount;
use super::modes::Mode;
use super::subagents::{SubagentAccounts, SubagentMode};
use super::tests::{account, preferences};
use super::{engine_token, scope, store};
use crate::pi_config::accounts;
use crate::server::oauth_pool_policy;
use crate::server::preferences::PreferencesStore;

const CLAUDE: &str = "claude-pro-max";
const OPUS: &str = "claude-opus-4-5";
const FIVE_HOURS: u64 = 5 * 60 * 60;

/// The vendor behind the proxy: which accounts are at their limit, and which
/// account each request reached.
#[derive(Default)]
struct FakeVendor {
    limited: Vec<String>,
    seen: Vec<String>,
}

type Vendor = Arc<Mutex<FakeVendor>>;

async fn scoped(
    State(preferences): State<PreferencesStore>,
    request: Request<Body>,
    next: Next,
) -> Response {
    scope::scope_request(&preferences, request, next).await
}

/// Stands in for the Claude proxy: load the policy as it does, take the one
/// saved account it allows, and answer as that account with the session id
/// that arrived. A request that is not narrowed to one account answers "many".
async fn proxy(
    State(preferences): State<PreferencesStore>,
    Extension(vendor): Extension<Vendor>,
    headers: HeaderMap,
    _body: Bytes,
) -> Response {
    let policy = oauth_pool_policy::load(&preferences, CLAUDE).await;
    let scope = crate::pi_config::provider_account_scope(CLAUDE).unwrap();
    let allowed: Vec<String> = accounts::global()
        .unwrap()
        .list(&scope)
        .unwrap()
        .into_iter()
        .map(|account| account.account_id)
        .filter(|id| policy.allowed(id))
        .collect();
    let session = headers
        .get("x-ryu-session-id")
        .and_then(|value| value.to_str().ok());
    let [account] = allowed.as_slice() else {
        return Json(json!({"account": "many", "session": session})).into_response();
    };
    let mut vendor = vendor.lock().unwrap();
    vendor.seen.push(account.clone());
    if vendor.limited.contains(account) {
        let mut response = (
            StatusCode::TOO_MANY_REQUESTS,
            Json(json!({"type": "error"})),
        )
            .into_response();
        response
            .headers_mut()
            .insert("retry-after", FIVE_HOURS.to_string().parse().unwrap());
        return response;
    }
    Json(json!({"account": account, "session": session})).into_response()
}

struct Answer {
    status: StatusCode,
    retry_after: bool,
    body: Value,
}

impl Answer {
    fn account(&self) -> String {
        assert_eq!(self.status, StatusCode::OK, "{}", self.body);
        self.body["account"].as_str().unwrap().to_owned()
    }
}

async fn send(app: &Router, agent: &str, session: &str) -> Answer {
    let token = engine_token::mint(agent).unwrap();
    let request = Request::post("/api/pi-config/claude/v1/messages")
        .header("x-ryu-node-token", token)
        .header("x-ryu-session-id", session)
        .body(Body::from(
            json!({"model": OPUS, "messages": [{"role": "user", "content": "hi"}]}).to_string(),
        ))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    let status = response.status();
    let retry_after = response.headers().contains_key("retry-after");
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    Answer {
        status,
        retry_after,
        body: serde_json::from_slice(&bytes).unwrap(),
    }
}

fn app(preferences: &PreferencesStore, vendor: &Vendor) -> Router {
    Router::new()
        .route("/api/pi-config/claude/v1/messages", post(proxy))
        .route_layer(middleware::from_fn_with_state(preferences.clone(), scoped))
        .layer(Extension(vendor.clone()))
        .with_state(preferences.clone())
}

fn taken(vendor: &Vendor) -> Vec<String> {
    std::mem::take(&mut vendor.lock().unwrap().seen)
}

fn members(ids: &[String]) -> Vec<PoolAccount> {
    ids.iter().map(|id| account(CLAUDE, id)).collect()
}

fn choice(mode: SubagentMode, pool_id: Option<&str>) -> SubagentAccounts {
    SubagentAccounts {
        mode,
        pool_id: pool_id.map(str::to_owned),
    }
}

/// Run `test` with `count` saved Claude accounts of this test alone, and a
/// prefix that makes its session ids its own (Core has one memory).
fn with_accounts<F, Fut>(count: usize, test: F)
where
    F: FnOnce(Vec<String>, String) -> Fut,
    Fut: std::future::Future<Output = ()>,
{
    accounts::with_test_vault(|vault| {
        let prefix = uuid::Uuid::new_v4().simple().to_string();
        let ids: Vec<String> = (1..=count).map(|n| format!("{prefix}-{n}")).collect();
        let scope_id = crate::pi_config::provider_account_scope(CLAUDE).unwrap();
        for id in &ids {
            let credential = Some(json!({"type": "oauth"}));
            vault
                .upsert(&scope_id, id, id, accounts::KIND_OAUTH, credential)
                .unwrap();
        }
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(test(ids, prefix));
    });
}

#[test]
fn children_spread_over_the_pool_the_parent_keeps_its_account_and_a_limit_moves_only_its_own() {
    with_accounts(2, |ids, chat| async move {
        let (_directory, preferences) = preferences();
        store::edit(&preferences, |catalog| {
            let pool = catalog.create("Main", members(&ids))?;
            catalog.assign("bot", Some(&pool.id))
        })
        .await
        .unwrap();
        let vendor = Vendor::default();
        let app = app(&preferences, &vendor);

        let parent = send(&app, "bot", &chat).await.account();
        let other = ids.iter().find(|id| **id != parent).unwrap().clone();
        // Nothing is stored: a bot with a pool spreads its children. With the
        // parent that is six sessions on two accounts, three each.
        let children: Vec<String> = (1..=5).map(|n| format!("{chat}#sub:{n}")).collect();
        let mut seats = Vec::new();
        for child in &children {
            let answer = send(&app, "bot", child).await;
            // A child keeps its own session id on the way to the proxy.
            assert_eq!(answer.body["session"], child.as_str());
            seats.push(answer.account());
        }
        let on = |account: &str| seats.iter().filter(|seat| *seat == account).count();
        assert_eq!((on(&parent), on(&other)), (2, 3), "{seats:?}");

        // Every session stays where it sits, the parent too.
        for round in 0..2 {
            assert_eq!(send(&app, "bot", &chat).await.account(), parent);
            for (child, seat) in children.iter().zip(&seats) {
                let again = send(&app, "bot", child).await.account();
                assert_eq!(&again, seat, "round {round}, {child}");
            }
        }
        taken(&vendor);

        // The other account reaches its limit: only its children move.
        vendor.lock().unwrap().limited.push(other.clone());
        for (child, seat) in children.iter().zip(&seats) {
            assert_eq!(send(&app, "bot", child).await.account(), parent, "{child}");
            let seen = taken(&vendor);
            if *seat == parent {
                assert_eq!(seen, [parent.clone()], "{child} was not touched");
            } else {
                assert_eq!(seen.last(), Some(&parent), "{child} moved: {seen:?}");
            }
        }
        assert_eq!(send(&app, "bot", &chat).await.account(), parent);
        assert_eq!(taken(&vendor), [parent.clone()]);

        // No account is usable: one clear answer that says when to retry.
        vendor.lock().unwrap().limited.push(parent.clone());
        let answer = send(&app, "bot", &children[0]).await;
        assert_eq!(answer.status, StatusCode::TOO_MANY_REQUESTS);
        assert!(answer.retry_after);
        let message = answer.body["error"]["message"].as_str().unwrap();
        assert!(message.starts_with("Every account"), "{message}");
    });
}

#[test]
fn children_of_another_pool_never_leave_it_and_the_parent_never_enters_it() {
    with_accounts(3, |ids, chat| async move {
        let (_directory, preferences) = preferences();
        let (workers, _) = store::edit(&preferences, |catalog| {
            let main = catalog.create("Main", members(&ids[..2]))?;
            let workers = catalog.create("Workers", members(&ids[2..]))?;
            catalog.assign("bot", Some(&main.id))?;
            let other = choice(SubagentMode::Pool, Some(&workers.id));
            catalog.set_subagents("bot", other.clone())?;
            // "plain" has neither a pool nor Auto; its children have a pool.
            catalog.set_subagents("plain", other)?;
            Ok(workers.id)
        })
        .await
        .unwrap();
        let vendor = Vendor::default();
        let app = app(&preferences, &vendor);
        let worker = ids[2].clone();

        let parent = send(&app, "bot", &chat).await.account();
        assert_ne!(parent, worker);
        assert_eq!(send(&app, "plain", &chat).await.account(), "many");
        for agent in ["bot", "plain"] {
            for n in 1..=3 {
                let child = format!("{chat}#sub:{agent}{n}");
                assert_eq!(send(&app, agent, &child).await.account(), worker);
            }
        }
        // The parents are where they were.
        assert_eq!(send(&app, "bot", &chat).await.account(), parent);
        assert_eq!(send(&app, "plain", &chat).await.account(), "many");
        taken(&vendor);

        // The children's only account is at its limit: they report it and do
        // not fall back to the bot's own accounts.
        vendor.lock().unwrap().limited.push(worker.clone());
        for agent in ["bot", "plain"] {
            let answer = send(&app, agent, &format!("{chat}#sub:{agent}1")).await;
            assert_eq!(answer.status, StatusCode::TOO_MANY_REQUESTS, "{agent}");
            assert!(answer.retry_after);
        }
        assert!(taken(&vendor).iter().all(|seen| *seen == worker));
        assert_eq!(send(&app, "bot", &chat).await.account(), parent);
        vendor.lock().unwrap().limited.clear();

        // The pool is deleted: the children have the default again. The bot's
        // spread over its own pool, and the plain agent's share its session.
        store::edit(&preferences, |catalog| catalog.delete(&workers))
            .await
            .unwrap();
        let child = format!("{chat}#sub:bot1");
        let moved = send(&app, "bot", &child).await.account();
        assert!(ids[..2].contains(&moved), "{moved}");
        let answer = send(&app, "plain", &format!("{chat}#sub:plain1")).await;
        assert_eq!(answer.account(), "many");
        assert_eq!(answer.body["session"], chat.as_str());
    });
}

#[test]
fn a_child_whose_account_leaves_the_pool_moves_to_an_account_of_the_pool() {
    with_accounts(2, |ids, chat| async move {
        let (_directory, preferences) = preferences();
        let (pool, _) = store::edit(&preferences, |catalog| {
            let pool = catalog.create("Main", members(&ids))?;
            catalog.assign("bot", Some(&pool.id))?;
            Ok(pool.id)
        })
        .await
        .unwrap();
        let vendor = Vendor::default();
        let app = app(&preferences, &vendor);
        let children: Vec<String> = (1..=4).map(|n| format!("{chat}#sub:{n}")).collect();
        let mut seats = Vec::new();
        for child in &children {
            seats.push(send(&app, "bot", child).await.account());
        }
        assert!(ids.iter().all(|id| seats.contains(id)), "{seats:?}");

        // The second account is taken out of the pool.
        store::edit(&preferences, |catalog| {
            catalog.update(&pool, None, Some(members(&ids[..1])))
        })
        .await
        .unwrap();
        taken(&vendor);
        for child in &children {
            assert_eq!(send(&app, "bot", child).await.account(), ids[0], "{child}");
        }
        assert!(taken(&vendor).iter().all(|seen| *seen == ids[0]));
    });
}

#[test]
fn same_account_as_the_bot_and_a_bot_without_a_pool_share_the_parent_session() {
    with_accounts(2, |ids, chat| async move {
        let (_directory, preferences) = preferences();
        store::edit(&preferences, |catalog| {
            let pool = catalog.create("Main", members(&ids))?;
            catalog.assign("bot", Some(&pool.id))?;
            catalog.set_mode("auto", Mode::Auto, None)?;
            catalog.set_subagents("bot", choice(SubagentMode::Same, None))
        })
        .await
        .unwrap();
        let vendor = Vendor::default();
        let app = app(&preferences, &vendor);

        // On Auto with nothing stored: two delegates, two accounts. Asked
        // first, while no other session sits on these accounts.
        let first = send(&app, "auto", &format!("delegate-{chat}-1")).await;
        let second = send(&app, "auto", &format!("delegate-{chat}-2")).await;
        assert_ne!(first.account(), second.account());
        assert!(ids.contains(&first.account()) && ids.contains(&second.account()));

        // "Same account as the bot": the child is its parent's session.
        let parent = send(&app, "bot", &chat).await.account();
        for n in 1..=4 {
            let answer = send(&app, "bot", &format!("{chat}#sub:{n}")).await;
            assert_eq!(answer.body["session"], chat.as_str());
            assert_eq!(answer.account(), parent);
        }
        // A delegate has no parent session to share and keeps its own id.
        let delegate = format!("delegate-{chat}");
        let answer = send(&app, "bot", &delegate).await;
        assert_eq!(answer.body["session"], delegate.as_str());
        assert!(ids.contains(&answer.account()));

        // No pool, not on Auto, nothing stored: as before this setting.
        let answer = send(&app, "plain", &format!("{chat}#sub:1")).await;
        assert_eq!(answer.body["session"], chat.as_str());
        assert_eq!(answer.account(), "many");
    });
}
