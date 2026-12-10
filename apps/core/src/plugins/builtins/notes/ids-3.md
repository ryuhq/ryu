# Built-in plugin ids: what each constant is for (part 3 of 3)

These doc comments stood above the plugin id constants in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the constants
in `builtins.rs` and moved the comments here word for word (the `///` markers are
stripped, nothing else changed). Each block stands under the name of its constant, in
the order of the file.

When you add an id constant, write its doc here, under a heading with the constant's name.

## `FEEDBACK_BOARD_PLUGIN_ID`

```text
The Feedback Board app's plugin id — a public request board plus a private
Ryu product workspace, served by the `ryu-feedback-board` sidecar through
the generic ext-proxy/public-mount path. Core-tier and opt-in: the sidecar
binary is not assumed to exist on a fresh node, so this id stays out of
`CORE_PREINSTALLED`.
```

## `DRAFTS_PLUGIN_ID`

```text
The Drafts app's plugin id — the `/api/drafts/*` outbox (unsent composer text,
armed queue entries and their send history), served OUT-OF-PROCESS by the
`ryu-drafts` sidecar (`public_mount`, App-gated via the ext proxy). Core-tier so
it is installable and its managed sidecar may spawn, but **opt-in** — absent from
[`CORE_PREINSTALLED`] — because a pre-installed sidecar app spawns a binary a normal
install does not have. No `requires` edge.

Its desktop surface is an APP-SHELL PAGE (`contributes.sidebar_buttons` naming
`/drafts`, resolved by `contributions/app-shell-routes.ts`) plus one
`sidebar_sections` entry, so it ships no `ui_code` and needs no `plugins::seed`
row. The SENDING half is deliberately not here and not in the sidecar: a manifest
sidecar is spawned without `RYU_TOKEN`, so the desktop dispatcher — which holds
the node credential — claims a ready draft and posts the turn.
```
