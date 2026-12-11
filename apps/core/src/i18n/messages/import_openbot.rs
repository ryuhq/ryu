//! English sources for the scan of a local OpenBot install
//! (`crate::import::frameworks::openbot`): the memory details and the review
//! notices that say what was not read and what is not imported.
//!
//! Same shape as the templates in [`super`]. Core's renderer has no plural
//! forms, so a counted sentence has one template for one and one for more,
//! and the one for more never puts a noun right after its number (the number
//! stands in brackets or ends a clause), so no translation has to pick a
//! plural form for it.
//! `{name}` is the name of an OpenBot agent and `{names}` a list of names
//! from the OpenBot database, inserted verbatim. `{routines}` is a list of
//! routine names, each with its schedule in OpenBot's own terms.
#![allow(clippy::useless_format)]

use super::Template;

// ---- memory item details -----------------------------------------------------

pub const IMPORT_OPENBOT_MEMORY_ONE_DETAIL_MESSAGE: Template =
    |_| format!("Adds 1 memory to your Ryu memory.");
pub const IMPORT_OPENBOT_MEMORIES_DETAIL_MESSAGE: Template = |arg| {
    format!(
        "Adds the memories of this agent to your Ryu memory ({count}).",
        count = arg("count")
    )
};

// ---- scan notices: what was not read -------------------------------------------

pub const IMPORT_OPENBOT_SECRETS_WARNING_MESSAGE: Template = |_| {
    format!(
        "OpenBot sign-ins, API keys and the vault were not read. Sign in again in Ryu Providers and add your keys to the Secret Vault."
    )
};
pub const IMPORT_OPENBOT_DATABASE_UNREADABLE_WARNING_MESSAGE: Template = |_| {
    format!(
        "The OpenBot database could not be read, so nothing from this OpenBot is listed. The OpenBot migrator still works: run it inside OpenBot and import the zip file it makes."
    )
};
pub const IMPORT_OPENBOT_PARTS_UNREADABLE_WARNING_MESSAGE: Template = |arg| {
    format!(
        "These parts of the OpenBot database could not be read, so the list may be incomplete ({names}). The OpenBot migrator still works: run it inside OpenBot and import the zip file it makes.",
        names = arg("names")
    )
};
pub const IMPORT_OPENBOT_TIME_LIMIT_WARNING_MESSAGE: Template = |_| {
    format!(
        "Reading the OpenBot database took too long and was stopped, so the list may be incomplete. The OpenBot migrator still works: run it inside OpenBot and import the zip file it makes."
    )
};
pub const IMPORT_OPENBOT_WORKSPACE_WARNING_MESSAGE: Template = |arg| {
    format!(
        "The workspace folder of the OpenBot agent {name} was not found where OpenBot keeps it, so its instructions and skills were not read. The agent still imports with its name and description.",
        name = arg("name")
    )
};

// ---- scan notices: limits --------------------------------------------------------

pub const IMPORT_OPENBOT_AGENT_LIMIT_WARNING_MESSAGE: Template = |arg| {
    format!(
        "This OpenBot has more agents than one import lists. Only the first {count} are listed.",
        count = arg("count")
    )
};
pub const IMPORT_OPENBOT_MEMORY_LIMIT_WARNING_MESSAGE: Template = |arg| {
    format!(
        "The OpenBot agent {name} has more memories than one import takes. Only the first {count} are imported.",
        count = arg("count"),
        name = arg("name")
    )
};

// ---- scan notices: what is not imported ---------------------------------------

