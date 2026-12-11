//! **App manifest** — the `ryu.json` bundle descriptor for an installable Ryu App.
//!
//! # Scope (M3: type + parse + loader + list endpoint)
//!
//! This module defines the [`PluginManifest`] type, supports serde deserialisation of
//! a `ryu.json` file, and provides [`PluginManifestLoader`] — a scanner that reads
//! `~/.ryu/apps/*/ryu.json` (env-overridable via `RYU_APPS_DIR`), validates semver,
//! rejects duplicate ids, and merges built-in manifests with user-installed ones.
//! There is **no install/enable lifecycle here** — that lands in M3's install units.
//! There is **no permission-grant enforcement here** — grant enforcement belongs to
//! the Gateway (the Gateway decides what is *allowed*; Core decides what *runs*).
//!
//! # Distinction from the sidecar version catalog
//!
//! [`crate::catalog`] is the *sidecar version catalog*: it tracks what binary
//! versions of sidecars (providers, tools, agents) are available for download and
//! installation into `~/.ryu/bin`. It is an internal infrastructure concept.
//!
//! An [`PluginManifest`] is a *user-facing bundle descriptor* — a `ryu.json` file that
//! ships with (or describes) a Ryu App: it names the Runnables the app bundles, the
//! permission grants it needs, and an optional Companion surface. The two concepts
//! are deliberately kept separate and carry distinct names.
//!
//! # Per-kind config and validation
//!
//! Each Runnable entry in a manifest carries a `kind` discriminant
//! ([`crate::runnable::RunnableKind`]) and an optional typed `config` blob.
//! The per-kind config structs and the [`schema::validate_runnable`] function
//! live in the [`schema`] submodule; [`PluginManifestLoader`] runs validation during
//! loading and rejects any manifest whose Runnables fail their per-kind contract.

pub mod agent_plugin;
mod builtin_code;
pub(crate) use builtin_code::builtin_pi_extension_sources;
mod builtin_plugin_assets;
pub(crate) mod public_mount_policy;
pub mod schema;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

use schema::validate_runnable;

// The `manifest.json` data model + validation (PluginManifest, Surface, Requires,
// the per-kind schema types, validate_plugin_id, parse_min_version, …) now has a
// single definition in the `ryu-kernel-contracts` crate. Re-export the whole
// surface so every `crate::plugin_manifest::<Type>` call site (hundreds of them)
// resolves unchanged. Only Core-specific, I/O-bearing pieces stay below: the
// `PluginManifestLoader`, `core_version`, the built-in fixtures, and UI consts.
pub use ryu_kernel_contracts::manifest::*;

// The loader, the package file helpers, the production manifest lists and the Companion
// UI bundles live in these submodules (file size limit). All are re-exported here.
mod builtin_manifests_runtime;
mod embedded_ui_a;
mod embedded_ui_b;
mod loader;
mod loader_helpers;
mod loader_types;
mod loader_validate;
mod package_files;

pub(crate) use builtin_manifests_runtime::*;
pub use embedded_ui_a::*;
pub use embedded_ui_b::*;
pub use loader_helpers::*;
pub use loader_types::*;
pub use package_files::*;

// App id constants stay in this file: `app_boundary_guard.rs` lists each by its file.

/// The Canvas app's plugin id (its Space documents are `kind = app:<this>`). Shared
/// by the pre-installed seed (`main.rs`), the legacy file-store migration
/// (`server/canvas_migrate.rs`), and the desktop create/route flow.
pub const CANVAS_PLUGIN_ID: &str = "@ryu/canvas";

/// The Drawesome app's plugin id and prebuilt Companion bundle. The bundle is
/// sourced from `apps-store/drawesome/ui` and attached by the normal explicit
/// install path, just like the other opt-in Companion apps.
pub const DRAWSOME_PLUGIN_ID: &str = "@ryu/drawesome";

/// The Convert app's plugin id and prebuilt Companion bundle. The app owns
/// browser-local file conversion and uses only the generic storage/toast bridges
/// for its small metadata surface.
pub const CONVERT_PLUGIN_ID: &str = "@ryu/convert";

/// The Slides app's prebuilt, self-contained UI bundle. Seeded for explicit app
/// installs through the same compiled-in companion table as the other Path B apps.
pub const SLIDES_PLUGIN_ID: &str = "@ryu/slides";

/// The Whiteboard app's plugin id (its Space documents are `kind = app:<this>`).
/// Shared by the pre-installed seed (`main.rs`), the legacy-kind migration
/// (`server/spaces.rs`), and the desktop create/route flow.
pub const WHITEBOARD_PLUGIN_ID: &str = "@ryu/whiteboard";

