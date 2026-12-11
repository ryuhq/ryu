//! The run side of a local OpenBot install (see
//! `crate::import::frameworks::openbot`): the items a scan of OpenBot's app
//! data folder listed, written into Ryu's own stores.
//!
//! An item id of that source names a database row, never a file. Each item is
//! read again from `openbot.db` here, with the same checks as the scan, and
//! then goes through the writer every other source uses: an agent through
//! `create_imported_agent`, memories through `record_imported_memory_entries`,
//! a skill through `install_imported_skill` (turned off, never replacing one),
//! an MCP server through `register_imported_mcp` (egress screen, disabled).
//! An id of any other form fails, so no id of that folder resolves to a file
//! in it.

use crate::server::*;

/// Import one item of the OpenBot install at `root`.
pub(in crate::server) async fn import_openbot_item(
    state: &ServerState,
    caller: &Option<crate::identity_verify::VerifiedCaller>,
    root: &std::path::Path,
    selection: &crate::import::ImportSelection,
) -> crate::import::ImportOutcome {
    use crate::import::frameworks::{self, Framework, OpenBotItem};

    let Some(item) = frameworks::parse_openbot_item(&selection.kind, &selection.id) else {
        return not_found(selection);
    };
    let read_root = root.to_path_buf();
    match item {
        OpenBotItem::Agent(agent_id) => {
            let read = tokio::task::spawn_blocking(move || {
                frameworks::read_openbot_agent(&read_root, &agent_id)
            })
            .await;
            let Ok(Some(agent)) = read else {
                return not_found(selection);
            };
            // An agent without instructions gets no prompt, not an empty one.
            let system_prompt = Some(agent.system_prompt.clone()).filter(|text| !text.is_empty());
            create_imported_agent(state, &selection.id, agent, system_prompt).await
        }
        OpenBotItem::Memory(agent_id) => {
            let read = tokio::task::spawn_blocking(move || {
                frameworks::read_openbot_memories(&read_root, &agent_id)
            })
            .await;
            let Ok(Some(memories)) = read else {
                return not_found(selection);
            };
            let title = format!(
                "{} memory {}",
                Framework::OpenBot.label(),
                memories.agent_name
            );
            record_imported_memory_entries(
                state,
                caller,
                Framework::OpenBot.id(),
                memory::MemoryCategory::Other,
                &title,
                selection,
                memories.entries,
            )
            .await
        }
        OpenBotItem::Skill { agent_id, slug } => {
            let read = tokio::task::spawn_blocking(move || {
                frameworks::resolve_openbot_skill(&read_root, &agent_id, &slug)
            })
            .await;
            let Ok(Some(dir)) = read else {
                return not_found(selection);
            };
            install_imported_skill(state, selection, &dir, true)
        }
        OpenBotItem::McpServer(name) => {
            let wanted = name.clone();
            let read = tokio::task::spawn_blocking(move || {
                frameworks::read_openbot_mcp(&read_root, &wanted)
            })
            .await;
            let Ok(Some(config)) = read else {
                return not_found(selection);
            };
            register_imported_mcp(state, &selection.id, &name, config).await
        }
    }
}

/// The row an id names is not in the database, is not offered (a server that
/// is switched off or may carry a key, a skill the lock does not list), or
/// the id has a form no scan of an OpenBot install writes.
fn not_found(selection: &crate::import::ImportSelection) -> crate::import::ImportOutcome {
    crate::import::ImportOutcome::failed_because(
        &selection.kind,
        &selection.id,
        &selection.id,
        crate::i18n::messages::IMPORT_OUTCOME_OPENBOT_NOT_FOUND_MESSAGE,
    )
}

#[cfg(test)]
#[path = "import_openbot_tests.rs"]
mod tests;