pub const IMPORT_OPENBOT_SKILLS_INACTIVE_WARNING_MESSAGE: Template = |_| {
    format!(
        "Skills from OpenBot were written for OpenBot tools. They are installed turned off and never replace a skill you already have. Turn on the ones you want in Ryu."
    )
};
pub const IMPORT_OPENBOT_ROUTINE_ONE_WARNING_MESSAGE: Template = |arg| {
    format!(
        "The OpenBot agent {name} has 1 routine, which is not imported. Create it again as a Ryu schedule if you still need it. {routines}",
        name = arg("name"),
        routines = arg("routines")
    )
};
pub const IMPORT_OPENBOT_ROUTINES_WARNING_MESSAGE: Template = |arg| {
    format!(
        "The routines of the OpenBot agent {name} are not imported ({count}). Create them again as Ryu schedules if you still need them. {routines}",
        name = arg("name"),
        count = arg("count"),
        routines = arg("routines")
    )
};
pub const IMPORT_OPENBOT_CHATS_WARNING_MESSAGE: Template = |arg| {
    format!(
        "OpenBot chats ({threads}) and group chats ({channels}) are not imported.",
        threads = arg("threads"),
        channels = arg("channels")
    )
};
pub const IMPORT_OPENBOT_MCP_LEFT_OUT_WARNING_MESSAGE: Template = |arg| {
    format!(
        "These OpenBot MCP servers are not offered because their command or URL may hold a key ({names}). Add them in Ryu yourself and keep the key in the Secret Vault.",
        names = arg("names")
    )
};

pub(super) const ALL: &[Template] = &[
    IMPORT_OPENBOT_MEMORY_ONE_DETAIL_MESSAGE,
    IMPORT_OPENBOT_MEMORIES_DETAIL_MESSAGE,
    IMPORT_OPENBOT_SECRETS_WARNING_MESSAGE,
    IMPORT_OPENBOT_DATABASE_UNREADABLE_WARNING_MESSAGE,
    IMPORT_OPENBOT_PARTS_UNREADABLE_WARNING_MESSAGE,
    IMPORT_OPENBOT_TIME_LIMIT_WARNING_MESSAGE,
    IMPORT_OPENBOT_WORKSPACE_WARNING_MESSAGE,
    IMPORT_OPENBOT_AGENT_LIMIT_WARNING_MESSAGE,
    IMPORT_OPENBOT_MEMORY_LIMIT_WARNING_MESSAGE,
    IMPORT_OPENBOT_SKILLS_INACTIVE_WARNING_MESSAGE,
    IMPORT_OPENBOT_ROUTINE_ONE_WARNING_MESSAGE,
    IMPORT_OPENBOT_ROUTINES_WARNING_MESSAGE,
    IMPORT_OPENBOT_CHATS_WARNING_MESSAGE,
    IMPORT_OPENBOT_MCP_LEFT_OUT_WARNING_MESSAGE,
];

#[cfg(test)]
mod tests {
    use super::*;

    fn arg(name: &'static str) -> String {
        format!("<{name}>")
    }

    #[test]
    fn templates_insert_their_named_arguments_verbatim() {
        assert_eq!(
            IMPORT_OPENBOT_MEMORIES_DETAIL_MESSAGE(&arg),
            "Adds the memories of this agent to your Ryu memory (<count>)."
        );
        assert_eq!(
            IMPORT_OPENBOT_CHATS_WARNING_MESSAGE(&arg),
            "OpenBot chats (<threads>) and group chats (<channels>) are not imported."
        );
        assert!(IMPORT_OPENBOT_ROUTINES_WARNING_MESSAGE(&arg).ends_with("<routines>"));
    }

    #[test]
    fn every_template_is_registered_and_renders_text() {
        assert_eq!(ALL.len(), 14);
        for template in ALL {
            assert!(!template(&arg).trim().is_empty());
        }
    }

    #[test]
    fn every_notice_about_an_unread_database_names_the_migrator() {
        for template in [
            IMPORT_OPENBOT_DATABASE_UNREADABLE_WARNING_MESSAGE,
            IMPORT_OPENBOT_PARTS_UNREADABLE_WARNING_MESSAGE,
            IMPORT_OPENBOT_TIME_LIMIT_WARNING_MESSAGE,
        ] {
            assert!(template(&arg).contains("The OpenBot migrator still works"));
        }
    }
}
