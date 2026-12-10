//! Built-in system App definitions for the App-store.
//!
//! Ghost and Shadow are Ryu's first-party desktop-automation and screen-capture
//! tools. Their lifecycle is **sidecar-based** (install → `POST /api/setup/:name/install`,
//! start/stop → `POST /api/sidecar/:name/start|stop`) rather than the App
//! lifecycle store (PluginStore), so they never appear in the SQLite apps table.
//!
//! This module owns:
//!
//! 1. The [`SystemPlugin`] descriptor struct — the source of truth for which
//!    manifests are "system" and what sidecar name, badge flags, and platform
//!    notes apply to each.
//! 2. The [`SYSTEM_PLUGINS`] constant — the canonical list consulted by the
//!    `list_apps` handler to inject `built_in`, `sidecar_name`, `windows_first`,
//!    and `local_only` into the JSON response.
//! 3. [`is_system_plugin`] and [`find_system_plugin`] helpers consumed by
//!    `server/mod.rs`.
//!
//! # Core-vs-Gateway boundary
//!
//! Sidecar install/start/stop is "what runs" — it belongs in Core. Policy
//! decisions (grant enforcement, security checks) belong in the Gateway.
//! Nothing in this module enforces policy.

mod policy;
#[cfg(test)]
mod tests;

pub use policy::*;

/// Metadata describing a system App whose lifecycle is sidecar-based.
#[derive(Debug, Clone)]
pub struct SystemPlugin {
    /// Reverse-domain manifest id, must match the fixture JSON.
    pub manifest_id: &'static str,

    /// The sidecar `:name` used in `/api/setup/:name/install` and
    /// `/api/sidecar/:name/start|stop`.
    pub sidecar_name: &'static str,

    /// True when the sidecar binary only ships for Windows. The frontend
    /// renders a "Windows-first" badge and shows a graceful unavailable state
    /// on other platforms.
    pub windows_first: bool,

    /// True when the sidecar runs locally only (no cloud/remote fallback).
    /// The frontend renders a "Local only" badge.
    pub local_only: bool,
}

/// The canonical list of system Apps. This is intentionally a much smaller set
/// than the official plugin catalog: being shipped by Ryu or verified by the
/// Ryu Marketplace does not make an app part of Core or uninstall-protected.
///
/// Order is stable and determines display order in the App-store.
pub const SYSTEM_PLUGINS: &[SystemPlugin] = &[
    SystemPlugin {
        manifest_id: "@ryu/ghost",
        sidecar_name: "@ryu/ghost",
        windows_first: false,
        local_only: true,
    },
    SystemPlugin {
        manifest_id: "@ryu/shadow",
        sidecar_name: "@ryu/shadow",
        windows_first: false,
        local_only: true,
    },
    // (Spider is NO LONGER a system plugin: it became a declarative `command`
    // tool — fixtures/spider.manifest.json — that shells out to a user-installed
    // `spider` CLI via the command-tool allowlist, with no Core-managed sidecar
    // lifecycle. It stays Core-tier + pre-installed via CORE_PLUGINS / CORE_PREINSTALLED
    // so its record seeds enabled and the tool is available out of the box.)
    // Agent Browser is the default web-browsing tool: an npx-launched MCP server
    // (npm `agentbrowser`), declared under `mcp_servers` in its plugin manifest
    // (fixtures/agentbrowser.manifest.json) and registered on activation.
    // Cross-platform (Node) and reaches the web, so neither Windows-first nor
    // local-only.
    SystemPlugin {
        manifest_id: "@ryu/agentbrowser",
        sidecar_name: "@ryu/agentbrowser",
        windows_first: false,
        local_only: false,
    },
    // Browser is the workspace's real-Chromium sidecar (an Electron GUI app,
    // `browser` sidecar on :7993) that backs the workspace "Browser" tab. A core
    // built-in and therefore uninstall-protected (`is_system_plugin`), and
    // pre-installed now that every desktop platform has an installable release asset
    // (see the entry in `CORE_PREINSTALLED`).
    // Cross-platform Electron, runs locally on the node.
    SystemPlugin {
        manifest_id: BROWSER_PLUGIN_ID,
        sidecar_name: "browser",
        windows_first: false,
        local_only: true,
    },
];

