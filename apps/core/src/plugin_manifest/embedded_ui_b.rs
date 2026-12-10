//! Companion UI bundles compiled into Core, second part (SKILL_EDITOR_UI_HTML to APPROVALS_UI_HTML).
//!
//! `tools/sync-embedded-app-ui.mjs` reads the app list from the
//! `include_str!("fixtures/<app>.ui.html")` lines of the two `embedded_ui_*.rs` files.
//! They stay in this folder because the paths are relative to it.
// test-exempt: constants only, moved verbatim out of plugin_manifest/mod.rs; the bundles are
// checked by plugin_manifest/tests.rs and plugins/seed/tests.rs.

/// The Skill Editor app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/skill-editor/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` on a fresh install so the
/// pre-installed companion has a UI without going through `ryu pack`. Rebuild with
/// `bun run --cwd apps-store/skill-editor/ui build` (or `scripts/sync-app-fixtures.sh
/// skill-editor`) and copy `dist/index.html` to `fixtures/skill-editor.ui.html` to
/// refresh it.
pub const SKILL_EDITOR_UI_HTML: &str = include_str!("fixtures/skill-editor.ui.html");

/// The Mail (Agent Inboxes) app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/mail/ui`, all JS/CSS — incl. the
/// tree-shaken `@ryu/ui` components — inlined). Seeded as the plugin's `ui_code`
/// onto a DISABLED record so enabling the opt-in `@ryu/mail` app (from the store)
/// mounts the sandboxed companion. Rebuild with `bun run --cwd apps-store/mail/ui
/// build` (or `scripts/sync-app-fixtures.sh mail`) and copy `dist/index.html` to
/// `fixtures/mail.ui.html` to refresh it.
pub const MAIL_UI_HTML: &str = include_str!("fixtures/mail.ui.html");

/// The Calendar app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/calendar/ui`, all JS/CSS — incl.
/// the tree-shaken `@ryu/ui` components — inlined). Seeded as the plugin's `ui_code`
/// (pre-installed companion) so the `/calendar` route mounts the sandboxed companion.
/// Rebuild with `bun run --cwd apps-store/calendar/ui build` (or
/// `scripts/sync-app-fixtures.sh calendar`) and copy `dist/index.html` to
/// `fixtures/calendar.ui.html` to refresh it.
pub const CALENDAR_UI_HTML: &str = include_str!("fixtures/calendar.ui.html");

/// The Help Center app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/help-center/ui`, all JS/CSS inlined).
/// Seeded as the pre-installed companion so its Space-backed support workspace is
/// available on a fresh install. Rebuild with `bun run --cwd apps-store/help-center/ui
/// build` (or `scripts/sync-app-fixtures.sh help-center`) and copy `dist/index.html` to
/// `fixtures/help-center.ui.html` to refresh it.
pub const HELP_CENTER_UI_HTML: &str = include_str!("fixtures/help-center.ui.html");
/// Sites prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/sites/ui`, all JS/CSS inlined).
/// Seeded as the first-party companion so the wildcard public-edge control
/// surface is available on a fresh install. Rebuild with
/// `bun run --cwd apps-store/sites/ui build` (or
/// `scripts/sync-app-fixtures.sh sites`) and copy `dist/index.html` to
/// `fixtures/sites.ui.html` to refresh it.
pub const SITES_UI_HTML: &str = include_str!("fixtures/sites.ui.html");

/// Forms ships its checked-in Companion bundle with the sidecar satellite. Core
/// carries only the bundle needed for its generic built-in app install path.
pub const FORMS_UI_HTML: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/forms/sidecar/bundle/index.html");

/// The Bot Flows app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/bot-flows/ui`, all JS/CSS inlined).
/// Seeded through the generic opt-in install path; the flow builder, public chat
/// pages, and conversation store live in the satellite. Refresh it with
/// `scripts/sync-app-fixtures.sh bot-flows`; never hand-edit it.
pub const BOT_FLOWS_UI_HTML: &str = include_str!("fixtures/bot-flows.ui.html");

/// The Chat Broadcast app's prebuilt, self-contained UI bundle. The app is
/// desktop-only and sends through the trusted host bridge; it has no sidecar or
/// public HTTP surface. Rebuild with `bun run --cwd apps-store/chat-broadcast/ui
/// build` and copy `dist/index.html` to `ui/companion.html` to refresh it.
pub const CHAT_BROADCAST_UI_HTML: &str =
    include_str!("../../../../generated/ryu-runtime/apps-store/chat-broadcast/ui/companion.html");

/// The Warmup app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/warmup/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` onto a DISABLED record,
/// so enabling the opt-in `@ryu/warmup` app from the store mounts the sandboxed
/// companion. Rebuild with `bun run --cwd apps-store/warmup/ui build` (or
/// `scripts/sync-app-fixtures.sh warmup`) and copy `dist/index.html` to
/// `fixtures/warmup.ui.html` to refresh it.
pub const WARMUP_UI_HTML: &str = include_str!("fixtures/warmup.ui.html");

/// The Learning app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/learning/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` (pre-installed companion) so
/// the `/learning` route mounts the sandboxed companion. The `@ryu/learning`
/// manifest was a wave-2 route-gate governance shell (gating `/api/learn/*` +
/// `/api/experience/*`); the W7 frontend extraction upgrades it in place to ALSO
/// carry the companion runnable. Rebuild with `bun run --cwd apps-store/learning/ui
/// build` (or `scripts/sync-app-fixtures.sh learning`) and copy `dist/index.html` to
/// `fixtures/learning.ui.html` to refresh it.
pub const LEARNING_UI_HTML: &str = include_str!("fixtures/learning.ui.html");

