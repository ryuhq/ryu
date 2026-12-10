//! Companion UI bundles compiled into Core, first part (CANVAS_UI_HTML to TIMELINE_UI_HTML).
//!
//! `tools/sync-embedded-app-ui.mjs` reads the app list from the
//! `include_str!("fixtures/<app>.ui.html")` lines of the two `embedded_ui_*.rs` files.
//! They stay in this folder because the paths are relative to it.
// test-exempt: constants only, moved verbatim out of plugin_manifest/mod.rs; the bundles are
// checked by plugin_manifest/tests.rs and plugins/seed/tests.rs.

/// The Canvas app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/canvas/ui`, all JS/CSS inlined). Seeded as the plugin's
/// `ui_code` on a fresh install. Refresh with `scripts/sync-app-fixtures.sh canvas`.
pub const CANVAS_UI_HTML: &str = include_str!("fixtures/canvas.ui.html");

pub const DRAWSOME_UI_HTML: &str = include_str!("fixtures/drawesome.ui.html");

pub const CONVERT_UI_HTML: &str = include_str!("fixtures/convert.ui.html");

pub const SLIDES_UI_HTML: &str = include_str!("fixtures/slides.ui.html");

/// The App Studio app's prebuilt Companion bundle (sourced from
/// `apps-store/app-studio/ui`). Seeded for explicit installs through the same
/// compiled-in companion table as the other opt-in Path B apps.
pub const APP_STUDIO_UI_HTML: &str = include_str!("fixtures/app-studio.ui.html");

/// The Whiteboard app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/whiteboard/ui`, all JS/CSS/fonts
/// inlined). Seeded as the plugin's `ui_code` on a fresh install so the pre-installed
/// companion has a UI without going through `ryu pack` / install-bundle. Refresh
/// with `scripts/sync-app-fixtures.sh whiteboard`.
pub const WHITEBOARD_UI_HTML: &str = include_str!("fixtures/whiteboard.ui.html");

/// The Fine-tuning app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/finetune/ui`, all JS/CSS inlined).
/// Seeded as the plugin's `ui_code` on a fresh install so the pre-installed companion
/// has a UI without going through `ryu pack`. Refresh with
/// `scripts/sync-app-fixtures.sh finetune`.
pub const FINETUNE_UI_HTML: &str = include_str!("fixtures/finetune.ui.html");

/// The Monitors app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/monitors/ui`, all JS/CSS inlined).
/// Seeded as the plugin's `ui_code` on a fresh install so the pre-installed companion
/// has a UI without going through `ryu pack`. Rebuild with `bun run --cwd
/// apps-store/monitors/ui build` and copy `dist/index.html` to
/// `fixtures/monitors.ui.html` to refresh it.
pub const MONITORS_UI_HTML: &str = include_str!("fixtures/monitors.ui.html");

/// The Automated Reasoning app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/reasoning/ui`, all JS/CSS inlined).
/// A built-in ships only its manifest, so this is the ONLY place its frame exists:
/// `plugins::lifecycle::install_app` sources it at install time via
/// `compiled_in_ui_code`. Rebuild with `bun run --cwd apps-store/reasoning/ui build`
/// and copy `dist/index.html` here to refresh it.
pub const REASONING_UI_HTML: &str = include_str!("fixtures/reasoning.ui.html");

/// The Tuition app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/tuition/ui`, all JS/CSS inlined). A built-in ships only its
/// manifest, so this is the ONLY place its frame exists: `plugins::lifecycle::
/// install_app` sources it at install time via `compiled_in_ui_code`. Refresh with
/// `scripts/sync-app-fixtures.sh tuition`.
pub const TUITION_UI_HTML: &str = include_str!("fixtures/tuition.ui.html");

/// The Expenses app's prebuilt, self-contained companion. Its frame reaches the
/// local ledger through the generic own-app `app:http` bridge; refresh with
/// `scripts/sync-app-fixtures.sh expenses`.
pub const EXPENSES_UI_HTML: &str = include_str!("fixtures/expenses.ui.html");

/// The Family hub's prebuilt, self-contained companion. Its frame reaches the
/// family store through the generic own-app `app:http` bridge; refresh with
/// `scripts/sync-app-fixtures.sh family`.
pub const FAMILY_UI_HTML: &str = include_str!("fixtures/family.ui.html");

/// The Wire app's prebuilt, self-contained UI bundle. Same carriage as
/// [`TUITION_UI_HTML`]; refresh with `scripts/sync-app-fixtures.sh news`.
pub const NEWS_UI_HTML: &str = include_str!("fixtures/news.ui.html");

