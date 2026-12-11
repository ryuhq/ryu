//! Test support for the OpenBot reader: a temporary OpenBot app data folder
//! whose `openbot.db` the test builds itself, and the agent workspaces beside
//! it. No fixture folder and no real data.

use std::fs;
use std::path::PathBuf;

use rusqlite::Connection;
use serde_json::json;

pub(crate) const AGENT_A: &str = "agent-11111111-1111-4111-8111-111111111111";
pub(crate) const AGENT_B: &str = "agent-22222222-2222-4222-8222-222222222222";

/// The tables the reader selects from, with the columns it names and one
/// column each that it never reads.
pub(crate) const SCHEMA: &str = "
    CREATE TABLE projection_agents (agent_id TEXT PRIMARY KEY, agent_json TEXT);
    CREATE TABLE projection_agent_memories (
        memory_id TEXT PRIMARY KEY, agent_id TEXT, text TEXT, site TEXT, created_at INTEGER);
    CREATE TABLE projection_agent_routines (
        routine_id TEXT PRIMARY KEY, agent_id TEXT, name TEXT, active INTEGER, timezone TEXT,
        instruction TEXT);
    CREATE TABLE projection_routine_triggers (
        trigger_id INTEGER PRIMARY KEY, routine_id TEXT, schedule_json TEXT);
    CREATE TABLE projection_mcp_servers (
        name TEXT PRIMARY KEY, transport TEXT, enabled INTEGER, command TEXT, args_json TEXT,
        url TEXT, env_json TEXT, headers_json TEXT, working_directory TEXT);
    CREATE TABLE projection_threads (thread_id TEXT PRIMARY KEY);
    CREATE TABLE projection_channels (channel_id TEXT PRIMARY KEY);
";

/// A temporary OpenBot install. The folder is removed when this is dropped.
pub(crate) struct Install {
    _temp: tempfile::TempDir,
    /// The app data folder: it holds `openbot.db` and `local-skills/`.
    pub(crate) root: PathBuf,
    /// The folder OpenBot keeps the agent workspaces in.
    pub(crate) workspaces: PathBuf,
}

impl Install {
    /// An install with the tables of [`SCHEMA`] and no rows.
    pub(crate) fn new() -> Self {
        Self::with_schema(SCHEMA)
    }

    /// An install whose database is in WAL mode, as OpenBot's is, and holds
    /// the tables `schema` creates.
    pub(crate) fn with_schema(schema: &str) -> Self {
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let root = base.join("OpenBot");
        let workspaces = base.join("Agents");
        fs::create_dir_all(root.join("local-skills")).unwrap();
        fs::create_dir_all(&workspaces).unwrap();
        let install = Self {
            _temp: temp,
            root,
            workspaces,
        };
        let conn = install.conn();
        conn.execute_batch("PRAGMA journal_mode = WAL;").unwrap();
        conn.execute_batch(schema).unwrap();
        install
    }

    pub(crate) fn db_path(&self) -> PathBuf {
        self.root.join("openbot.db")
    }

    /// A read-write connection, as the running OpenBot holds one.
    pub(crate) fn conn(&self) -> Connection {
        Connection::open(self.db_path()).unwrap()
    }

    /// Run `sql` with `params` on a connection of its own.
    pub(crate) fn exec(&self, sql: &str, params: &[&dyn rusqlite::ToSql]) {
        self.conn().execute(sql, params).unwrap();
    }

    /// Where the workspace of agent `agent_id` lies, whether it exists or not.
    pub(crate) fn workspace_of(&self, agent_id: &str) -> PathBuf {
        self.workspaces.join(agent_id)
    }

    /// Add an agent row whose `agent_json` is `agent`.
    pub(crate) fn add_agent_json(&self, agent_id: &str, agent: &serde_json::Value) {
        self.exec(
            "INSERT INTO projection_agents (agent_id, agent_json) VALUES (?1, ?2)",
            &[&agent_id, &agent.to_string()],
        );
    }

