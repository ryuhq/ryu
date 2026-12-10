# Built-in manifests: why each row is there (part 1 of 4)

These comments stood between the rows of the test only list `BUILTIN_MANIFESTS` in
`apps/core/src/plugin_manifest/mod.rs`. The list with its comments was larger than the
20,000 bytes that `tools/check-file-limits.mjs` allows per file, so the file split of
26 Nov 2026 left the rows in `mod.rs` and moved the comments here word for word (the
`//` markers are stripped, nothing else changed). Each block stands under the manifest
path of the row it stood above, in the order of the list.

When you add a row to the list, write its reason here, under a heading with the row's
manifest path. Use the last part, or the part that holds the neighbouring rows.

## `apps-store/backstage/manifest.json`

```text
Backstage is a Core-tier satellite, so the hermetic test catalog must
carry the same manifest identity as the production runtime set. Keeping
it here makes CORE_PLUGINS -> manifest and seed grant checks exercise the
external-repository Companion instead of passing only in release builds.
```

## `plugins-store/plugins/ego-browser/manifest.json`

```text
Ego Browser is the opt-in inline-JS browser.control provider. Its
manifest is compiled into test catalogs so the Core tier and capability
binding invariants cover the same package that the marketplace ships.
```

## `plugins-store/plugins/codex-computer-use/manifest.json`

```text
The opt-in computer.control provider for OpenAI's local Codex Computer Use engine.
```

## `fixtures/cloud-search.manifest.json`

```text
Ryu Cloud hosted search: a second, opt-in `web.search` provider. Core-local
(it reaches `/api/cloud/web-search` over loopback), so it is a fixture.
```

## `plugins-store/plugins/docs/manifest.json`

```text
`docs` is the read-only docs MCP plugin: it declares a REMOTE HTTP server
(`docs` → https://docs.ryuhq.com/mcp) serving search + page content from
the docs site itself — the same content /llms.txt exposes, as MCP tools.
Nothing to spawn, nothing to install: Core-tier so the server registers
(see the `CORE_PLUGINS` row), pre-installed so every agent can look up docs.
```

## `plugins-store/external_plugins/composio-connect/manifest.json`

```text
Composio Connect is a hosted OAuth MCP bridge. Keep the fixture in the
hermetic catalog so its remote transport, OAuth declaration, and reserved
governance grants are validated with every built-in manifest.
```

## `plugins-store/plugins/dynamic-workflows/manifest.json`

```text
Generic workflow fan-out tool. Core owns the host bridge and delegation
engine; the plugin contributes only the validated inline tool surface.
```

## `plugins-store/plugins/reactions/manifest.json`

```text
Declarative message reactions: the desktop owns the safe native renderer
while this manifest owns whether the action is contributed at all.
```

## `plugins-store/plugins/side-chats/manifest.json`

```text
Side questions and temporary chats are host-rendered chat features. Their
manifests own discoverability and lifecycle even though Core keeps the
side-model bridge and the desktop chat implementation.
```

## `plugins-store/plugins/reconnect-retry/manifest.json`

```text
Reconnect Retry contributes a bounded desktop host feature. Its retry
authorization remains Core-owned; this fixture keeps the package in the
hermetic manifest/catalog validation set without making it pre-installed.
```

## `plugins-store/plugins/pxpipe/manifest.json`

```text
The other cost-reduction plugin, and the other shape: `headroom` compresses
gateway-routed messages through a Core-hosted transform, while `pxpipe` is a
loopback proxy the user points a provider at, imaging the static half of a
request so it bills as vision tokens. Core-tier (its managed sidecar would be
refused at Community — see the plugin's README), never pre-installed: it needs
Node on PATH and a hand-configured provider before it does anything.
```

## `apps-store/predict/manifest.json`

```text
System-wide predictive typing on/off (Policy-gated, Core-local). Opt-in like
firewall/routing/sandbox: enabling the plugin is the single switch for the
/api/predict/* brain — there is no separate config toggle.
```

## `apps-store/dictation/manifest.json`

```text
System-wide dictation + agent-ask (Policy-gated, Core-local). Pre-installed:
Island hosts the OS surface; enabling the plugin is the single switch.
Formerly hardcoded into Island — extracted as an apps-store app so settings
register via contributes.settings_tabs like predict.
```

## `apps/island/manifest.json`

```text
The Island companion overlay itself — a desktop-owned Electron sidecar the
shell installs and launches (never a Core sidecar), so its record is a pure
settings governance shell: opt-in and install-on-demand (`CORE_PLUGINS` only),
and its Island settings tab registers via contributes.settings_tabs the same
way every other app does, appearing only once the record is installed.
```

## `plugins-store/plugins/double-check/manifest.json`

```text
Turn-hook plugins (the migrated, formerly-hardcoded features). These ship
as built-in fixtures but are built exactly like a third-party plugin would
be: a manifest + an inline JS hook reaching Core only through the
capability-gated plugin host. `goal`/`proof`/`double-check`/`chat-title`
are Core-tier and pre-installed (see `plugins::builtins::CORE_PREINSTALLED`) so
their features work on every surface with zero setup, gated cheaply by each
hook's `match` block (or preference read for chat-title); `advisor` stays
Community (install-then-enable).
```

