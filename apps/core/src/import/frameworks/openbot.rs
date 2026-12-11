//! A local OpenBot install, read where it lies. The scanned folder is
//! OpenBot's app data folder (Windows `%APPDATA%\OpenBot`, macOS
//! `~/Library/Application Support/OpenBot`, Linux `~/.config/OpenBot`). It
//! holds `openbot.db` beside OpenBot's sign-in files, its vault and its
//! browser profile, so a scan of it works differently from every other
//! source:
//!
//! - the only file of the folder that is opened is `openbot.db`, read-only
//!   (see `openbot_db`). The shared walk for instruction files, MCP configs,
//!   skills, plugins and memory stores does not run on this folder;
//! - the database is the list of agents. A workspace folder of a deleted
//!   agent stays on disk, so folders are never listed;
//! - an agent's workspace lies outside the folder and its path comes from the
//!   database, so it is checked before anything is read from it (see
//!   `openbot_workspace`);
//! - item ids name database rows (`agent/openbot/<agent id>`), never a file.
//!   At run time each id is resolved again through the database (see
//!   `openbot_items`).
//!
//! Imported: agents, their memories, the skills the user installed (turned
//! off), and the enabled MCP servers (disabled). Listed in review notes and
//! not imported: routines, chats and group chats. Never read: sign-ins, API
//! keys and the vault.

use std::collections::HashSet;

use super::openbot_db::{AgentRow, OpenBotDb, DB_FILE, MAX_AGENTS, MAX_MEMORIES_PER_AGENT};
use super::openbot_mcp::McpEntry;
use super::openbot_routines::RoutineRow;
use super::openbot_workspace::{locked_skills, trusted_workspace};
use super::*;
use crate::import::McpScanPreview;

/// Longest routine list of one notice, in characters.
const MAX_ROUTINE_LIST_CHARS: usize = 1500;

/// True when `root` is OpenBot's app data folder: it holds a regular file
/// `openbot.db` and one more marker of that app, a folder `local-skills` or a
/// file `openbot-setup-v2.json`. The markers are checked by existence only
/// and never opened. A folder that merely holds a file called `openbot.db` is
/// not OpenBot.
pub(super) fn is_openbot_home(root: &Path) -> bool {
    let regular_file =
        |name: &str| fs::symlink_metadata(root.join(name)).is_ok_and(|meta| meta.is_file());
    regular_file(DB_FILE)
        && (root.join("local-skills").is_dir() || regular_file("openbot-setup-v2.json"))
}

/// True when a scan reads `root` as a local OpenBot install: it has the
/// markers and no older source claims the folder. The scan and the run ask
/// this one question, so both treat a folder the same way.
pub fn is_openbot_install(root: &Path) -> bool {
    is_openbot_home(root)
        && crate::import::chat_exports::detect(root).is_none()
        && detect(root) == Some(Framework::OpenBot)
}

pub(super) fn agent_item_id(agent_id: &str) -> String {
    format!("{}/openbot/{agent_id}", kind::AGENT)
}

pub(super) fn memory_item_id(agent_id: &str) -> String {
    format!("{}/openbot/{agent_id}", kind::MEMORY)
}

pub(super) fn skill_item_id(agent_id: &str, slug: &str) -> String {
    format!("{}/openbot/{agent_id}/{slug}", kind::SKILL)
}

pub(super) fn mcp_item_id(name: &str) -> String {
    format!("{}/mcp/openbot/{name}", kind::MCP_SERVER)
}

/// The name an agent imports under: its name in OpenBot, else a name built
/// from its id.
pub(super) fn agent_name(agent: &AgentRow) -> String {
    if !agent.name.is_empty() {
        return agent.name.clone();
    }
    let short: String = agent
        .id
        .trim_start_matches("agent-")
        .chars()
        .take(8)
        .collect();
    format!("OpenBot agent {short}")
}

/// Title and description as one text of at most 500 characters.
pub(super) fn agent_description(agent: &AgentRow) -> String {
    let title = agent.title.trim_end_matches('.');
    let text = match (title.is_empty(), agent.description.is_empty()) {
        (false, false) => format!("{title}. {}", agent.description),
        (false, true) => agent.title.clone(),
        (true, false) => agent.description.clone(),
        (true, true) => format!("Migrated from {}.", Framework::OpenBot.label()),
    };
    text.chars().take(500).collect()
}

