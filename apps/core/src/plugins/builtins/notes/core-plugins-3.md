# Core tier plugins: why each row is there (part 3 of 3)

These comments stood above and between the rows of `CORE_PLUGINS` in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the rows in
`builtins.rs` and moved the comments here word for word (the comment markers are
stripped, nothing else changed). The first block is the doc comment of the list. Each
other block stands under the row it stood above, in the order of the list.

When you add a row, write its reason here, under a heading with the row's text.

## `MISSION_CONTROL_PLUGIN_ID`

```text
Mission Control. Same posture and same REQUIREMENT as `@ryu/ugc` directly
above: it declares a managed `ryu-mission-control` sidecar, and
`may_run_sidecar` permits one at Community tier only against a Gateway-approved
`sidecar:process` grant the Gateway DENIES at enable — so tier here is what
decides whether the binary ever spawns. Deliberately NOT in `CORE_PREINSTALLED`
for the same reason: the binary is not on a normal install.

Nothing in Core reads its state, so no `requires` edge. Note the asymmetry with
the shell's `mission` dock panel, which shares this app's name and none of its
machinery — that panel derives from the live message stream client-side and is
unaffected by this row.
```

## `FEEDBACK_BOARD_PLUGIN_ID`

```text
Feedback Board. It owns a managed sidecar and therefore needs the Core tier
for its process grant. It remains opt-in because the binary is not shipped
on every node and the public board should not be enabled without an operator
choosing its workspace and moderation posture.
```

## `DRAFTS_PLUGIN_ID`

```text
Drafts. Same posture and same REQUIREMENT as `@ryu/mission-control` directly
above: it declares a managed `ryu-drafts` sidecar, and `may_run_sidecar`
permits one at Community tier only against a Gateway-approved
`sidecar:process` grant the Gateway DENIES at enable — so tier here is what
decides whether the binary ever spawns. Deliberately NOT in `CORE_PREINSTALLED`
for the same reason: the binary is not on a normal install.

Nothing in Core reads the outbox, so no `requires` edge — the shell fetches
`/api/drafts/*` through the ext proxy for both the sidebar section and the
dispatcher.
```

## `crate::plugin_manifest::REASONING_PLUGIN_ID`

```text
Automated Reasoning. Same posture and same REQUIREMENT as `@ryu/ugc` directly
above: it declares a managed `ryu-reasoning` sidecar, and `may_run_sidecar`
permits one at Community tier only against a Gateway-approved
`sidecar:process` grant the Gateway denies at enable — so tier here is what
decides whether the binary ever spawns. Its manifest `mcp_servers` entry
(`reasoning.solve`, the id a workflow `mcp` node takes) needs the same tier
via `may_register_mcp_servers`.

This row was MISSING while the app's own comments (seed.rs, plugin_manifest)
asserted it was Core-tier, and nothing caught it:
`every_core_plugin_id_resolves_to_a_loaded_builtin_manifest` only checks the
forward direction (a CORE_PLUGINS id must have a manifest), never
manifest-declares-a-sidecar → CORE_PLUGINS. The app installed, enabled, and
then silently never spawned.

Deliberately NOT in `CORE_PREINSTALLED`, for the reason the leaf apps were
demoted: it owns an out-of-process binary a normal install does not have.
```

## `@ryu/pull-requests`

```text
Pull Requests owns a managed sidecar and therefore needs the Core tier
for its process/MCP grants, even though it remains marketplace-installed
and opt-in like the other non-system official apps.
```

## `BLUEPRINT_PLUGIN_ID`

```text
Blueprint. Core tier for the same two mechanical reasons as Reasoning directly
above, and worth restating because NOTHING TESTS THIS ROW: it declares a
managed `ryu-blueprint` sidecar, and `may_run_sidecar` permits one at Community
tier only against a Gateway-approved `sidecar:process` grant the Gateway denies
at enable; its manifest `mcp_servers` entry (`blueprint.plan_publish` /
`blueprint.plan_status`, the ids an agent and a workflow `mcp` node take) is
gated the same way by `may_register_mcp_servers`. Omit this line and the app
installs, enables, reports itself healthy — and the binary never spawns while
its four MCP tools never appear, with no error anywhere to say why.

Deliberately NOT in `CORE_PREINSTALLED`, for the reason the leaf apps were
demoted: it owns an out-of-process binary a normal install does not have.
```

## `TUITION_PLUGIN_ID`

```text
Tuition and Wire — the same posture and the same REQUIREMENT as Reasoning and
Blueprint directly above, and they shipped with this row MISSING for exactly
the reason Reasoning did. Each declares a managed sidecar (`ryu-tuition` /
`ryu-news`), and `may_run_sidecar` permits one at Community tier only against a
Gateway-approved `sidecar:process` grant the Gateway DENIES at enable; each also
declares an `mcp_servers` entry (`tuition.due`/`quiz`/`grade`…,
`news.search`/`brief`…, the ids an agent or a workflow `mcp` node takes) gated
the same way by `may_register_mcp_servers`. Without this line both apps install,
enable, seed their grants and report themselves healthy — while the binary never
spawns and the MCP tools never appear, with no error anywhere to say why.

Neither declares `sidecar:process` or `mcp:server` in its own
`permission_grants` (`tuition:crud`/`news:crud` + `hook:side-model` +
`storage:kv` + `mcp:tuition`/`mcp:news`), which is what makes Core tier the
correct fix rather than a grant: the Gateway validates and denies those two
reserved grants at enable, so asking for them would break the enable instead.

Deliberately NOT in `CORE_PREINSTALLED`, for the reason the leaf apps were
demoted: each owns an out-of-process binary a normal install does not have.
```

## `SIMULATOR_PLUGIN_ID`

```text
Simulators (iOS `simctl` + Android `adb` control). Core tier for the first half
of the same argument — it declares a managed `ryu-simulator` sidecar, and
`may_run_sidecar` permits one at Community tier only against the
Gateway-approved `sidecar:process` grant the Gateway DENIES at enable, so this
row is what decides whether the binary ever spawns. Its manifest declares no
`mcp_servers`, so the MCP half does not apply; its only declared grant is
`simulator:control`, the capability the desktop panel drives it through.

Deliberately NOT in `CORE_PREINSTALLED` — `lazy` + idle-stop keep it cold, but a
toolchain-wrapping sidecar on a machine with no Xcode and no Android SDK is
exactly the app nobody asked for (availability is a RUNTIME probe of
`/capabilities`, so it cannot be decided here). This is a native dock-panel app
(`companion: null`) with no companion bundle.
```

## `@ryu/desktop`

```text
Virtual Desktop — the same posture as simulator, for the same reason: the
`ryu-desktop` sidecar wraps a real virtual-desktop toolchain (xvfb, a window
manager, tigervnc) that a normal install does not carry, so it is opt-in from
the Store and its native dock panel prompts to install it. It is a native
dock-panel app (`companion: null`), so there is no companion bundle.
```
