# Built-in plugin ids: what each constant is for (part 1 of 3)

These doc comments stood above the plugin id constants in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the constants
in `builtins.rs` and moved the comments here word for word (the `///` markers are
stripped, nothing else changed). Each block stands under the name of its constant, in
the order of the file.

When you add an id constant, write its doc here, under a heading with the constant's name.

## `BROWSER_PLUGIN_ID`

```text
The Browser app's plugin id — the workspace's real-Chromium sidecar that backs
the "Browser" workspace tab. A core built-in (see [`SYSTEM_PLUGINS`]) and so
non-uninstallable, and pre-installed (see its entry in [`CORE_PREINSTALLED`] for
the release-asset condition that membership depends on). While it is disabled
the desktop's Browser tab keeps its sandboxed iframe fallback.
```

## `WHATSAPP_PLUGIN_ID`

```text
Native workspace entry for the Gateway-owned WhatsApp Personal and WhatsApp
Business channel adapters. It has no sidecar or route of its own: the enabled
manifest contributes the desktop button, while the existing channel control
plane remains authoritative for credentials and delivery.
```

## `COMPOSIO_CONNECT_PLUGIN_ID`

```text
The first-party Composio Connect plugin id. It is a hosted remote MCP bridge,
separate from the direct `composio.<action>` API-key integration.
```

## `SPACES_PLUGIN_ID`

```text
The Spaces app's plugin id — the document store + RAG index other apps write
into. It is a **dependency target**: an app that owns Space documents declares
`requires.apps = [{ id: SPACES_PLUGIN_ID }]` so the graph refuses to disable
Spaces out from under it.
```

## `MEETINGS_PLUGIN_ID`

```text
The Meetings app's plugin id — record → transcript → AI notes, auto-saved into
the "Meetings" Space.

The FIRST first-party plugin to declare a real `requires` edge (→ Spaces). The
coupling is not decorative: its sidecar files notes through the
`spaces.fileNotes` kernel capability (`server::app_file_notes`), which calls
`state.spaces.{ensure_system_space, ingest_document}` and pins this id, because
`spaces:docs` alone does not cover writing into that system Space.
```

## `SOCIAL_PLUGIN_ID`

```text
The Outpost app's plugin id — social scheduling + publishing over the `ryu-social`
sidecar (`apps-store/social/`).

A governance-shell leaf with a companion: no `requires` edge (it owns its own
sidecar and its own SQLite database), Core-tier so its sidecar spawns on the
auto-run path, and therefore deliberately NOT declaring `sidecar:process` — the
Gateway denies that grant at enable. Core links zero social code; everything it
serves arrives through the generic ext-proxy `public_mount`.
```

## `TOKEN_TABLE_PLUGIN_ID`

```text
The Token Table app's plugin id — a cosmetic six-max Hold'em Companion over
the standalone `ryu-token-table` sidecar and generic app/realtime bridges.
```

## `SUBTITLES_PLUGIN_ID`

```text
The Subtitles app's plugin id — local transcription + translation of a video into
a timed `.srt`/`.vtt`, over the `ryu-subtitles` sidecar (`apps-store/subtitles/`).

Same posture as [`SOCIAL_PLUGIN_ID`] directly above: a governance-shell leaf with a
companion, no `requires` edge (it owns its sidecar and its own SQLite database),
Core-tier via the [`CORE_PLUGINS`] row below so its sidecar spawns on the auto-run
path, and therefore deliberately NOT declaring `sidecar:process` — the Gateway
denies that grant at enable. Core links zero subtitle code; everything it serves
arrives through the generic ext-proxy `public_mount`.
```

## `RLM_PLUGIN_ID`

```text
The Deep Read app's plugin id — Recursive Language Models over the `ryu-rlm`
sidecar (`apps-store/rlm/`).

Same posture as [`SOCIAL_PLUGIN_ID`] above: a governance-shell leaf with a
companion, no `requires` edge (it owns its sidecar and its own on-disk context
store), Core-tier via the [`CORE_PLUGINS`] row below so its sidecar spawns on the
auto-run path AND its `mcp_servers` block registers, and therefore deliberately
NOT declaring `sidecar:process` — the Gateway denies that grant at enable. Core
links zero RLM code; everything it serves arrives through the generic ext-proxy
`public_mount`, and the one callback the sidecar makes is the generic
`/api/host/model/complete` gated on `hook:side-model`.
```