## `plugins-store/plugins/proof/manifest.json`

```text
`proof` is `goal`'s stronger sibling: instead of a one-line transcript
judge, each round spawns an INDEPENDENT verifier sub-agent (grant
`hook:run-agent`) that gathers real evidence with tools before deciding.
```

## `plugins-store/plugins/receipts/manifest.json`

```text
`receipts` is `proof`'s VISUAL sibling: the verifier sub-agent judges a
captured screenshot or screen recording instead of re-reading the workspace,
so a round leaves behind an artifact a human can look at afterwards. The hook
has no capture capability of its own (no HTTP, no callTool in the sandbox),
so the artifact arrives as an absolute path printed in the turn text.
```

## `plugins-store/plugins/recap/manifest.json`

```text
`recap` is the read-side counterpart to those three: instead of steering the
turn, it summarizes the one that just finished (`post_assistant_turn` → a
`note`), and owns `/recap` on the `pre_user_turn` phase — returning `handled`,
so the command is answered by the side model without a main-model turn. Not in
`CORE_PREINSTALLED`: unlike the `match`-gated hooks above, a recap is a real
model call per long turn, so it has to be a thing the user asked for.
```

## `plugins-store/plugins/no-more-mistakes/manifest.json`

```text
`no-more-mistakes` is the memory counterpart to those: instead of steering or
summarizing a turn, it mines the moment the user CORRECTS one. A `pre_user_turn`
hook turns the correction into one durable rule and files it as a document in a
Space (`spaces:docs` — this is the first turn hook to use that grant, and the
reason `host.spaces.ensureSpace` exists: every other Space method needs a uuid a
sandboxed hook has no way to learn). A `session_start` hook reads the ledger back
at the top of every later conversation, because a rule that only surfaces when
the wording happens to retrieve it is not a rule. Community-tier and opt-in: the
capture hook cannot be `match`-gated — the pre-gate grammar has no "this message
reads like a complaint" — so it costs a sandbox spawn per user turn, `recap`'s
reason exactly.
```

## `plugins-store/plugins/polite-prompts/manifest.json`

```text
`polite-prompts` is the tone counterpart to `auto-expand`: a `pre_user_turn`
hook that `replace`s a hostile message with a calm rewrite before the model
sees it, keeping every concrete detail. Not in `CORE_PREINSTALLED` for
`no-more-mistakes`' reason: "this message is hostile" has no `match` pre-gate,
so the cheap gate is a regex sweep inside the hook — a sandbox spawn per user
turn, plus a side-model call on each message it flags.
```

## `plugins-store/plugins/no-ai-slop/manifest.json`

```text
`no-ai-slop` bundles the editing skill of the same name and runs it on the
turn that just finished. It is the one turn hook here with NO `match` gate:
"every completed answer" is the feature, so it cannot pre-gate on a flag or a
command. The composer toggle is a manual override for when the automatic pass
count is 0, not the arming switch. Its `continue` loop is bounded three ways —
a transcript-derived pass counter (the injected turn's own header is the
marker), a clean verdict from the reviewer, and Core's `MAX_CONTINUE_TURNS` —
and the hook clamps its pass setting well under that cap so a large value
degrades to fewer passes instead of a loop that stops mid-rewrite. Not in
`CORE_PREINSTALLED` for `recap`'s reason, doubled: a sandbox spawn per turn AND
a sub-agent per reviewed answer, on the user's budget.
```

## `plugins-store/plugins/agent-comms/manifest.json`

```text
`agent-comms` is the agent-to-agent mailbox: `agents.directory` /
`agents.send` / `agents.thread`, shipped as ordinary
registry tools so EVERY agent gets them (Pi through its MCP extension, an
ACP agent through the in-process `mcp_bridge`, the gateway plane through
the tool loop) rather than one runtime's private feature.

Reads and writes are deliberately split across the two seams. A tool WRITES
(`caller.agent_id`, host-derived, is the sender — a model naming someone
else in its arguments cannot forge it), and the `pre_user_turn` hook is the
only READER of an inbox, because `ctx.agent_id` is the one place "whose mail
is this" is answered by Core. A tool that took a `for_agent` argument would
be a spoofable read of another agent's mailbox.

Three independent stops keep a chain finite: a hop counter carried on the
message and re-read from the conversation (or, inside a delegated run, the
agent) that received it; a `busy` marker on BOTH ends of an `ask` so A→B→A
is refused rather than deadlocked; and the refusal that an agent cannot
address itself. Not in `CORE_PREINSTALLED` for `no-ai-slop`'s reason: the
delivery hook has no `match` gate (the inbox is keyed by agent, and
`stateful` matches on the conversation), so it costs a sandbox spawn per
turn.
```

## `plugins-store/plugins/writing-style/manifest.json`

```text
Writing Style is a skill-only, install-on-demand plugin. Keep its manifest
in the hermetic catalog so Core validates the runnable and the package's
skill lifecycle contract, but do not add it to the production runtime set:
bundled skill bodies are materialized from an installed package tree.
```

