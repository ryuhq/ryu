# Built-in manifests: why each row is there (part 4 of 4)

These comments stood between the rows of the test only list `BUILTIN_MANIFESTS` in
`apps/core/src/plugin_manifest/mod.rs`. The list with its comments was larger than the
20,000 bytes that `tools/check-file-limits.mjs` allows per file, so the file split of
26 Nov 2026 left the rows in `mod.rs` and moved the comments here word for word (the
`//` markers are stripped, nothing else changed). Each block stands under the manifest
path of the row it stood above, in the order of the list.

When you add a row to the list, write its reason here, under a heading with the row's
manifest path. Use the last part, or the part that holds the neighbouring rows.

## `apps-store/anydoc/manifest.json`

```text
The five `document.parse` providers. Each is an apps-store satellite
(`apps-store/{anydoc,markitdown,unstructured,docling,mineru}/`) wrapping a different
extraction library in its own sidecar, registered exactly like
`finetune`: Core-tier so each is governed and disable-able, and each with an
EMPTY `permission_grants` — a Core-tier built-in that asked for
`sidecar:process` would be DENIED at enable and the enable itself would fail
(`plugins::lifecycle`). The contract every provider copies — provides block,
ports (8093-8097, dev-shifted to 9093-9097), wire format — is
`docs/document-parsing.md` §3-§4.

**Exactly one carries `"default": true`, and it is `markitdown`** (see its
`provides` block). That is not decoration: with several providers ENABLED and
no default, `plugins::binding` falls through to the lexicographically-lowest
plugin id, which elects `@ryu/anydoc` — an alphabetical accident, not a
product decision. Adding a second `"default": true` does not make that provider
win; it re-runs the same tiebreak and lands on AnyDoc again. So: never add a
second default, and never drop markitdown's.

The flag is dormant on a stock install. Only `markitdown` is in
`plugins::builtins::CORE_PREINSTALLED`, so it is the sole ENABLED provider and
binding resolves it by "single provider" without ever consulting the flag; the
default only decides anything once a user enables a second backend from the
Store. The other four are deliberately not pre-installed because they are opt-in —
`unstructured[all-docs]` is a 1-2 GB pip install whose native helpers
(poppler/tesseract/libreoffice/pandoc) pip cannot supply, and `docling`/`mineru`
download ML models on first parse. markitdown is the one small pure-Python
install with no native toolchain, which is why it is the shipped default.

The consumer is `crate::document_parse` — the single extraction facade behind
`/api/documents/parse`. It names no plugin id: the provider is resolved through
`plugins::binding` exactly like `web.search`, so a fifth backend stays pure
manifest data. Do not add a second call site; route new surfaces through the
facade.
```

## `apps-store/reasoning/manifest.json`