/// `provider/model`, the form the Hermes importer passes, or the bare model
/// when it already names its provider or the agent has none.
pub(super) fn agent_model(agent: &AgentRow) -> Option<String> {
    if agent.model.is_empty() {
        return None;
    }
    Some(if agent.provider.is_empty() || agent.model.contains('/') {
        agent.model.clone()
    } else {
        format!("{}/{}", agent.provider, agent.model)
    })
}

/// Scan the OpenBot install at `root` into one agent item per agent, one memory
/// item per agent that has memories, the skills the user installed, the
/// enabled MCP servers, and the review notes.
pub(super) fn collect_openbot(root: &Path, c: &mut Collector) {
    // True for every OpenBot folder, read or not.
    c.warn(Message::new(
        messages::IMPORT_OPENBOT_SECRETS_WARNING_MESSAGE,
    ));
    let Some(mut db) = OpenBotDb::open(root) else {
        c.warn(Message::new(
            messages::IMPORT_OPENBOT_DATABASE_UNREADABLE_WARNING_MESSAGE,
        ));
        return;
    };
    let source = Framework::OpenBot.label();
    let (agents, more_agents) = db.agents();
    if more_agents {
        c.warn(counted(
            Message::new(messages::IMPORT_OPENBOT_AGENT_LIMIT_WARNING_MESSAGE),
            MAX_AGENTS,
        ));
    }
    let mut seen_slugs: HashSet<String> = HashSet::new();
    for agent in &agents {
        let name = agent_name(agent);
        let workspace = trusted_workspace(&agent.id, &agent.workspace_path);
        if workspace.is_none() {
            c.warn(
                Message::new(messages::IMPORT_OPENBOT_WORKSPACE_WARNING_MESSAGE)
                    .text("name", &name),
            );
        }
        c.agents.push(ScanItem::titled(
            kind::AGENT,
            agent_item_id(&agent.id),
            Message::new(messages::IMPORT_SOURCE_AGENT_TITLE_MESSAGE)
                .text("source", source)
                .text("name", &name),
            workspace
                .as_ref()
                .map(|path| path.to_string_lossy().to_string()),
        ));
        collect_memories(&mut db, agent, &name, c);
        if let Some(workspace) = &workspace {
            collect_skills(workspace, agent, &mut seen_slugs, c);
        }
        note_routines(&db.routines(&agent.id), &name, c);
    }
    if !c.skills.is_empty() {
        c.warn(Message::new(
            messages::IMPORT_OPENBOT_SKILLS_INACTIVE_WARNING_MESSAGE,
        ));
    }
    collect_mcp_servers(root, &mut db, c);
    let threads = db.count("projection_threads").unwrap_or(0);
    let channels = db.count("projection_channels").unwrap_or(0);
    if threads + channels > 0 {
        c.warn(
            Message::new(messages::IMPORT_OPENBOT_CHATS_WARNING_MESSAGE)
                .number("threads", threads as f64, 0, 0)
                .number("channels", channels as f64, 0, 0),
        );
    }
    if db.timed_out {
        c.warn(Message::new(
            messages::IMPORT_OPENBOT_TIME_LIMIT_WARNING_MESSAGE,
        ));
    }
    if !db.unreadable.is_empty() {
        c.warn(
            Message::new(messages::IMPORT_OPENBOT_PARTS_UNREADABLE_WARNING_MESSAGE)
                .text("names", db.unreadable.join(", ")),
        );
    }
}

