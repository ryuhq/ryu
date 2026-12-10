//! The manifests compiled into production Core: the runtime list, the opt-in install
//! list, and the manifest constants both share with the test only list in `mod.rs`.
//!
//! `tools/core-plugin-policy.mjs` and `apps/fumadocs/scripts/generate-catalog.ts` read
//! the runtime list and the manifest constants from this file's text, so each list
//! stays one block here, next to the constants its rows name.
// test-exempt: moved verbatim out of plugin_manifest/mod.rs; its tests are in plugin_manifest/tests.rs.

use super::*;

// Test-only catalog fixtures keep the manifest invariants hermetic without
// putting the entire first-party catalog into production Core binaries.
// Safe Actions is a shipped satellite, so its manifest is part of both the
// hermetic validation catalog and the production system set.
pub(super) const SAFE_ACTIONS_MANIFEST: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/safe-actions/manifest.json");

pub(super) const VIDEO_STUDIO_MANIFEST: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/video-studio/manifest.json");

// Life Recorder is a mirrored, documented opt-in satellite whose sensitive
// grants the Gateway already reviews. It was only in the test catalog (an
// omission: every other apps-store satellite is in both sets), so offline
// install-by-id could not resolve it. Shared const keeps the two lists in step.
pub(super) const LIFE_RECORDER_MANIFEST: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/life-recorder/manifest.json");
// Teleprompter is a mirrored opt-in satellite like Life Recorder; it must be in
// both catalogs so offline install-by-id resolves it.
pub(super) const TELEPROMPTER_MANIFEST: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/teleprompter/manifest.json");

