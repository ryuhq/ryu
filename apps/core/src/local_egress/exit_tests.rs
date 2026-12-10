use super::*;

fn target(url: &str) -> ExitTarget {
    ExitTarget {
        node_id: "node-1".into(),
        url: url.into(),
        token: "jwt".into(),
        scope: RouteScope::All,
        detach: false,
    }
}

fn computer(node_id: &str, detach: bool) -> ExitTarget {
    ExitTarget {
        node_id: node_id.into(),
        url: "http://100.64.0.9:7980".into(),
        token: "node-token".into(),
        scope: RouteScope::Models,
        detach,
    }
}

fn chosen(ids: &[&str]) -> BTreeSet<String> {
    ids.iter().map(|id| (*id).to_owned()).collect()
}

#[test]
fn only_plain_http_bases_are_accepted() {
    assert!(valid_target(&target("https://node.example:7980")));
    assert!(valid_target(&target("http://203.0.113.4:7980/")));
    for url in [
        "ftp://node",
        "https://user@node",
        "https://node/?x=1",
        "node:7980",
    ] {
        assert!(!valid_target(&target(url)), "{url}");
    }
    let mut empty = target("https://node");
    empty.token = " ".into();
    assert!(!valid_target(&empty));
}

#[test]
fn link_state_serializes_for_the_desktop() {
    let status = NodeLinkStatus {
        node_id: "n".into(),
        scope: RouteScope::All,
        latency_ms: None,
        state: LinkState::Connected { since_ms: 5 },
    };
    assert_eq!(
        serde_json::to_value(&status).unwrap(),
        serde_json::json!({
            "nodeId": "n",
            "scope": "all",
            "state": "connected",
            "connectedSinceMs": 5
        })
    );
    let status = NodeLinkStatus {
        node_id: "n".into(),
        scope: RouteScope::Models,
        latency_ms: Some(42),
        state: LinkState::DisabledByAdmin,
    };
    assert_eq!(
        serde_json::to_value(&status).unwrap(),
        serde_json::json!({
            "nodeId": "n",
            "scope": "models",
            "latencyMs": 42,
            "state": "disabled_by_admin"
        })
    );
}

#[test]
fn a_target_without_a_scope_is_a_cloud_node_and_stays_attached() {
    let parsed: ExitTarget = serde_json::from_value(
        serde_json::json!({"nodeId": "n", "url": "https://n", "token": "t"}),
    )
    .unwrap();
    assert_eq!(parsed.scope, RouteScope::All);
    assert!(!parsed.detach);
    let parsed: ExitTarget = serde_json::from_value(serde_json::json!({
        "nodeId": "vps",
        "url": "http://100.64.0.9:7980",
        "token": "t",
        "scope": "models",
        "detach": true
    }))
    .unwrap();
    assert_eq!(parsed.scope, RouteScope::Models);
    assert!(parsed.detach);
}

#[test]
fn cloud_nodes_follow_the_cloud_setting() {
    let on = plan(true, vec![target("https://node.example")], &chosen(&[]));
    assert!(on.wanted.contains_key("node-1"));
    assert!(on.detach.is_empty());
    assert!(on.model_nodes.is_empty());

    let off = plan(false, vec![target("https://node.example")], &chosen(&[]));
    assert!(off.wanted.is_empty());
    assert_eq!(
        off.detach.get("node-1"),
        Some(&Detach {
            url: "https://node.example".into(),
            token: "jwt".into(),
            scope: RouteScope::All,
        })
    );
}

#[test]
fn a_self_hosted_computer_is_its_own_switch_and_is_off_by_default() {
    // Nothing chosen and nothing listed: nothing runs.
    let idle = plan(false, Vec::new(), &chosen(&[]));
    assert!(idle.wanted.is_empty() && idle.detach.is_empty() && idle.model_nodes.is_empty());

    // Listing the computer turns it on even while the cloud setting is off.
    let on = plan(false, vec![computer("vps", false)], &chosen(&[]));
    assert_eq!(
        on.wanted.get("vps").map(|target| target.scope),
        Some(RouteScope::Models)
    );
    assert!(on.detach.is_empty());
    assert_eq!(on.model_nodes, chosen(&["vps"]));

    // A request that does not list it leaves the choice alone and detaches
    // nothing, so it never falls back to its own network by accident.
    let unlisted = plan(false, Vec::new(), &chosen(&["vps"]));
    assert!(unlisted.detach.is_empty());
    assert_eq!(unlisted.model_nodes, chosen(&["vps"]));

    // Only an explicit detach turns it off and tells it so.
    let off = plan(true, vec![computer("vps", true)], &chosen(&["vps", "nas"]));
    assert!(off.wanted.is_empty());
    assert_eq!(
        off.detach.get("vps").map(|detach| detach.scope),
        Some(RouteScope::Models)
    );
    assert_eq!(off.model_nodes, chosen(&["nas"]));
}

#[test]
fn the_last_entry_for_a_node_wins() {
    let both = plan(
        true,
        vec![computer("vps", true), computer("vps", false)],
        &chosen(&[]),
    );
    assert!(both.wanted.contains_key("vps"));
    assert!(both.detach.is_empty());
    assert_eq!(both.model_nodes, chosen(&["vps"]));
}
