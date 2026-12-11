//! Read-only access to `openbot.db`, the SQLite database of a local OpenBot
//! install. OpenBot may be running while Ryu reads, and the file lies beside
//! OpenBot's sign-in files, so this reader is narrow on purpose:
//!
//! - the file is opened read-only with `PRAGMA query_only`, a busy timeout
//!   and no `immutable` flag (the database is in WAL mode and the newest rows
//!   are in the `-wal` file). Nothing is written, vacuumed or checkpointed;
//! - before a query, `PRAGMA table_info` says whether the table and every
//!   column it names exist. OpenBot's layout is private and can change with
//!   any release, so a missing table or column is recorded in
//!   [`OpenBotDb::unreadable`] and the scan goes on without it;
//! - every statement names its columns (never `SELECT *`), every list has a
//!   `LIMIT`, and a value longer than its cap is read as `NULL` inside SQLite
//!   ([`capped`]), so an oversized row is never copied out of the file;
//! - one time budget covers the whole session. When it runs out the running
//!   statement is interrupted and every later read returns nothing, so a
//!   damaged or huge database cannot hang a scan.
//!
//! Only the tables named in this module and its siblings `openbot_routines`
//! and `openbot_mcp` are read. No other file of the folder is opened.

use std::path::Path;
use std::sync::mpsc;
use std::time::{Duration, Instant};

use rusqlite::types::ValueRef;
use rusqlite::{Connection, ErrorCode, OpenFlags, Row, ToSql};
use serde_json::Value;

/// The database file at the root of OpenBot's app data folder.
pub(super) const DB_FILE: &str = "openbot.db";
/// Most agents read from one install.
pub(super) const MAX_AGENTS: usize = 50;
/// Most memories read per agent.
pub(super) const MAX_MEMORIES_PER_AGENT: usize = 200;
/// Longest memory, in characters. Longer text is cut at a character boundary.
pub(super) const MAX_MEMORY_CHARS: usize = 500;
/// Largest `agent_json` read. A larger row is skipped.
const MAX_AGENT_JSON_BYTES: usize = 256 * 1024;
/// Largest value of any other column that is read.
pub(super) const MAX_COLUMN_BYTES: usize = 64 * 1024;
/// The memories of one agent that are read: text, not empty, and within the
/// column guard. The count of the scan and the list of the run share it.
const MEMORY_FILTER: &str =
    "agent_id = ?1 AND typeof(text) = 'text' AND length(CAST(text AS BLOB)) BETWEEN 1 AND 65536";
/// How long a statement waits for a lock another program holds.
const BUSY_TIMEOUT: Duration = Duration::from_secs(3);
/// Time allowed for all reads of one session.
const TIME_BUDGET: Duration = Duration::from_secs(10);

/// One row of `projection_agents`, as its id and six fields of `agent_json`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct AgentRow {
    pub id: String,
    pub name: String,
    pub title: String,
    pub description: String,
    pub model: String,
    pub provider: String,
    /// As stored: an absolute path outside the scanned folder. Untrusted,
    /// see `openbot_workspace::trusted_workspace`.
    pub workspace_path: String,
}

/// One row of `projection_agent_memories`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct MemoryRow {
    pub text: String,
    /// The website the memory belongs to, when OpenBot recorded one.
    pub site: Option<String>,
}

/// An open, read-only session on one `openbot.db`.
pub(super) struct OpenBotDb {
    conn: Connection,
    deadline: Instant,
    /// Tables and columns that could not be read, for the scan notice.
    pub(super) unreadable: Vec<String>,
    /// True once the time budget ran out. What was read before stands.
    pub(super) timed_out: bool,
    /// Dropping this ends the watchdog thread without an interrupt.
    _watchdog: mpsc::Sender<()>,
}

impl OpenBotDb {
    /// Open the database of the install at `root`. `None` when the file is
    /// missing, is not a regular file, is not a SQLite database, or is locked
    /// by another program for longer than the busy timeout.
    pub(super) fn open(root: &Path) -> Option<Self> {
        Self::open_with_budget(root, TIME_BUDGET)
    }

    pub(super) fn open_with_budget(root: &Path, budget: Duration) -> Option<Self> {
        let path = root.join(DB_FILE);
        // A link named `openbot.db` is not followed.
        if !std::fs::symlink_metadata(&path).ok()?.is_file() {
            return None;
        }
        // No URI flag: the path is a file name, never a `file:` URI with options.
        let conn = Connection::open_with_flags(
            &path,
            OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX,
        )
        .ok()?;
        conn.busy_timeout(BUSY_TIMEOUT).ok()?;
        conn.pragma_update(None, "query_only", 1).ok()?;
        let interrupt = conn.get_interrupt_handle();
        let (stop, stopped) = mpsc::channel::<()>();
        std::thread::spawn(move || {
            if matches!(
                stopped.recv_timeout(budget),
                Err(mpsc::RecvTimeoutError::Timeout)
            ) {
                interrupt.interrupt();
            }
        });
        let db = Self {
            conn,
            deadline: Instant::now() + budget,
            unreadable: Vec::new(),
            timed_out: false,
            _watchdog: stop,
        };
        // The first read of the file. A file that is not a database, or one
        // another program holds locked, fails here.
        db.conn
            .query_row(
                "SELECT count(*) FROM pragma_table_info('projection_agents')",
                [],
                |row| row.get::<_, i64>(0),
            )
            .ok()?;
        Some(db)
    }