// Plugin id constants. What each one is for is in `builtins/notes/ids-*.md`, under the
// constant's name. Constants and lists stay in this file, without their long comments,
// because tools and tests read them from its text and the file must stay under the
// size limit of `tools/check-file-limits.mjs`.
pub const BROWSER_PLUGIN_ID: &str = "@ryu/browser";
pub const WHATSAPP_PLUGIN_ID: &str = "@ryu/whatsapp";
pub const COMPOSIO_CONNECT_PLUGIN_ID: &str = "@ryu/composio-connect";
pub const SPACES_PLUGIN_ID: &str = "@ryu/spaces";
pub const MEETINGS_PLUGIN_ID: &str = "@ryu/meetings";
pub const SOCIAL_PLUGIN_ID: &str = "@ryu/social";
pub const TOKEN_TABLE_PLUGIN_ID: &str = "@ryu/token-table";
pub const SUBTITLES_PLUGIN_ID: &str = "@ryu/subtitles";
pub const RLM_PLUGIN_ID: &str = "@ryu/rlm";
pub const TUITION_PLUGIN_ID: &str = "@ryu/tuition";
pub const NEWS_PLUGIN_ID: &str = "@ryu/news";
pub const SIMULATOR_PLUGIN_ID: &str = "@ryu/simulator";
pub const CRM_PLUGIN_ID: &str = "@ryu/crm";
pub const EXPENSES_PLUGIN_ID: &str = "@ryu/expenses";
pub const OUTREACH_PLUGIN_ID: &str = "@ryu/outreach";
pub const AUTOPILOT_PLUGIN_ID: &str = "@ryu/autopilot";
pub const PROJECTS_PLUGIN_ID: &str = "@ryu/projects";
pub const INVOICES_PLUGIN_ID: &str = "@ryu/invoices";
pub const PEOPLE_PLUGIN_ID: &str = "@ryu/people";
pub const BACKSTAGE_PLUGIN_ID: &str = "@ryu/backstage";
pub const BLUEPRINT_PLUGIN_ID: &str = "@ryu/blueprint";
pub const RESEARCH_PLUGIN_ID: &str = "@ryu/research";
pub const MARKITDOWN_PLUGIN_ID: &str = "@ryu/markitdown";
pub const ANYDOC_PLUGIN_ID: &str = "@ryu/anydoc";
pub const UNSTRUCTURED_PLUGIN_ID: &str = "@ryu/unstructured";
pub const DOCLING_PLUGIN_ID: &str = "@ryu/docling";
pub const MINERU_PLUGIN_ID: &str = "@ryu/mineru";
pub const DASHBOARDS_PLUGIN_ID: &str = "@ryu/dashboards";
pub const TEAMS_PLUGIN_ID: &str = "@ryu/teams";
pub const CLIPS_PLUGIN_ID: &str = "@ryu/clips";
pub const RECIPES_PLUGIN_ID: &str = "@ryu/recipes";
pub const MAIL_PLUGIN_ID: &str = "@ryu/mail";
pub const WARMUP_PLUGIN_ID: &str = "@ryu/warmup";
pub const RAG_PLUGIN_ID: &str = "@ryu/rag";
pub const ENGINES_PLUGIN_ID: &str = "@ryu/engines";
pub const REACTIONS_PLUGIN_ID: &str = "@ryu/reactions";
pub const SIDE_CHATS_PLUGIN_ID: &str = "@ryu/side-chats";
pub const GHOST_CHATS_PLUGIN_ID: &str = "@ryu/ghost-chats";
pub const EXPANDED_COMPOSER_PLUGIN_ID: &str = "@ryu/expanded-composer";
pub const STATS_PLUGIN_ID: &str = "@ryu/stats";
pub const QUESTS_PLUGIN_ID: &str = "@ryu/quests";
pub const APPROVALS_PLUGIN_ID: &str = "@ryu/approvals";
pub const SKILLS_PLUGIN_ID: &str = "@ryu/skills";
pub const LEARNING_PLUGIN_ID: &str = "@ryu/learning";
pub const HEALING_PLUGIN_ID: &str = "@ryu/healing";
pub const MONITORS_PLUGIN_ID: &str = "@ryu/monitors";
pub const HARDWARE_PLUGIN_ID: &str = "@ryu/hardware";
pub const WORKFLOWS_PLUGIN_ID: &str = "@ryu/workflows";
pub const AGENTS_PLUGIN_ID: &str = "@ryu/agents";
pub const VOICE_PLUGIN_ID: &str = "@ryu/voice";
pub const MEDIA_PLUGIN_ID: &str = "@ryu/media";
pub const MEMORY_PLUGIN_ID: &str = "@ryu/memory";
pub const LAYERS_PLUGIN_ID: &str = "@ryu/layers";
pub const WEBHOOKS_PLUGIN_ID: &str = "@ryu/webhooks";
pub const ACTIVITY_PLUGIN_ID: &str = "@ryu/activity";
pub const CALENDAR_PLUGIN_ID: &str = "@ryu/calendar";
pub const HELP_CENTER_PLUGIN_ID: &str = "@ryu/help-center";
pub const SITES_PLUGIN_ID: &str = "@ryu/sites";
pub const FORMS_PLUGIN_ID: &str = "@ryu/forms";
pub const CHAT_BROADCAST_PLUGIN_ID: &str = "@ryu/chat-broadcast";
pub const TIMELINE_PLUGIN_ID: &str = "@ryu/timeline";
pub const SKILL_EDITOR_PLUGIN_ID: &str = "@ryu/skill-editor";
pub const OUTPUT_STYLES_PLUGIN_ID: &str = "@ryu/output-styles";
pub const UGC_PLUGIN_ID: &str = "@ryu/ugc";
pub const MISSION_CONTROL_PLUGIN_ID: &str = "@ryu/mission-control";
pub const FEEDBACK_BOARD_PLUGIN_ID: &str = "@ryu/feedback-board";
pub const DRAFTS_PLUGIN_ID: &str = "@ryu/drafts";