## `TUITION_PLUGIN_ID`

```text
The Tuition app's plugin id — a single-learner tutor over the `ryu-tuition` sidecar
(`apps-store/tuition/`).

A governance-shell leaf with a companion: no `requires` edge (it owns its sidecar
and its own SQLite database), Core-tier so that sidecar spawns on the auto-run path
and its `mcp_servers` entry registers, and therefore deliberately NOT declaring
`sidecar:process` — the Gateway denies that grant at enable. Core links zero
tuition code; everything it serves arrives through the generic ext-proxy.
```

## `NEWS_PLUGIN_ID`

```text
The Wire app's plugin id — a personal newsroom over the `ryu-news` sidecar
(`apps-store/news/`). Same posture as [`TUITION_PLUGIN_ID`].
```

## `SIMULATOR_PLUGIN_ID`

```text
The Simulators app's plugin id — iOS `simctl` + Android `adb` control over the
`ryu-simulator` sidecar (`apps-store/simulator/`).

Same posture as [`CRM_PLUGIN_ID`] below: a governance-shell leaf with NO companion
bundle (`companion: null` — its desktop surface is a native dock panel over the
generic ext-proxy), so it needs no companion-bundle seed row. Core-tier via the
[`CORE_PLUGINS`] row below so its
sidecar spawns on the auto-run path, and therefore deliberately NOT declaring
`sidecar:process` — the Gateway denies that grant at enable.
```

## `CRM_PLUGIN_ID`

```text
Harbor's plugin id — an object-first CRM over the `ryu-crm` sidecar
(`apps-store/crm/`). Core-tier for the same reason as Outpost (its sidecar must
spawn on the auto-run path, and a Community-tier sidecar would need the
`sidecar:process` grant the Gateway denies at enable), and Core links zero CRM
code. Its desktop surface is a native dock panel over the generic ext-proxy, so
unlike Outpost it ships no UI bundle and needs NO `plugins::seed` row.
```

## `EXPENSES_PLUGIN_ID`

```text
Expenses is a local-first ledger over the `ryu-expenses` sidecar
(`apps-store/expenses/`). Core-tier lets its managed sidecar and manifest-owned
MCP server run through the generic lifecycle; it remains opt-in because the
app owns a process and is not part of the fresh-install preinstalled set.
```

## `OUTREACH_PLUGIN_ID`

```text
Outreach is the small-batch campaign layer between Harbor CRM and Agent
Inboxes. It is Core-tier because its compiled companion uses the reviewed
model, storage, Mail, catalog, shell-theme, and toast host primitives; it
remains opt-in so no outbound surface appears on a fresh node.
```

## `AUTOPILOT_PLUGIN_ID`

```text
Autopilot is the company-level orchestration layer over Ryu's existing agent
and app surfaces. It stays opt-in because running a tool-using company cycle
spends model budget and can propose changes across enabled apps.
```

## `PROJECTS_PLUGIN_ID`

```text
Projects is the top of the Projects › Bots/Groups › Sessions hierarchy: each
project owns a coordinator main thread, its member bots and Groups (each with
a main thread of its own), shared context and model defaults. Core-tier and
pre-installed (see [`CORE_PREINSTALLED`]).
```

## `INVOICES_PLUGIN_ID`

```text
Invoices is a local accounts-receivable register. It tracks status and due
dates but deliberately does not replace payment processing or accounting.
```

## `PEOPLE_PLUGIN_ID`

```text
People is a private local team directory for roles, onboarding, and leave
status. Payroll and HRIS integrations remain outside the app.
```

## `BACKSTAGE_PLUGIN_ID`

```text
Backstage is an external-repository Companion app. Its editor remains owned by
`amajorai/backstage`; Ryu owns the generic host lifecycle, storage, and AI
bridges. Its UI carriage is supplied by the external Marketplace/standalone
package rather than compiled into Core.
```

