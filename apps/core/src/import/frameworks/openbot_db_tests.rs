//! The reader of `openbot.db` never writes, reads only the named columns,
//! caps every list, and turns a database it does not understand into a note
//! instead of an error.

use std::time::Duration;

use serde_json::json;

use super::super::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use super::*;

fn numbered_agent(index: usize) -> String {
    format!("agent-00000000-0000-4000-8000-{index:012}")
}

#[test]
fn an_agent_row_gives_its_id_and_six_fields_of_its_json() {
    let install = Install::new();
    install.add_agent_json(
        AGENT_B,
        &json!({
            "name": " Line one\nline two ",
            "title": "Planner",
            "description": "d".repeat(900),
            "model": "gpt-5",
            "provider": "openai",
            "workspacePath": "/somewhere/else",
            "apiKey": "never taken",
        }),
    );
    install.add_agent_json(AGENT_A, &json!({ "name": 7 }));
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let (agents, more) = db.agents();
    assert!(!more);
    // Ordered by id. A field that is not a string reads as empty.
    assert_eq!(agents.len(), 2);
    assert_eq!(agents[0].id, AGENT_A);
    assert_eq!(agents[0].name, "");
    assert_eq!(
        agents[1],
        AgentRow {
            id: AGENT_B.to_string(),
            name: "Line one line two".to_string(),
            title: "Planner".to_string(),
            description: "d".repeat(500),
            model: "gpt-5".to_string(),
            provider: "openai".to_string(),
            workspace_path: "/somewhere/else".to_string(),
        }
    );
    assert_eq!(db.agent(AGENT_B).as_ref(), Some(&agents[1]));
    assert_eq!(db.agent("agent-none"), None);
    assert_eq!(db.agent("../openbot"), None);
    assert!(db.unreadable.is_empty(), "{:?}", db.unreadable);
    assert!(!db.timed_out);
}

#[test]
fn a_scan_leaves_the_database_file_as_it_was() {
    let install = Install::new();
    install.add_agent(AGENT_A, "Ada", "You help.\n");
    install.add_memory(AGENT_A, "Likes short answers", None);
    // Fold the write-ahead log into the file, so the file holds every row.
    install
        .conn()
        .execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")
        .unwrap();
    let before = std::fs::read(install.db_path()).unwrap();
    let modified = std::fs::metadata(install.db_path())
        .unwrap()
        .modified()
        .unwrap();
    {
        let mut db = OpenBotDb::open(&install.root).unwrap();
        assert_eq!(db.agents().0.len(), 1);
        assert_eq!(db.memory_count(AGENT_A), 1);
        assert_eq!(db.memories(AGENT_A).len(), 1);
        assert_eq!(db.count("projection_threads"), Some(0));
        // The connection refuses every write.
        assert!(db
            .conn
            .execute("DELETE FROM projection_agents", [])
            .is_err());
        assert!(db
            .conn
            .execute("CREATE TABLE written_by_ryu (x)", [])
            .is_err());
    }
    assert_eq!(std::fs::read(install.db_path()).unwrap(), before);
    assert_eq!(
        std::fs::metadata(install.db_path())
            .unwrap()
            .modified()
            .unwrap(),
        modified
    );
    let tables: i64 = install
        .conn()
        .query_row(
            "SELECT count(*) FROM sqlite_master WHERE name = 'written_by_ryu'",
            [],
            |row| row.get(0),
        )
        .unwrap();
    assert_eq!(tables, 0);
}

#[test]
fn a_scan_reads_while_openbot_holds_a_write_transaction() {
    let install = Install::new();
    install.add_agent(AGENT_A, "Ada", "");
    let writer = install.conn();
    writer.execute_batch("BEGIN IMMEDIATE;").unwrap();
    writer
        .execute(
            "INSERT INTO projection_agents (agent_id, agent_json) VALUES (?1, '{}')",
            [AGENT_B],
        )
        .unwrap();
    let started = std::time::Instant::now();
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let (agents, _) = db.agents();
    // The row that is not committed yet is not read, and nothing waited.
    assert_eq!(agents.len(), 1);
    assert_eq!(agents[0].id, AGENT_A);
    assert!(started.elapsed() < TIME_BUDGET);
    writer.execute_batch("ROLLBACK;").unwrap();
}

