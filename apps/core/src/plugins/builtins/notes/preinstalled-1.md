# Pre-installed plugins: why each row is there (part 1 of 2)

These comments stood above and between the rows of `CORE_PREINSTALLED` in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the rows in
`builtins.rs` and moved the comments here word for word (the comment markers are
stripped, nothing else changed). The first block is the doc comment of the list. Each
other block stands under the row it stood above, in the order of the list.

When you add a row, write its reason here, under a heading with the row's text.

## Doc comment of `CORE_PREINSTALLED`

```text
The subset of [`CORE_PLUGINS`] that is **pre-installed** on a fresh install
(seeded enabled at startup when the install has no prior record). The
opt-in Core plugins (firewall/routing/sandbox/headroom) are deliberately
excluded — they only activate when the user enables them.

The chat turn-hook plugins (`goal`/`proof`/`double-check`/`chat-title`) ship
pre-installed so their features (persistent goals, proof-of-work verification,
answer review, progressive chat titles) work on **every surface** with zero
setup, exactly like the built-in chat commands they replaced. This is only
affordable because each declares a cheap `match` pre-gate (see
[`crate::plugin_manifest::HookMatch`]) — for `chat-title`, a reply cadence
over its preferences: an idle hook costs a flag/prefix check, one KV read or
a few preference reads, never a sandbox spawn when matched out. They stay real, swappable plugins —
a user can disable any of them, and the fixture is the reference a third
party can fork.
```

## `PROJECTS_PLUGIN_ID`

```text
Projects are the top of the Projects › Bots/Groups › Sessions hierarchy:
the desktop's Projects sidebar section, the onboarding "Create your first
project" step and every project main thread come from this app, so a fresh
node needs it enabled. Its `ryu-projects` sidecar ships in every release
bundle (`release.yml` sidecar_bins), so seeding it never offers a dead app.
```

## `WHATSAPP_PLUGIN_ID`

```text
WhatsApp is a zero-process workspace entry over the already-shipped channel
control plane. Pre-installed makes its contributed tab visible without starting
anything or requesting credentials until the user opens the setup form.
```

## `@ryu/rules`

```text
Rules are configuration, not an optional side effect: a fresh node should
honor Ryu agent rules and compatible project rule files immediately. The
per-agent preference still lets users disable injection or bound its turns.
```

## `@ryu/pi-shell`

```text
Background bash + sub-agents for the managed Pi agent. Pre-installed because
Core shipped both unconditionally before they became plugins; the win of the
move is that they are now DISABLE-able, not that they are off. Turning either
off takes effect in a new chat (Pi reads its extensions at process start).
```

## `@ryu/pi-monitor`

```text
`monitor` for the managed Pi agent. Pre-installed for the same reason the
other two are: it is a first-class capability (Claude Code's Monitor, ported
from scratch) that the flagship agent simply should have; a fresh install
that defaulted it off would quietly lack the one tool this plugin exists to
add. Toggling it off takes effect in a new chat (Pi reads its extensions at
process start), exactly like its siblings.
```

## `@ryu/pi-copy`

```text
`copy_paste` for the managed Pi agent. Pre-installed because it is a default
file tool: without it the flagship agent can only move text by retyping it,
which wastes output tokens and lets weaker local models mangle the block.
Toggling it off takes effect in a new chat, exactly like its siblings.
```

## `@ryu/ghost`

