# Built-in manifests: why each row is there (part 2 of 4)

These comments stood between the rows of the test only list `BUILTIN_MANIFESTS` in
`apps/core/src/plugin_manifest/mod.rs`. The list with its comments was larger than the
20,000 bytes that `tools/check-file-limits.mjs` allows per file, so the file split of
26 Nov 2026 left the rows in `mod.rs` and moved the comments here word for word (the
`//` markers are stripped, nothing else changed). Each block stands under the manifest
path of the row it stood above, in the order of the list.

When you add a row to the list, write its reason here, under a heading with the row's
manifest path. Use the last part, or the part that holds the neighbouring rows.

## `plugins-store/plugins/tokeneconomizer/manifest.json`

```text
`tokeneconomizer` bridges the user's own TokenEconomizer install into the
managed Pi agent through ONE `contributes.pi_extensions` row, plus settings
that `crate::tokeneconomizer_config` turns into the extension's pointer file.
Core-tier for the `may_ship_pi_extensions` reason its Pi siblings give, but
NOT in `CORE_PREINSTALLED`: it is BYO (a clone and Python 3.10+) and its
loop guard and fact proposer spend the user's tokens, so it is opt-in.
```

## `plugins-store/plugins/ripgrep/manifest.json`

```text
`ripgrep` exposes the upstream `rg` binary as fixed, read-only command
tools (`ripgrep.search` and `ripgrep.files`). It is BYO and Community-tier:
the Gateway approves the reviewed `tool:command:rg` grant, while the node
owner supplies the absolute binary path through the command allowlist.
```

## `plugins-store/plugins/just-bash/manifest.json`

```text
`just-bash` exposes Vercel Labs' `just-bash` CLI as one fixed command tool
(`just-bash.run`). It is BYO and Community-tier: the Gateway approves the
reviewed `tool:command:just-bash` grant, while the node owner supplies the
absolute binary path through the command allowlist.
```

## `plugins-store/plugins/security-guidance/manifest.json`

```text
`security-guidance` ports Anthropic's security-guidance Claude Code plugin
onto Ryu's turn-hook substrate: a flag-gated `post_assistant_turn` hook that
(1) runs a ~22-rule regex pattern scan over the last answer and (2) does a
second-model diff review via `host.sideModel` (grant `hook:side-model`),
surfacing findings as an out-of-band note. Toggle + `/security` command +
reviewer-model picker mirror `double-check`. Community-tier, opt-in.
```

## `plugins-store/plugins/security-scanner/manifest.json`

```text
security-scanner is a model-agnostic, read-only security workbench:
independent architecture, hunt, configuration, and attack-path delegates;
report synthesis; diff mode; finding verification; and patch proposals
that never apply a change. No vendor-specific model is embedded.
```

## `plugins-store/plugins/bitwarden/manifest.json`

```text
`bitwarden` surfaces the Bitwarden Secrets Manager CLI (`bws`) as four
declarative `command`-backend tools (`bitwarden.status` / `__projects` /
`__list` / `__get`). Faithful to Hermes's Bitwarden Secrets Manager feature:
one machine-account bootstrap token (`BWS_ACCESS_TOKEN`, read from Core's
process env via `command_env`) replaces N provider keys, and the agent pulls
credentials on demand instead of them living in plaintext config. Like
`spider`/`rtk` it is a fully declarative plugin — the fixture CARRIES its
runnables (there is no Rust provider), and the `bws` binary is BYO, reached
through the command-tool allowlist (seeded at `~/.ryu/bin/bws`). The optional
`BWS_SERVER_URL` env mirrors Hermes's `secrets.bitwarden.server_url` region
knob. Community-tier, opt-in.
```

## `fixtures/auto-expand.manifest.json`

```text
`auto-expand` is the first `pre_user_turn` hook: before a message is sent it
calls a configurable model (`hook:side-model`) to rewrite the prompt into a
clearer form and returns a `replace` directive, so the improved prompt is
what gets sent and persisted. Composer toggle (auto-expand every message) +
`/expand` command (one-off). Core-tier, pre-installed; the flag/command `match`
keeps it free when idle.
```