```text
Automated Reasoning — the app that decides whether an answer FOLLOWS from a
written policy, using a decision procedure rather than a second model's
opinion (`apps-store/reasoning/backend`: exact rational arithmetic, a
finite-domain search over booleans/enums, Fourier–Motzkin over linear
arithmetic, branch-and-bound for integers). Opt-in and install-on-demand: it
is a leaf feature that does nothing until someone writes a policy.

Three seams, all generic, none of them Core knowing this app exists beyond
this line: the `/api/reasoning/*` surface is a `public_mount` sidecar behind
the ext-proxy; the agent/workflow surface is the manifest's own `mcp_servers`
entry (`reasoning.solve` is the id a workflow `mcp` node takes), auto-allowed
because a compiled-in built-in is Core-tier; and the per-turn guardrail is an
ordinary `contributes.turn_hooks` entry whose body is embedded in
`builtin_code::BUILTIN_CODE_FILES` — the first apps-store row in that table,
which the bijection test already covered because it walks BOTH store roots.

`hook:side-model` appears in BOTH the sidecar's `host_api.grants` and the
top-level `permission_grants`: the host callback authorizes on declared ∩
Gateway-approved, so a manifest carrying only one of the two 403s at runtime
with nothing at parse time to say why.
```

## `apps-store/mission-control/manifest.json`

```text
Mission Control: the project-level view over many chats — recent sessions and
what each accomplished, per-day activity, the files several chats keep returning
to, and the to-dos left outstanding in threads nobody reopened. Fully
manifest-driven like UGC: the whole surface is out-of-process in the
`ryu-mission-control` sidecar (a `local` sibling binary) and Core reaches
`/api/mission-control/*` through the generic ext-proxy `public_mount`. OPT-IN —
NOT in `CORE_PREINSTALLED`, so the sidecar binary a normal install does not carry
is never spawned unless a user enables the app.

The app stores digests it does not compute, and that inversion is forced rather
than chosen: a manifest sidecar's callbacks into Core are `model/complete`, `rpc`
and `capability/:cap` (`sidecar/ext_proxy.rs`), none of which reads a
conversation, and `messages.parts` is sealed at rest. The desktop derives each
digest from the parts it already holds and PUTs it — the same function that
renders the shell's in-chat `mission` dock panel, so the two surfaces cannot
disagree about a chat.

`hook:side-model` appears in BOTH the sidecar's `host_api.grants` and the
top-level `permission_grants`, for the reason spelled out on Reasoning above. It
buys only the optional narrative summary: every number the dashboard shows is an
indexed fact, so a node with no model still gets a working page.
```

## `apps-store/feedback-board/manifest.json`

```text
Feedback Board — public customer requests plus a private product workspace
that connects request triage to Ryu Spaces, Blueprint, and configurable
workflow execution. The public board is served through the app's manifest
public_mount; Core owns only this manifest registration and generic proxy.
```

## `apps-store/pull-requests/manifest.json`

```text
Pull Requests — a GitHub-first review inbox. The app-owned Bun sidecar invokes
the user's authenticated `gh` CLI and is reached only through the generic
ext-proxy; Core owns no GitHub client, route, port or provider behavior.
```

## `apps-store/checks/manifest.json`

```text
Checks — a local-first verification workspace. Its companion owns the
project, exploration, check, report, list, and schedule surfaces; Core owns
no external provider client, route, port, or remote execution behavior.
```

## `apps-store/security/manifest.json`

```text
Security — a local-first application security workbench. Its companion and
bounded static-analysis sidecar own scan, finding, repository, triage, and
read-only patch-proposal state; Core carries it only through the generic app
lifecycle and authenticated ext-proxy seams.
```

## `apps-store/blueprint/manifest.json`

```text
Blueprint — visual plan review. An agent publishes its plan over the app's own
MCP server (`blueprint.plan_publish`), a human reads it as rendered markdown
blocks plus a dependency graph derived from `steps[].depends_on`, annotates it,
and approves or requests changes; the agent reads the verdict back as
deterministic text (`blueprint.plan_status`). Opt-in — outside `CORE_PREINSTALLED`,
like Reasoning, because it owns an out-of-process binary a normal install does
not have, and because it is inert until an agent publishes something.

The seams are the same generic three, and again none of them is Core knowing
this app exists beyond this line: `/api/blueprint/*` is a `public_mount` sidecar
behind the ext-proxy, the agent/workflow surface is the manifest's own
`mcp_servers` entry, and there are deliberately NO `turn_hooks` — the plugin
sandbox has no HTTP, so a hook could not reach the sidecar that owns the plans.
What drives the agent instead is `contributes.output_styles`
(`output-styles/visual-planning.md`, embedded in
`builtin_code::BUILTIN_OUTPUT_STYLES`): without a style telling the agent to
publish before it edits, nothing ever calls the tool and the app is inert.
```

## `apps-store/tuition/manifest.json`

```text
Tuition — a tutor for one learner. Turns the learner's own syllabus and notes
into a prerequisite graph of skills, each carrying a Bayesian Knowledge Tracing
posterior, and drills the weakest thing they are ready for. The interesting
property, and the reason it earns a row here: four of the five item kinds are
graded by ARITHMETIC with no model in the loop at all (`apps-store/tuition/
backend/src/grade.rs`, with a hand-rolled fixed-point decimal so an item
expecting 0.3 does not mark a correct 0.3 wrong), and the one kind a model does
mark shows the rubric it was marked against.

Every seam is generic: `/api/tuition/*` is a `public_mount` sidecar behind the
ext-proxy, the agent/workflow surface is the manifest's own `mcp_servers` entry,
and the Study-mode capture is an ordinary `contributes.turn_hooks` entry whose
body is embedded in `builtin_code::BUILTIN_CODE_FILES`.

`storage:kv` appears in BOTH the sidecar's `host_api.grants` and the top-level
`permission_grants`, and it is load-bearing rather than incidental: the turn
hook runs in a sandbox with no HTTP and cannot call the sidecar, so the two hand
work to each other through Core's own KV. One grant without the other 403s at
runtime with nothing at parse time to say why.
```

## `apps-store/expenses/manifest.json`

```text
Expenses — the local-first ledger app. Its agent and companion share the
`ryu-expenses` sidecar through the generic `app:http` bridge; the agent-facing
tool surface is the manifest-owned `expenses` MCP server. It is opt-in and
carries no Core-specific route or client implementation.
```

## `apps-store/family/manifest.json`

```text
Family — the shared family hub (dates and reminders, lists and chores,
wishlists, gift ideas). Same opt-in posture as Expenses: one `ryu-family`
sidecar behind the generic `app:http` bridge plus a manifest-owned `family`
MCP server, with no Core-specific route, client, port, or capability.
```

## `apps-store/places/manifest.json`

```text
Places — a shared family map of places to visit and places been. Every seam
is generic: `/api/places/*` is a `public_mount` sidecar behind the ext-proxy
(Core stamps the caller id that tells family members apart), the agent
surface is the manifest's own `places` MCP server, and the Companion's only
CSP widening is the OpenFreeMap tile host. Opt-in like Expenses.
```

## `apps-store/decks/manifest.json`

```text
Decks — hardware control surfaces (USB HID decks, MIDI controllers, game
controllers, keyboards and the Touch Bar) driven by the `ryu-decks` sidecar.
Every seam is generic: `/api/decks/*` is a `public_mount` behind the ext-proxy,
a press raises the app's own declared `hook_events` through `events.emit`, and
an "ask an agent" key goes through `chat.startTurn` (and so through Approvals).
Beyond these two manifest rows Core holds only its Core-tier id.
```

## `apps-store/news/manifest.json`

```text
Wire — a personal newsroom. Pulls feeds in on a schedule, collapses the same
story across every outlet covering it, writes a brief from those clusters, and
fires watches on a burst it can explain. Ingest, dedupe (URL canonicalization
plus a banded 64-bit SimHash), clustering, the hour-of-day burst test, the
boolean topic grammar and the ranking are all deterministic and offline; a model
writes only the brief prose and a neutral cluster title.

Its `news.search` MCP tool is the reason this is more than a reader: it queries
the user's OWN vetted corpus with no web request at all, so an agent can ground
an answer in the sources they chose rather than in whatever a fresh search
returns. Same generic seams as `tuition` above, with the KV handoff running the
other way — the sidecar publishes a ranked snapshot the `pre_user_turn` hook
reads.
```

## `apps-store/subtitles/manifest.json`

```text
Subtitles — pick a video on this machine, transcribe it, translate the
transcript, and write a timed `.srt`/`.vtt` beside the file. Same zero-coupling
posture as Outpost: the whole pipeline (container demux, the 16 kHz downmix,
the windowed whisper pass, the translation call, cue layout, the job queue)
lives out-of-process in the `ryu-subtitles` sidecar on 8013, and Core reaches
`/api/subtitles/*` through the generic ext-proxy `public_mount`. Core links no
subtitle code and the crate does not path-depend on `apps/core`.

Both model hops are LOCAL by default and that is the point of the app: the
transcription goes through the extracted `ryu-stt` crate to local whisper.cpp,
and the translation goes to the local gateway's on-device model — so a node
with no provider configured still subtitles a film, and a file the user has not
shared with anyone stays that way.

Its client surface IS a full-page Companion (`ui_format:"html"`, Path B)
driving the sidecar through the `subtitles:crud` bridge forwarder, so it ships
a UI bundle and DOES need a `plugins::seed` row. OPT-IN: not in
`CORE_PREINSTALLED`, so a normal install never spawns the sidecar unless a user
enables the app.
```

## `plugins-store/lsp/clangd-lsp/manifest.json`

```text
── Language-server plugins: one per language, mirroring Claude Code ──────

These twelve are the `contributes.lsp_servers` binding of Anthropic's
official code-intelligence plugins (`anthropics/claude-plugins-official`),
so the same config body loads in either host. Each is CONFIG ONLY — it
declares how to reach a language server and never bundles the binary; a
`command` that is not on PATH is a graceful skip with a visible reason.
`crate::lsp` arbitrates the enabled ones into the managed Pi's
`ryu-lsp.json`, which is what activates the `ryu-lsp.ts` binding's tools.

Community-tier and OPT-IN — deliberately absent from `CORE_PLUGINS` and
`CORE_PREINSTALLED`. An enabled LSP plugin puts its server into the managed
Pi's config (spawned lazily on the first touched file), so seeding all
twelve on a fresh install would write a twelve-server table nobody asked
for. The user enables the one language they actually use.
```