#[test]
fn a_missing_table_or_column_is_noted_and_a_new_column_is_ignored() {
    let no_tables = Install::with_schema("CREATE TABLE something_else (x);");
    let mut db = OpenBotDb::open(&no_tables.root).unwrap();
    assert!(db.agents().0.is_empty());
    assert_eq!(db.memory_count(AGENT_A), 0);
    assert!(db.memories(AGENT_A).is_empty());
    assert_eq!(db.count("projection_threads"), None);
    assert_eq!(
        db.unreadable,
        vec![
            "projection_agents",
            "projection_agent_memories",
            "projection_threads"
        ]
    );

    let no_column = Install::with_schema(
        "CREATE TABLE projection_agents (agent_id TEXT, renamed_json TEXT);
         CREATE TABLE projection_agent_memories (agent_id TEXT, text TEXT);",
    );
    no_column.exec(
        "INSERT INTO projection_agent_memories (agent_id, text) VALUES (?1, 'kept')",
        &[&AGENT_A],
    );
    let mut db = OpenBotDb::open(&no_column.root).unwrap();
    assert!(db.agents().0.is_empty());
    assert_eq!(db.unreadable, vec!["projection_agents.agent_json"]);
    // Without `site`, `created_at` and `memory_id` the memories still read.
    assert_eq!(
        db.memories(AGENT_A),
        vec![MemoryRow {
            text: "kept".to_string(),
            site: None
        }]
    );

    let newer = Install::with_schema(
        "CREATE TABLE projection_agents (
            agent_id TEXT, agent_json TEXT, added_in_a_later_release TEXT);",
    );
    newer.add_agent_json(AGENT_A, &json!({ "name": "Ada" }));
    let mut db = OpenBotDb::open(&newer.root).unwrap();
    assert_eq!(db.agents().0.len(), 1);
    assert!(db.unreadable.is_empty());
}

#[test]
fn agents_are_capped_and_an_oversized_or_odd_row_is_skipped() {
    let install = Install::new();
    {
        let conn = install.conn();
        conn.execute_batch("BEGIN;").unwrap();
        for index in 0..MAX_AGENTS + 5 {
            conn.execute(
                "INSERT INTO projection_agents (agent_id, agent_json) VALUES (?1, ?2)",
                [numbered_agent(index), json!({ "name": "A" }).to_string()],
            )
            .unwrap();
        }
        conn.execute_batch("COMMIT;").unwrap();
    }
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let (agents, more) = db.agents();
    assert_eq!(agents.len(), MAX_AGENTS);
    assert!(more);
    assert_eq!(agents[0].id, numbered_agent(0));
    assert!(db.unreadable.is_empty());

    let odd = Install::new();
    let huge = json!({ "name": "Huge", "description": "x".repeat(MAX_AGENT_JSON_BYTES) });
    odd.add_agent_json(AGENT_A, &huge);
    odd.add_agent_json("../../etc", &json!({ "name": "Path" }));
    odd.exec(
        "INSERT INTO projection_agents (agent_id, agent_json) VALUES (?1, 'not json')",
        &[&numbered_agent(1)],
    );
    odd.exec(
        "INSERT INTO projection_agents (agent_id, agent_json) VALUES (?1, x'00ff')",
        &[&numbered_agent(2)],
    );
    odd.add_agent_json(AGENT_B, &json!({ "name": "Kept" }));
    let mut db = OpenBotDb::open(&odd.root).unwrap();
    let (agents, more) = db.agents();
    assert!(!more);
    assert_eq!(agents.len(), 1);
    assert_eq!(agents[0].name, "Kept");
    assert_eq!(db.unreadable, vec!["projection_agents.agent_json"]);
    assert_eq!(db.agent(AGENT_A), None);
}