    fn expired(&mut self) -> bool {
        if Instant::now() >= self.deadline {
            self.timed_out = true;
        }
        self.timed_out
    }

    fn note(&mut self, what: String) {
        if !self.unreadable.contains(&what) {
            self.unreadable.push(what);
        }
    }

    /// Column names of `table`. Empty when the table does not exist.
    fn columns(&self, table: &str) -> Vec<String> {
        let Ok(mut statement) = self.conn.prepare("SELECT name FROM pragma_table_info(?1)") else {
            return Vec::new();
        };
        let names: Vec<String> = match statement.query_map([table], |row| row.get::<_, String>(0)) {
            Ok(rows) => rows.flatten().collect(),
            Err(_) => Vec::new(),
        };
        names
    }

    /// True when `table` has every column of `wanted`. What is missing is
    /// recorded for the scan notice.
    pub(super) fn has_columns(&mut self, table: &str, wanted: &[&str]) -> bool {
        if self.expired() {
            return false;
        }
        let present = self.columns(table);
        if present.is_empty() {
            self.note(table.to_string());
            return false;
        }
        let mut complete = true;
        for column in wanted {
            if !present.iter().any(|name| name == column) {
                self.note(format!("{table}.{column}"));
                complete = false;
            }
        }
        complete
    }

    /// True when `table` has `column`. Nothing is recorded: the caller reads
    /// the table without that column.
    pub(super) fn has_column(&mut self, table: &str, column: &str) -> bool {
        !self.expired() && self.columns(table).iter().any(|name| name == column)
    }