/// The Fine-tuning app's plugin id. Used only by the install seed table
/// (`plugins::seed`), which pairs it with [`FINETUNE_UI_HTML`].
pub const FINETUNE_PLUGIN_ID: &str = "@ryu/finetune";

/// The Automated Reasoning app's plugin id. Shared by the seed table and the
/// companion UI bundle table.
pub const REASONING_PLUGIN_ID: &str = "@ryu/reasoning";

// Rows only: tests and tools look for them in this file. The reason for each row is in
// `notes/builtin-manifests-rows-*.md`, the overview in `notes/builtin-manifests-overview-*.md`.
#[cfg(test)]
const BUILTIN_MANIFESTS: &[&str] = &[
    LIFE_RECORDER_MANIFEST,
    TELEPROMPTER_MANIFEST,
    VIDEO_STUDIO_MANIFEST,
    SAFE_ACTIONS_MANIFEST,
    include_str!("../../../../generated/ryu-runtime/apps-store/backstage/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/spider/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/scrapling/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/zvec-grep/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/agentbrowser/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ego-browser/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/codex-computer-use/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/expect/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/agentation/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/exa/manifest.json"),
    include_str!("fixtures/cloud-search.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/tavily/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/brave/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/serper/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/parallel/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/deepseek/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/cloudflare-search/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/docs/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/external_plugins/composio-connect/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/dynamic-workflows/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/reactions/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/side-chats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ghost-chats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/kill-switch/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/expanded-composer/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/stats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/reconnect-retry/manifest.json"),
    include_str!("fixtures/layers.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ghost/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/shadow/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/headroom/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/usage-pacer/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/effort-escalator/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pxpipe/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/laya/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ollaya/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/kev/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/cloudflare-clef/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/needle3/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/functiongemma/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/firewall/manifest.json"),
    include_str!("fixtures/routing.manifest.json"),
    include_str!("fixtures/sandbox.manifest.json"),
    include_str!("fixtures/engines.manifest.json"),
    include_str!("fixtures/durable.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/predict/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/dictation/manifest.json"),
    include_str!("../../../../apps/island/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/double-check/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/goal/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/chat-title/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/advisor/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/proof/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/receipts/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/recap/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/no-more-mistakes/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/polite-prompts/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/no-ai-slop/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/agent-comms/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/writing-style/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/llm-wiki/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/rules/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/agents-md-tail/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/plan-continue/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/auto-continue/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-shell/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-subagent/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-monitor/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-copy/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/rtk/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/tokeneconomizer/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ripgrep/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/just-bash/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/security-guidance/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/security-scanner/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/bitwarden/manifest.json"),
    include_str!("fixtures/auto-expand.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/hook-session-context/manifest.json"),
    include_str!("fixtures/rag.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mail/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/browser/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/whatsapp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/simulator/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/desktop/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/ugc/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/social/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/autopilot/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/content/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/convert/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/token-table/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/rooms/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/crm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/rlm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/whiteboard/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/canvas/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/drawesome/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/slides/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/app-studio/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/reelfarm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/finetune/manifest.json"),
    include_str!("fixtures/spaces.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/meetings/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/research/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/dashboards/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/teams/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/clips/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/recipes/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/quests/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/approvals/manifest.json"),
    include_str!("fixtures/skills.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/learning/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/healing/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/monitors/manifest.json"),
    include_str!("fixtures/hardware.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/workflows/manifest.json"),
    include_str!("fixtures/agents.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/voice/manifest.json"),
    include_str!("fixtures/media.manifest.json"),
    include_str!("fixtures/memory.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/webhooks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/activity/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/help-center/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/sites/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/forms/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/bot-flows/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/bookmarks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/timeline/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/calendar/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/chat-broadcast/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/warmup/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/skill-editor/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/agent-status/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ambient-elevator/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/drafts/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/sample-widget/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/output-styles/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/firecrawl/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/jina-reader/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/mem0/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/spidercloud/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/honcho/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/bytebot/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/anydoc/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/unstructured/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/markitdown/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/docling/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mineru/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/reasoning/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mission-control/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/feedback-board/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/pull-requests/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mpp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/checks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/security/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/blueprint/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/tuition/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/expenses/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/family/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/places/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/decks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/news/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/outreach/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/projects/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/invoices/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/people/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/subtitles/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/clangd-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/csharp-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/gopls-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/jdtls-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/kotlin-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/lua-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/php-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/pyright-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/ruby-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/rust-analyzer-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/swift-lsp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/lsp/typescript-lsp/manifest.json"),
];

#[cfg(not(test))]
const BUILTIN_MANIFESTS: &[&str] = CORE_RUNTIME_BUILTIN_MANIFESTS;

#[cfg(test)]
mod canonical_ids_tests;
#[cfg(test)]
mod tests;