// The Core tier list. Its doc comment and the reason for each row are in
// `builtins/notes/core-plugins-*.md`.
pub const CORE_PLUGINS: &[&str] = &[
    "@ryu/ghost",
    "@ryu/shadow",
    "@ryu/spider",
    "@ryu/agentbrowser",
    "@ryu/ambient-elevator",
    "@ryu/agent-status",
    "@ryu/ego-browser",
    "@ryu/codex-computer-use",
    "@ryu/expect",
    "@ryu/agentation",
    "@ryu/scrapling",
    "@ryu/zvec-grep",
    "@ryu/exa",
    "@ryu/cloud-search",
    "@ryu/docs",
    COMPOSIO_CONNECT_PLUGIN_ID,
    "@ryu/pi-shell",
    "@ryu/pi-subagent",
    "@ryu/pi-monitor",
    "@ryu/pi-copy",
    "@ryu/tokeneconomizer",
    BROWSER_PLUGIN_ID,
    WHATSAPP_PLUGIN_ID,
    "@ryu/firewall",
    "@ryu/routing",
    "@ryu/sandbox",
    "@ryu/pxpipe",
    "@ryu/laya",
    "@ryu/ollaya",
    "@ryu/kev",
    "@ryu/cloudflare-clef",
    "@ryu/needle3",
    "@ryu/functiongemma",
    MAIL_PLUGIN_ID,
    "@ryu/security",
    "@ryu/video-studio",
    "@ryu/checks",
    "@ryu/mpp",
    RAG_PLUGIN_ID,
    "@ryu/predict",
    "@ryu/dictation",
    "@ryu/island",
    "@ryu/engines",
    "@ryu/durable",
    "@ryu/goal",
    "@ryu/proof",
    "@ryu/receipts",
    "@ryu/double-check",
    "@ryu/chat-title",
    SIDE_CHATS_PLUGIN_ID,
    GHOST_CHATS_PLUGIN_ID,
    EXPANDED_COMPOSER_PLUGIN_ID,
    STATS_PLUGIN_ID,
    REACTIONS_PLUGIN_ID,
    "@ryu/recap",
    "@ryu/no-ai-slop",
    "@ryu/no-more-mistakes",
    "@ryu/polite-prompts",
    "@ryu/agent-comms",
    "@ryu/dynamic-workflows",
    "@ryu/agents-md-tail",
    "@ryu/rules",
    "@ryu/auto-expand",
    "@ryu/whiteboard",
    "@ryu/drawesome",
    "@ryu/convert",
    "@ryu/canvas",
    "@ryu/finetune",
    ANYDOC_PLUGIN_ID,
    MARKITDOWN_PLUGIN_ID,
    UNSTRUCTURED_PLUGIN_ID,
    DOCLING_PLUGIN_ID,
    MINERU_PLUGIN_ID,
    SPACES_PLUGIN_ID,
    MEETINGS_PLUGIN_ID,
    RESEARCH_PLUGIN_ID,
    DASHBOARDS_PLUGIN_ID,
    TEAMS_PLUGIN_ID,
    CLIPS_PLUGIN_ID,
    RECIPES_PLUGIN_ID,
    SOCIAL_PLUGIN_ID,
    TOKEN_TABLE_PLUGIN_ID,
    "@ryu/rooms",
    SUBTITLES_PLUGIN_ID,
    RLM_PLUGIN_ID,
    CRM_PLUGIN_ID,
    EXPENSES_PLUGIN_ID,
    "@ryu/family",
    "@ryu/places",
    "@ryu/decks",
    OUTREACH_PLUGIN_ID,
    AUTOPILOT_PLUGIN_ID,
    PROJECTS_PLUGIN_ID,
    INVOICES_PLUGIN_ID,
    PEOPLE_PLUGIN_ID,
    BACKSTAGE_PLUGIN_ID,
    QUESTS_PLUGIN_ID,
    APPROVALS_PLUGIN_ID,
    SKILLS_PLUGIN_ID,
    LEARNING_PLUGIN_ID,
    HEALING_PLUGIN_ID,
    MONITORS_PLUGIN_ID,
    HARDWARE_PLUGIN_ID,
    WORKFLOWS_PLUGIN_ID,
    AGENTS_PLUGIN_ID,
    VOICE_PLUGIN_ID,
    MEDIA_PLUGIN_ID,
    MEMORY_PLUGIN_ID,
    LAYERS_PLUGIN_ID,
    WEBHOOKS_PLUGIN_ID,
    ACTIVITY_PLUGIN_ID,
    CALENDAR_PLUGIN_ID,
    HELP_CENTER_PLUGIN_ID,
    SITES_PLUGIN_ID,
    FORMS_PLUGIN_ID,
    "@ryu/bot-flows",
    CHAT_BROADCAST_PLUGIN_ID,
    TIMELINE_PLUGIN_ID,
    SKILL_EDITOR_PLUGIN_ID,
    OUTPUT_STYLES_PLUGIN_ID,
    UGC_PLUGIN_ID,
    MISSION_CONTROL_PLUGIN_ID,
    FEEDBACK_BOARD_PLUGIN_ID,
    DRAFTS_PLUGIN_ID,
    crate::plugin_manifest::REASONING_PLUGIN_ID,
    "@ryu/pull-requests",
    BLUEPRINT_PLUGIN_ID,
    TUITION_PLUGIN_ID,
    NEWS_PLUGIN_ID,
    SIMULATOR_PLUGIN_ID,
    "@ryu/desktop",
];