/// The Meetings app's prebuilt, self-contained UI bundle (a `vite-plugin-singlefile`
/// build of `apps-store/meetings/ui`, all JS/CSS — incl. the tree-shaken `@ryu/ui`
/// components — inlined). Seeded as the plugin's `ui_code` (pre-installed companion) so
/// the `/meetings` + `/meetings/:id` routes mount the sandboxed companion (record →
/// live transcript → AI notes + audio import). The `@ryu/meetings` manifest was a
/// wave-2 route-gate governance shell (gating `/api/meetings/*`) that `requires` the
/// `spaces` app; the W7 frontend extraction upgrades it in place to ALSO carry the
/// companion runnable. Rebuild with `bun run --cwd apps-store/meetings/ui build` (or
/// `scripts/sync-app-fixtures.sh meetings`) and copy `dist/index.html` to
/// `fixtures/meetings.ui.html` to refresh it.
pub const MEETINGS_UI_HTML: &str = include_str!("fixtures/meetings.ui.html");

/// The Outpost (social) app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/social/ui`, all JS/CSS — incl. the
/// tree-shaken `@ryu/ui` components — inlined). Seeded as the plugin's `ui_code` onto
/// a DISABLED record, so enabling the opt-in `@ryu/social` app from the store mounts
/// the sandboxed companion on `/social` + `/social/:id` (compose → calendar → queue →
/// inbox). The frame reaches its own `ryu-social` sidecar ONLY through the
/// `social:crud` bridge forwarder — its CSP is `connect-src 'none'` and it declares no
/// `csp` widening, so it has no network of its own. Rebuild with
/// `bun run --cwd apps-store/social/ui build` (or `scripts/sync-app-fixtures.sh
/// social`) and copy `dist/index.html` to `fixtures/social.ui.html` to refresh it.
pub const SOCIAL_UI_HTML: &str = include_str!("fixtures/social.ui.html");

/// The Deep Read (`@ryu/rlm`) app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/rlm/ui`, all JS/CSS inlined).
/// Seeded as the plugin's `ui_code` onto a DISABLED record, so enabling the opt-in
/// `@ryu/rlm` app from the store mounts the sandboxed companion (load a corpus →
/// outline → ask → trace). The frame reaches its own `ryu-rlm` sidecar ONLY through
/// the `rlm:query` bridge forwarder — its CSP is `connect-src 'none'` and it
/// declares no `csp` widening, so it has no network of its own. Rebuild with
/// `bun run --cwd apps-store/rlm/ui build` (or `scripts/sync-app-fixtures.sh rlm`)
/// and copy `dist/index.html` to `fixtures/rlm.ui.html` to refresh it.
pub const RLM_UI_HTML: &str = include_str!("fixtures/rlm.ui.html");

/// The Clips app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/clips/ui`, all JS/CSS and the
/// local demo media asset inlined). It is attached on explicit install through the
/// generic companion table; the frame reaches its own sidecar through `app:http`.
/// Rebuild with `bun run --cwd apps-store/clips/ui build` (or
/// `scripts/sync-app-fixtures.sh clips`) and refresh `fixtures/clips.ui.html`.
pub const CLIPS_UI_HTML: &str = include_str!("fixtures/clips.ui.html");

/// The Subtitles app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/subtitles/ui`, all JS/CSS — incl.
/// the tree-shaken `@ryu/ui` components — inlined). Seeded as the plugin's `ui_code`
/// onto a DISABLED record, so enabling the opt-in `@ryu/subtitles` app from the store
/// mounts the sandboxed companion on `/subtitles` + `/subtitles/:id` (pick a video →
/// watch the job → read the transcript). The frame reaches its own `ryu-subtitles`
/// sidecar ONLY through the `subtitles:crud` bridge forwarder — its CSP is
/// `connect-src 'none'` and it declares no `csp` widening, so it has no network of its
/// own, and the video it names is opened by the SIDECAR rather than uploaded through
/// the frame. Rebuild with `bun run --cwd apps-store/subtitles/ui build` (or
/// `scripts/sync-app-fixtures.sh subtitles`) and copy `dist/index.html` to
/// `fixtures/subtitles.ui.html` to refresh it.
pub const SUBTITLES_UI_HTML: &str = include_str!("fixtures/subtitles.ui.html");

/// The Inbox (Approvals) app's prebuilt, self-contained UI bundle (a
/// `vite-plugin-singlefile` build of `apps-store/approvals/ui`, all JS/CSS — incl. the
/// tree-shaken `@ryu/ui` components — inlined). Seeded as the plugin's `ui_code`
/// (pre-installed companion) so the `/inbox` + `/approvals` routes mount the sandboxed
/// companion. The `@ryu/approvals` manifest was a wave-2 gate-only governance shell
/// (gating `/api/approvals/*`); the W7 frontend extraction upgrades it in place to ALSO
/// carry the companion runnable — the unified Inbox page (approvals + notifications +
/// quest check-offs + Shadow suggestions). Rebuild with
/// `bun run --cwd apps-store/approvals/ui build` (or `scripts/sync-app-fixtures.sh
/// approvals`) and copy `dist/index.html` to `fixtures/approvals.ui.html` to refresh it.
pub const APPROVALS_UI_HTML: &str = include_str!("fixtures/approvals.ui.html");