// Production Core embeds every first-party manifest that must be available before
// the marketplace is reachable: system apps, mandatory capabilities, and the
// CORE_PREINSTALLED defaults. The remaining compiled catalog is still available
// for discovery and explicit install, but is not loaded into the runtime until a
// user installs it. Keeping the preinstalled set here prevents a fresh node from
// trying to materialize its own defaults over the network.
pub(super) const CORE_RUNTIME_BUILTIN_MANIFESTS: &[&str] = &[
    VIDEO_STUDIO_MANIFEST,
    LIFE_RECORDER_MANIFEST,
    TELEPROMPTER_MANIFEST,
    SAFE_ACTIONS_MANIFEST,
    // These packages are part of CORE_PREINSTALLED. Keep their manifests in the
    // production registry as well as the hermetic test catalog so a fresh node
    // does not try to materialize its own first-party defaults from a remote
    // marketplace before the catalog is reachable.
    include_str!("fixtures/durable.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/goal/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/proof/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/receipts/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/double-check/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/chat-title/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/side-chats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ghost-chats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/kill-switch/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/expanded-composer/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/stats/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/reactions/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/rules/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-shell/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-subagent/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-monitor/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/pi-copy/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/spider/manifest.json"),
    // These two MCP providers are Core-tier built-in Store targets. Keep their
    // signed manifests in the production runtime set so install-by-id can
    // resolve them before a remote catalog package is fetched.
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/scrapling/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/zvec-grep/manifest.json"),
    // Opt-in local computer.control engine: Core tier is what lets its
    // manifest-owned stdio MCP server register, so the manifest must ship.
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/codex-computer-use/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/exa/manifest.json"),
    // Ryu Cloud hosted search: a second, opt-in `web.search` provider. Core-local
    // (it reaches `/api/cloud/web-search` over loopback), so it is a fixture.
    include_str!("fixtures/cloud-search.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/docs/manifest.json"),
    // Cloudflare Clef is an opt-in typed-decision provider. It stays compiled
    // into the node for offline Marketplace installation, but is not seeded on.
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/cloudflare-clef/manifest.json"),
    // Kev is an opt-in local System One provider with no managed sidecar. Compile
    // its manifest so Marketplace installation works without a remote catalog.
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/kev/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/external_plugins/composio-connect/manifest.json"),
    include_str!("fixtures/auto-expand.manifest.json"),
    include_str!("fixtures/agents.manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/output-styles/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ghost/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/shadow/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/agentbrowser/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/ambient-elevator/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/browser/manifest.json"),
    // WhatsApp has no process: the manifest contributes a native workspace entry
    // over the existing Gateway channel adapters.
    include_str!("../../../../generated/ryu-runtime/apps-store/whatsapp/manifest.json"),
    // Chat Broadcast has no process or sidecar: its desktop companion uses the
    // trusted host bridge to list visible conversations and enqueue real user turns.
    include_str!("../../../../generated/ryu-runtime/apps-store/chat-broadcast/manifest.json"),
    // Every apps-store satellite is also a valid standalone-app carriage. Keeping
    // its manifest in the generic production registry lets the standalone host
    // use the normal built-in lifecycle path (and therefore preserve Core-tier
    // sidecar/MCP authority) without adding an app-specific Core route, client, or
    // port. The satellite still owns its sidecar and UI; this list only establishes
    // the compiled manifest identity used by the generic loader.
    include_str!("../../../../generated/ryu-runtime/apps-store/agent-status/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/app-studio/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/approvals/manifest.json"),
    // Backstage is authored in its own repository, but its exact manifest is
    // compiled here so Marketplace installs and standalone bundles retain the
    // same first-party identity without adding an app-specific Core route.
    include_str!("../../../../generated/ryu-runtime/apps-store/backstage/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/blueprint/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/bookmarks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/calendar/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/canvas/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/checks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/security/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/clips/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/content/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/convert/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/crm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/dashboards/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/dictation/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/anydoc/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/docling/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/drafts/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/desktop/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/drawesome/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/expenses/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/family/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/places/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/decks/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/feedback-board/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/finetune/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/healing/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/help-center/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/learning/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mail/manifest.json"),
    // Meetings is a Core-tier, opt-in sidecar app. It is also a dependency-aware
    // Store install target, so its manifest must be in the production runtime
    // registry before a user can install it and
    // before the public-mount router can register /api/meetings.
    include_str!("../../../../generated/ryu-runtime/apps-store/meetings/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/markitdown/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mineru/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mission-control/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/monitors/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/mpp/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/news/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/outreach/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/projects/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/invoices/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/people/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/predict/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/pull-requests/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/quests/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/reasoning/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/rooms/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/reelfarm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/research/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/rlm/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/recipes/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/simulator/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/sites/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/forms/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/bot-flows/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/slides/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/social/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/subtitles/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/teams/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/timeline/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/token-table/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/tuition/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/ugc/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/unstructured/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/voice/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/warmup/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/webhooks/manifest.json"),
    // Activity is an opt-in companion (not part of the fresh-node seed), but its
    // signed manifest must still be in the production runtime catalog so the
    // Store's built-in install endpoint can resolve it without a remote fetch.
    include_str!("../../../../generated/ryu-runtime/apps-store/activity/manifest.json"),
    // Autopilot and Skill Editor are the same opt-in Companion shape: Core owns
    // their signed manifests and compiled UI carriages, while the fresh-node seed
    // intentionally leaves both disabled until a user installs them.
    include_str!("../../../../generated/ryu-runtime/apps-store/autopilot/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/skill-editor/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/whiteboard/manifest.json"),
    include_str!("../../../../generated/ryu-runtime/apps-store/workflows/manifest.json"),
    include_str!("fixtures/engines.manifest.json"),
    include_str!("fixtures/hardware.manifest.json"),
    include_str!("fixtures/layers.manifest.json"),
    include_str!("fixtures/media.manifest.json"),
    // Memory is a Core-local governance shell. Keep its compiled fixture in the
    // production runtime set so the pre-installed seed can make the authenticated
    // Memory Library routes reachable before Marketplace materialization completes.
    include_str!("fixtures/memory.manifest.json"),
    include_str!("fixtures/rag.manifest.json"),
    include_str!("fixtures/skills.manifest.json"),
    include_str!("fixtures/spaces.manifest.json"),
];

// Opt-in built-in plugins are available to the Store and install endpoint but
// are intentionally absent from the runtime manifest set until installation.
pub(super) const CORE_INSTALLABLE_BUILTIN_MANIFESTS: &[&str] = &[
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/laya/manifest.json"),
    include_str!(
        "../../../../generated/ryu-runtime/plugins-store/plugins/functiongemma/manifest.json"
    ),
    include_str!("../../../../generated/ryu-runtime/plugins-store/plugins/needle3/manifest.json"),
];

/// IDs whose manifest bytes are trusted because they are compiled into Core.
/// Keep this lookup independent of `parse_and_validate`: tier resolution can
/// happen while a built-in manifest is being validated, so calling the loader
/// here would recurse through the tier gate.
pub(crate) fn compiled_manifest_ids() -> HashSet<String> {
    BUILTIN_MANIFESTS
        .iter()
        .chain(CORE_INSTALLABLE_BUILTIN_MANIFESTS.iter())
        .filter_map(|raw| serde_json::from_str::<PluginManifest>(raw).ok())
        .map(|manifest| canonical_plugin_id(&manifest.id).to_owned())
        .collect()
}
