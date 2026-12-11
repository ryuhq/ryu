//! Routines of an OpenBot agent are listed by name and schedule for a review
//! notice. Their instructions are never read.

use super::super::openbot_fixture_tests::{Install, AGENT_A, AGENT_B};
use super::*;

fn add_routine(
    install: &Install,
    id: &str,
    agent_id: &str,
    name: &str,
    active: bool,
    schedule: Option<&str>,
) {
    install
        .conn()
        .execute(
            "INSERT INTO projection_agent_routines
             (routine_id, agent_id, name, active, timezone, instruction)
             VALUES (?1, ?2, ?3, ?4, 'Asia/Singapore', 'MARKER-instruction do the secret thing')",
            rusqlite::params![id, agent_id, name, active],
        )
        .unwrap();
    if let Some(schedule) = schedule {
        install.exec(
            "INSERT INTO projection_routine_triggers (routine_id, schedule_json) VALUES (?1, ?2)",
            &[&id, &schedule],
        );
    }
}

#[test]
fn routines_are_listed_by_name_with_their_schedule_in_words() {
    let install = Install::new();
    add_routine(
        &install,
        "r1",
        AGENT_A,
        "Morning digest",
        true,
        Some(r#"{ "kind": "weekdays", "time": "08:00", "days": [1, 2, 3] }"#),
    );
    add_routine(
        &install,
        "r2",
        AGENT_A,
        "Weekly review",
        false,
        Some(r#"{ "kind": "custom", "expression": "0 9 * * 1" }"#),
    );
    add_routine(
        &install,
        "r3",
        AGENT_A,
        "One time",
        true,
        Some(r#"{ "kind": "once", "date": "2026-12-01", "time": "09:00" }"#),
    );
    add_routine(&install, "r4", AGENT_A, "No trigger", true, None);
    add_routine(&install, "r5", AGENT_B, "Of another agent", true, None);
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let listed: Vec<String> = db
        .routines(AGENT_A)
        .iter()
        .map(RoutineRow::listed)
        .collect();
    assert_eq!(
        listed,
        vec![
            "Morning digest (weekdays 08:00 Asia/Singapore)",
            "No trigger",
            "One time (once 2026-12-01 09:00 Asia/Singapore)",
            "Weekly review (custom 0 9 * * 1 Asia/Singapore, inactive)",
        ]
    );
    assert_eq!(db.routines(AGENT_B).len(), 1);
    assert!(db.routines("agent-unknown").is_empty());
    assert!(!format!("{:?}", db.routines(AGENT_A)).contains("MARKER"));
    assert!(db.unreadable.is_empty(), "{:?}", db.unreadable);
}

#[test]
fn routines_are_capped_per_agent() {
    let install = Install::new();
    {
        let conn = install.conn();
        conn.execute_batch("BEGIN;").unwrap();
        for index in 0..MAX_ROUTINES_PER_AGENT + 6 {
            conn.execute(
                "INSERT INTO projection_agent_routines (routine_id, agent_id, name, active)
                 VALUES (?1, ?2, ?3, 1)",
                [
                    format!("r{index}"),
                    AGENT_A.to_string(),
                    format!("Routine {index:03}"),
                ],
            )
            .unwrap();
        }
        conn.execute_batch("COMMIT;").unwrap();
    }
    let mut db = OpenBotDb::open(&install.root).unwrap();
    let routines = db.routines(AGENT_A);
    assert_eq!(routines.len(), MAX_ROUTINES_PER_AGENT);
    assert_eq!(routines[0].listed(), "Routine 000");
}

#[test]
fn a_routine_is_still_listed_without_the_trigger_table_or_optional_columns() {
    let install = Install::with_schema(
        "CREATE TABLE projection_agent_routines (routine_id TEXT, agent_id TEXT, name TEXT);",
    );
    install.exec(
        "INSERT INTO projection_agent_routines (routine_id, agent_id, name)
         VALUES ('r1', ?1, ' Daily\nnote ')",
        &[&AGENT_A],
    );
    let mut db = OpenBotDb::open(&install.root).unwrap();
    assert_eq!(
        db.routines(AGENT_A),
        vec![RoutineRow {
            name: "Daily note".to_string(),
            schedule: String::new(),
            active: true,
        }]
    );
    assert_eq!(db.unreadable, vec!["projection_routine_triggers"]);

    let missing = Install::with_schema("CREATE TABLE unrelated (x);");
    let mut db = OpenBotDb::open(&missing.root).unwrap();
    assert!(db.routines(AGENT_A).is_empty());
    assert_eq!(db.unreadable, vec!["projection_agent_routines"]);
}

#[test]
fn a_schedule_is_put_in_openbots_own_terms() {
    let words = |json: &str| schedule_words(Some(json), "Europe/Berlin");
    assert_eq!(
        words(r#"{ "kind": "weekdays", "time": "08:00" }"#),
        "weekdays 08:00 Europe/Berlin"
    );
    assert_eq!(
        words(r#"{ "kind": "custom", "expression": "*/5 * * * *" }"#),
        "custom */5 * * * * Europe/Berlin"
    );
    // A kind this reader does not know is named without its values.
    assert_eq!(
        words(r#"{ "kind": "interval", "every": "2h", "time": "08:00" }"#),
        "interval Europe/Berlin"
    );
    // Line breaks and long values are bounded.
    let long = format!(
        r#"{{ "kind": "custom", "expression": "{}" }}"#,
        "9".repeat(500)
    );
    assert_eq!(
        words(&long).chars().count(),
        "custom ".len() + 80 + " Europe/Berlin".len()
    );
    assert_eq!(
        words("{ \"kind\": \"once\", \"date\": \"2026-12-01\\n\", \"time\": 9 }"),
        "once 2026-12-01 Europe/Berlin"
    );
    for nothing in [
        "{}",
        "[]",
        "not json",
        r#"{ "kind": 5 }"#,
        r#"{ "time": "08:00" }"#,
    ] {
        assert_eq!(words(nothing), "", "{nothing}");
    }
    assert_eq!(schedule_words(None, "Europe/Berlin"), "");
    assert_eq!(
        schedule_words(Some(r#"{ "kind": "weekdays", "time": "08:00" }"#), ""),
        "weekdays 08:00"
    );
}
