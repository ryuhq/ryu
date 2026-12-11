# Core tier plugins: why each row is there (part 1 of 3)

These comments stood above and between the rows of `CORE_PLUGINS` in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the rows in
`builtins.rs` and moved the comments here word for word (the comment markers are
stripped, nothing else changed). The first block is the doc comment of the list. Each
other block stands under the row it stood above, in the order of the list.

When you add a row, write its reason here, under a heading with the row's text.

## Doc comment of `CORE_PLUGINS`

```text
The set of **Core-tier** built-in plugin ids (#444).

Core-tier plugins are first-party and shipped with Ryu; they are seeded
enabled at startup (a one-time seed that respects a user's later disable) and
render in the "Core" section of the App-store. Every other plugin — including
user-installed ones and built-in fixtures NOT in this list — is
[`PluginTier::Community`] (install-then-enable opt-in).

Tier is derived from *membership here*, never from a manifest field, so a
plugin cannot promote itself to Core.

Pre-installed policy:
- `engines` (local llama.cpp) is pre-installed and seeded enabled (zero-setup chat on install).
- `durable` (the in-process durable workflow engine) is pre-installed and seeded enabled — it runs
  on every platform with no extra sidecar, so it is a zero-setup pre-installed
  dogfood (#448) declared as an `engine` runnable.
- `ghost`/`shadow`/`spider`/`agentbrowser` are the sidecar-backed pre-installed
  tool apps. They are Core-tier AND pre-installed: on a fresh install their app
  record is seeded enabled (so they appear installed exactly like the
  auto-downloaded default models), while the tool process still runs through
  its own sidecar/MCP lifecycle. `ghost` and `agentbrowser` declare no runnables
  (their tools come from the dedicated MCP provider); the record is the
  governance shell (see `crate::plugin_manifest` `BUILTIN_MANIFESTS` doc).
  `@ryu/browser` is the exception among the sidecar-backed apps: it now also
  carries declarative `http` tool runnables that reach its own sidecar through
  the ext-proxy, because the swappable `browser.control` layer binds its verbs
  to registry tool ids and a sidecar route is not one.
- `firewall`/`routing`/`sandbox` are Core-tier but **opt-in** (they change
  gateway/sandbox behaviour), so they are NOT in [`CORE_PREINSTALLED`].
- `headroom` (egress compression) is deliberately **Community-tier**: the
  compression *service* is the plugin and Core only hosts the gateway
  transform, so it is install-then-enable from the marketplace exactly like a
  third-party compression plugin would be. The bundled fixture is our
  reference; nothing about the service is hardcoded.
```

## `@ryu/ambient-elevator`

```text
Ambient Elevator is a desktop-only, no-sidecar plugin. Core-tier keeps its
compiled manifest trusted while the desktop owns the actual audio element.
```

## `@ryu/agent-status`

```text
Agent Status is a pure compiled manifest whose declarative shell reads the
governed runs/approvals APIs. Core tier is the provenance proof that permits
those reviewed Core routes; it remains opt-in (not pre-installed).
```

## `@ryu/ego-browser`

```text
Ego Browser is an official, opt-in browser.control provider. It is Core
tier so a verified marketplace package can use its reviewed inline-JS
bridge, but it is not pre-installed because Ego lite is a separate BYO app.
```

## `@ryu/codex-computer-use`

```text
Codex Computer Use is an opt-in computer.control provider backed by a
pinned npx stdio MCP server. Core tier lets that manifest-owned server
register without the reserved `mcp:server` grant; it is not pre-installed,
because it drives the real desktop and needs Node.js and the ChatGPT macOS app.
```

## `@ryu/expect`

```text
Expect and Agentation are local Node MCP servers. Core-tier is required so
their manifest-owned stdio servers can register without the reserved
`mcp:server` marketplace grant; both remain explicit opt-ins because their
npm launchers download third-party code when enabled.
```

## `@ryu/scrapling`

