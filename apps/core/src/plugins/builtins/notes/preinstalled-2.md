# Pre-installed plugins: why each row is there (part 2 of 2)

These comments stood above and between the rows of `CORE_PREINSTALLED` in
`apps/core/src/plugins/builtins.rs`. The file was far over the 20,000 bytes that
`tools/check-file-limits.mjs` allows, so the file split of 26 Nov 2026 left the rows in
`builtins.rs` and moved the comments here word for word (the comment markers are
stripped, nothing else changed). The first block is the doc comment of the list. Each
other block stands under the row it stood above, in the order of the list.

When you add a row, write its reason here, under a heading with the row's text.

## `LEARNING_PLUGIN_ID`

```text
`learning` is pre-installed because its manifest is the SOLE home of the two
consent switches (`learning.skills-enabled` / `learning.enabled`), registered
via `contributes.settings_tabs` — a not pre-installed record would hide the control
while the thing it governs kept running. The path that makes that concrete is
the scheduler's `JobTarget::LearningCycle`: it calls `run_skills_pass` BEFORE
any training check, and that pass is gated only on `learning.skills-enabled`
(default ON) — so on a stock install it synthesizes skills from real
conversations, record or no record, since only the HTTP surface is AppGated
(see `server::learning_routes`). The `ExperienceStore` write is the weaker
half of the argument: it is record-independent too, but gated on
`learning.enabled` (default OFF) and reached only from the explicit
thumbs-up/down feedback path.
Memory is pre-installed for fresh installs so onboarding can materialize the
first user/org profile immediately. Existing explicit disabled records are
still authoritative in `seed_preinstalled`, and the profile job enables
long-term memory only after the onboarding consent step.
CONSEQUENCE, deliberate: pre-installed ⇒ `is_uninstall_protected`, so Learning can
no longer be uninstalled by anyone, and a user who HAD uninstalled it gets it
back once — installed and enabled — on the next boot after upgrading, because
uninstall removes the record and the seeder only skips ids that still have one.
That lands them in the posture this list intends (consent switch present), and
a "stay uninstalled" tombstone does not exist in the store to honor instead.
```

## `HARDWARE_PLUGIN_ID`

```text
`monitors` is not pre-installed (see the note above). `hardware` stays pre-installed.
```

## `AGENTS_PLUGIN_ID`

```text
`workflows` is not pre-installed (see the note above). `agents` stays pre-installed and
is LOAD-BEARING (see `LOAD_BEARING_PLUGINS`) — chat depends on the agent list.
```

## `MEMORY_PLUGIN_ID`

```text
The W0 data-path shells that stay pre-installed so their always-on routes stay
reachable after gating (see CORE_PLUGINS). Neither has a `requires` edge.

Memory is pre-installed for fresh installs so profile bootstrap can write and
recall durable user/org facts immediately. `seed_preinstalled` still honors an
existing explicit disabled record, preserving a user's previous choice.
```

## `@ryu/dictation`

```text

NOTE: `predict` is deliberately absent — it is in CORE_PLUGINS but stays OPT-IN
(NOT pre-installed). Enabling the Predict plugin flips the system-wide autocomplete
brain ON (`main.rs` seeds `predict::set_enabled(rec.enabled)` at boot),
which sends text from arbitrary apps to a model; the codebase ships it OFF by
design (fixture note + `predict::ENABLED = AtomicBool::new(false)`). Gating its
`/api/predict/*` routes on the opt-in app breaks no working install: the brain is
already not pre-installed, so any install where predict actually works already has the
record enabled → the gate passes. Pre-installed would be a privacy regression.

Dictation is pre-installed: it was previously hardcoded into Island with
enabled-by-default prefs. Seeding the plugin enabled preserves that UX while
making the plugin the single switch (synced into the `dictation` pref blob).
```

## `WEBHOOKS_PLUGIN_ID`

```text
W7: the webhooks companion, pre-installed so it is present on every fresh install
(the page it replaced was always-on). No `requires` edge; not a route gate.
```

## `CALENDAR_PLUGIN_ID`

```text
W7: the calendar companion, pre-installed so it is present on every fresh install
(the page it replaced was always-on). No `requires` edge; not a route gate.
```

## `HELP_CENTER_PLUGIN_ID`

```text
Help Center is pre-installed so the Space-backed support workspace is present
on a fresh install. Its `requires` edge is satisfied by the pre-installed Spaces app.
```

## `SITES_PLUGIN_ID`

```text
Sites is pre-installed as the first-party public-edge control surface. The
local companion is honest about preview-only state; managed routing and
quotas remain control-plane-owned.
```

## `FORMS_PLUGIN_ID`

```text
Forms is pre-installed as the first-party form editor and response inbox.
Its respondent routes are declared by the app manifest and generic proxy.
```

## `CHAT_BROADCAST_PLUGIN_ID`

```text
Chat Broadcast is pre-installed because it is a zero-process desktop
companion and its explicit confirmation is the user-controlled send gate.
```

## `LAYERS_PLUGIN_ID`

```text
`activity` / `timeline` / `skill-editor` are not pre-installed (see the note above).
Settings-only shell for the swappable layers. Pre-installed because a settings
surface the user cannot reach is not a setting; it contributes no runnables,
gates no route, and spawns no process, so enabling it costs nothing.
```

## `OUTPUT_STYLES_PLUGIN_ID`

```text
The twelve built-in personality profiles. Same shape as `layers` directly above —
a catalog whose options the user cannot reach is not a catalog — and the same
zero cost: no runnables, no route gate, no process. `contributes.output_styles`
and the Store tab are both served enabled-filtered, so this line is what makes
the feature visible at all. Enabling it changes nothing about what RUNS: the
every agent defaults to its own voice, so every turn's prompt stays byte-identical
until an agent is assigned one (asserted by `no_output_style_leaves_the_acp_preamble_byte_identical`).

CONSEQUENCE, deliberate: pre-installed ⇒ `is_uninstall_protected`, so the built-in
styles can be DISABLED but not uninstalled. Correct here — they are the picker's
stock options, and a user-authored style lives on disk under the user root, not
in this package, so uninstalling would never have been how you get rid of one.
```
