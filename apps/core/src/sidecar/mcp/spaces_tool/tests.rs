//! Tests of the built-in Spaces tools, kept beside them to hold the source under the file-size limits.

use super::*;
use crate::agents::{AgentStore, CreateAgent, MemorySlot};
use crate::sidecar::adapters::AcpAgentRegistry;

fn owned(user_id: &str) -> DocOwner {
    DocOwner::owned(Some(user_id), Some("org1"))
}

#[tokio::test]
async fn exposes_the_agent_spaces_capability_set() {
    let ids: Vec<String> = tools().into_iter().map(|tool| tool.id).collect();
    for id in [
        "spaces.list_spaces",
        "spaces.list_documents",
        "spaces.search",
        "spaces.create_space",
        "spaces.rename_space",
        "spaces.create_page",
        "spaces.create_file",
        "spaces.attach_space",
        "spaces.detach_space",
    ] {
        assert!(ids.iter().any(|candidate| candidate == id), "missing {id}");
    }
}

#[tokio::test]
async fn creates_and_uploads_with_the_resolved_owner() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let principal = ToolPrincipal::Owned {
        user_id: "alice".to_owned(),
        org_id: Some("org1".to_owned()),
    };
    let space = dispatch(
        "create_space",
        json!({ "name": "Alice notes" }),
        Some(&spaces),
        None,
        &principal,
        Some("agent_alice"),
    )
    .await
    .unwrap()["space_id"]
        .as_str()
        .unwrap()
        .to_owned();
    let page = dispatch(
        "create_page",
        json!({ "space_id": space, "title": "Draft" }),
        Some(&spaces),
        None,
        &principal,
        Some("agent_alice"),
    )
    .await
    .unwrap();
    let page_meta = spaces
        .get_access_meta(page["document_id"].as_str().unwrap())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(page_meta.owner_user_id.as_deref(), Some("alice"));

    let file = dispatch(
        "create_file",
        json!({ "space_id": space, "title": "note.txt", "text": "hello" }),
        Some(&spaces),
        None,
        &principal,
        Some("agent_alice"),
    )
    .await
    .unwrap();
    let file_meta = spaces
        .get_access_meta(file["document_id"].as_str().unwrap())
        .await
        .unwrap()
        .unwrap();
    assert_eq!(file_meta.owner_user_id.as_deref(), Some("alice"));
}

#[tokio::test]
async fn unresolved_principal_cannot_mutate_spaces_or_access() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let space = spaces
        .create_space("Alice", None, &owned("alice"))
        .await
        .unwrap();
    let result = dispatch(
        "create_page",
        json!({ "space_id": space, "title": "No owner" }),
        Some(&spaces),
        None,
        &ToolPrincipal::Unresolved,
        Some("agent_alice"),
    )
    .await;
    assert!(result.is_err());
}

#[tokio::test]
async fn owner_gate_blocks_a_different_users_space() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let bob_space = spaces
        .create_space("Bob", None, &owned("bob"))
        .await
        .unwrap();
    let alice = ToolPrincipal::Owned {
        user_id: "alice".to_owned(),
        org_id: Some("org1".to_owned()),
    };
    let result = dispatch(
        "rename_space",
        json!({ "space_id": bob_space, "name": "Taken" }),
        Some(&spaces),
        None,
        &alice,
        Some("agent_alice"),
    )
    .await;
    assert!(result.is_err());
}

#[test]
fn org_visibility_requires_two_present_matching_org_ids() {
    let principal = ToolPrincipal::Owned {
        user_id: "alice".to_owned(),
        org_id: None,
    };
    let meta = SpaceAccessMeta {
        owner_user_id: None,
        org_id: None,
        visibility: "org".to_owned(),
        team_id: None,
        system: false,
    };
    assert!(!principal_can_read_space(&principal, &meta));
}

#[tokio::test]
async fn attachment_mutates_only_the_server_derived_agent() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let space = spaces
        .create_space("Shared", None, &owned("alice"))
        .await
        .unwrap();
    let registry = AcpAgentRegistry::new();
    let agents = AgentStore::open_in_memory(&registry).unwrap();
    let agent = agents
        .create(CreateAgent {
            name: "Alice agent".to_owned(),
            memory: Some(MemorySlot {
                space_ids: Vec::new(),
                read_levels: vec!["user".to_owned()],
                write_enabled: false,
                ..Default::default()
            }),
            ..Default::default()
        })
        .await
        .unwrap();
    let principal = ToolPrincipal::Owned {
        user_id: "alice".to_owned(),
        org_id: Some("org1".to_owned()),
    };
    let attached = dispatch(
        "attach_space",
        json!({ "space_id": space }),
        Some(&spaces),
        Some(&agents),
        &principal,
        Some(&agent.id),
    )
    .await
    .unwrap();
    assert_eq!(attached["attached"], true);
    assert_eq!(attached["space_ids"][0], space);
    let detached = dispatch(
        "detach_space",
        json!({ "space_id": attached["space_id"] }),
        Some(&spaces),
        Some(&agents),
        &principal,
        Some(&agent.id),
    )
    .await
    .unwrap();
    assert_eq!(detached["attached"], false);
    assert_eq!(detached["space_ids"], json!([]));
}

