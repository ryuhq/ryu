//! "Accounts for subagents": the default, the stored value, what a bad record
//! or a deleted pool leaves behind, and the agent route.
use axum::{http::StatusCode, response::Response};
use serde_json::{json, Value};

use super::model::{Catalog, PoolError};
use super::modes::Mode;
use super::subagents::{
    is_child, parent_session, OwnAccount, SubagentAccounts, SubagentMode, DELEGATE_PREFIX,
};
use super::tests::{account, preferences};
use super::{routes, store};

const CLAUDE: &str = "claude-pro-max";

fn choice(mode: SubagentMode, pool_id: Option<&str>) -> SubagentAccounts {
    SubagentAccounts {
        mode,
        pool_id: pool_id.map(str::to_owned),
    }
}

fn own(pool: Option<&str>) -> Option<OwnAccount> {
    Some(OwnAccount {
        pool: pool.map(str::to_owned),
    })
}

/// "pooled" has a pool, "auto" is on Auto, "plain" has neither. Returns the
/// catalog, the pool of "pooled" and a second pool nobody is assigned to.
fn catalog() -> (Catalog, String, String) {
    let mut catalog = Catalog::default();
    let main = catalog
        .create("Main", vec![account(CLAUDE, "a"), account(CLAUDE, "b")])
        .unwrap();
    let workers = catalog
        .create("Workers", vec![account(CLAUDE, "c"), account(CLAUDE, "d")])
        .unwrap();
    catalog.assign("pooled", Some(&main.id)).unwrap();
    catalog.set_mode("auto", Mode::Auto, None).unwrap();
    (catalog, main.id, workers.id)
}

async fn body(response: Response) -> Value {
    let bytes = axum::body::to_bytes(response.into_body(), 1 << 20)
        .await
        .unwrap();
    serde_json::from_slice(&bytes).unwrap_or(Value::Null)
}

#[test]
fn a_child_session_is_known_by_its_session_id() {
    for id in ["delegate-0af3", "chat-1#sub:2", "delegate-x#sub:1"] {
        assert!(is_child(id), "{id}");
    }
    for id in [
        "chat-1",
        "",
        "#sub:1",
        "chat-1#sub:",
        "a-delegate-1",
        "Delegate-1",
    ] {
        assert!(!is_child(id), "{id}");
    }
    assert_eq!(parent_session("chat-1#sub:2"), Some("chat-1"));
    assert_eq!(parent_session("chat-1#sub:2#sub:3"), Some("chat-1"));
    assert_eq!(parent_session("delegate-0af3"), None);
    assert_eq!(parent_session("chat-1"), None);
}

#[test]
fn the_id_core_gives_a_delegate_is_the_one_known_as_a_child() {
    // Core names a delegate's conversation here, and its Pi sends that id.
    let source = include_str!("../../../workflow/delegation/sub_agent.rs");
    let made = format!("format!(\"{DELEGATE_PREFIX}{{}}\", uuid::Uuid::new_v4()");
    assert!(source.contains(&made), "{made}");
}

#[test]
fn with_nothing_stored_children_spread_when_the_agent_has_a_pool_or_auto_and_share_when_not() {
    let (catalog, _, _) = catalog();
    assert!(catalog.subagents.is_empty());
    assert_eq!(catalog.child_account("pooled", |_| true), own(None));
    assert_eq!(catalog.child_account("auto", |_| true), own(None));
    assert_eq!(catalog.child_account("plain", |_| true), None);
    // An older record without the field reads, and means the same.
    let old = json!({"pools": [], "agents": {}, "auto": ["bot"]});
    let old = serde_json::from_value::<Catalog>(old).unwrap().sanitized();
    assert!(old.subagents.is_empty());
    assert_eq!(old.child_account("bot", |_| true), own(None));
    assert_eq!(old.child_account("other", |_| true), None);
}

#[test]
fn the_stored_value_decides_and_holds_ids_only() {
    let (mut catalog, main, workers) = catalog();
    for agent in ["pooled", "auto", "plain"] {
        catalog
            .set_subagents(agent, choice(SubagentMode::Same, Some(&workers)))
            .unwrap();
        assert_eq!(catalog.child_account(agent, |_| true), None, "{agent}");
        assert_eq!(catalog.subagents[agent], choice(SubagentMode::Same, None));

        catalog
            .set_subagents(agent, choice(SubagentMode::Pool, Some(&workers)))
            .unwrap();
        assert_eq!(
            catalog.child_account(agent, |_| true),
            own(Some(&workers)),
            "{agent}"
        );
    }
    // The agent keeps its own pool: only its children use the other one.
    assert_eq!(catalog.pool_of("pooled").unwrap().id, main);
    assert_eq!(catalog.mode_of("plain"), Mode::None);
    let stored = serde_json::to_value(&catalog).unwrap();
    assert_eq!(
        stored["subagents"]["plain"],
        json!({"mode": "pool", "poolId": workers})
    );
    let read = serde_json::from_value::<Catalog>(stored)
        .unwrap()
        .sanitized();
    assert_eq!(read, catalog);

    // A named pool that holds no saved account of the provider counts as
    // not named: the child stays inside what the agent itself may use.
    assert_eq!(catalog.child_account("pooled", |_| false), own(None));
    assert_eq!(catalog.child_account("auto", |_| false), own(None));
    assert_eq!(catalog.child_account("plain", |_| false), None);

    // "spread" is the default and stores nothing.
    catalog
        .set_subagents("pooled", choice(SubagentMode::Spread, Some(&workers)))
        .unwrap();
    assert!(!catalog.subagents.contains_key("pooled"));
    assert_eq!(catalog.child_account("pooled", |_| true), own(None));
}

