# Core tier plugins: why each row is there (part 2 of 3)

These comments stood above and between the rows of `CORE_PLUGINS` in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the rows in
`builtins.rs` and moved the comments here word for word (the comment markers are
stripped, nothing else changed). The first block is the doc comment of the list. Each
other block stands under the row it stood above, in the order of the list.

When you add a row, write its reason here, under a heading with the row's text.

## `@ryu/dynamic-workflows`

```text
Bounded dynamic workflow fan-out through the generic Core host bridge.
Opt-in: each run can spend model budget and may launch write-capable
delegates when the caller explicitly selects the code_write preset.
```

## `@ryu/agents-md-tail`

```text
Experimental per-turn AGENTS.md tail. Opt-in because it changes every
outbound context and can materially increase prompt size.
```

## `@ryu/rules`

```text
Cross-provider project and per-agent rules. The manifest owns the Agent
Edit panel and context hook; Core only supplies the generic discovery data.
```

## `@ryu/auto-expand`

```text
Pre-turn prompt-improver: rewrites the outgoing message via a configurable
model before it is sent. Reverse-DNS id (matches its manifest + composer flag).
```

## `@ryu/whiteboard`

```text
The Whiteboard app — a full-page Companion (`ui_format:"html"`) that owns its
Space documents via `spaces:docs`. NOT pre-installed: opt-in companions are absent
from a fresh store, and `lifecycle::install_app` attaches the compiled-in
`ui_code` HTML blob when the user installs one from the Store. `enable_app`
then gets its grants approved through the Gateway like any other app.
```

## `@ryu/drawesome`

```text
Drawesome is a lightweight, storage-backed creative Companion. It is Core-tier
so its reviewed storage grant can be enabled as a first-party app, but it stays
opt-in and does not seed a lifecycle record on a fresh install.
```

## `@ryu/convert`

```text
Convert is a browser-local file conversion Companion. Core-tier makes its
reviewed storage/toast grants and compiled bundle installable, while the
app stays opt-in so a fresh install does not create an unused lifecycle row.
```

## `@ryu/canvas`

```text
The Canvas app — a full-page Companion (`ui_format:"html"`) that owns its Space
documents via `spaces:docs` and drives generation nodes through the window.ryu
media/agent bridge. Same posture as Whiteboard above: opt-in and absent from a
fresh store until explicit install.
```

## `@ryu/finetune`

```text
The Fine-tuning app — a full-page Companion (`ui_format:"html"`) that drives
its own `ryu-finetune` sidecar via the ext-proxy and owns its Unsloth Python
training sidecar (spawned on the Core-tier auto-run path, so it declares no
`sidecar:process` grant — the Gateway denies that grant at enable). Opt-in;
explicit install carries its approved grants + `ui_code` HTML blob. Replaces
the built-in fine-tuning page.
```

## `ANYDOC_PLUGIN_ID`

```text
The five document-parsing apps — the providers of the `document.parse`
capability. Four are Python sidecars and AnyDoc is a Rust sidecar it owns
(all spawned on the Core-tier auto-run path, so like `finetune` each declares
NO `sidecar:process` grant — the Gateway denies that grant at enable and the
enable fails). All five are here so they are governed and enable-able from the
Store; only `markitdown` is ALSO in CORE_PREINSTALLED (see the block there).
The other four are opt-in: `unstructured[all-docs]` is a 1-2 GB pip install
plus native helpers, `docling`/`mineru` pull model stacks, and AnyDoc is an
additional standalone extraction service. Enabling a second one is what makes
the capability actually swappable — the read model derives providers from the
ENABLED set.
```

## `SPACES_PLUGIN_ID`

