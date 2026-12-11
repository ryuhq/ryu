//! Item ids of an OpenBot install name database rows. A run reads each row
//! again and applies the checks of the scan, so nothing a client sends picks
//! a file.

use serde_json::json;

use super::super::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use super::*;

#[test]
fn only_ids_the_scan_writes_are_read() {
    assert_eq!(
        parse_openbot_item(kind::AGENT, &format!("agent/openbot/{AGENT_A}")),
        Some(OpenBotItem::Agent(AGENT_A.to_string()))
    );
    assert_eq!(
        parse_openbot_item(kind::MEMORY, &format!("memory/openbot/{AGENT_A}")),
        Some(OpenBotItem::Memory(AGENT_A.to_string()))
    );
    assert_eq!(
        parse_openbot_item(
            kind::SKILL,
            &format!("skill/openbot/{AGENT_A}/weekly-report")
        ),
        Some(OpenBotItem::Skill {
            agent_id: AGENT_A.to_string(),
            slug: "weekly-report".to_string()
        })
    );
    assert_eq!(
        parse_openbot_item(kind::MCP_SERVER, "mcp_server/mcp/openbot/my files"),
        Some(OpenBotItem::McpServer("my files".to_string()))
    );
    let refused: &[(&str, &str)] = &[
        // Ids of the shared scan, which name files below the root.
        (kind::INSTRUCTIONS, "instructions/AGENTS.md"),
        (kind::INSTRUCTIONS, "instructions/provider-state/auth.json"),
        (kind::AGENT, "agent/SOUL.md"),
        (kind::AGENT, "agent/provider-accounts/account.json"),
        (kind::MEMORY, "memory/openbot.db"),
        (kind::MEMORY, "memory/conversations.json#saved-context"),
        (kind::SKILL, "skill/local-skills/x"),
        (kind::PLUGIN, "plugin/openbot/x"),
        (kind::MCP_SERVER, "mcp_server/mcp/json/files"),
        (kind::MCP_SERVER, "mcp_server/mcp/openbot/"),
        (kind::CONVERSATIONS, "conversations/openbot/x"),
        // A path in place of an id or a slug.
        (kind::AGENT, "agent/openbot/../x"),
        (kind::AGENT, "agent/openbot/a/b"),
        (kind::AGENT, "agent/openbot/"),
        (kind::MEMORY, "memory/openbot/C:\\Users"),
        (kind::SKILL, "skill/openbot/agent-1/../../x"),
        (kind::SKILL, "skill/openbot/agent-1/.git"),
        (kind::SKILL, "skill/openbot/agent-1"),
        (kind::SKILL, "skill/openbot/agent-1/a/b"),
        // A kind and an id that do not belong together.
        (kind::AGENT, "memory/openbot/agent-1"),
        (kind::MEMORY, "agent/openbot/agent-1"),
        (kind::AGENT, "agentopenbot/agent-1"),
    ];
    for (item_kind, id) in refused {
        assert_eq!(parse_openbot_item(item_kind, id), None, "{item_kind} {id}");
    }
}

#[test]
fn an_agent_is_read_again_from_the_database_with_its_instructions() {
    let install = Install::new();
    install.add_agent(AGENT_A, "Ada", "You help with reports.\n");
    // The path in the database points at another folder: no instructions.
    let elsewhere = install.workspaces.join("documents");
    std::fs::create_dir_all(&elsewhere).unwrap();
    std::fs::write(elsewhere.join("AGENTS.md"), "MARKER from another folder").unwrap();
    install.add_agent_json(
        AGENT_B,
        &json!({
            "name": "Bea",
            "model": "openai/gpt-5",
            "provider": "openai",
            "workspacePath": elsewhere.to_string_lossy(),
        }),
    );

    let ada = read_openbot_agent(&install.root, AGENT_A).unwrap();
    assert_eq!(ada.name, "Ada");
    assert_eq!(ada.description.as_deref(), Some("Helper. Does the work."));
    assert_eq!(ada.system_prompt, "You help with reports.");
    assert_eq!(ada.model.as_deref(), Some("anthropic/claude-sonnet-4-6"));
    assert!(ada.tools.is_empty());

    let bea = read_openbot_agent(&install.root, AGENT_B).unwrap();
    assert_eq!(bea.name, "Bea");
    assert_eq!(bea.description.as_deref(), Some("Migrated from OpenBot."));
    assert_eq!(bea.system_prompt, "");
    assert_eq!(bea.model.as_deref(), Some("openai/gpt-5"));

    assert!(read_openbot_agent(&install.root, "agent-unknown").is_none());
    assert!(read_openbot_agent(&install.root, "../x").is_none());
    assert!(read_openbot_agent(&install.workspaces, AGENT_A).is_none());
}

