//! A local OpenBot install imported through the production handlers: agents,
//! memories, the enabled MCP servers (disabled) and the user's skills (turned
//! off). A second run adds nothing, no secret of the install reaches anything
//! a run creates, and the folder sync worker imports none of it.
//!
//! The skills have a test of their own: it takes the lock of the skills
//! environment, the other one takes the lock of the MCP environment, and no
//! test here holds both.

use serde_json::json;

use crate::import::frameworks::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use crate::import::{kind, scan_source, ImportSelection};
use crate::server::memory::MemoryFilter;
use crate::server::{
    apply_import_selections, apply_sync_worker_selections, isolated_plugin_hook_test_state,
};

/// Every secret planted in an install carries this marker.
const MARKER: &str = "SECRETMARK";

/// Points `McpRegistry::config_path()` at a temp `mcp.json` for one test and
/// restores the previous value, also when the test panics.
struct McpConfigPath(Option<std::ffi::OsString>);

impl McpConfigPath {
    fn set(path: &std::path::Path) -> Self {
        let previous = std::env::var_os("RYU_MCP_CONFIG");
        std::env::set_var("RYU_MCP_CONFIG", path);
        Self(previous)
    }
}

impl Drop for McpConfigPath {
    fn drop(&mut self) {
        match self.0.take() {
            Some(previous) => std::env::set_var("RYU_MCP_CONFIG", previous),
            None => std::env::remove_var("RYU_MCP_CONFIG"),
        }
    }
}

/// Points the skills directory at a temp folder for one test and puts the
/// environment back, also when the test panics.
struct SkillsHome {
    home: std::path::PathBuf,
    _lock: std::sync::MutexGuard<'static, ()>,
}

impl SkillsHome {
    fn new(base: &std::path::Path) -> Self {
        let lock = ryu_skills::SKILLS_ENV_LOCK
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        let home = base.join("skills-home");
        std::fs::create_dir_all(&home).unwrap();
        std::env::set_var("RYU_SKILLS_DIR", &home);
        std::env::set_var("RYU_SKILLS_ACTIVE_FILE", base.join("active.json"));
        Self { home, _lock: lock }
    }
}

impl Drop for SkillsHome {
    fn drop(&mut self) {
        std::env::remove_var("RYU_SKILLS_DIR");
        std::env::remove_var("RYU_SKILLS_ACTIVE_FILE");
    }
}

fn write(root: &std::path::Path, rel: &str, body: &str) {
    let path = root.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, body).unwrap();
}

/// An install with two agents, three memories, a user skill, a routine and
/// three MCP servers, and a secret in every place this reader must not take
/// one from. The second agent's workspace does not exist.
fn install_with_secrets() -> Install {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "You help.\n");
    install.add_locked_skill(&workspace, "weekly-report");
    install.add_memory(AGENT_A, "Likes short answers", None);
    install.add_memory(AGENT_A, "Uses the dark theme", Some("example.com"));
    let missing = install.workspace_of(AGENT_B);
    install.add_agent_json(
        AGENT_B,
        &json!({
            "name": "Bea",
            "apiKey": format!("{MARKER}-agent-json"),
            "workspacePath": missing.to_string_lossy(),
        }),
    );
    install.add_memory(AGENT_B, "Plans on Monday", None);
    install.exec(
        "INSERT INTO projection_agent_routines
         (routine_id, agent_id, name, active, timezone, instruction)
         VALUES ('r1', ?1, 'Morning digest', 1, 'Asia/Singapore', 'SECRETMARK instruction')",
        &[&AGENT_A],
    );
    install.add_mcp(
        "openbot-probe",
        "stdio",
        true,
        Some("npx"),
        &["-y", "some-server"],
        None,
        json!({ "API_TOKEN": format!("{MARKER}-env-value") }),
        json!({ "X-Key": format!("{MARKER}-header-of-a-local-server") }),
    );
    install.add_mcp(
        "keyed",
        "http",
        true,
        None,
        &[],
        Some("https://mcp.example.com/mcp?key=SECRETMARK-url"),
        json!({}),
        json!({ "Authorization": format!("Bearer {MARKER}-header") }),
    );
    install.add_mcp(
        "switched-off",
        "stdio",
        false,
        Some("node"),
        &["server.js"],
        None,
        json!({ "OTHER_TOKEN": format!("{MARKER}-env-of-a-server-that-is-off") }),
        json!({}),
    );
    install
        .conn()
        .execute_batch(
            "CREATE TABLE projection_routine_webhooks (routine_id TEXT, secret_ciphertext TEXT);
             INSERT INTO projection_routine_webhooks VALUES ('r1', 'SECRETMARK-webhook');
             CREATE TABLE browser_proxies (host TEXT, username TEXT, password TEXT);
             INSERT INTO browser_proxies VALUES ('proxy', 'user', 'SECRETMARK-proxy');
             UPDATE projection_mcp_servers SET working_directory = 'SECRETMARK-cwd';",
        )
        .unwrap();
    for rel in [
        "provider-state/auth.json",
        "provider-accounts/account-1/credentials.json",
        "vault.json",
        ".env",
    ] {
        write(&install.root, rel, "{ \"token\": \"SECRETMARK-file\" }");
    }
    write(&workspace, ".claude/settings.json", "SECRETMARK-settings");
    write(&workspace, "attachments/note.txt", "SECRETMARK-attachment");
    install
}