    /// Add an agent named `name` whose workspace folder exists and holds
    /// `agents_md` as its `AGENTS.md`. The workspace is returned.
    pub(crate) fn add_agent(&self, agent_id: &str, name: &str, agents_md: &str) -> PathBuf {
        let workspace = self.workspace_of(agent_id);
        fs::create_dir_all(&workspace).unwrap();
        if !agents_md.is_empty() {
            fs::write(workspace.join("AGENTS.md"), agents_md).unwrap();
        }
        self.add_agent_json(
            agent_id,
            &json!({
                "name": name,
                "title": "Helper",
                "description": "Does the work.",
                "model": "claude-sonnet-4-6",
                "provider": "anthropic",
                "workspacePath": workspace.to_string_lossy(),
                "internalNotes": "a field the reader never takes",
            }),
        );
        workspace
    }

    /// Add one memory of `agent_id`. Memories are read in the order added.
    pub(crate) fn add_memory(&self, agent_id: &str, text: &str, site: Option<&str>) {
        let conn = self.conn();
        let next: i64 = conn
            .query_row(
                "SELECT count(*) FROM projection_agent_memories",
                [],
                |row| row.get(0),
            )
            .unwrap();
        let memory_id = format!("memory-{next:05}");
        conn.execute(
            "INSERT INTO projection_agent_memories (memory_id, agent_id, text, site, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            rusqlite::params![memory_id, agent_id, text, site, next],
        )
        .unwrap();
    }

    /// Install the user skill `slug` in `workspace` as its folder with a
    /// `SKILL.md` and its entry in `.openbot/skills-lock.json`.
    pub(crate) fn add_locked_skill(&self, workspace: &std::path::Path, slug: &str) {
        let dir = workspace.join(".agents").join("skills").join(slug);
        fs::create_dir_all(&dir).unwrap();
        fs::write(
            dir.join("SKILL.md"),
            format!("---\nname: {slug}\ndescription: A user skill\n---\nDo the thing.\n"),
        )
        .unwrap();
        let lock_path = workspace.join(".openbot").join("skills-lock.json");
        fs::create_dir_all(lock_path.parent().unwrap()).unwrap();
        let mut lock: serde_json::Value = fs::read_to_string(&lock_path)
            .ok()
            .and_then(|raw| serde_json::from_str(&raw).ok())
            .unwrap_or_else(|| json!({ "skills": {} }));
        lock["skills"][format!("id-{slug}")] = json!({ "slug": slug, "source": "user" });
        fs::write(&lock_path, lock.to_string()).unwrap();
    }

    /// Add an MCP server row. `env` and `headers` are JSON objects.
    #[allow(clippy::too_many_arguments)]
    pub(crate) fn add_mcp(
        &self,
        name: &str,
        transport: &str,
        enabled: bool,
        command: Option<&str>,
        args: &[&str],
        url: Option<&str>,
        env: serde_json::Value,
        headers: serde_json::Value,
    ) {
        self.conn()
            .execute(
                "INSERT INTO projection_mcp_servers
                 (name, transport, enabled, command, args_json, url, env_json, headers_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                rusqlite::params![
                    name,
                    transport,
                    enabled,
                    command,
                    json!(args).to_string(),
                    url,
                    env.to_string(),
                    headers.to_string()
                ],
            )
            .unwrap();
    }
}

#[test]
fn the_fixture_is_an_openbot_home_with_a_wal_database() {
    let install = Install::new();
    assert!(install.db_path().is_file());
    assert!(install.root.join("local-skills").is_dir());
    let mode: String = install
        .conn()
        .query_row("PRAGMA journal_mode", [], |row| row.get(0))
        .unwrap();
    assert_eq!(mode.to_ascii_lowercase(), "wal");
    let workspace = install.add_agent(AGENT_A, "Ada", "You help.\n");
    assert!(workspace.join("AGENTS.md").is_file());
    install.add_locked_skill(&workspace, "weekly-report");
    install.add_locked_skill(&workspace, "trip-notes");
    let lock = fs::read_to_string(workspace.join(".openbot/skills-lock.json")).unwrap();
    assert!(lock.contains("weekly-report") && lock.contains("trip-notes"));
    assert_ne!(AGENT_A, AGENT_B);
}