// The pre-installed subset. Its doc comment and the reason for each row are in
// `builtins/notes/preinstalled-*.md`.
pub const CORE_PREINSTALLED: &[&str] = &[
    "@ryu/engines",
    PROJECTS_PLUGIN_ID,
    "@ryu/durable",
    "@ryu/goal",
    "@ryu/proof",
    "@ryu/receipts",
    "@ryu/double-check",
    "@ryu/chat-title",
    SIDE_CHATS_PLUGIN_ID,
    GHOST_CHATS_PLUGIN_ID,
    EXPANDED_COMPOSER_PLUGIN_ID,
    STATS_PLUGIN_ID,
    REACTIONS_PLUGIN_ID,
    WHATSAPP_PLUGIN_ID,
    "@ryu/rules",
    "@ryu/pi-shell",
    "@ryu/pi-subagent",
    "@ryu/pi-monitor",
    "@ryu/pi-copy",
    "@ryu/ghost",
    "@ryu/shadow",
    "@ryu/spider",
    "@ryu/agentbrowser",
    "@ryu/exa",
    "@ryu/cloud-search",
    "@ryu/docs",
    COMPOSIO_CONNECT_PLUGIN_ID,
    BROWSER_PLUGIN_ID,
    RAG_PLUGIN_ID,
    "@ryu/auto-expand",
    MARKITDOWN_PLUGIN_ID,
    SPACES_PLUGIN_ID,
    SKILLS_PLUGIN_ID,
    LEARNING_PLUGIN_ID,
    HARDWARE_PLUGIN_ID,
    AGENTS_PLUGIN_ID,
    MEMORY_PLUGIN_ID,
    "@ryu/dictation",
    VOICE_PLUGIN_ID,
    MEDIA_PLUGIN_ID,
    WEBHOOKS_PLUGIN_ID,
    CALENDAR_PLUGIN_ID,
    HELP_CENTER_PLUGIN_ID,
    SITES_PLUGIN_ID,
    FORMS_PLUGIN_ID,
    CHAT_BROADCAST_PLUGIN_ID,
    LAYERS_PLUGIN_ID,
    OUTPUT_STYLES_PLUGIN_ID,
];