/// What a scan of `install` lists of the kinds in `wanted`, as a selection.
fn selections(install: &Install, wanted: &[&str]) -> Vec<ImportSelection> {
    scan_source(&install.root)
        .unwrap()
        .items
        .into_iter()
        .filter(|item| wanted.contains(&item.kind))
        .map(|item| ImportSelection {
            kind: item.kind.to_string(),
            id: item.id,
        })
        .collect()
}

#[tokio::test]
async fn an_openbot_install_imports_once_and_a_second_run_adds_nothing() {
    let _env = crate::sidecar::gateway::lock_gateway_env();
    let install = install_with_secrets();
    let ryu = tempfile::tempdir().unwrap();
    let mcp_config = ryu.path().join("mcp.json");
    let _path = McpConfigPath::set(&mcp_config);
    let mut state = isolated_plugin_hook_test_state(ryu.path());
    state.agent_store = crate::agents::AgentStore::open_in_memory(&state.agents).unwrap();
    let agents_before = state.agent_store.list().await.unwrap().len();

    let wanted = [kind::AGENT, kind::MEMORY, kind::MCP_SERVER];
    let first_selection = selections(&install, &wanted);
    let ids: Vec<&str> = first_selection
        .iter()
        .map(|selection| selection.id.as_str())
        .collect();
    assert_eq!(
        ids,
        vec![
            "mcp_server/mcp/openbot/openbot-probe".to_string(),
            format!("memory/openbot/{AGENT_A}"),
            format!("memory/openbot/{AGENT_B}"),
            format!("agent/openbot/{AGENT_A}"),
            format!("agent/openbot/{AGENT_B}"),
        ]
    );

    let first = apply_import_selections(&state, &None, &install.root, first_selection).await;
    assert_eq!(first.len(), 5);
    assert!(
        first.iter().all(|outcome| outcome.status == "imported"),
        "{first:?}"
    );

    let agents = state.agent_store.list().await.unwrap();
    assert_eq!(agents.len(), agents_before + 2);
    let ada = agents.iter().find(|agent| agent.name == "Ada").unwrap();
    assert_eq!(ada.description.as_deref(), Some("Helper. Does the work."));
    assert!(
        ada.system_prompt
            .as_deref()
            .is_some_and(|prompt| prompt.contains("You help.")),
        "{:?}",
        ada.system_prompt
    );
    // The workspace of Bea was not found: the agent comes without instructions.
    let bea = agents.iter().find(|agent| agent.name == "Bea").unwrap();
    assert_eq!(bea.description.as_deref(), Some("Migrated from OpenBot."));
    assert!(bea.system_prompt.as_deref().unwrap_or("").is_empty());

    let memories = state.memory.list(&MemoryFilter::default()).await.unwrap();
    assert_eq!(memories.len(), 3, "{memories:?}");
    assert!(
        memories
            .iter()
            .all(|entry| entry.tags.iter().any(|tag| tag == "import:openbot")),
        "{memories:?}"
    );
    let memory_text = format!("{memories:?}");
    for wanted in [
        "Likes short answers",
        "On example.com: Uses the dark theme",
        "Plans on Monday",
    ] {
        assert!(memory_text.contains(wanted), "{wanted}\n{memory_text}");
    }

    // The server comes over disabled, with the names of its env variables and
    // no value. A server that is off in OpenBot, or whose URL may hold a key,
    // is not registered.
    let installed = crate::sidecar::mcp::installed_configs();
    let files = installed.get("openbot-probe").unwrap_or_else(|| {
        panic!(
            "server not written to {}: {installed:?}",
            mcp_config.display()
        )
    });
    assert_eq!(files.command.as_deref(), Some("npx"));
    assert_eq!(files.args, vec!["-y", "some-server"]);
    assert!(!files.enabled, "an imported server must land disabled");
    assert!(files.env.contains_key("API_TOKEN"), "{files:?}");
    assert!(files.headers.is_empty() && files.url.is_none(), "{files:?}");
    assert!(!installed.contains_key("keyed"));
    assert!(!installed.contains_key("switched-off"));

    // No secret of the install is in anything the run created or answered.
    let mcp_json = std::fs::read_to_string(&mcp_config).unwrap();
    let created = format!("{first:?}\n{agents:?}\n{memory_text}\n{mcp_json}");
    assert!(!created.contains(MARKER), "{created}");

    // The same install again: every item is there already.
    let second_selection = selections(&install, &wanted);
    assert_eq!(second_selection.len(), 5);
    let second = apply_import_selections(&state, &None, &install.root, second_selection).await;
    assert!(
        second
            .iter()
            .all(|outcome| outcome.status == "skipped" && outcome.already_exists),
        "{second:?}"
    );
    assert_eq!(
        state.agent_store.list().await.unwrap().len(),
        agents_before + 2
    );
    assert_eq!(
        state
            .memory
            .list(&MemoryFilter::default())
            .await
            .unwrap()
            .len(),
        3
    );
    assert_eq!(
        crate::sidecar::mcp::installed_configs().len(),
        installed.len()
    );
}