```text
Spaces + Meetings — the first REAL plugin→plugin dependency edge. Both are
governance shells: the implementation stays in-crate and the record gates it
(Meetings' `/api/meetings/*` routes are refused when the app is disabled —
see `server::require_app_enabled`). Both pre-installed, so today's behaviour is
unchanged on a fresh install; the dependency only bites when a user disables
Spaces while Meetings is still on, which the graph now refuses.
```

## `RESEARCH_PLUGIN_ID`

```text
Five leaf-feature apps (research/dashboards/teams/clips/recipes). Core-tier —
installable and enable-able from the Store — but NO LONGER pre-installed, and
absent from a fresh store until explicit install. See the
block where they were removed from `CORE_PREINSTALLED` for why; the short
version is that each now owns an out-of-process sidecar binary that a normal
install does not have, so seeding them enabled shipped five apps nobody asked
for AND made four of them fail on first use. `clips`→`shadow` and
`recipes`→`ghost` are real `requires` edges; both deps are still pre-installed,
so enabling either from the Store finds its dependency already satisfied.
```

## `SOCIAL_PLUGIN_ID`

```text
Outpost — the same posture as those five, for the same reason: Core-tier and
installable, but not pre-installed, because its `ryu-social` sidecar binary is not on a
normal install and an app that publishes publicly under the user's accounts is
the last thing that should arrive switched on. No `requires` edge — it owns its
sidecar and its own database.
```

## `TOKEN_TABLE_PLUGIN_ID`

```text
Token Table — opt-in like Outpost: Core-tier is what allows its managed
sidecar to spawn, while the absence from CORE_PREINSTALLED keeps a normal
install from starting an unrequested game service.
```

## `@ryu/rooms`

```text
Rooms — opt-in like Token Table: the Core-tier classification lets the
active-node room sidecar spawn without the Gateway-denied sidecar:process
grant, while the absence from CORE_PREINSTALLED keeps invited-device
hosting an explicit user action.
```

## `SUBTITLES_PLUGIN_ID`

```text
Subtitles — same posture as Outpost: Core-tier and installable, not pre-installed,
because the
`ryu-subtitles` binary is not on a normal install. Core-tier is what actually
spawns that sidecar; a Community-tier app with a manifest sidecar installs,
enables, and then silently never spawns, because `may_run_sidecar` would want
the `sidecar:process` grant the Gateway denies at enable. No `requires` edge —
it owns its sidecar and its own SQLite database.
```

## `RLM_PLUGIN_ID`

```text
Deep Read — same posture as Subtitles, and membership here is load-bearing for
TWO reasons rather than one: Core-tier is what spawns the `ryu-rlm` sidecar, and
it is also what lets the manifest's `mcp_servers` block register, which is the
whole agent-facing surface of this app. A Community-tier app with both would
install, enable, and then silently offer neither. Not pre-installed — the binary is
install, and an app that reads files from the user's home directory should not
arrive switched on. No `requires` edge; it owns its sidecar and its context store.
```

## `CRM_PLUGIN_ID`

```text
Harbor — same posture again: Core-tier and installable, not pre-installed, because
the `ryu-crm` binary is not on a normal install. No
`requires` edge; it owns its sidecar and its own SQLite database. Absent from
```

## `EXPENSES_PLUGIN_ID`

```text
Expenses — same opt-in sidecar posture as Harbor, but with a companion bundle
carried by the explicit install path and an MCP server for the ledger agent.
```

## `@ryu/family`

```text
Family — the shared family hub over the `ryu-family` sidecar
(`apps-store/family/`): the Expenses posture, an opt-in sidecar app with a
companion bundle and an MCP server for its planner agent. Core-tier so the
managed sidecar and manifest-owned MCP server run through the generic
lifecycle; not pre-installed. A literal id, not a Core constant:
`app_boundary_guard` freezes per-app id constants.
```

## `@ryu/places`

```text
Places — the shared family map over the `ryu-places` sidecar
(`apps-store/places/`): same opt-in sidecar + MCP posture as Expenses. No
`requires` edge; it owns its sidecar and its own SQLite database. Its
Companion is carried by the Marketplace/standalone package, so it needs no
`plugins::seed` row. A literal id, not a Core constant: `app_boundary_guard`
freezes per-app id constants.
```

## `@ryu/decks`

```text
Decks — USB control decks over the `ryu-decks` sidecar (`apps-store/decks/`).
Core-tier because only a Core-tier app's managed sidecar spawns; not
pre-installed, because it opens USB devices and its binary is not on a normal
install. A literal id: `app_boundary_guard` freezes per-app id constants.
```

## `BACKSTAGE_PLUGIN_ID`

```text
Backstage — an external-repository Companion whose editor is carried by its
Marketplace/standalone package and whose provider calls use generic Ryu
model/media/storage bridges. Opt-in; it is not opened on a fresh node.
```

## `QUESTS_PLUGIN_ID`

```text
Wave-2 leaf-feature governance shells (quests/approvals/skills/learning/
healing). All Core-tier; `skills` and `learning` are ALSO pre-installed (see
CORE_PREINSTALLED), quests/approvals/healing ship opt-in. `learning`→`skills` and
`healing`→`approvals` are real `requires` edges; `learning`'s dep is pre-installed,
so the fail-closed seeder never skips it.
```

## `MONITORS_PLUGIN_ID`

```text
Wave-3 leaf-feature governance shells (monitors/hardware). Core-tier AND
pre-installed: their `/api/<feature>/*` routes were always-on before the gate, so
a pre-installed seed keeps them reachable on every existing install. Neither
declares `requires` (the scheduler + device store are kernel infra).
```

## `WORKFLOWS_PLUGIN_ID`

```text
The wave-4 two, pre-installed so their always-on routes stay reachable after
gating (see CORE_PLUGINS). Neither has a `requires` edge; `agents` is also
load-bearing (it can only be disabled with an explicit force override).
```

## `VOICE_PLUGIN_ID`

```text
W0 honest-gating baseline: three data-path governance shells whose
`/api/{voice,images+video+gifs,memory}/*` routes were mounted RAW before this
wave. Core-tier AND pre-installed so the gate is transparent on every existing
install (the routes were always-on before). Neither declares `requires`; the
`voice`/`media`/`memory` modules stay in-crate (gate-only, no cargo feature).
```

## `WEBHOOKS_PLUGIN_ID`

```text
W7 frontend extraction: the webhooks page became a sandboxed companion app.
Not a route gate (the `/api/webhooks*` reads stay ungated) — Core-tier + pre-installed
so the companion is present on every fresh install. No `requires` edge.
```

## `ACTIVITY_PLUGIN_ID`

```text
W7 frontend extraction: the activity feed page became a sandboxed companion app.
Not a route gate (the `/api/activity` read stays ungated). Core-tier but
**not pre-installed** — see the `NOTE (not pre-installed apps)` block below, which is the
binding statement; this comment used to claim pre-installed and was simply wrong
(the id is absent from [`CORE_PREINSTALLED`]). No `requires` edge.
```

## `CALENDAR_PLUGIN_ID`

```text
W7 frontend extraction: the calendar page became a sandboxed companion app.
Not a route gate (the `/heartbeat/jobs` + `/workflows` + `/api/agents` reads stay
ungated) — Core-tier + pre-installed so the companion is present on every fresh
install. No `requires` edge.
```

## `HELP_CENTER_PLUGIN_ID`

```text
Help Center is a Space-backed desktop companion. Core-tier keeps its
first-party manifest trusted, and the pre-installed seed makes the support
workspace available on a fresh install.
```

## `SITES_PLUGIN_ID`

```text
Sites is the first-party public-edge companion. It is pre-installed as a
control surface, while managed routing and quotas remain enforced at the
control-plane/edge seam.
```

## `FORMS_PLUGIN_ID`

```text
Forms is a first-party form builder and response inbox. Its app-owned HTTP
routes use the generic ext-proxy and its manifest permissions.
```

## `@ryu/bot-flows`

```text
Bot Flows is a first-party bot builder whose satellite sidecar also serves
the public chat pages and embed script, so it must be Core tier for that
sidecar to spawn. Its routes use the generic ext-proxy.
```

## `CHAT_BROADCAST_PLUGIN_ID`

```text
Chat Broadcast — a desktop-only Companion whose host bridge lists visible
conversations and posts a confirmed message into selected chats. It has no
sidecar or public route, so the Core-tier manifest can be pre-installed.
```

## `TIMELINE_PLUGIN_ID`

```text
W7 frontend extraction: the timeline page became a sandboxed companion app.
Not a route gate (Shadow's device-local `/timeline` + `/journal` + `/frame` live
on the Shadow sidecar :3030, not the Core router). Core-tier but **not pre-installed**
— see the `NOTE (not pre-installed apps)` block below; this comment used to claim
pre-installed and was wrong (absent from [`CORE_PREINSTALLED`]). No `requires` edge.
```

## `SKILL_EDITOR_PLUGIN_ID`

```text
W7 frontend extraction: the SKILL.md editor became a sandboxed companion app.
Not a route gate (`/api/skills` authoring endpoints stay ungated). Core-tier but
**not pre-installed** — see the `NOTE (not pre-installed apps)` block below. This comment used
to claim pre-installed *because* `/skills/new` + `/skills/:id/edit` had to resolve on
a fresh install; they do not, and the claim was never true (absent from
[`CORE_PREINSTALLED`]). The clients no longer depend on it either: the Skills catalog
hides its New/Edit affordances unless an enabled app answers the editor path, so
authoring is opt-in from the Store rather than a dead button. No `requires` edge.
```

## `OUTPUT_STYLES_PLUGIN_ID`

```text
The twelve built-in personality profiles (`docs/output-styles.md`). Core-tier AND
pre-installed, which for this one is a *reachability* decision rather than a
product-taste one: `contributes.output_styles` is served enabled-filtered, so a
disabled record means the agent editor offers no reusable profiles and the Store
tab is hidden (the desktop renders a contributed tab only when its app is installed
AND enabled). Not pre-installed would have shipped a feature with no discovery path
to turn itself on.

Affordable because the plugin is inert: no runnables, no sidecar, no hooks, no
grants — twelve prose files nothing evaluates. Enabling it changes what is
*listable*, never what runs, because agents default to their own voice (§8) and
no built-in sets `force-for-plugin`. This is the same argument `exa` makes one
block down (seed a provider so the capability is non-empty), minus the caveat
that once demoted `@ryu/browser` — there is no binary to fail to spawn.
```

## `UGC_PLUGIN_ID`

```text
The UGC campaign tracker. Core-tier is a REQUIREMENT here, not a promotion —
the same argument `pxpipe` and the four document-parsing apps make above: it
declares a managed sidecar, and `may_run_sidecar` permits one at Community tier
only against the Gateway-approved `sidecar:process` grant, which the Gateway
DENIES at enable. A Community-tier `@ryu/ugc` would install and then never spawn
`ryu-ugc`. Deliberately NOT in `CORE_PREINSTALLED`, for exactly the reason the five
leaf apps (research/dashboards/teams/clips/recipes) were demoted: it owns an
out-of-process sidecar binary a normal install does not have, so seeding it
enabled would ship an app nobody asked for AND fail on first use. No `requires`
edge — nothing in Core reads its state, and its desktop dock panel talks to the
sidecar through the ext-proxy `public_mount`.
```
