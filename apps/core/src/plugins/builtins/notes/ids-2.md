# Built-in plugin ids: what each constant is for (part 2 of 3)

These doc comments stood above the plugin id constants in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the constants
in `builtins.rs` and moved the comments here word for word (the `///` markers are
stripped, nothing else changed). Each block stands under the name of its constant, in
the order of the file.

When you add an id constant, write its doc here, under a heading with the constant's name.

## `APPROVALS_PLUGIN_ID`

```text
The Approvals app's plugin id — the `/api/approvals/*` human-in-the-loop inbox.
Governance-shell leaf: pre-installed, no `requires` (the workflow dependency is
soft). It is a **dependency target**: Healing declares `requires.apps =
[@ryu/approvals]` because it delivers proposed fixes into this inbox. Gate-only
(its `ApprovalEngine` is a `ServerState` field used by the scheduler/workflow/
healing), so it is NOT behind a cargo feature.

W7 frontend extraction: this manifest ALSO now carries the `approvals-companion`
runnable — the desktop Inbox page (`pages/InboxPage.tsx`) became the sandboxed
`apps-store/approvals/ui` companion, seeded with the `approvals:crud` + `quests:crud`
grants + a prebuilt UI bundle (see `seed_overrides`). It stays a route gate (unlike
the pure-companion webhooks/activity/calendar apps): the `/api/approvals/*` routes
remain gated on it; the unified inbox's reads (approvals + notifications + quest
check-offs + Shadow suggestions) reach Core/Shadow host-side (the monitors pattern).
```

## `SKILLS_PLUGIN_ID`

```text
The Skills app's plugin id — the `/api/skills/*` + `/api/skills/catalog/*`
SKILL.md discovery/authoring/catalog surface. Governance-shell leaf: pre-installed,
no `requires`. It is a **dependency target**: Learning declares `requires.apps =
[@ryu/skills]` because it writes synthesized skills. Gate-only (its
`SkillRegistry` is a `ServerState` field injected into every chat turn by
`route_chat_stream`), so it is NOT behind a cargo feature.
```

## `LEARNING_PLUGIN_ID`

```text
The Learning app's plugin id — the `/api/learn/*` + `/api/experience/list`
continual-learning loop. `requires` the `skills` app (it writes synthesized
skills), so the graph refuses to disable Skills out from under it. Pre-installed.
Gate-only (its `ExperienceStore` is a `ServerState` field written from the chat
feedback path + a `JobTarget::LearningCycle` scheduler job), so it is NOT behind
a cargo feature.

W7 frontend extraction: this manifest ALSO now carries the `learning-companion`
runnable — the desktop Learning page became the sandboxed `apps-store/learning/ui`
companion, seeded with the `learning:crud` grant + a prebuilt UI bundle (see
`seed_overrides`). It stays a route gate (unlike the pure-companion webhooks/
activity/calendar apps): the `/api/learn/*` + `/api/experience/*` routes remain
gated on it; the companion's reads reach them host-side (monitors pattern).
```

## `HEALING_PLUGIN_ID`

```text
The Self-Healing app's plugin id — the `/api/healing/*` diagnose→propose-fix
surface, now served OUT-OF-PROCESS by the `ryu-healing` sidecar (`public_mount`).
`requires` the `approvals` app (it delivers fixes into that inbox), so the graph
refuses to disable Approvals out from under it. Core names no healing behaviour:
the sidecar subscribes to the `core#run.failed` kernel event and applies its
verdicts through grant-gated kernel capabilities (`server::app_runs`).
```

## `MONITORS_PLUGIN_ID`

```text
The Monitors app's plugin id — the `/api/monitors/*` website-watch surface
(price/stock/keyword/content/uptime + alerts). Now served OUT-OF-PROCESS by the
`ryu-monitors` sidecar (`public_mount`, App-gated via the ext proxy). Pre-installed,
no `requires` (the scheduler is kernel infra). Core reaches it only through the
generic `jobs.*` / `data.*` fan-out contracts it provides (`scheduler::app_jobs`,
`server::data_admin`) and through the legacy job-target shim
(`scheduler::legacy_targets`, which maps persisted monitor jobs onto app jobs).
It calls back through the `mcp.callTool` / `notify.fanout` kernel capabilities,
which pin this id; the interleaved
`/api/activity/*`, `/api/events/*`, and `/api/notifications/*` streams are separate
kernel concerns and stay ungated.
```

## `HARDWARE_PLUGIN_ID`

```text
The Hardware app's plugin id — the PROTECTED `/api/hardware/devices*` device-
registry CRUD (list/patch/delete + per-device dashboard config). Governance-shell
leaf: pre-installed, no `requires`. Gate-only (the device store + `hardware_ws` are
`ServerState`-adjacent and the RHP link is coupled to voice/dashboards), so it is
NOT behind a cargo feature. The gate covers ONLY the protected device-management
routes; the PUBLIC device channel (`/api/hardware/{ws,display}`, which authenticates
a per-device Bearer in-handler) and the PROTECTED pairing routes
(`/api/hardware/pair*`, `/api/hardware/identity/reset`) stay ungated by the app bit
so physical ESP32 devices can connect and pair regardless of it. The app bit does
gate the agent-facing `device` MCP tools.
```

## `WORKFLOWS_PLUGIN_ID`

```text
The Workflows app's plugin id — the protected workflow surface: the DAG CRUD
(`/workflows/*`, no `/api` prefix) plus the template catalog
(`/api/workflows/catalog/*`). Governance-shell leaf: pre-installed, no `requires`.
Gate-only (its executor is a `ServerState` engine dispatched by the scheduler
`JobTarget::Workflow`, durable execution, healing, and approvals), so it is NOT
behind a cargo feature — the impl must always compile. The gate covers ONLY the
protected routes; the PUBLIC per-workflow webhook (`/api/workflows/:id/webhook`)
stays on the public router, ungated, so external systems can POST triggers
regardless of the app's enabled bit.
```

## `AGENTS_PLUGIN_ID`

```text
The Agents app's plugin id — the `/api/agents/*` catalog + CRUD + session-
management surface (list/create/edit/delete/catalog/install, ACP config/auth/
sessions, threads, usage, capabilities). Governance-shell leaf: pre-installed AND
**load-bearing** (see [`LOAD_BEARING_PLUGINS`]) — the composer fetches the agent
list on boot, so a disabled Agents app would break chat; a plain disable is
refused. Gate-only (the `AgentStore` is a `ServerState` field the chat path reads
in-process), so it is NOT behind a cargo feature. The gate covers ONLY these
catalog/CRUD HTTP routes; the ACP routing/execution substrate that actually
serves a chat turn (`agent_routing/`, `sidecar/adapters/acp.rs`, and the
`/api/chat/stream` path) is kernel and stays untouched — it never HTTP-loops back
through `/api/agents`.
```

## `VOICE_PLUGIN_ID`

```text
The Voice app's plugin id — the PROTECTED voice data path
(`/api/voice/transcribe`, `/api/voice/speak`, `/api/voice/tts-engines`,
`/api/voice/tts-models`, `/api/voice/tts-models/install`). Governance-shell leaf:
pre-installed, no `requires`. Gate-only (the `voice` module is called in-process by
the chat/island paths), so it is NOT behind a cargo feature. The gate covers ONLY
these protected routes; the PUBLIC realtime voice WS (`/api/voice/ws`) stays on the
public router, ungated (a browser WS upgrade authenticates in-handler), so live
voice mode connects regardless of the app's enabled bit.
```

## `MEDIA_PLUGIN_ID`

```text
The Media-Generation app's plugin id — the generative-media PRODUCERS
(`/api/images/generate`, `/api/video/generate`, `/api/video/jobs/:id`,
`/api/audio/generate`, `/api/audio/jobs/:id`, `/api/gifs/search`, `/api/assets/images/search`). Governance-shell leaf: pre-installed, no `requires`. Gate-only,
so it is NOT behind a cargo feature. The gate covers ONLY the producers; the shared
no-cloud blob store (`/api/media/:file` serve + `/api/media/upload`) stays UNGATED
kernel storage because it also serves TTS audio and legacy media URLs. New user
uploads (chat / editor / `ui.uploadFile`) go to `/api/uploads` → the Uploads
system space instead — also ungated, for the same reason.
```

## `MEMORY_PLUGIN_ID`

```text
The Memory app's plugin id — the `/api/memory` + `/api/memory/:id` long-term memory
CRUD surface (the Memory Library). Governance-shell leaf, no `requires`. Gate-only
(the `MemoryStore` is a `ServerState` field), so it is NOT behind a cargo feature.
The gate covers ONLY the HTTP CRUD surface; the in-process chat auto-recall path is
kernel and never HTTP-loops back through `/api/memory`.

Pre-installed for fresh installs. Existing explicit disabled records remain
respected by the lifecycle seeder, so this does not silently re-enable a
user's previous choice.
```

## `LAYERS_PLUGIN_ID`

```text
The Layers app's plugin id — a settings-only governance shell for the swappable
capability layers. It contributes no runnables and gates no route; it exists so the
`layer.<capability>.default.<arg>` preferences have a home that is not tied to any
one provider (hanging them off `exa` would lose them on a swap to `tavily`).
Pre-installed, because a settings surface the user cannot reach is not a setting.
```

## `WEBHOOKS_PLUGIN_ID`

```text
The Webhooks app's plugin id — the inbound webhook endpoint registry surfaced by
the sandboxed `apps-store/webhooks/ui` companion (W7 frontend extraction). Unlike
the other leaf shells this is NOT a route gate: `/api/webhooks` +
`/api/webhook-ingress/status` are read-only and stay ungated on the main router
(the desktop host calls them directly, monitors pattern). The manifest exists only
to seed the companion's UI bundle + `webhooks:crud` grant. Pre-installed so the
companion is present on every fresh install (the page it replaced was always-on).
```

## `ACTIVITY_PLUGIN_ID`

```text
The Activity app's plugin id — the unified chronological feed surfaced by the
sandboxed `apps-store/activity/ui` companion (W7 frontend extraction). Like
`webhooks` this is NOT a route gate: `/api/activity` (+ its `/stream`) is
read-only and stays ungated on the main router (the desktop host calls it
directly, monitors pattern). The manifest exists only to seed the companion's UI
bundle + `activity:read`/`activity:run` grants. Pre-installed so the companion is present on every
fresh install (the page it replaced was always-on).
```

## `CALENDAR_PLUGIN_ID`

```text
The Calendar app's plugin id — the scheduled-runs calendar (agent/workflow jobs
projected onto Month/Week/Day/Agenda) surfaced by the sandboxed
`apps-store/calendar/ui` companion (W7 frontend extraction). Like `webhooks`/
`activity` this is NOT a route gate: the underlying `/heartbeat/jobs` +
`/workflows` + `/api/agents` endpoints stay ungated on the main router (the
desktop host calls them directly, monitors pattern). The manifest exists only to
seed the companion's UI bundle + `calendar:crud` grant. Pre-installed so the
companion is present on every fresh install (the page it replaced was always-on).
```

## `HELP_CENTER_PLUGIN_ID`

```text
The Help Center app's plugin id — a desktop-first support workspace backed by
the app's dedicated Ryu Space. Its companion owns ticket/article projection and
human-reviewed AI assistance while Core/Spaces owns persistence and tenancy.
```

## `SITES_PLUGIN_ID`

```text
The Sites app's plugin id — the first-party public-edge workspace for
versioned Site projects, wildcard-managed URLs, domains, connectors, and
the Help Center widget integration surface.
```

## `FORMS_PLUGIN_ID`

```text
The first-party Ryu Forms builder and respondent app.
```

## `CHAT_BROADCAST_PLUGIN_ID`

```text
The Chat Broadcast app's desktop-only companion. It lists caller-visible
conversations and, after an explicit confirmation in its UI, posts a real
user turn to each selected chat through the trusted host bridge. No sidecar,
route gate, or background process is needed, so it is safe to pre-install.
```

## `TIMELINE_PLUGIN_ID`

```text
The Timeline app's plugin id — the CapCut-style activity replay scrubber
(Shadow's captured lanes + keyframe preview + Dayflow work journal) surfaced by
the sandboxed `apps-store/timeline/ui` companion (W7 frontend extraction). Like
`webhooks`/`activity`/`calendar` this is NOT a route gate: Shadow's device-local
`/timeline` + `/journal` + `/frame` endpoints live on the Shadow sidecar (:3030),
not the Core router, and the desktop host calls them directly (the monitors
pattern, but WITHOUT a node token — Shadow is machine-pinned). The manifest exists
only to seed the companion's UI bundle + `timeline:read` grant. Pre-installed so the
companion is present on every fresh install (the page it replaced was always-on).
```

## `SKILL_EDITOR_PLUGIN_ID`

```text
The Skill Editor app's plugin id — the SKILL.md authoring editor (front-matter
form fields + a markdown body + server-backed version history) surfaced by the
sandboxed `apps-store/skill-editor/ui` companion (W7 frontend extraction). Like
`webhooks`/`activity`/`timeline` this is NOT a route gate: Core's `/api/skills`
authoring endpoints stay ungated on the router and the desktop host calls them
directly (the monitors pattern), so this manifest exists only to seed the
companion's UI bundle + `skills:crud` grant. Pre-installed so the editor's
`/skills/new` + `/skills/:id/edit` routes resolve on every fresh install.
```

## `OUTPUT_STYLES_PLUGIN_ID`

```text
The built-in **personality profiles** (`docs/output-styles.md`): twelve prose files
an agent can assign to change how it talks.

Carries no runnable, sidecar, hook or grant — `contributes.output_styles` is inert
text Core parses and appends to the system prompt, and `contributes.store_tabs`
points the Store at Core's own `/api/output-styles`. The Store catalog is
browse-only because assignment belongs to an agent. It is a plugin rather than a
hardcoded table for the reason `Contributes::themes` gives: a contribution inherits
install/enable, versioning, signing, the Store detail page and reviews for free, and
it is what lets a third party ship a style at all. Pre-installed — see the entry in
[`CORE_PLUGINS`] for why that is forced by the enabled-filter rather than chosen.
```

## `UGC_PLUGIN_ID`

```text
The UGC app's plugin id — the `/api/ugc/*` creator-marketing campaign tracker
(campaigns, creator roster, post submissions + review, Composio-refreshed post
metrics, accrued/approved/paid payouts), served OUT-OF-PROCESS by the `ryu-ugc`
sidecar (`public_mount`, App-gated via the ext proxy). Core-tier so it is
installable and its managed sidecar may spawn, but **opt-in** — absent from
[`CORE_PREINSTALLED`] — because a pre-installed sidecar app spawns a binary a normal
install does not have. No `requires` edge. Its surface is a desktop dock panel
(`contributes.dock_panels`, `panel: "native"`), not a companion, so it ships no
`ui_code` and needs no `plugins::seed` row.
```

## `MISSION_CONTROL_PLUGIN_ID`

```text
The Mission Control app's plugin id — the `/api/mission-control/*` cross-chat
work dashboard (per-conversation digests, per-day activity, hot files, and the
to-dos left outstanding across threads), served OUT-OF-PROCESS by the
`ryu-mission-control` sidecar (`public_mount`, App-gated via the ext proxy).
Core-tier so it is installable and its managed sidecar may spawn, but **opt-in**
— absent from [`CORE_PREINSTALLED`] — because a pre-installed sidecar app spawns a
binary a normal install does not have. No `requires` edge.

Its desktop surface is an APP-SHELL PAGE (`contributes.sidebar_buttons` naming
`/mission-control`, resolved by `contributions/app-shell-routes.ts`), not a
companion, so it ships no `ui_code` and needs no `plugins::seed` row. The
related in-chat panel is NOT part of this app: it is a shell-owned dock kind
that derives from the live message stream and works whether or not this app is
installed.
```