```text
The pre-installed tool apps — record seeded enabled on a fresh
install so they show up like the auto-downloaded default models. The actual
process runs through its own sidecar/MCP lifecycle; enabling the record just
makes it a first-class, governed, disable-able App. The pure sidecar-backed
ones (ghost/agentbrowser) declare no runnables, so seeding never double-lists
their tools. `spider` and `shadow` are the declarative exceptions whose
manifests CARRY tool runnables as the sole owner: spider a `command` crawl
tool, shadow four `http` tools reaching the Shadow sidecar through Core's
`/api/shadow/*` proxy (its native `sidecar/mcp` providers were deleted).
Seeding the record enabled is exactly what surfaces those tools — no
double-listing, since nothing else owns them. (`@ryu/browser` carries the
same shape — seven `http` runnables that give `browser.control` registry tool
ids to bind to — and is seeded too; see its entry further down for the
release-asset condition that depends on.)

CAVEAT this list cannot fix on its own: seeding is what surfaces those tools,
so a pre-installed app whose PROCESS cannot start ships tools that fail on every
call. `ghost` and `shadow` were in that state: their downloaders resolve
`amajorai/{ghost,shadow}/releases/latest/download/<bin>-<platform_tag>.tar.gz|.zip`,
but the satellites' dispatch-only release workflow was never dispatched, so the
train-tag releases carried notes and no archives. `mirror-releases.yml`
(`satellite-sources` + `satellite-binaries`) now refreshes both satellites from
the tag, dispatches their builds and fails the run unless every archive and
`.sha256` exists. Removing them from here was never the fix (ghost is the
`"default": true` provider of `computer.control`). A host outside
`sidecar::tools::SATELLITE_ARCHIVE_PLATFORMS` is refused with an error naming its
platform and the `RYU_*_RELEASE_URL` override; ghost/shadow are built-in
`impl Sidecar`s, so `manifest_sidecar::missing_sidecar_binary_reports` (which
covers manifest `local` sidecars) does not include them.
```

## `@ryu/exa`

```text
Expect and Agentation launch third-party npm MCP servers. They remain
Core-tier and can be enabled explicitly, but must not execute mutable
registry code just because a node was freshly installed.
`exa` is pre-installed so the `web.search` toolkit has a provider out of the
box. Without this the capability had ZERO enabled providers on a fresh
install, and because the read model derives its capability list from the
ENABLED set, the whole toolkit vanished: no `web.search` tool for agents
and no row in the node selector, so nothing pointed at the Store either.
`web.extract` / `web.crawl` only escaped that because `spider` happens to be
pre-installed. Declaring `"default": true` in exa's manifest does NOT fix it —
that only breaks ties among ALREADY-ENABLED providers, it never installs
anything.

Safe to ship on because exa is the one search provider seeded by default:
its binding falls back to Exa's public MCP endpoint when no
`RYU_EXA_API_KEY` is set (see fixtures/exa.manifest.json). Parallel also
supports anonymous search, but stays opt-in because its extraction provider
is BYOK-only and it must not become a second default.
```

## `@ryu/cloud-search`

```text
Ryu Cloud hosted search is seeded so it is selectable in the `web.search`
layer picker without a Store install. It declares no `default`, so exa stays
the bound provider until the user switches. Off Ryu Cloud it returns a
readable `available: false` instead of erroring.
```

## `@ryu/docs`

```text
`docs` is pre-installed so every agent can look up Ryu documentation without
leaving the chat. Unlike its sibling pre-installed tool apps it needs no
binary and no key: the MCP server is REMOTE (`https://docs.ryuhq.com/mcp`),
so registration never depends on a probe and the tools are simply there
whenever the docs site is reachable — a fail-open read of a public site,
the same posture as `web_fetch`.
```

## `COMPOSIO_CONNECT_PLUGIN_ID`

```text
Composio Connect is a remote OAuth MCP server. The plugin is registered on
a fresh install, but no provider token exists until the user explicitly
connects an identity profile from Marketplace → Connections.
```

## `BROWSER_PLUGIN_ID`

```text
@ryu/browser is pre-installed again, so the workspace Browser tab uses the
real-Chromium sidecar out of the box. It was removed once because membership
here is platform-blind and no release published an asset its `local` sidecar
could install on every platform the desktop ships — a seeded-enabled record
with an uninstallable binary made the desktop's `BrowserTabPanel` drop its
working iframe fallback for a permanent "Browser sidecar unreachable (502)".

What now ships (private `release.yml` `browser` job, all required by the
publish gate, each with a `.sha256`):
 - `ryu-browser-linux-x86_64` (AppImage; the manifest sets
   `APPIMAGE_EXTRACT_AND_RUN=1` for hosts without libfuse2) and
   `ryu-browser-windows-x86_64.exe` (portable exe) — single spawnable files
   under the `<command>-<platform_tag>[.exe]` name;
 - `ryu-browser-macos-aarch64.tar.gz` and `ryu-browser-macos-x86_64.tar.gz` —
   the ad-hoc-signed `.app`, installed through the manifest's
   `process.bundles` entries (verified, safely extracted, atomically
   installed by `sidecar::bundle_install`, then the declared entrypoint
   inside the `.app` is spawned). A macOS Electron app cannot be one file.

Keep it here only while that holds for EVERY desktop platform:
`tools/satellite-binary-contract.test.mjs` pins the manifest bundles, the
staged names and the publish gate together. The sidecar is `lazy`, so a
headless node pays nothing until something actually uses the browser.
```

## `RAG_PLUGIN_ID`

```text
NOTE: @ryu/mail is intentionally NOT pre-installed. It is sidecar-only now
(the in-process path was deleted, Track C). The release now builds + ships the
`ryu-mail` binary alongside the other 10 sidecar bins (see
`.github/workflows/release.yml`), so the old "binary not yet shipped" blocker is
gone; mail is kept OPT-IN by product choice (an unconfigured inbox should not
surface on a fresh install). Stays in CORE_PLUGINS (installable/enable-able); a
dev build can also put it on PATH / set RYU_MAIL_BIN. See
docs/platform-decomposition-handoff.md.
RAG — pre-installed so retrieval works out of the box; requires `engines`
(the embed sidecar), which the capability graph pulls in + protects.
```

## `@ryu/auto-expand`

```text
Auto-expand ships pre-installed so its composer toggle + `/expand` command are
available with zero setup; the flag/command `match` gate makes it free when
the toggle is off and no `/expand` is used (no sandbox spawn on idle turns).
```

## `MARKITDOWN_PLUGIN_ID`

```text
`markitdown` is pre-installed so the `document.parse` capability has a provider out
of the box — the same argument as `exa` above, and for the same mechanical
reason: the read model derives the capability's provider list from the ENABLED
set, so with every parsing backend not pre-installed the capability has zero providers
on a fresh install and `crate::document_parse` silently falls back to its
built-in floor (plain-text/markdown only). Every PDF, DOCX and XLSX a user
uploads would ingest as unreadable bytes, with nothing in the UI pointing at the
Store. Declaring `"default": true` in markitdown's manifest does NOT fix that on
its own — as the exa note says, the default flag only breaks ties among
ALREADY-ENABLED providers, it never installs anything. This line is what
installs it.

markitdown specifically because it is the only one of the five that is cheap
enough to seed: a small pure-Python install with no native toolchain and no model
download. `unstructured` / `docling` / `mineru` stay not pre-installed (see the note
below) — a user who wants OCR or layout-aware PDF extraction enables one from the
Store, and the `"default": true` flag then keeps markitdown bound unless the user
explicitly rebinds via `/api/documents/backends`.

CONSEQUENCE, deliberate (same shape as `learning` below): pre-installed ⇒
`is_uninstall_protected`, so the default parser can be DISABLED but never
uninstalled, and a user who had uninstalled it gets it back once on the next
boot. That is the intended posture — the capability should always have a
provider record to bind or rebind to.

Its sidecar is `lazy: true`, so this seed only REGISTERS the sidecar (claims the
port, `server::mod`'s register-only branch); the venv/pip provisioning runs on
the first parse, not at boot. A fresh install therefore boots clean even before
the sidecar's release tarball exists — the failure, if any, surfaces as a 503
`provider_warming` on the first parse, never as a broken startup.
```

## `SPACES_PLUGIN_ID`

```text
NOTE (not pre-installed apps): whiteboard / canvas / finetune / unstructured /
docling / mineru / meetings / quests / approvals / healing / monitors /
workflows / activity / timeline / skill-editor are intentionally NOT pre-installed —
they stay installable + enable-able from the Store (still in CORE_PLUGINS), but a
fresh install ships them OFF so the sidebar/App surface isn't pre-loaded with
every feature.

Not pre-installed has one posture: no lifecycle record is created on a fresh store.
An explicit `lifecycle::install_app` carries any compiled-in companion bundle,
so there is no reason to create a disabled row merely to hold build content.
Spaces stays pre-installed (it is a shared dependency, not a leaf feature).
```

## `SKILLS_PLUGIN_ID`

```text
REMOVED from the pre-installed set: research / dashboards / teams / clips / recipes.

These five were pre-installed for a reason that expired. They began as
*governance shells* — the code was in-crate and always ran, and the record
only gated the `/api/<feature>/*` routes, so seeding them enabled preserved
behaviour that already existed and cost nothing. The decomposition then moved
every one of them OUT of process: each is now a `public_mount` sidecar
(`ryu-research`, `ryu-dashboards`, `ryu-teams`, `ryu-clips`, `ryu-recipes`)
reached through the generic ext-proxy. Pre-installed stopped meaning "a route
that was already live stays live" and started meaning "spawn five binaries",
and nobody moved the membership when the mechanism moved underneath it.

Both halves of what that produced were reported, repeatedly:

 - **"I wiped everything and they are all installed again."** They were —
   `seed_preinstalled` writes an ENABLED record for every id here on a store
   with no rows, which is exactly the state a node reset leaves behind. So
   the reset "did nothing" for five apps the user had already uninstalled,
   and `is_uninstall_protected` keys off `is_preinstalled`, which meant the
   Store would not let them be uninstalled in the first place.
 - **"app sidecar binary is not installed."** `manifest_sidecar` reports that
   (correctly) whenever a `local` sidecar's `<command>-<os>-<arch>` release
   asset cannot be resolved. Seeding an app enabled is what makes Core try,
   so five apps the user never asked for produced a spawn error each, on
   every boot, in a state the user had no obvious way to leave.

This is the argument that once demoted `@ryu/browser` (see its entry above),
reached from the other direction: browser was demoted while its binary did not
ship on every platform, these
five because they should not have been pre-installed once they grew binaries
at all. Nothing here is deleted — all five remain Core-tier and installable
in `CORE_PLUGINS`, one click from the Store, with `clips`→`shadow` and
`recipes`→`ghost` still satisfied by their pre-installed deps.

Migration v5 removes the records that the old pre-installed seed already wrote on
existing machines — without it this change would only ever reach installs
that have not booted.
`skills` stays pre-installed (a shared capability). `quests`/`approvals`/`healing`
are not pre-installed (see the note above) — `healing` requires `approvals`, so it
leaves the pre-installed set with its dep, never orphaned.
```