/// Plugins that are **load-bearing**: disabling one breaks a core function every
/// install depends on, so a plain disable is refused and only an explicit
/// `force = true` override goes through (see
/// [`crate::plugins::lifecycle::disable_app`]).
///
/// This is NOT a wholly separate "protected" registry — it is the same
/// membership-driven mechanism as [`SYSTEM_PLUGINS`]/[`CORE_PREINSTALLED`], checked
/// alongside them. Each entry is here because a runtime subsystem hard-depends on
/// its Policy/Engine runnable:
///
/// - `engines` — the local llama.cpp chat engine (Gemma) that every default agent
///   ("ryu"/Pi) and all zero-setup local chat routes through. Disabling it turns
///   off the default chat path, so a fresh install would appear broken with no
///   obvious cause. It is the load-bearing example the spec calls out explicitly.
/// - `durable` — the in-process durable workflow engine
///   (`workflow::durable::FallbackEngine`). Disabling it strips durable execution
///   (checkpoints + bounded `While` resume) out from under every workflow run, so
///   in-flight/scheduled workflows lose their durability guarantee.
/// - `@ryu/agents` — the agent catalog/CRUD surface (`/api/agents/*`). The
///   composer fetches the agent list on boot to populate the picker, so a disabled
///   Agents app would leave chat with no selectable agent — a fresh install would
///   read as broken. The chat-serving ACP substrate is separate kernel code and is
///   never gated; this protects only the catalog surface the composer depends on.
///
/// Everything else stays freely swappable/disableable — this list is deliberately
/// minimal so the "nothing hardcoded, everything swappable" principle holds for
/// all but the two subsystems whose absence reads as a broken install.
pub const LOAD_BEARING_PLUGINS: &[&str] = &["@ryu/engines", "@ryu/durable", AGENTS_PLUGIN_ID];

/// Plugins that are **mandatory**: REQUIRED FOR CORE, never disableable and never
/// uninstallable, with no `force` escape hatch.
///
/// This is the hard tier beside [`LOAD_BEARING_PLUGINS`], and the two are
/// **disjoint by construction** (asserted by
/// `mandatory_and_load_bearing_are_disjoint`). They answer different questions:
///
/// - Load-bearing: "are you sure?" — refused, but `force = true` goes through, and
///   the desktop turns the 409 into a *Disable anyway?* prompt.
/// - Mandatory: "no." — refused at every call site, with no override.
///
/// Keeping them disjoint is not tidiness. The mandatory check runs FIRST, so an id
/// in both sets could never produce `DisableError::LoadBearing` — the softer tier,
/// its 409, and the prompt built on top of it would all become unreachable code
/// that still looks alive.
///
/// **Why these and not the load-bearing three.** `engines`/`durable`/`agents` fail
/// LOUDLY: switch off the chat engine and chat stops working, in your face, and you
/// go turn it back on. They keep their escape hatch because a visible failure is
/// recoverable and `force` is how an operator digs out of a bad state.
///
/// The members here fail SILENTLY, which is what removes the argument for an
/// override — nothing tells the user, so nothing prompts them to undo it:
///
/// - **Data plane** — `spaces` (the workspace/document root every retrieval path
///   resolves through), `rag`, `layers`. Disabling one does not remove the data, it
///   removes the *reader*: Space uploads simply stop being retrievable, and chat
///   answers as if they were never there.
/// - **Capability plane** — `skills` (the injector both skill roots feed), `media`
///   (the image/render path), `hardware` (the device probing the engine picker
///   reads to decide what can run at all). Each degrades into "the feature quietly
///   does nothing" rather than an error.
///
/// Every entry is also a **Core-only** manifest — no package directory under
/// `apps-store/`, compiled in from `plugin_manifest/fixtures/*.manifest.json`.
/// They are not apps a user chose to install; they are how Core describes its own
/// subsystems to the plugin lifecycle, and "uninstall" has no coherent meaning for
/// something with nothing on disk to remove.
///
/// `memory` is deliberately NOT here despite being the same tier of subsystem: it
/// is pre-installed but user-disableable (see [`MEMORY_PLUGIN_ID`]), and a plugin that
/// ships disabled cannot also be one the user may never disable. Mandatory is a strict subset of
/// [`CORE_PREINSTALLED`], asserted by `mandatory_plugins_are_all_preinstalled`.
///
/// **The manifest's `mandatory: true` does not put anything here.** This constant
/// is the enforcement set and it is Core-owned; the manifest field is the
/// declaration, kept in lockstep by
/// `mandatory_constant_matches_builtin_manifest_declarations`. That direction
/// matters: a manifest is untrusted input, and "cannot be disabled" is precisely
/// the property a hostile plugin would claim for itself. Same posture as
/// [`CORE_PLUGINS`] — privilege is granted by Core, never self-asserted.
pub const MANDATORY_PLUGINS: &[&str] = &[
    // Data plane
    SPACES_PLUGIN_ID,
    RAG_PLUGIN_ID,
    LAYERS_PLUGIN_ID,
    // Capability plane
    SKILLS_PLUGIN_ID,
    MEDIA_PLUGIN_ID,
    HARDWARE_PLUGIN_ID,
];
