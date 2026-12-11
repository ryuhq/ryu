//! Run-time resolution of the items a scan of a local OpenBot install lists.
//! An item id names a database row, never a file, and nothing a client sends
//! is trusted: every function here opens `openbot.db` again, finds the row by
//! its id, and applies the same checks as the scan (the workspace rule, the
//! skills lock, the MCP key rule).

use super::openbot::{agent_description, agent_model, agent_name};
use super::openbot_db::{is_agent_id, OpenBotDb};
use super::openbot_mcp::McpEntry;
use super::openbot_workspace::{
    agents_md, is_skill_slug, locked_slugs, skill_dir, trusted_workspace,
};
use super::*;

/// What an item id of an OpenBot install names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenBotItem {
    /// `agent/openbot/<agent id>`
    Agent(String),
    /// `memory/openbot/<agent id>` (every memory of that agent)
    Memory(String),
    /// `skill/openbot/<agent id>/<slug>`
    Skill { agent_id: String, slug: String },
    /// `mcp_server/mcp/openbot/<name>`
    McpServer(String),
}

/// Read an item id that the scan of an OpenBot install wrote. `None` for any
/// other kind or form, so no id of such a folder ever resolves to a file in
/// it.
pub fn parse_openbot_item(item_kind: &str, id: &str) -> Option<OpenBotItem> {
    let rest = id.strip_prefix(item_kind)?.strip_prefix('/')?;
    let agent_id = |rest: &str| is_agent_id(rest).then(|| rest.to_string());
    match item_kind {
        kind::AGENT => agent_id(rest.strip_prefix("openbot/")?).map(OpenBotItem::Agent),
        kind::MEMORY => agent_id(rest.strip_prefix("openbot/")?).map(OpenBotItem::Memory),
        kind::SKILL => {
            let (id, slug) = rest.strip_prefix("openbot/")?.split_once('/')?;
            (is_agent_id(id) && is_skill_slug(slug)).then(|| OpenBotItem::Skill {
                agent_id: id.to_string(),
                slug: slug.to_string(),
            })
        }
        kind::MCP_SERVER => {
            let name = rest.strip_prefix("mcp/openbot/")?;
            (!name.is_empty()).then(|| OpenBotItem::McpServer(name.to_string()))
        }
        _ => None,
    }
}

/// The agent `agent_id` of the install at `root` as a Ryu agent definition.
/// Its system prompt is the workspace's `AGENTS.md`. An agent whose workspace
/// is not accepted, or holds no instructions, comes back with an empty
/// prompt and still has its name, description and model.
pub fn read_openbot_agent(root: &Path, agent_id: &str) -> Option<CodexSubagent> {
    let mut db = OpenBotDb::open(root)?;
    let agent = db.agent(agent_id)?;
    let system_prompt = trusted_workspace(&agent.id, &agent.workspace_path)
        .and_then(|workspace| agents_md(&workspace))
        .unwrap_or_default();
    Some(CodexSubagent {
        name: agent_name(&agent),
        description: Some(agent_description(&agent)),
        system_prompt,
        tools: Vec::new(),
        model: agent_model(&agent),
    })
}

/// The memories of one agent, ready to record.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OpenBotMemories {
    /// The agent's name, for the outcome title.
    pub agent_name: String,
    /// One entry per memory. A memory OpenBot filed under a website starts
    /// with `On <site>:`.
    pub entries: Vec<String>,
}

/// The memories of agent `agent_id` of the install at `root`.
pub fn read_openbot_memories(root: &Path, agent_id: &str) -> Option<OpenBotMemories> {
    let mut db = OpenBotDb::open(root)?;
    let agent = db.agent(agent_id)?;
    let entries = db
        .memories(&agent.id)
        .into_iter()
        .map(|memory| match memory.site {
            Some(site) => format!("On {site}: {}", memory.text),
            None => memory.text,
        })
        .collect();
    Some(OpenBotMemories {
        agent_name: agent_name(&agent),
        entries,
    })
}

/// The folder of the skill `slug` that the user installed for agent
/// `agent_id`. It resolves only when the agent's workspace is accepted, its
/// lock lists the slug, and the folder lies inside the workspace.
pub fn resolve_openbot_skill(root: &Path, agent_id: &str, slug: &str) -> Option<PathBuf> {
    let mut db = OpenBotDb::open(root)?;
    let agent = db.agent(agent_id)?;
    let workspace = trusted_workspace(&agent.id, &agent.workspace_path)?;
    if !locked_slugs(&workspace).iter().any(|locked| locked == slug) {
        return None;
    }
    skill_dir(&workspace, slug)
}

/// The MCP server `name` of the install at `root` as the entry Ryu would
/// register: enabled in OpenBot, and with a command line and URL that pass
/// the key rule. Env variables and headers carry their names with empty
/// values.
pub fn read_openbot_mcp(root: &Path, name: &str) -> Option<McpServerConfig> {
    let mut db = OpenBotDb::open(root)?;
    match db.mcp_server(name)? {
        McpEntry::Offered(_, config) => Some(config),
        McpEntry::LeftOut(_) => None,
    }
}

#[cfg(test)]
#[path = "openbot_items_tests.rs"]
mod tests;
