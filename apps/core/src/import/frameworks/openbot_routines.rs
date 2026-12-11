//! Routines of an OpenBot agent, read for a review notice only. Ryu does not
//! create schedules during an import, so a routine is listed with its name and
//! its schedule and never becomes a Ryu schedule here.
//!
//! Read: `projection_agent_routines` (`routine_id`, `agent_id`, `name`,
//! `active`, `timezone`) and `projection_routine_triggers` (`routine_id`,
//! `schedule_json`). The routine's instruction and its webhooks are not read.

use serde_json::Value;

use super::openbot_db::{capped, integer, one_line, text_at, OpenBotDb};

/// Most routines listed per agent.
pub(super) const MAX_ROUTINES_PER_AGENT: usize = 64;
/// Largest `schedule_json` read.
const MAX_SCHEDULE_BYTES: usize = 4096;

/// One routine, as the notice lists it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct RoutineRow {
    pub name: String,
    /// OpenBot's schedule kind with its values and the time zone, for example
    /// `weekdays 08:00 Asia/Singapore`. Empty when no trigger could be read.
    pub schedule: String,
    /// False for a routine that is switched off in OpenBot.
    pub active: bool,
}

impl RoutineRow {
    /// `Name (weekdays 08:00 Asia/Singapore)`, with `inactive` added for a
    /// routine that is switched off.
    pub(super) fn listed(&self) -> String {
        let mut parts: Vec<&str> = Vec::new();
        if !self.schedule.is_empty() {
            parts.push(&self.schedule);
        }
        if !self.active {
            parts.push("inactive");
        }
        if parts.is_empty() {
            self.name.clone()
        } else {
            format!("{} ({})", self.name, parts.join(", "))
        }
    }
}

impl OpenBotDb {
    /// The agent's routines by name, at most [`MAX_ROUTINES_PER_AGENT`].
    pub(super) fn routines(&mut self, agent_id: &str) -> Vec<RoutineRow> {
        const TABLE: &str = "projection_agent_routines";
        const TRIGGERS: &str = "projection_routine_triggers";
        if !self.has_columns(TABLE, &["routine_id", "agent_id", "name"]) {
            return Vec::new();
        }
        let active = if self.has_column(TABLE, "active") {
            "r.active"
        } else {
            "1"
        };
        let timezone = if self.has_column(TABLE, "timezone") {
            capped("r.timezone", 64)
        } else {
            "NULL".to_string()
        };
        // One trigger per routine. Without the trigger table the routine is
        // still listed, by its name.
        let schedule = if self.has_columns(TRIGGERS, &["routine_id", "schedule_json"]) {
            format!(
                "(SELECT {} FROM {TRIGGERS} t WHERE t.routine_id = r.routine_id LIMIT 1)",
                capped("t.schedule_json", MAX_SCHEDULE_BYTES)
            )
        } else {
            "NULL".to_string()
        };
        let name = capped("r.name", 1024);
        let sql = format!(
            "SELECT {name}, {active}, {timezone}, {schedule} FROM {TABLE} r WHERE r.agent_id = ?1 ORDER BY r.name LIMIT {MAX_ROUTINES_PER_AGENT}"
        );
        self.rows(TABLE, &sql, &[&agent_id], |row| {
            let name = one_line(&text_at(row, 0)?, 120);
            if name.is_empty() {
                return None;
            }
            let timezone = text_at(row, 2).unwrap_or_default();
            Some(RoutineRow {
                name,
                schedule: schedule_words(text_at(row, 3).as_deref(), &timezone),
                active: integer(row, 1) != Some(0),
            })
        })
    }
}

/// The schedule in OpenBot's own terms: its kind, then the values of that
/// kind, then the time zone. Kinds seen: `weekdays` (`time`), `custom`
/// (`expression`, a cron expression) and `once` (`date`, `time`). A kind this
/// reader does not know is named without values.
pub(super) fn schedule_words(schedule_json: Option<&str>, timezone: &str) -> String {
    let schedule: Value = schedule_json
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or(Value::Null);
    let field = |key: &str| {
        schedule
            .get(key)
            .and_then(Value::as_str)
            .map(|raw| one_line(raw, 80))
            .unwrap_or_default()
    };
    let kind = field("kind");
    let mut words: Vec<String> = Vec::new();
    if !kind.is_empty() {
        words.push(kind.chars().take(24).collect());
        let values: &[&str] = match kind.as_str() {
            "weekdays" => &["time"],
            "custom" => &["expression"],
            "once" => &["date", "time"],
            _ => &[],
        };
        words.extend(values.iter().map(|key| field(*key)));
        words.push(one_line(timezone, 64));
    }
    words.retain(|word| !word.is_empty());
    words.join(" ")
}

#[cfg(test)]
#[path = "openbot_routines_tests.rs"]
mod tests;