```text
Third `web.extract` provider (Scrapling's MCP server). Core-tier is a
REQUIREMENT here, not a promotion: `may_register_mcp_servers` auto-allows
manifest-declared `mcp_servers` only for compiled-in fixtures, and the
Community path needs the approved `mcp:server` grant — which is off the
Gateway's default allowlist and in a reserved namespace, so operator-only.
A Community-tier scrapling would register nothing and be dead on arrival.
Deliberately NOT in `CORE_PREINSTALLED`: it needs a `pip install "scrapling[ai]"`
the user must perform, so shipping it on would put a permanently unavailable
tool on every fresh install — the same reason the BYOK providers stay opt-in.
```

## `@ryu/zvec-grep`

```text
zvec-grep is the semantic sibling of the exact-search `ripgrep` plugin.
Core-tier is required because its manifest-owned MCP server is a local
process; it remains opt-in because it needs Node.js 22+ and a user-created
workspace index. The pinned npx stdio bridge starts/reuses zvec-grep's
loopback daemon and exposes the default search-only toolset.
```

## `@ryu/exa`

```text
The default `web.search` provider. Core-tier for the same reason `spider` is:
it is a default TOOL app that must exist out of the box, and pre-installed
requires Core-tier. The other seven search providers (tavily, brave, serper,
firecrawl, parallel, deepseek, cloudflare-search) stay Community + opt-in. Tavily,
Brave, Serper, Firecrawl, DeepSeek, and Cloudflare Web Search need a key for
search; Parallel has an anonymous search path but
still needs a key for extraction. Its public Search MCP endpoint makes it a
useful zero-setup swap, but pre-installed is a pick, not a listing: two
default providers of `web.search` would make the choice depend on manifest
ordering. exa keeps it; parallel is the swap you opt into.
```

## `@ryu/cloud-search`

```text
Ryu Cloud hosted search. Core-tier because its compiled fixture reaches Core's
own `/api/cloud/web-search` loopback with the node token; that route alone
holds the Gateway relay credential. Pre-installed (below) but NOT the default:
exa keeps `default: true`, so a fresh node's binding is unchanged and the user
picks Ryu Cloud in the layer picker. It is also selected-only
(`binding::is_selected_only_provider`): never auto-picked, even as the sole
enabled provider, and its tool is hidden from direct agent calls.
```

## `@ryu/docs`

```text
The Ryu Docs MCP plugin — read-only access to the docs site
(docs.ryuhq.com/mcp) as MCP tools. Core-tier is a REQUIREMENT, not a
promotion, for the same reason `scrapling` is: `may_register_mcp_servers`
auto-allows a manifest's `mcp_servers` only for compiled-in fixtures, and
the Community path needs the approved `mcp:server` grant — off the
Gateway's default allowlist and in a reserved namespace, so operator-only.
A Community-tier docs would register nothing and be dead on arrival.
Unlike `scrapling` it needs no install step: the server is REMOTE (a hosted
https URL, not a spawned command), so it is also in `CORE_PREINSTALLED`.
```

## `COMPOSIO_CONNECT_PLUGIN_ID`

```text
Composio Connect is the OAuth-backed hosted MCP alternative to the direct
`COMPOSIO_API_KEY` action backend. Core-tier is required for the reserved
`mcp:server` + `identity.read` grants; it is pre-installed because it has no
local process or secret to provision and remains inert until the user
authorizes a Composio account.
```

## `@ryu/pi-shell`

```text
The two Pi extensions that stopped being hardcoded: background bash and
sub-agents. Core-tier is a REQUIREMENT, not a promotion, exactly as for
`scrapling` above — `pi_config::app_extensions::may_ship_pi_extensions`
auto-allows a manifest's `pi_extensions` only for compiled-in manifests, and
the Community path needs the approved `pi:extension` grant, which is
operator-only. Both ARE in `CORE_PREINSTALLED`: they were unconditional before
the move, so anything else is a silent capability regression.
```

## `@ryu/pi-monitor`