#[test]
fn memories_are_capped_cut_and_read_oldest_first() {
    let install = Install::new();
    install.add_memory(AGENT_A, "  First fact  ", Some(" example.com\n"));
    install.add_memory(AGENT_A, &"\u{e9}".repeat(MAX_MEMORY_CHARS + 100), None);
    install.add_memory(AGENT_A, "", None);
    install.add_memory(AGENT_A, "   ", None);
    install.add_memory(AGENT_A, &"x".repeat(65_537), None);
    install.add_memory(AGENT_B, "Of another agent", None);
    install.exec(
        "INSERT INTO projection_agent_memories (memory_id, agent_id, text, created_at)
         VALUES ('bytes', ?1, x'0001', 900)",
        &[&AGENT_A],
    );
    let mut db = OpenBotDb::open(&install.root).unwrap();
    // The blank one counts in the scan and is dropped when it is read.
    assert_eq!(db.memory_count(AGENT_A), 3);
    let memories = db.memories(AGENT_A);
    assert_eq!(memories.len(), 2);
    assert_eq!(
        memories[0],
        MemoryRow {
            text: "First fact".to_string(),
            site: Some("example.com".to_string())
        }
    );
    assert_eq!(memories[1].text, "\u{e9}".repeat(MAX_MEMORY_CHARS));
    assert_eq!(memories[1].site, None);
    assert_eq!(db.memories(AGENT_B).len(), 1);
    assert!(db.memories("agent-unknown").is_empty());

    let many = Install::new();
    {
        let conn = many.conn();
        conn.execute_batch("BEGIN;").unwrap();
        for index in 0..MAX_MEMORIES_PER_AGENT + 5 {
            conn.execute(
                "INSERT INTO projection_agent_memories (memory_id, agent_id, text, created_at)
                 VALUES (?1, ?2, ?3, ?4)",
                rusqlite::params![
                    format!("m{index:04}"),
                    AGENT_A,
                    format!("Fact {index:04}"),
                    index as i64
                ],
            )
            .unwrap();
        }
        conn.execute_batch("COMMIT;").unwrap();
    }
    let mut db = OpenBotDb::open(&many.root).unwrap();
    assert_eq!(db.memory_count(AGENT_A), MAX_MEMORIES_PER_AGENT + 1);
    let memories = db.memories(AGENT_A);
    assert_eq!(memories.len(), MAX_MEMORIES_PER_AGENT);
    assert_eq!(memories[0].text, "Fact 0000");
    assert_eq!(memories[MAX_MEMORIES_PER_AGENT - 1].text, "Fact 0199");
}

#[test]
fn a_file_that_is_not_a_database_does_not_open() {
    let install = Install::new();
    std::fs::write(install.db_path(), "not a SQLite file\n".repeat(400)).unwrap();
    assert!(OpenBotDb::open(&install.root).is_none());
    std::fs::remove_file(install.db_path()).unwrap();
    assert!(OpenBotDb::open(&install.root).is_none());
    std::fs::create_dir(install.db_path()).unwrap();
    assert!(OpenBotDb::open(&install.root).is_none());
}

#[test]
fn nothing_is_read_once_the_time_budget_is_spent() {
    let install = Install::new();
    install.add_agent(AGENT_A, "Ada", "");
    install.add_memory(AGENT_A, "A fact", None);
    // The watchdog may stop the first read already: then the file does not open.
    if let Some(mut db) = OpenBotDb::open_with_budget(&install.root, Duration::from_millis(1)) {
        std::thread::sleep(Duration::from_millis(50));
        assert!(db.agents().0.is_empty());
        assert_eq!(db.memory_count(AGENT_A), 0);
        assert!(db.memories(AGENT_A).is_empty());
        assert_eq!(db.count("projection_threads"), None);
        assert!(!db.has_column("projection_agents", "agent_id"));
        assert!(db.timed_out);
        assert!(db.unreadable.is_empty());
    }
}

#[test]
fn text_helpers_bound_what_they_return() {
    assert_eq!(one_line(" a\r\n\tb\u{7} c ", 10), "a b c");
    assert_eq!(one_line("abcdef", 3), "abc");
    assert!(is_agent_id(AGENT_A));
    assert!(is_agent_id("a_b-1"));
    for bad in ["", "a/b", "a\\b", "..", "a b", "a.b", &"a".repeat(81)] {
        assert!(!is_agent_id(bad), "{bad}");
    }
    assert_eq!(
        capped("text", 5),
        "CASE WHEN length(CAST(text AS BLOB)) <= 5 THEN text END"
    );
}