#[tokio::test]
async fn an_openbot_skill_installs_turned_off_and_never_replaces_one() {
    let install = Install::new();
    let workspace = install.add_agent(AGENT_A, "Ada", "");
    install.add_locked_skill(&workspace, "weekly-report");
    install.add_locked_skill(&workspace, "trip-notes");
    let ryu = tempfile::tempdir().unwrap();
    // Built before the skills lock is taken, so nothing it does can wait on it.
    let state = isolated_plugin_hook_test_state(ryu.path());
    let skills = SkillsHome::new(ryu.path());
    // The user has a skill of their own under one of the two names.
    let mine = skills.home.join("trip-notes");
    std::fs::create_dir_all(&mine).unwrap();
    std::fs::write(mine.join("SKILL.md"), "---\nname: trip-notes\n---\nMINE").unwrap();

    let selection = selections(&install, &[kind::SKILL]);
    let ids: Vec<&str> = selection.iter().map(|item| item.id.as_str()).collect();
    assert_eq!(
        ids,
        vec![
            format!("skill/openbot/{AGENT_A}/trip-notes"),
            format!("skill/openbot/{AGENT_A}/weekly-report"),
        ]
    );
    let first = apply_import_selections(&state, &None, &install.root, selection).await;
    assert_eq!(first[0].status, "skipped", "{first:?}");
    assert!(first[0].already_exists);
    assert_eq!(
        std::fs::read_to_string(mine.join("SKILL.md")).unwrap(),
        "---\nname: trip-notes\n---\nMINE"
    );
    assert_eq!(first[1].status, "imported", "{first:?}");
    let installed = skills.home.join("weekly-report").join("SKILL.md");
    assert!(
        std::fs::read_to_string(&installed)
            .unwrap()
            .contains("Do the thing."),
        "{}",
        installed.display()
    );
    assert!(
        !ryu_skills::load_active_set().contains("weekly-report"),
        "a skill written for another product must stay off until the user turns it on"
    );

    // A second run installs nothing and leaves both skills as they are.
    let again = selections(&install, &[kind::SKILL]);
    let second = apply_import_selections(&state, &None, &install.root, again).await;
    assert!(
        second
            .iter()
            .all(|outcome| outcome.status == "skipped" && outcome.already_exists),
        "{second:?}"
    );
    assert!(!ryu_skills::load_active_set().contains("weekly-report"));
    assert_eq!(
        std::fs::read_to_string(mine.join("SKILL.md")).unwrap(),
        "---\nname: trip-notes\n---\nMINE"
    );
}