## `plugins-store/plugins/llm-wiki/manifest.json`

```text
LLM Wiki is the Space-backed companion to the universal Agent Skills
layout. It is install-on-demand: the manifest belongs in the hermetic
catalog so the skill runnable and Spaces dependency are validated, while
its body is materialized from the installed package tree.
```

## `plugins-store/plugins/rules/manifest.json`

```text
`rules` discovers Cursor- and Claude-style project rules and exposes the
agent-edit panel contract. Its context hook injects normalized project
rules plus per-agent base rules into the latest outbound message, for both
OpenAI messages and ACP prompts, leaving the cacheable prefix untouched.
```

## `plugins-store/plugins/agents-md-tail/manifest.json`

```text
`agents-md-tail` is an experimental, opt-in context hook. It repeats the
current project instructions at the end of the latest outbound message
while keeping the chat-visible transcript and the cacheable prefix
unchanged. Rules runs first when both are enabled because context
rewrites are first-writer-wins.
```

## `plugins-store/plugins/plan-continue/manifest.json`

```text
`plan-continue` keeps a plan moving while the composer's plan-mode pill is
on, by injecting its own follow-up turn when one finishes. Community and
NOT in `CORE_PREINSTALLED` for the reason the others are on: this one spends
the user's tokens unattended, so it has to be a thing they asked for. Its
hook still pre-gates on `match.flag`, and the flag is the completeness
signal too — an approved `ExitPlanMode` writes it back off.
```

## `plugins-store/plugins/auto-continue/manifest.json`

```text
`auto-continue` is `plan-continue`'s general sibling: instead of keying on
the plan-mode pill, its hook arms per-conversation via `/auto-continue` and
asks a LOCAL scanner sub-agent (`hook:run-agent`, `code_read` preset) to read
the reply AND the real workspace, then continues only when the scanner
explicitly reports work another turn could finish now. Community and NOT in
`CORE_PREINSTALLED` for `plan-continue`'s reason and then some: a scanner agent
run per turn spends the user's tokens unattended, so it has to be a thing
they asked for. Its `match.stateful` gate is the arming switch — presence of
the KV record — so an unarmed conversation costs one KV read, not a sandbox
spawn, and the loop is off by default.
```

## `plugins-store/plugins/pi-shell/manifest.json`

```text
The two Pi capabilities Core used to hardcode into every managed-Pi spawn,
now plugins the user can turn off: `pi-shell` (background bash) and
`pi-subagent` (the `Task` tool). Each ships ONE `contributes.pi_extensions`
row pointing at the TypeScript in its own package; `pi_config::app_extensions`
materializes it into `~/.ryu/pi-agent/extensions/` for the next Pi process.

Core-tier is a REQUIREMENT here, not a promotion, and for the same reason
`scrapling`'s note above gives: `may_ship_pi_extensions` auto-allows a
manifest's `pi_extensions` only for compiled-in manifests, while a
Community-tier plugin needs the approved `pi:extension` grant — off the
Gateway's default allowlist and in a reserved namespace, so operator-only. A
Community-tier version of either would materialize nothing and be dead on
arrival. Both are also in `CORE_PREINSTALLED`, because they were unconditional
before this move and not pre-installed would silently strip background bash and
sub-agents from the flagship agent on every fresh install.
```

## `plugins-store/plugins/pi-monitor/manifest.json`

```text
`pi-monitor` is the third Pi capability: a from-scratch `monitor` tool
(the same idea as Claude Code's `Monitor`) for the managed Pi agent —
watch a command or WebSocket, stream every line, and end on an `until`
match, exit, or timeout. Same carriage as its two siblings: ONE
`contributes.pi_extensions` row pointing at the TypeScript in its own
package, materialized by `pi_config::app_extensions` into
`~/.ryu/pi-agent/extensions/` for the next Pi process. Core-tier (a
Community-tier plugin needs the operator-only `pi:extension` grant) and
in `CORE_PREINSTALLED` like the other two, because a not pre-installed capability
that mirrors a first-class Claude Code tool would read as a regression.
```

## `plugins-store/plugins/pi-copy/manifest.json`

```text
`pi-copy` is the fourth: the `copy_paste` tool, which copies or moves a
block of text between or within files byte-for-byte so the model never
retypes it (the lossy, token-expensive path `edit`/`write` force). Same
carriage, same Core-tier requirement, and in `CORE_PREINSTALLED` because it
is a default file tool for the flagship agent, not an opt-in extra.
```

## `plugins-store/plugins/rtk/manifest.json`

```text
`rtk` surfaces the built-in RTK (Rust Token Killer) command-wrapping tool
(`rtk.run`) as an installable plugin. Like `spider`, it is a fully
declarative `command`-backend tool: the fixture CARRIES its runnable (the
native `sidecar/mcp/rtk.rs` provider was deleted, so there is nothing to
double-list — same EXCEPTION as spider). The `rtk` binary is BYO, reached
through the command-tool allowlist. The fixture also contributes the Phase-2
auto-wrap settings that drive `crate::rtk_config` (NOT a tool). Community-tier,
opt-in.
```