fn collect_memories(db: &mut OpenBotDb, agent: &AgentRow, name: &str, c: &mut Collector) {
    let found = db.memory_count(&agent.id);
    if found == 0 {
        return;
    }
    let count = found.min(MAX_MEMORIES_PER_AGENT);
    if found > MAX_MEMORIES_PER_AGENT {
        c.warn(
            counted(
                Message::new(messages::IMPORT_OPENBOT_MEMORY_LIMIT_WARNING_MESSAGE),
                MAX_MEMORIES_PER_AGENT,
            )
            .text("name", name),
        );
    }
    let (title, detail) = if count == 1 {
        (
            Message::new(messages::IMPORT_SOURCE_MEMORY_ONE_TITLE_MESSAGE),
            Message::new(messages::IMPORT_OPENBOT_MEMORY_ONE_DETAIL_MESSAGE),
        )
    } else {
        (
            counted(
                Message::new(messages::IMPORT_SOURCE_MEMORY_TITLE_MESSAGE),
                count,
            ),
            counted(
                Message::new(messages::IMPORT_OPENBOT_MEMORIES_DETAIL_MESSAGE),
                count,
            ),
        )
    };
    c.memories.push(
        ScanItem::titled(
            kind::MEMORY,
            memory_item_id(&agent.id),
            title
                .text("source", Framework::OpenBot.label())
                .text("name", name),
            None,
        )
        .with_sentences(vec![detail]),
    );
}

/// The skills the user installed for this agent. A slug that several
/// workspaces hold is offered once, from the first agent that has it.
fn collect_skills(
    workspace: &Path,
    agent: &AgentRow,
    seen_slugs: &mut HashSet<String>,
    c: &mut Collector,
) {
    for (slug, dir) in locked_skills(workspace) {
        if c.skills.len() >= super::super::MAX_SKILLS {
            return;
        }
        if !seen_slugs.insert(slug.to_ascii_lowercase()) {
            continue;
        }
        let install_name = super::super::skill_install_name(&dir);
        c.skills.push(ScanItem {
            already_exists: ryu_skills::SkillRegistry::skills_dir()
                .join(&install_name)
                .is_dir(),
            ..ScanItem::titled(
                kind::SKILL,
                skill_item_id(&agent.id, &slug),
                Message::new(messages::IMPORT_SKILL_TITLE_MESSAGE).text("name", &install_name),
                Some(dir.to_string_lossy().to_string()),
            )
        });
    }
}

/// Routines are listed for review, never imported: Ryu does not create
/// schedules during an import.
fn note_routines(routines: &[RoutineRow], name: &str, c: &mut Collector) {
    if routines.is_empty() {
        return;
    }
    let mut listed = String::new();
    for routine in routines {
        let entry = routine.listed();
        if listed.chars().count() + entry.chars().count() > MAX_ROUTINE_LIST_CHARS {
            listed.push_str(", ...");
            break;
        }
        if !listed.is_empty() {
            listed.push_str(", ");
        }
        listed.push_str(&entry);
    }
    let message = if routines.len() == 1 {
        Message::new(messages::IMPORT_OPENBOT_ROUTINE_ONE_WARNING_MESSAGE)
    } else {
        counted(
            Message::new(messages::IMPORT_OPENBOT_ROUTINES_WARNING_MESSAGE),
            routines.len(),
        )
    };
    c.warn(message.text("name", name).text("routines", listed));
}

fn collect_mcp_servers(root: &Path, db: &mut OpenBotDb, c: &mut Collector) {
    let mut left_out: Vec<String> = Vec::new();
    for entry in db.mcp_servers() {
        let (name, config) = match entry {
            McpEntry::Offered(name, config) => (name, config),
            McpEntry::LeftOut(name) => {
                left_out.push(name);
                continue;
            }
        };
        if c.mcp.len() >= super::super::MAX_MCP_SERVERS {
            break;
        }
        c.mcp.push(ScanItem {
            already_exists: c.mcp_names_present.contains(&name),
            mcp: Some(McpScanPreview {
                command: config.command,
                args: config.args,
                env_names: config.env.into_keys().collect(),
                url: config.url,
                header_names: config.headers.into_keys().collect(),
                names_saved_key: false,
            }),
            ..ScanItem::titled(
                kind::MCP_SERVER,
                mcp_item_id(&name),
                Message::new(messages::IMPORT_MCP_SERVER_TITLE_MESSAGE).text("name", &name),
                Some(root.join(DB_FILE).to_string_lossy().to_string()),
            )
        });
    }
    if !left_out.is_empty() {
        c.warn(
            Message::new(messages::IMPORT_OPENBOT_MCP_LEFT_OUT_WARNING_MESSAGE)
                .text("names", left_out.join(", ")),
        );
    }
}

#[cfg(test)]
#[path = "openbot_tests.rs"]
mod tests;