#[test]
fn memories_come_back_one_entry_each_with_the_site_in_words() {
    let install = Install::new();
    install.add_agent(AGENT_A, "Ada", "");
    install.add_memory(AGENT_A, "Likes short answers", None);
    install.add_memory(AGENT_A, "Uses the dark theme", Some("example.com"));
    install.add_memory(AGENT_B, "Of an agent that has no row", None);
    assert_eq!(
        read_openbot_memories(&install.root, AGENT_A),
        Some(OpenBotMemories {
            agent_name: "Ada".to_string(),
            entries: vec![
                "Likes short answers".to_string(),
                "On example.com: Uses the dark theme".to_string()
            ],
        })
    );
    // Memories are read only for an agent the database lists.
    assert_eq!(read_openbot_memories(&install.root, AGENT_B), None);
}

#[test]
fn a_skill_resolves_only_when_the_lock_of_that_agent_lists_it() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "");
    install.add_locked_skill(&workspace, "weekly-report");
    let built_in = workspace
        .join(".agents")
        .join("skills")
        .join("openbot-data");
    std::fs::create_dir_all(&built_in).unwrap();
    std::fs::write(built_in.join("SKILL.md"), "Built in.\n").unwrap();
    let other = install.add_agent(AGENT_B, "Bea", "");
    install.add_locked_skill(&other, "trip-notes");

    let dir = resolve_openbot_skill(&install.root, AGENT_A, "weekly-report").unwrap();
    assert!(dir.join("SKILL.md").is_file());
    assert!(dir.starts_with(workspace.canonicalize().unwrap()));
    // Not in the lock, in the lock of another agent, or not a slug.
    for slug in ["openbot-data", "trip-notes", "..", "", "weekly-report/.."] {
        assert_eq!(
            resolve_openbot_skill(&install.root, AGENT_A, slug),
            None,
            "{slug}"
        );
    }
    assert_eq!(
        resolve_openbot_skill(&install.root, "agent-unknown", "weekly-report"),
        None
    );
}

#[test]
fn an_mcp_server_is_read_again_and_a_left_out_one_is_not_there() {
    let install = Install::new();
    install.add_mcp(
        "files",
        "stdio",
        true,
        Some("npx"),
        &["-y", "some-server"],
        None,
        json!({ "API_TOKEN": "MARKER-env-value" }),
        json!({}),
    );
    install.add_mcp(
        "keyed",
        "http",
        true,
        None,
        &[],
        Some("https://mcp.example.com/mcp?key=MARKER"),
        json!({}),
        json!({}),
    );
    install.add_mcp(
        "off",
        "stdio",
        false,
        Some("node"),
        &[],
        None,
        json!({}),
        json!({}),
    );
    let files = read_openbot_mcp(&install.root, "files").unwrap();
    assert_eq!(files.command.as_deref(), Some("npx"));
    assert_eq!(files.env.get("API_TOKEN").map(String::as_str), Some(""));
    assert!(!format!("{files:?}").contains("MARKER"));
    assert!(read_openbot_mcp(&install.root, "keyed").is_none());
    assert!(read_openbot_mcp(&install.root, "off").is_none());
    assert!(read_openbot_mcp(&install.root, "unknown").is_none());
}