#[tokio::test]
async fn an_id_that_no_scan_of_the_install_writes_fails_without_writing() {
    let install = install_with_secrets();
    // A file the shared importers would take from any other folder.
    write(&install.root, "AGENTS.md", "Instructions of the folder.\n");
    let ryu = tempfile::tempdir().unwrap();
    let mut state = isolated_plugin_hook_test_state(ryu.path());
    state.agent_store = crate::agents::AgentStore::open_in_memory(&state.agents).unwrap();
    let agents_before = state.agent_store.list().await.unwrap().len();
    let refused: Vec<ImportSelection> = [
        (kind::INSTRUCTIONS, "instructions/AGENTS.md".to_string()),
        (
            kind::INSTRUCTIONS,
            "instructions/provider-state/auth.json".to_string(),
        ),
        (kind::MEMORY, "memory/openbot.db".to_string()),
        (kind::SKILL, "skill/local-skills".to_string()),
        (
            kind::AGENT,
            "agent/openbot/agent-99999999-9999-4999-8999-999999999999".to_string(),
        ),
        (kind::AGENT, format!("agent/openbot/../{AGENT_A}")),
        (kind::MEMORY, format!("agent/openbot/{AGENT_A}")),
        // Offered by no scan: the URL of this server may hold a key.
        (kind::MCP_SERVER, "mcp_server/mcp/openbot/keyed".to_string()),
        (
            kind::MCP_SERVER,
            "mcp_server/mcp/openbot/switched-off".to_string(),
        ),
        (kind::CONVERSATIONS, "conversations/openbot/x".to_string()),
    ]
    .into_iter()
    .map(|(item_kind, id)| ImportSelection {
        kind: item_kind.to_string(),
        id,
    })
    .collect();
    let count = refused.len();
    let outcomes = apply_import_selections(&state, &None, &install.root, refused).await;
    assert_eq!(outcomes.len(), count);
    for outcome in &outcomes {
        assert_eq!(outcome.status, "failed", "{outcome:?}");
        assert_eq!(
            outcome.detail.as_deref(),
            Some("This item was not found in the OpenBot database."),
            "{outcome:?}"
        );
    }
    assert!(!format!("{outcomes:?}").contains(MARKER), "{outcomes:?}");
    assert_eq!(state.agent_store.list().await.unwrap().len(), agents_before);
    let memories = state.memory.list(&MemoryFilter::default()).await.unwrap();
    assert!(memories.is_empty(), "{memories:?}");
}

#[tokio::test]
async fn the_folder_sync_worker_imports_nothing_from_an_openbot_install() {
    let install = install_with_secrets();
    let ryu = tempfile::tempdir().unwrap();
    let mut state = isolated_plugin_hook_test_state(ryu.path());
    state.agent_store = crate::agents::AgentStore::open_in_memory(&state.agents).unwrap();
    let agents_before = state.agent_store.list().await.unwrap().len();

    let everything = selections(
        &install,
        &[kind::AGENT, kind::MEMORY, kind::SKILL, kind::MCP_SERVER],
    );
    assert_eq!(everything.len(), 6, "{everything:?}");
    let always = |_: &ImportSelection, _: &std::path::Path| true;
    let outcomes = apply_sync_worker_selections(&state, &install.root, everything, &always).await;
    assert_eq!(outcomes.len(), 6);
    for result in &outcomes {
        assert_eq!(result.outcome.status, "failed", "{:?}", result.outcome);
        assert!(result.installed_skill_dir.is_none());
    }
    assert_eq!(state.agent_store.list().await.unwrap().len(), agents_before);
    let memories = state.memory.list(&MemoryFilter::default()).await.unwrap();
    assert!(memories.is_empty(), "{memories:?}");
}