```text
The third Pi extension: the `monitor` tool (a from-scratch port of Claude
Code's Monitor for the managed Pi agent). Core-tier is a REQUIREMENT for
the same reason as its siblings — `may_ship_pi_extensions` auto-allows
only compiled-in manifests, and the Community path needs the operator-only
`pi:extension` grant. Unlike them it is NET-NEW rather than previously
unconditional, but it still sits in `CORE_PREINSTALLED` (see below): a
not pre-installed mirror of a first-class Claude Code tool would read as a
regression.
```

## `@ryu/pi-copy`

```text
The fourth Pi extension: `copy_paste`, byte-exact copy/move of text blocks
so the managed Pi agent never has to retype what it relocates. Core-tier
for the same `may_ship_pi_extensions` reason as its siblings.
```

## `@ryu/tokeneconomizer`

```text
The TokenEconomizer bridge: a Pi extension that runs the user's own
TokenEconomizer install. Core-tier for the same `may_ship_pi_extensions`
reason; deliberately NOT in `CORE_PREINSTALLED` (BYO, and it spends tokens).
```

## `BROWSER_PLUGIN_ID`

```text
Workspace real-Chromium browser sidecar — core built-in, installable from the
Store but NOT pre-installed (no publishable sidecar asset; see `CORE_PREINSTALLED`).
```

## `WHATSAPP_PLUGIN_ID`

```text
Native workspace entry over the existing Gateway channel adapters. No
sidecar, runnable or reserved grant; Core tier marks the compiled manifest
as first-party and allows the pre-installed contribution to seed safely.
```

## `@ryu/pxpipe`

```text
pxpipe — the loopback token-saving proxy. Core-tier is a REQUIREMENT, not a
promotion, exactly as for `scrapling` above: it declares a managed sidecar, and
`may_run_sidecar` allows one at Community tier only against the Gateway-approved
`sidecar:process` grant — which the Gateway denies at enable. A Community pxpipe
would install and then never spawn its proxy. Deliberately NOT in
`CORE_PREINSTALLED`: it needs Node on PATH, fetches an npm package on first start,
and does nothing until the user points a provider at 127.0.0.1:47821 with their
own key (it is a transparent proxy and holds no credential — see its README).
```

## `@ryu/laya`

```text
Laya is an opt-in Core-tier local model package. It provisions a private
Python runtime and pinned Hugging Face checkpoints, so Community-tier
enablement would be blocked by the external-runtime/sidecar grant gate.
```

## `@ryu/ollaya`

```text
Ollaya is an optional local API provider for typed decisions. Its HTTP
tools are fixed to the loopback service and require the node's explicit
`tool:http-egress:127.0.0.1` approval when enabled.
```

## `@ryu/kev`

```text
Kev is an opt-in local System One decision server. Its tools stay on the
selected node's loopback interface and it does not download or spawn Kev.
```

## `@ryu/cloudflare-clef`

```text
Cloudflare Clef is an optional Workers AI decision provider. Its sidecar
only calls api.cloudflare.com and receives node-scoped credentials through
the encrypted secret store; it is never pre-installed.
```

## `@ryu/needle3`

```text
Needle 3 and FunctionGemma are independently installable local model
adapters. Their manifests own their pinned weight snapshots and normalized
Shadow planner contributions; neither is pre-installed.
```

## `MAIL_PLUGIN_ID`

```text
Mail (Agent Inboxes) — manifest-driven app; its `ryu-mail` sidecar is spawned
by the generic loader (see MAIL_PLUGIN_ID).
```

## `@ryu/security`

```text
Security owns a local-first security workbench and its bounded static
analysis sidecar. It remains opt-in; Core tier lets the generic lifecycle
spawn the reviewed first-party process without adding an app-specific Core
route, transport, or credential boundary.
```

## `@ryu/video-studio`

```text
Video Studio is a compiled-in first-party sidecar app. It remains opt-in
(absent from CORE_PREINSTALLED), but Core tier is required for its managed
process to pass the reserved `sidecar:process` gate.
```