## `BLUEPRINT_PLUGIN_ID`

```text
The Blueprint app's plugin id — visual plan review over the `ryu-blueprint`
sidecar (`apps-store/blueprint/`). Shared by the [`CORE_PLUGINS`] row below and
the `plugins::seed` companion-bundle table.

It is opt-in and install-on-demand like the other non-default companions. The
compiled UI bundle is attached by the explicit lifecycle install path, so no
disabled record is needed merely to store it.

Declared HERE rather than in `plugin_manifest` (where `REASONING_PLUGIN_ID` and
the older companion ids ended up) because the only thing this id decides is
plugin *policy* — tier membership and pre-installed behavior — and those tables
tables live in `plugins::`. `plugin_manifest` owns the compiled-in bytes
(`BLUEPRINT_UI_HTML`), which is a different question. Same shape as
[`SOCIAL_PLUGIN_ID`] directly above.
```

## `RESEARCH_PLUGIN_ID`

```text
The Research app's plugin id — the `/api/research/*` proxy over the autoresearch
sidecar. A governance-shell leaf: pre-installed, no `requires` (it owns its own
sidecar), compile-out-able behind the `research` cargo feature.
```

## `MARKITDOWN_PLUGIN_ID`

```text
The MarkItDown app's plugin id — the **shipped default** provider of the
`document.parse` capability (`apps-store/markitdown/`, a Python sidecar wrapping
Microsoft's MIT-licensed MarkItDown). The only one of the five parsing backends in
[`CORE_PREINSTALLED`], and the only one whose `provides` block carries
`"default": true` — see the block comment on its entry there for why both halves
are load-bearing and why the other four stay opt-in.
```

## `ANYDOC_PLUGIN_ID`

```text
The AnyDoc app's plugin id — a `document.parse` provider
(`apps-store/anydoc/`) backed by Firecrawl's MIT-licensed Rust converter.
It is Core-tier and opt-in: the binary is lightweight, but it is a separate
service and should not silently replace the shipped MarkItDown default.
```

## `UNSTRUCTURED_PLUGIN_ID`

```text
The Unstructured app's plugin id — a `document.parse` provider
(`apps-store/unstructured/`, a Python sidecar wrapping the Apache-2.0 Unstructured
library). Core-tier and governed, but **not pre-installed**: it is absent from
[`CORE_PREINSTALLED`] because `unstructured[all-docs]` is a 1-2 GB pip install whose
native helpers (poppler/tesseract/libreoffice/pandoc) are not pip-installable, so
it is opt-in from the Store — the same shape as `finetune`.
```

## `DOCLING_PLUGIN_ID`

```text
The Docling app's plugin id — a `document.parse` provider (`apps-store/docling/`,
a Python sidecar wrapping IBM's MIT-licensed Docling). Core-tier and governed but
**not pre-installed** (absent from [`CORE_PREINSTALLED`]): it pulls a Torch stack and
downloads layout/OCR models on first parse.

It is also the id the `document.parse` binding falls back to if `markitdown` ever
loses its `"default": true` — `@ryu/anydoc` sorts lexicographically lowest of
the five, and the tiebreak is alphabetical. That fallback would be an accident,
never an intent.
```

## `MINERU_PLUGIN_ID`

```text
The MinerU app's plugin id — a `document.parse` provider (`apps-store/mineru/`, a
Python sidecar driving the AGPL-licensed MinerU CLI, PDF-focused). Core-tier and
governed but **not pre-installed** (absent from [`CORE_PREINSTALLED`]): heaviest of the
five (model downloads, GPU-oriented backends), so it is opt-in from the Store.
```

## `DASHBOARDS_PLUGIN_ID`

```text
The Dashboards app's plugin id — the `/api/dashboards/*` live widget-grid
surface. Governance-shell leaf: pre-installed, no `requires` (soft HTTP loopback to
monitors/etc). Gate-only (deep in-crate coupling to hardware displays +
`dashboard_builder`), so it is NOT behind a cargo feature.
```

## `TEAMS_PLUGIN_ID`

```text
The Teams app's plugin id — the `/api/teams/*` CRUD surface over agent teams.
Governance-shell leaf: pre-installed, no `requires` (stores agent-id strings only).
Gate-only (the store also backs `@team` chat routing + `agent_builder`), so it
is NOT behind a cargo feature.
```

## `CLIPS_PLUGIN_ID`

```text
The Clips app's plugin id — the `/api/clips/*` Core→Shadow capture proxy. It
`requires` the `shadow` app (its recordings live in Shadow), so the graph
refuses to disable Shadow out from under an enabled Clips. Core-tier and
installable on demand; its optional Companion bundle is carried by the app seed
table, while the capture surface remains compile-out-able behind the `clips` feature.
```

## `RECIPES_PLUGIN_ID`

```text
The Recipes app's plugin id — the `/api/recipes/*` record→replay surface over
Ghost's RecipeStore. It `requires` the `ghost` app, so the graph refuses to
disable Ghost out from under an enabled Recipes. NOT pre-installed and therefore
install-on-demand: the
whole surface is out-of-process in the `ryu-recipes` sidecar, so Core links no
recipes code and there is no `recipes` cargo feature.
```

## `MAIL_PLUGIN_ID`

```text
The Mail (Agent Inboxes) app's plugin id. Unlike the gate-only apps above, Mail is
a **fully manifest-driven** app: its `ryu-mail` sidecar (a local sibling binary) is
spawned by the generic loader and its `/api/mail/*` surface is proxied via the
`public_mount` mechanism — there is no hand-coded Rust proxy. Pre-installed so the
externally-committed inbound-webhook URL resolves out of the box.
```

## `WARMUP_PLUGIN_ID`

```text
The Warmup app — an opt-in companion that schedules a keep-alive ping to each
subscription agent so its rolling usage window is already open. Named here
because [`crate::plugins::seed`] needs the id for its `ui_code` seed row.
```

## `RAG_PLUGIN_ID`

```text
The RAG capability app's plugin id — the default in-process embeddings+retrieval
provider. Declares `provides:[rag]` + `requires:[engines]`, so the capability
binding/graph resolves rag→engines for real (Track B). Pre-installed; a GraphRAG or
third-party provider app can bind the `rag` capability to swap the implementation.
```

## `ENGINES_PLUGIN_ID`

```text
The local inference-engine capability required by the built-in RAG provider.
It is Core-owned and compiled into the runtime because there is no marketplace
package to materialize before the first Spaces request.
```

## `REACTIONS_PLUGIN_ID`

```text
The Message Reactions plugin id. Core supplies the persistence handlers and
the desktop supplies the native picker; this id governs both through the
generic AppGate and the message-action contribution.
```

## `SIDE_CHATS_PLUGIN_ID`

```text
The Side Chats plugin id. The `/btw` model bridge remains in Core, while this
plugin owns the slash command, chat feature declaration, and persisted aside
route lifecycle.
```

## `GHOST_CHATS_PLUGIN_ID`

```text
The Temporary Chats plugin id. It governs the desktop-only `ghostMode` chat
behavior; unlike `@ryu/ghost`, it is not the computer-control provider.
```

## `EXPANDED_COMPOSER_PLUGIN_ID`

```text
The Expanded Composer plugin id. The desktop host owns the shared dialog
surface; this id gates the feature contribution and its toolbar affordance.
```

## `STATS_PLUGIN_ID`

```text
The Session Stats plugin id. Core only carries the declarative contribution;
the desktop host owns the safe transcript renderer and provider normalization.
```

## `QUESTS_PLUGIN_ID`

```text
The Quests app's plugin id — the `/api/quests/*` auto-detecting todo board.
Governance-shell leaf: pre-installed, no `requires` (the scheduler is kernel infra).
The engine + store + HTTP surface are physically extracted to `crates/ryu-quests`
and mounted behind this gate; the whole capability is behind the `quests` cargo
feature (in `default`), so a lean build drops it. This id stays in Core as the
AppGate identity (a manifest/registry constant, not quest business logic).
```