/// The Outreach app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/outreach/ui`, all JS/CSS inlined).
/// It is attached on explicit install through the same compiled-in companion table
/// as the other opt-in apps. Refresh with
/// `scripts/sync-app-fixtures.sh outreach`.
pub const OUTREACH_UI_HTML: &str = include_str!("fixtures/outreach.ui.html");

/// The Autopilot app's prebuilt, self-contained UI bundle. Refresh with
/// `scripts/sync-app-fixtures.sh autopilot` after changing the Companion.
pub const AUTOPILOT_UI_HTML: &str = include_str!("fixtures/autopilot.ui.html");

/// The Projects app's prebuilt, self-contained UI bundle. Refresh with
/// `scripts/sync-app-fixtures.sh projects`.
pub const PROJECTS_UI_HTML: &str = include_str!("fixtures/projects.ui.html");

/// The Invoices app's prebuilt, self-contained UI bundle. Refresh with
/// `scripts/sync-app-fixtures.sh invoices`.
pub const INVOICES_UI_HTML: &str = include_str!("fixtures/invoices.ui.html");

/// The People app's prebuilt, self-contained UI bundle. Refresh with
/// `scripts/sync-app-fixtures.sh people`.
pub const PEOPLE_UI_HTML: &str = include_str!("fixtures/people.ui.html");

/// The Blueprint app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/blueprint/ui`, all JS/CSS inlined —
/// including `@xyflow/react`, which is what makes this bundle bigger than a
/// text-only companion's). Same rule as Reasoning above: a built-in ships only its
/// manifest, so this is the ONLY place its frame exists and
/// `plugins::lifecycle::install_app` sources it at install time via
/// `compiled_in_ui_code`. Refresh it with `scripts/sync-app-fixtures.sh blueprint`
/// rather than by hand — that script runs the vite build and copies
/// `dist/index.html` here, and its `--check` mode is what catches a stale copy.
///
/// The plugin id deliberately lives elsewhere (`plugins::builtins::BLUEPRINT_PLUGIN_ID`)
/// next to the `CORE_PLUGINS` row that actually decides whether the sidecar spawns,
/// which is where a reader looking for "why is this app Core-tier" will be.
pub const BLUEPRINT_UI_HTML: &str = include_str!("fixtures/blueprint.ui.html");

/// The Pull Requests app's prebuilt, self-contained companion. The frame reaches
/// its own sidecar through `app.request`; refresh with
/// `scripts/sync-app-fixtures.sh pull-requests`.
pub const PULL_REQUESTS_UI_HTML: &str = include_str!("fixtures/pull-requests.ui.html");

/// The Security app's prebuilt, self-contained Companion. Refresh with
/// `scripts/sync-app-fixtures.sh security` after changing the workbench UI.
pub const SECURITY_UI_HTML: &str = include_str!("fixtures/security.ui.html");

/// The Workflows app's plugin id (its sandboxed companion drives Core's DAG
/// workflow engine + ghost record→replay). Re-exported from `plugins::builtins`
/// so the seed table and desktop route flow share one definition.
pub const WORKFLOWS_PLUGIN_ID: &str = crate::plugins::builtins::WORKFLOWS_PLUGIN_ID;

/// The Workflows app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/workflows/ui`, React Flow + all
/// JS/CSS inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/workflows/ui build` and copy `dist/index.html` to
/// `fixtures/workflows.ui.html` to refresh it.
pub const WORKFLOWS_UI_HTML: &str = include_str!("fixtures/workflows.ui.html");

/// The Webhooks app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/webhooks/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/webhooks/ui build` (or `scripts/sync-app-fixtures.sh
/// webhooks`) and copy `dist/index.html` to `fixtures/webhooks.ui.html` to refresh it.
pub const WEBHOOKS_UI_HTML: &str = include_str!("fixtures/webhooks.ui.html");

/// The Quests app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/quests/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/quests/ui build` (or `scripts/sync-app-fixtures.sh
/// quests`) and copy `dist/index.html` to `fixtures/quests.ui.html` to refresh it.
pub const QUESTS_UI_HTML: &str = include_str!("fixtures/quests.ui.html");

/// The Activity app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/activity/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/activity/ui build` (or `scripts/sync-app-fixtures.sh
/// activity`) and copy `dist/index.html` to `fixtures/activity.ui.html` to refresh it.
pub const ACTIVITY_UI_HTML: &str = include_str!("fixtures/activity.ui.html");

/// The Timeline app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/timeline/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/timeline/ui build` (or `scripts/sync-app-fixtures.sh
/// timeline`) and copy `dist/index.html` to `fixtures/timeline.ui.html` to refresh it.
pub const TIMELINE_UI_HTML: &str = include_str!("fixtures/timeline.ui.html");