#[tokio::test]
async fn read_tools_default_to_the_calling_agents_attached_spaces() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let knowledge = spaces
        .create_space("Knowledge", None, &owned("alice"))
        .await
        .unwrap();
    let notes = spaces
        .create_space("Notes", None, &owned("alice"))
        .await
        .unwrap();
    for (space, title, body) in [
        (&knowledge, "Profile", "Builds things in Singapore."),
        (&notes, "Todo", "Ship the Singapore release."),
    ] {
        spaces
            .import_document(space, title, body, "page", None, &owned("alice"))
            .await
            .unwrap();
        spaces
            .index_unindexed_documents_in_space(space)
            .await
            .unwrap();
    }
    let agents = AgentStore::open_in_memory(&AcpAgentRegistry::new()).unwrap();
    let agent = agents
        .create(CreateAgent {
            name: "Reader".to_owned(),
            memory: Some(MemorySlot {
                space_ids: vec![knowledge.clone()],
                read_levels: Vec::new(),
                write_enabled: false,
                ..Default::default()
            }),
            ..Default::default()
        })
        .await
        .unwrap();
    let alice = ToolPrincipal::Owned {
        user_id: "alice".to_owned(),
        org_id: Some("org1".to_owned()),
    };
    let call = |tool: &'static str, arguments: Value, agent_id: String| {
        let spaces = &spaces;
        let agents = &agents;
        let alice = &alice;
        async move {
            dispatch(
                tool,
                arguments,
                Some(spaces),
                Some(agents),
                alice,
                Some(agent_id.as_str()),
            )
            .await
        }
    };

    // No `space_id`: the one attached Space, in the explicit-call shape.
    let listed = call("list_documents", json!({}), agent.id.clone())
        .await
        .unwrap();
    assert_eq!(listed["space_id"], knowledge);
    assert_eq!(listed["documents"].as_array().unwrap().len(), 1);
    let found = call("search", json!({ "query": "Singapore" }), agent.id.clone())
        .await
        .unwrap();
    assert_eq!(found["space_id"], knowledge);
    assert!(!found["matches"].as_array().unwrap().is_empty());

    // An explicit id still targets exactly that readable Space.
    let explicit = call(
        "list_documents",
        json!({ "space_id": notes }),
        agent.id.clone(),
    )
    .await
    .unwrap();
    assert_eq!(explicit["space_id"], notes);

    // Several attached Spaces: one listing each, and merged search results
    // tagged with the Space they came from.
    agents
        .set_space_access(&agent.id, &notes, true)
        .await
        .unwrap();
    let listed = call("list_documents", json!({}), agent.id.clone())
        .await
        .unwrap();
    assert_eq!(listed["spaces"].as_array().unwrap().len(), 2);
    let found = call(
        "search",
        json!({ "query": "Singapore", "limit": 5 }),
        agent.id.clone(),
    )
    .await
    .unwrap();
    assert_eq!(found["space_ids"].as_array().unwrap().len(), 2);
    let matches = found["matches"].as_array().unwrap();
    assert!(!matches.is_empty());
    assert!(matches.iter().all(|found| found["space_id"].is_string()));

    // An agent with nothing attached must still name a Space.
    let bare = agents
        .create(CreateAgent {
            name: "Bare".to_owned(),
            ..Default::default()
        })
        .await
        .unwrap();
    let error = call("search", json!({ "query": "Singapore" }), bare.id.clone())
        .await
        .unwrap_err();
    assert!(error.to_string().contains("space_id"), "{error:#}");

    // Another member cannot read Alice's private attached Space through the
    // default either.
    let bob = ToolPrincipal::Owned {
        user_id: "bob".to_owned(),
        org_id: Some("org1".to_owned()),
    };
    let refused = dispatch(
        "list_documents",
        json!({}),
        Some(&spaces),
        Some(&agents),
        &bob,
        Some(&agent.id),
    )
    .await;
    assert!(refused.is_err());
}