#[test]
fn a_choice_that_names_no_pool_or_an_unknown_one_is_refused() {
    let (mut catalog, _, workers) = catalog();
    assert_eq!(
        catalog.set_subagents("bot", choice(SubagentMode::Pool, None)),
        Err(PoolError::Invalid(
            "subagents.poolId is required for a pool"
        ))
    );
    assert_eq!(
        catalog.set_subagents("bot", choice(SubagentMode::Pool, Some("gone"))),
        Err(PoolError::NotFound)
    );
    assert!(matches!(
        catalog.set_subagents("", choice(SubagentMode::Same, None)),
        Err(PoolError::Invalid(_))
    ));
    assert!(catalog.subagents.is_empty());
    // Nothing but the two ids is accepted.
    let extra = json!({"mode": "pool", "poolId": workers, "credential": "secret"});
    assert!(serde_json::from_value::<SubagentAccounts>(extra).is_err());
    assert!(serde_json::from_value::<SubagentAccounts>(json!({"mode": "all"})).is_err());
}

#[test]
fn a_bad_record_a_deleted_pool_and_a_deleted_agent_leave_the_default() {
    let (mut catalog, _, workers) = catalog();
    catalog.subagents.extend([
        ("ghost".to_owned(), choice(SubagentMode::Pool, Some("gone"))),
        ("spread".to_owned(), choice(SubagentMode::Spread, None)),
        ("same".to_owned(), choice(SubagentMode::Same, Some("gone"))),
        (
            "pooled".to_owned(),
            choice(SubagentMode::Pool, Some(&workers)),
        ),
        (
            "auto".to_owned(),
            choice(SubagentMode::Pool, Some(&workers)),
        ),
        (String::new(), choice(SubagentMode::Same, None)),
    ]);
    let raw = serde_json::to_string(&catalog).unwrap();
    let mut cleaned = serde_json::from_str::<Catalog>(&raw).unwrap().sanitized();
    assert_eq!(
        cleaned.subagents.keys().collect::<Vec<_>>(),
        ["auto", "pooled", "same"]
    );
    assert_eq!(cleaned.subagents["same"], choice(SubagentMode::Same, None));
    assert_eq!(cleaned.child_account("ghost", |_| true), None);

    assert!(cleaned.forget_agent("auto"));
    assert!(!cleaned.subagents.contains_key("auto"));
    // Deleting the pool the children used gives them the default again.
    cleaned.delete(&workers).unwrap();
    assert!(!cleaned.subagents.contains_key("pooled"));
    assert_eq!(cleaned.child_account("pooled", |_| true), own(None));
    assert_eq!(cleaned.child_account("same", |_| true), None);
}

#[tokio::test]
async fn the_agent_route_stores_the_choice_and_a_request_without_it_keeps_it() {
    let (_directory, preferences) = preferences();
    let put = |value: Value| serde_json::from_value::<routes::AgentPool>(value).unwrap();
    // An account id of this test alone: the live view reads Core's one memory.
    let member = uuid::Uuid::new_v4().simple().to_string();
    let (_, catalog) = store::edit(&preferences, |catalog| {
        catalog.create("Workers", vec![account(CLAUDE, &member)])
    })
    .await
    .unwrap();
    let workers = catalog.pools[0].id.clone();

    let request = put(json!({"mode": "auto", "subagents": {"mode": "pool", "poolId": workers}}));
    let saved = routes::assign(&preferences, "bot", request).await;
    assert_eq!(saved.status(), StatusCode::OK);
    let expected = json!({"mode": "pool", "poolId": workers});
    assert_eq!(body(saved).await["subagents"], expected);

    // A client that does not know the setting sends none, and keeps it.
    let saved = routes::assign(&preferences, "bot", put(json!({"mode": "auto"}))).await;
    assert_eq!(body(saved).await["subagents"], expected);
    let read = body(routes::agent_pool(&preferences, "bot").await).await;
    assert_eq!(read["subagents"], expected);
    let listed = body(routes::list(&preferences).await).await;
    assert_eq!(listed["subagents"], json!({"bot": expected}));
    assert_eq!(listed["subagentModes"], json!(["same", "spread", "pool"]));
    assert_eq!(listed["liveSessions"], json!([]));

    let same = put(json!({"mode": "auto", "subagents": {"mode": "same"}}));
    let saved = body(routes::assign(&preferences, "bot", same).await).await;
    assert_eq!(saved["subagents"], json!({"mode": "same"}));
    // The default is stored as nothing and reported as nothing.
    let spread = put(json!({"mode": "auto", "subagents": {"mode": "spread"}}));
    let saved = body(routes::assign(&preferences, "bot", spread).await).await;
    assert_eq!(saved.get("subagents"), None);
    assert_eq!(
        saved,
        json!({"agentId": "bot", "mode": "auto", "poolId": null, "backups": []})
    );

    let unknown = put(json!({"mode": "auto", "subagents": {"mode": "pool", "poolId": "gone"}}));
    let refused = routes::assign(&preferences, "bot", unknown).await;
    assert_eq!(refused.status(), StatusCode::NOT_FOUND);
    let unnamed = put(json!({"mode": "auto", "subagents": {"mode": "pool"}}));
    let refused = routes::assign(&preferences, "bot", unnamed).await;
    assert_eq!(refused.status(), StatusCode::BAD_REQUEST);
    let secret = json!({"subagents": {"mode": "same", "credential": "secret"}});
    assert!(serde_json::from_value::<routes::AgentPool>(secret).is_err());
}