## `@ryu/checks`

```text
Checks owns both a local control-plane sidecar and MCP-backed test tools.
It remains opt-in, but Core tier is required for the compiled-in app to
pass the reserved sidecar/MCP process gates.
```

## `@ryu/mpp`

```text
Payments (MPP) — its local `ryu-mpp` sidecar also needs the Core tier so the
generic loader can spawn the manifest-declared process and its reviewed host
capabilities can reach Core-owned encrypted custody. It remains opt-in and
is intentionally absent from CORE_PREINSTALLED.
```

## `RAG_PLUGIN_ID`

```text
RAG capability provider (default in-process embeddings+retrieval).
```

## `@ryu/predict`

```text
System-wide autocomplete. Core-tier but opt-in (NOT in CORE_PREINSTALLED):
enabling it is the single on/off switch for the /api/predict/* brain, and it
sends text from arbitrary apps to a model, so it ships disabled.
```

## `@ryu/dictation`

```text
System-wide dictation + agent-ask (Island surface). Core-tier; pre-installed
(see CORE_PREINSTALLED) so the previously-hardcoded Island feature keeps
working on a fresh install. Enabling the plugin is the single switch.
```

## `@ryu/island`

```text
The Island companion overlay — a desktop-owned Electron sidecar the desktop
shell installs and launches (never a Core sidecar). Core-tier so its record
is installable/governed, but OPT-IN: no release auto-installs the Electron
bundle, so no record is seeded (absent from `CORE_PREINSTALLED` and carrying no
companion `ui_code`, so it has no lifecycle record on a fresh store). Its Island settings tab
registers via `contributes.settings_tabs` and appears only after the user
installs the app from the Store — the same posture as shadow's settings.
```

## `SIDE_CHATS_PLUGIN_ID`

```text
Chat feature extraction: the side-question, temporary-chat, and expanded
composer lifecycles are plugin-owned declarations over host implementations.
Reactions are the adjacent message-action plugin; all four remain pre-installed
for parity with the previously built-in desktop experience.
```

## `@ryu/recap`

```text
End-of-turn recap + `/recap`. Installable and governed like the turn-hook
plugins above it, but deliberately absent from `CORE_PREINSTALLED`: each recap is
a real side-model call on the user's budget, so it is install-on-demand and enabled
from the Store.
```

## `@ryu/no-ai-slop`

```text
End-of-turn AI-slop editor: bundles the `no-ai-slop` skill and has a
fresh-context reviewer edit the answer that just finished. Absent from
`CORE_PREINSTALLED` for recap's reason and then some — its hook carries no
`match` gate (every completed turn is the point), so it costs a sandbox spawn
per turn plus a sub-agent per answer that clears its prose floor.
```

## `@ryu/no-more-mistakes`

```text
Turns a correction into a durable rule in a Space and briefs every later chat
with the list. Absent from `CORE_PREINSTALLED` for recap's reason: the capture
hook has no `match` gate it could use (the pre-gate grammar cannot express
"this message reads like a complaint", so the cheap gate is a regex sweep
inside the hook), meaning a sandbox spawn per user turn plus a side-model call
on each correction it does catch.
```

## `@ryu/polite-prompts`

```text
Rewrites a hostile message into a polite one before it is sent. Absent from
`CORE_PREINSTALLED` for the same reason: the hostility gate is a regex sweep
inside an un-gated `pre_user_turn` hook (a sandbox spawn per user turn), plus a
side-model call on each message it flags.
```

## `@ryu/agent-comms`

```text
Agent-to-agent mailbox: every agent gets `agents.directory` / `agents.send` /
`agents.thread`, and a `pre_user_turn` hook delivers whatever
arrived for it. Off by default — the delivery hook cannot be `match`-gated (the
inbox is keyed by agent, `stateful` matches on the conversation) so it spawns a
sandbox per turn. It is opt-in because the hook still incurs a sandbox
spawn per turn.
```