    /// Run `sql` and collect what `map` keeps of each row. A query that fails
    /// is recorded under `what` and yields what was read before the failure.
    pub(super) fn rows<T>(
        &mut self,
        what: &str,
        sql: &str,
        params: &[&dyn ToSql],
        mut map: impl FnMut(&Row<'_>) -> Option<T>,
    ) -> Vec<T> {
        if self.expired() {
            return Vec::new();
        }
        let mut out = Vec::new();
        let result = (|| -> rusqlite::Result<()> {
            let mut statement = self.conn.prepare(sql)?;
            let mut rows = statement.query(params)?;
            while let Some(row) = rows.next()? {
                if let Some(value) = map(row) {
                    out.push(value);
                }
            }
            Ok(())
        })();
        if let Err(error) = result {
            if error.sqlite_error_code() == Some(ErrorCode::OperationInterrupted) {
                self.timed_out = true;
            } else {
                self.note(what.to_string());
            }
        }
        out
    }

    /// The agents, ordered by id, at most [`MAX_AGENTS`]. The flag says that
    /// the table holds more.
    pub(super) fn agents(&mut self) -> (Vec<AgentRow>, bool) {
        let mut agents = self.agent_rows(None);
        let more = agents.len() > MAX_AGENTS;
        agents.truncate(MAX_AGENTS);
        (agents, more)
    }

    /// The agent with this id, read again from the database.
    pub(super) fn agent(&mut self, agent_id: &str) -> Option<AgentRow> {
        if !is_agent_id(agent_id) {
            return None;
        }
        self.agent_rows(Some(agent_id)).into_iter().next()
    }

    fn agent_rows(&mut self, only: Option<&str>) -> Vec<AgentRow> {
        const TABLE: &str = "projection_agents";
        if !self.has_columns(TABLE, &["agent_id", "agent_json"]) {
            return Vec::new();
        }
        let json = capped("agent_json", MAX_AGENT_JSON_BYTES);
        let filter = if only.is_some() {
            "WHERE agent_id = ?1"
        } else {
            ""
        };
        let sql = format!(
            "SELECT agent_id, {json} FROM {TABLE} {filter} ORDER BY agent_id LIMIT {}",
            MAX_AGENTS + 1
        );
        let params: Vec<&dyn ToSql> = only.iter().map(|id| id as &dyn ToSql).collect();
        let mut skipped = 0usize;
        let agents = self.rows(TABLE, &sql, &params, |row| {
            let agent = agent_row(row);
            if agent.is_none() {
                skipped += 1;
            }
            agent
        });
        // A row with an id of another form, with JSON this reader cannot
        // parse, or larger than the row guard.
        if skipped > 0 {
            self.note(format!("{TABLE}.agent_json"));
        }
        agents
    }

    /// How many memories the agent has, counted up to one past the cap.
    pub(super) fn memory_count(&mut self, agent_id: &str) -> usize {
        const TABLE: &str = "projection_agent_memories";
        if !self.has_columns(TABLE, &["agent_id", "text"]) {
            return 0;
        }
        let sql = format!(
            "SELECT count(*) FROM (SELECT 1 FROM {TABLE} WHERE {MEMORY_FILTER} LIMIT {})",
            MAX_MEMORIES_PER_AGENT + 1
        );
        self.rows(TABLE, &sql, &[&agent_id], |row| integer(row, 0))
            .first()
            .map(|count| usize::try_from(*count).unwrap_or(0))
            .unwrap_or(0)
    }

    /// The agent's memories, oldest first, at most [`MAX_MEMORIES_PER_AGENT`],
    /// each cut to [`MAX_MEMORY_CHARS`] characters.
    pub(super) fn memories(&mut self, agent_id: &str) -> Vec<MemoryRow> {
        const TABLE: &str = "projection_agent_memories";
        if !self.has_columns(TABLE, &["agent_id", "text"]) {
            return Vec::new();
        }
        let site = if self.has_column(TABLE, "site") {
            capped("site", 1024)
        } else {
            "NULL".to_string()
        };
        let mut order: Vec<&str> = Vec::new();
        for column in ["created_at", "memory_id"] {
            if self.has_column(TABLE, column) {
                order.push(column);
            }
        }
        let order = if order.is_empty() {
            "1".to_string()
        } else {
            order.join(", ")
        };
        let sql = format!(
            "SELECT substr(text, 1, {MAX_MEMORY_CHARS}), {site} FROM {TABLE} WHERE {MEMORY_FILTER} ORDER BY {order} LIMIT {MAX_MEMORIES_PER_AGENT}"
        );
        self.rows(TABLE, &sql, &[&agent_id], |row| {
            let text: String = text_at(row, 0)?
                .trim()
                .chars()
                .take(MAX_MEMORY_CHARS)
                .collect();
            if text.is_empty() {
                return None;
            }
            let site = text_at(row, 1)
                .map(|site| one_line(&site, 253))
                .filter(|site| !site.is_empty());
            Some(MemoryRow { text, site })
        })
    }

    /// The number of rows of `table`, for a notice. `None` when the table
    /// cannot be read. `table` is one of this module's own names.
    pub(super) fn count(&mut self, table: &'static str) -> Option<usize> {
        if self.expired() {
            return None;
        }
        if self.columns(table).is_empty() {
            self.note(table.to_string());
            return None;
        }
        let sql = format!("SELECT count(*) FROM {table}");
        self.rows(table, &sql, &[], |row| integer(row, 0))
            .first()
            .and_then(|count| usize::try_from(*count).ok())
    }
}

/// SQL for `column`, or `NULL` when its value is longer than `max` bytes, so
/// an oversized value is never copied out of the database. `column` is always
/// a name written in this crate, never text from the database.
pub(super) fn capped(column: &str, max: usize) -> String {
    format!("CASE WHEN length(CAST({column} AS BLOB)) <= {max} THEN {column} END")
}

/// Column `index` when it holds text.
pub(super) fn text_at(row: &Row<'_>, index: usize) -> Option<String> {
    match row.get_ref(index).ok()? {
        ValueRef::Text(bytes) => Some(String::from_utf8_lossy(bytes).into_owned()),
        _ => None,
    }
}

/// Column `index` when it holds an integer.
pub(super) fn integer(row: &Row<'_>, index: usize) -> Option<i64> {
    match row.get_ref(index).ok()? {
        ValueRef::Integer(value) => Some(value),
        _ => None,
    }
}

/// One line of display text: control characters and line breaks become
/// spaces, runs of whitespace collapse, and the result is cut to `max`
/// characters.
pub(super) fn one_line(raw: &str, max: usize) -> String {
    raw.split(|c: char| c.is_whitespace() || c.is_control())
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
        .chars()
        .take(max)
        .collect()
}

/// True when `id` can stand in an item id: 1 to 80 letters, digits, `-` or
/// `_`. An id is never a path.
pub(super) fn is_agent_id(id: &str) -> bool {
    (1..=80).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

fn agent_row(row: &Row<'_>) -> Option<AgentRow> {
    let id = text_at(row, 0)?;
    if !is_agent_id(&id) {
        return None;
    }
    let json: Value = serde_json::from_str(&text_at(row, 1)?).ok()?;
    let field = |key: &str, max: usize| {
        json.get(key)
            .and_then(Value::as_str)
            .map(|raw| one_line(raw, max))
            .unwrap_or_default()
    };
    Some(AgentRow {
        id,
        name: field("name", 80),
        title: field("title", 120),
        description: field("description", 500),
        model: field("model", 120),
        provider: field("provider", 60),
        workspace_path: json
            .get("workspacePath")
            .and_then(Value::as_str)
            .filter(|path| path.len() <= 1024)
            .unwrap_or_default()
            .to_string(),
    })
}

#[cfg(test)]
#[path = "openbot_db_tests.rs"]
mod tests;