## `plugins-store/plugins/hook-session-context/manifest.json`

```text
`session-context` is a reference `session_start` hook: on the first turn of a
conversation it injects the current date/time (a common blind spot for local
models) via a `replace`/`inject` directive. Community-tier, opt-in; the
reference a third party forks for richer setup-context injection. The other
new phases (pre/post_tool_use, subagent_stop, session_end, notification) fire
from off-chat-path sites through the process-global dispatcher; their
reference fixtures (`tool-firewall`, `hook-observers`) are deliberately NOT
registered here so those hot paths (esp. per tool call) stay lookup-free
until a user installs a plugin that actually uses them.
```

## `fixtures/rag.manifest.json`

```text
RAG capability: the default in-process embeddings+retrieval provider. Declares
`provides: [rag]` + `requires: [engines]` so the capability graph resolves
rag→engines for real (disable-safety: engines can't be disabled out from under
an enabled rag). A GraphRAG/third-party provider app can bind `rag` to swap it.
```

## `apps-store/mail/manifest.json`

```text
Mail (Agent Inboxes): a built-in app whose out-of-process `ryu-mail` sidecar
Core spawns (local sibling binary) and proxies `/api/mail/*` to via the
generic ext-proxy `public_mount` mechanism — the acceptance test proving the
generic loader replaces the retired hand-coded `sidecar/mail.rs`. Pre-installed,
so the externally-committed inbound-webhook URL resolves out of the box.
```

## `apps-store/browser/manifest.json`

```text
Browser (W9): a real-Chromium Electron browser Core runs as a `local` sidecar
and exposes as the grant-gated `browser.control` capability (list/open/navigate
tabs, screenshot, read titles, privileged JS eval). CORE built-in — listed in
`SYSTEM_PLUGINS` + `CORE_PREINSTALLED`, so it is seeded enabled on a fresh install
and uninstall-protected (the workspace "Browser" tab uses this sidecar instead of
the fallback iframe). `lazy` + idle-stop keep the Electron GUI cold until the
desktop Browser panel first calls it through the ext-proxy — it does not spawn on
boot, only on first use.
```

## `apps-store/simulator/manifest.json`

```text
Simulators: iOS Simulator (`simctl`, macOS + Xcode) + Android Emulator (`adb`)
control Core runs as a dependency-free `local` sidecar, exposing the grant-gated
`simulator.control` capability. OPT-IN — NOT in `CORE_PREINSTALLED`,
so the toolchain-wrapping sidecar never spawns unless a user enables it. `lazy` +
idle-stop keep it cold until the desktop Simulator panel calls it through the
ext-proxy. Availability is a RUNTIME probe (`/capabilities`): iOS shows only on a
Mac with Xcode; Android wherever the SDK is present.
```

## `apps-store/desktop/manifest.json`

```text
Virtual Desktop: an interactive headless desktop for any node. The `ryu-desktop`
sidecar brings up Xvfb + a window manager + a loopback VNC server, and Core's
generic WebSocket ext-proxy (`/api/ext/ws/<plugin>/<route>`) carries the desktop
panel's noVNC stream to it — so managed-cloud, self-hosted and local nodes all
get a live, driveable desktop with no new firewall port. Ghost drives the SAME
`DISPLAY` (Core passes it through the MCP env allowlist), so agents and the human
watch/control one screen. OPT-IN like the browser/simulator — NOT in
`CORE_PREINSTALLED`, because the virtual-desktop toolchain (xvfb/tigervnc) is not
on a normal install; the panel prompts to enable + install it.
```

## `apps-store/ugc/manifest.json`

```text
UGC: a creator-marketing campaign tracker (campaign briefs + budgets, a creator
roster, post submissions with approve/reject review, per-post metric snapshots
refreshed through a curated Composio action map, and CPM/flat payouts accrued,
approved and marked paid). Fully manifest-driven like Mail: the whole surface is
out-of-process in the `ryu-ugc` sidecar (a `local` sibling binary) and Core reaches
`/api/ugc/*` through the generic ext-proxy `public_mount` — there is no hand-coded
Rust proxy and no Core-side UGC code. OPT-IN like the browser/simulator — NOT in
`CORE_PREINSTALLED`, so the sidecar binary a normal install does not carry is never
spawned unless a user enables the app. Its client surface is a desktop DOCK PANEL
(`contributes.dock_panels`, `panel: "native"`), not a companion, so it ships no UI
bundle and needs no `plugins::seed` row.
```

## `apps-store/social/manifest.json`

```text
Outpost — social scheduling + publishing. Manifest-driven exactly like Mail and
UGC: the whole surface (workspaces, accounts, drafts, the durable retrying publish
queue, the reply inbox, engagement history, templates) lives out-of-process in the
`ryu-social` sidecar (a `local` sibling binary on 8005 — 8004 was already claimed
by `@ryu/ugc`), and Core reaches `/api/social/*` through the generic ext-proxy
`public_mount`. There is no hand-coded Rust proxy and no Core-side social code; the
crate does not even path-depend on `apps/core`. Unlike UGC its client surface IS a
full-page Companion (`ui_format:"html"`, Path B) driving the sidecar through the
`social:crud` bridge forwarder, so it ships a UI bundle and DOES need a
`plugins::seed` row. OPT-IN: not in `CORE_PREINSTALLED`, so a normal install never
spawns the sidecar unless a user enables the app.
```

## `apps-store/autopilot/manifest.json`

```text
Autopilot is a full-page Companion over the generic agent, storage, catalog,
shell, and toast host bridges. It owns the company brief and cycle ledger;
the selected Ryu agent owns the actual tool loop. It is opt-in because a
cycle can spend model budget and propose work across enabled apps.
```

## `apps-store/content/manifest.json`

```text
Content — a local-first short-form content app. It owns no
sidecar; its frame talks only through the generic model/media/storage bridges
and can optionally hand captions to Outpost through `social:crud`.
```

## `apps-store/token-table/manifest.json`

```text
Token Table — a cosmetic six-seat Hold'em Companion over the generic
`app:http` + `app:realtime` bridges. Its authoritative SQLite game state
lives in the standalone `ryu-token-table` sidecar; Core only loads the
manifest and generic transport contracts.
```

## `apps-store/rooms/manifest.json`

```text
Rooms is Core-tier so its active-node sidecar may run through Core's
generic lifecycle; keep the manifest in the hermetic test catalog too so
the Core-tier ↔ built-in-manifest invariant covers the shipped app.
```

## `apps-store/crm/manifest.json`

```text
Harbor — an object-first CRM over the `ryu-crm` sidecar (a `local` sibling binary
on 8009; 8007 was contested by three concurrently built apps and 8008 taken by
`@ryu/news`). Same zero-coupling posture as Outpost above — Core links no CRM code
and the crate does not path-depend on `apps/core` — but its client surface is a
NATIVE DOCK PANEL, not a Companion. That is the whole difference and it removes
work rather than adding it: a dock panel fetches `/api/ext/@ryu/crm/*` over the
generic ext-proxy directly, so there is no `ui_code` bundle, no `plugins::seed`
row, and none of the per-app bridge rows in `rpc.ts`/`host_api.rs` that a
CSP-sandboxed companion would have forced. OPT-IN: not in `CORE_PREINSTALLED`.
```

## `apps-store/rlm/manifest.json`

```text
Deep Read — Recursive Language Models over the `ryu-rlm` sidecar (a `local`
sibling binary on 8014). Same zero-coupling posture as Outpost: Core links no
RLM code, the crate does not path-depend on `apps/core`, and the one line back
is the generic `/api/host/model/complete` callback gated on `hook:side-model`.
Its client surface IS a full-page Companion (`ui_format:"html"`, Path B) driving
the sidecar through the `rlm:query` bridge forwarder, so it ships a UI bundle
and DOES need a `plugins::seed` row. It also contributes a `post_assistant_turn`
hook, so it has a `builtin_code` row. OPT-IN: not in `CORE_PREINSTALLED`, so a
normal install never spawns the sidecar unless a user enables the app.
```

## `apps-store/whiteboard/manifest.json`

```text
The Whiteboard app — a full-page Companion (`ui_format:"html"`, Path B) that
OWNS its Space documents via `spaces:docs`. Ships pre-installed with a UI bundle
+ host-bridge grants seeded in `main.rs` (the generic CORE_PREINSTALLED loop
seeds neither, so it has a dedicated seed block). Replaces the built-in
whiteboard editor.
```

## `apps-store/canvas/manifest.json`

```text
The Canvas app — a full-page Companion (`ui_format:"html"`, Path B) that owns
its Space documents via `spaces:docs` and runs generation nodes through the
window.ryu media/agent bridge (`media:generate` / `media:transcribe` /
`hook:run-agent` / `hook:side-model`) + reads catalogs via `core:list_agents`.
Ships pre-installed with a UI bundle + those grants seeded in `main.rs`. Replaces
the built-in creative-canvas board.
```

## `apps-store/drawesome/manifest.json`

```text
Drawesome is a lightweight sketching Companion over the generic app-scoped
storage bridge. It is opt-in like the other creative editors and carries a
compiled UI so Install → Enable can work without a remote bundle fetch.
```

## `apps-store/slides/manifest.json`

```text
Slides — an opt-in full-page Companion for local visual slide and thumbnail
editing. It has no sidecar: persistence, upload, model, and media work use
the generic host bridges, and the bundled UI is seeded on explicit install.
```

## `apps-store/app-studio/manifest.json`

```text
App Studio — an opt-in full-page Companion that builds companion-only Ryu
apps with the shared drag-and-drop visual editor and installs them through
the generic `apps.installBundle` host bridge. No sidecar; bundled UI is
seeded on explicit install.
```

## `apps-store/reelfarm/manifest.json`

```text
Studio — the local-first short-form content queue. Its Companion
uses only app-scoped storage and the governed side-model bridge; its UI is
supplied by the satellite/package install rather than embedded in Core.
```

## `apps-store/finetune/manifest.json`

```text
The Fine-tuning app — a full-page Companion (`ui_format:"html"`, Path B) that
drives its own `ryu-finetune` sidecar through the generic ext-proxy and OWNS its
Unsloth training sidecar (a
manifest-declared Python process spawned on the Core-tier auto-run path, so it
declares no `sidecar:process` grant — the Gateway denies that grant at enable).
Ships pre-installed with a UI bundle + those grants seeded in `main.rs`. Replaces
the built-in fine-tuning page.
```

## `fixtures/spaces.manifest.json`

```text
Spaces + Meetings — the first REAL plugin→plugin dependency edge.

Both have zero runnables (like ghost/shadow), so the record governs them —
install/enable/disable. They differ in where the impl lives: `spaces` stays
IN-PROCESS (`server/spaces.rs`, no `public_mount`); `meetings` was moved
OUT-OF-PROCESS (2026-07-18) and now serves `/api/meetings/*` via a `public_mount`
sidecar (`apps-store/meetings/backend`, reached through its `meetings.*`
capabilities) — the old in-crate `server/meetings_api.rs` is gone.
Declaring a runnable here would register a PHANTOM tool with no implementation.

Order matters only for readability: `plugins::seed` resolves the topological
order from `requires`, so the dependency is seeded before its dependent no
matter how these are listed.
```

## `apps-store/meetings/manifest.json`

```text
Meetings `requires` Spaces because it genuinely writes its notes into the
"Meetings" Space (the sidecar's note-save path lands in `state.spaces` via the
Core-side `MeetingIngest`/spaces seam). Disabling Spaces under it would leave that
write path pointing at a disabled capability, which is exactly what
`plugins::graph` now refuses.
```
