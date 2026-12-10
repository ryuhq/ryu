# Built-in manifests: why each row is there (part 3 of 4)

These comments stood between the rows of the test only list `BUILTIN_MANIFESTS` in
`apps/core/src/plugin_manifest/mod.rs`. The list with its comments was larger than the
20,000 bytes that `tools/check-file-limits.mjs` allows per file, so the file split of
26 Nov 2026 left the rows in `mod.rs` and moved the comments here word for word (the
`//` markers are stripped, nothing else changed). Each block stands under the manifest
path of the row it stood above, in the order of the list.

When you add a row to the list, write its reason here, under a heading with the row's
manifest path. Use the last part, or the part that holds the neighbouring rows.

## `apps-store/research/manifest.json`

```text
Five clean LEAF features turned into out-of-process sidecar Apps (2026-07-18).
Each serves its own `/api/<feature>/*` surface OUT-OF-PROCESS via a `public_mount`
sidecar bin + the generic ext-proxy loader; no in-process routes remain. The
plugin record governs install/enable/disable (toggle via the plugin lifecycle).
All five are pre-installed (see `plugins::builtins`) so the surface is reachable on a
fresh install — the routes were always-on before, so only a pre-installed seed keeps
them reachable (identical to the Meetings/Spaces edge).

`research`/`dashboards`/`teams` declare NO `requires`. `clips` requires the
`shadow` capture app (it is a Core→Shadow proxy) and `recipes` requires the
`ghost` automation app (Ghost owns the RecipeStore) — both real, satisfiable
edges (shadow/ghost are pre-installed), so the graph refuses to disable the
dependency out from under them.
```

## `apps-store/quests/manifest.json`

```text
Wave-2: five more leaf features turned into Apps (toggle via the plugin lifecycle).
Of these `quests` + `healing` now serve `/api/<feature>/*` OUT-OF-PROCESS via a
`public_mount` sidecar + the generic ext-proxy loader; `approvals`/`skills`/`learning`
remain IN-PROCESS governance shells that gate their own route surface via
`require_app_enabled` (`learning` is the Outcome-B in-process exception). All
pre-installed so the surface is reachable on a fresh install (the routes were always-on
before).

`quests`/`approvals`/`skills` declare NO `requires`. `learning` requires the
`skills` app (it writes synthesized skills) and `healing` requires the
`approvals` app (it delivers proposed fixes into that inbox) — both real,
satisfiable edges (skills/approvals are pre-installed), so the graph refuses to
disable the dependency out from under them.

These manifests are registered UNCONDITIONALLY (no cfg). Only `healing`'s HTTP
surface compiles out behind the `healing` cargo feature; its manifest + id must
always be present so the pre-installed seed never references a missing manifest —
exactly like `research`/clips/recipes (feature-gated module, always-on fixture).
```

## `apps-store/monitors/manifest.json`

```text
Wave-3: two more leaf features turned into Apps (toggle via the plugin lifecycle).
`monitors` now serves `/api/monitors/*` OUT-OF-PROCESS via a `public_mount` sidecar
+ the generic ext-proxy loader; `hardware` stays IN-PROCESS and gates its route
surface via `require_app_enabled`. Both pre-installed so the surface is reachable on a
fresh install (the routes were always-on before).

Both declare NO `requires`. `monitors` owns ONLY its `/api/monitors/*` surface
(the interleaved `/api/activity/*`, `/api/events/*`, and
`/api/notifications/*` streams are separate concerns and stay Core-side, ungated).
`hardware` gates ONLY the PROTECTED `/api/hardware/devices*` device-registry
CRUD; the PUBLIC device channel (`/api/hardware/{ws,pair,display}`) stays ungated
because physical ESP32 devices connect there and gating it would break pairing.
```

## `apps-store/workflows/manifest.json`

```text
Wave-4: two more leaf features turned into governance-shell Apps (toggle via
the plugin lifecycle + route gate; impl stays in-crate). Both pre-installed so the
gate is transparent on a fresh install (the routes were always-on before).

Both declare NO `requires`. `workflows` gates ONLY the PROTECTED workflow
surface (`/workflows/*` DAG CRUD + `/api/workflows/catalog/*` templates); the
PUBLIC per-workflow webhook (`/api/workflows/:id/webhook`) stays on the public
router, ungated, so external systems can POST triggers regardless of the app's
enabled bit. Neither is behind a cargo feature — the workflow executor is used
by the scheduler/durable/healing/approvals and must always compile.

`agents` gates ONLY the `/api/agents/*` catalog/CRUD surface and is additionally
LOAD-BEARING (see `plugins::builtins::LOAD_BEARING_PLUGINS`): the composer fetches
the agent list on boot, so a disabled Agents app would break chat. The ACP
routing/execution substrate that serves a chat turn is kernel and stays untouched.
```

## `apps-store/voice/manifest.json`

```text
W0 honest-gating baseline: three data-path governance shells whose
`/api/{voice,images+video+gifs,memory}/*` routes were mounted RAW before this
wave. Each gates its own protected route surface via `require_app_enabled`; the
impl stays in-crate (no cargo feature). All three pre-installed (see
`plugins::builtins`) so the gate is transparent on a fresh install.

`voice` gates ONLY the protected voice data path; the PUBLIC realtime voice WS
(`/api/voice/ws`) stays on the public router (browser WS, auth-in-handler).
`media` gates ONLY the generative producers; the shared no-cloud blob store
(`/api/media/:file` + `/api/media/upload`) stays ungated kernel storage (it also
serves TTS audio + chat uploads). `memory` gates ONLY the HTTP CRUD surface; the
in-process chat auto-recall path is kernel. None declares `requires`.
```

## `apps-store/webhooks/manifest.json`

```text
W7 frontend extraction: the webhooks page moved to a sandboxed companion app
(`apps-store/webhooks/ui`). Pre-installed, no `requires` — its `/api/webhooks` +
`/api/webhook-ingress/status` reads stay ungated on the main router (the host
calls them directly, monitors pattern), so this manifest exists only to seed
the companion's UI bundle + `webhooks:crud` grant, not to gate a route surface.
```

## `apps-store/activity/manifest.json`

```text
W7 frontend extraction: the activity-feed page moved to a sandboxed companion
app (`apps-store/activity/ui`). Pre-installed, no `requires` — its read-only
`/api/activity` stays ungated on the main router (the host calls it directly,
monitors pattern), so this manifest exists only to seed the companion's UI
bundle + `activity:read` grant, not to gate a route surface.
```

## `apps-store/help-center/manifest.json`

```text
Help Center is a first-party Space-backed desktop companion. Its manifest is
compiled into the catalog so the pre-installed seed can resolve its identity.
```

## `apps-store/sites/manifest.json`

```text
Sites is the first-party public-edge workspace. Its companion owns the
project/deployment/domain/connector control surface; the future managed
edge remains a generic RyuRelay/control-plane seam rather than app-specific
Core routing.
```

## `apps-store/forms/manifest.json`

```text
Forms owns its editor, public respondent pages, and submission store in the
satellite. Core registers its manifest and uses the generic ext-proxy.
```

## `apps-store/bot-flows/manifest.json`

```text
Bot Flows owns its flow builder, public chat pages, embed script, and
conversation store in the satellite. Core registers its manifest and uses
the generic ext-proxy.
```

## `apps-store/bookmarks/manifest.json`

```text
Bookmarks is an extension contribution and desktop Companion that owns
app-scoped Space documents; Core owns the RAG index, visibility, and tenancy
checks.
```

## `apps-store/timeline/manifest.json`

```text
W7 frontend extraction: the timeline page moved to a sandboxed companion app
(`apps-store/timeline/ui`). Pre-installed, no `requires` — Shadow's device-local
`/timeline` + `/journal` + `/frame` live on the Shadow sidecar (:3030), not the
Core router, and the desktop host calls them directly (monitors pattern), so this
manifest exists only to seed the companion's UI bundle + `timeline:read` grant,
not to gate a route surface.
```

## `apps-store/calendar/manifest.json`

```text
The Calendar app — a sandboxed companion (`ui_format:"html"`). It was already
in the pre-installed seed set (`plugins::seed` maps CALENDAR_UI_HTML) and routed
in the desktop (`/calendar`), but its MANIFEST was never registered here, so
the record seeded with no manifest and calendar could not appear in
`/api/plugins`, plugin contributions, or the marketplace Apps catalog. Register
it so it loads like every other companion.
```

## `apps-store/chat-broadcast/manifest.json`

```text
Chat Broadcast is a desktop-only companion. Core embeds its manifest so the
pre-installed host bridge and sidebar contribution are available before the
marketplace is reachable.
```

## `apps-store/warmup/manifest.json`

```text
The Warmup app — a sandboxed companion (`ui_format:"html"`) that schedules a
keep-alive ping to each subscription agent so its rolling usage window is
already open when the user starts work. Opt-in (seeded DISABLED): it spends
subscription usage on the user's behalf, which is not something to switch on
for someone. No `requires` and no route surface of its own — the desktop host
drives `/api/agents` + `/heartbeat/jobs` for it (the monitors pattern), so this
manifest exists to seed the companion's UI bundle + `warmup:crud` grant.
```

## `apps-store/skill-editor/manifest.json`

```text
W7 frontend extraction: the SKILL.md authoring editor moved to a sandboxed
companion app (`apps-store/skill-editor/ui`). Pre-installed, no `requires` — the
`/api/skills` authoring endpoints stay ungated on the Core router (the desktop host
calls them directly, monitors pattern), so this manifest exists only to seed the
companion's UI bundle + `skills:crud` grant, not to gate a route surface.
```

## `apps-store/agent-status/manifest.json`

```text
The Agent Status app — three sidebar sections (Working / Needs input / Done)
over runs and pending approvals. Opt-in, and the leanest shape an app can
have: PURE MANIFEST. No runnables, no sidecar, no UI bundle and no route
surface of its own — every row is a declarative `sidebar_sections[].spec`
the desktop shell fetches through its own authenticated seam. It is Core-tier
(but still opt-in) because those reviewed declarations read governed Core
routes rather than an owner ext mount; a Community manifest may not do that.
It remains the reference for "an app that only rearranges what the shell
already knows".
```

## `plugins-store/plugins/ambient-elevator/manifest.json`

```text
Ambient Elevator — a desktop-only declarative audio contribution. The
desktop consumes its opaque live-activity spec and owns the singleton
player; Core only forwards the manifest contract.
```

## `apps-store/drafts/manifest.json`

```text
The Drafts app — a durable outbox. Owns one `sidebar_sections` entry over its
own store and one app-shell page, and its state lives OUT-OF-PROCESS in the
`ryu-drafts` sidecar (`public_mount` at `/api/drafts`, App-gated via the ext
proxy). Like `agent-status` directly above it is Core-tier, but for a different
reason: a managed sidecar only spawns for a `CORE_PLUGINS` member. Opt-in (absent from
`CORE_PREINSTALLED`) because a pre-installed sidecar app spawns a binary a normal
install does not have. Nothing about drafts exists in Core beyond this
registration: the shell's dispatcher does the sending, because a manifest
sidecar is deliberately spawned without `RYU_TOKEN`.
```

## `plugins-store/plugins/sample-widget/manifest.json`

```text
`sample-widget` — the REFERENCE third-party MCP widget plugin (a dev
template; source lives at `plugins-store/plugins/sample-widget/`). It declares a
local Node MCP server (`node server.mjs`) whose `render` tool advertises
`_meta.openai/outputTemplate = ui://widget/sample.html` and serves that
resource, plus a `contributes.widgets` entry binding `sample_widget.render`
to it and the `widget:render` grant. Registered so it parses/loads like every
built-in and shows up as an installable example, but deliberately OPT-IN — it
is NOT in `plugins::builtins::CORE_PREINSTALLED`, so it never seeds enabled and
its `node` server is never spawned unless a developer installs it. The
canonical copy under `plugins-store/` and this fixture are byte-identical.
```

## `plugins-store/plugins/output-styles/manifest.json`

```text
The twelve built-in personality profiles (ELI5, I have ADHD, Concise, Explanatory,
Learning, Proactive, Plain text, Plain Technical, No AI slop, No Hype, Bro, Gen Z). Zero runnables
and zero `permission_grants`: a profile body is inert prose appended to (or
replacing) the agent's base instructions
for a turn, so nothing evaluates it — the same argument `ThemeContribution`
makes for themes, and the reason a style is a plugin CONTRIBUTION rather than
its own `CatalogKind` (it inherits install/enable, versioning, signing, the
Store detail page and the trust scorecard for free). See
`docs/output-styles.md` §4.

Each entry's `file` is hydrated into an inline `source` at load time from
`builtin_code::BUILTIN_OUTPUT_STYLES` — a built-in ships only this manifest,
so an un-embedded style file would resolve to nothing.

Pre-installed but INERT: agents default to their own voice and none of the twelve
sets `force-for-plugin`, so registering it changes no prompt until a user assigns
one in the agent editor or browses the Store's Personality Profiles tab.
```

## `plugins-store/plugins/spidercloud/manifest.json`

```text
`spidercloud` is the SECOND `web.crawl` provider, which is what finally makes
that layer swappable rather than merely marked selectable: the local `spider`
CLI stays the declared default, and this one runs the same engine hosted, so a
node with no `spider` binary can still serve `web.crawl`. Bound only because
Spider Cloud's crawl is SYNCHRONOUS (`run_in_background` defaults to false) —
`firecrawl` is deliberately still not a crawl provider because its `/v2/crawl`
hands back a job id, and a declarative http tool is one request with no polling
loop, so the verb would return a UUID where it promises page content. The
canonical `depth` argument is dropped rather than clamped: upstream documents
`depth: 0` as "no limit will be applied", the inverse of the canonical "0 = the
start page only", and a clamp would hide a semantic inversion instead of
declaring the argument unsupported.
```
