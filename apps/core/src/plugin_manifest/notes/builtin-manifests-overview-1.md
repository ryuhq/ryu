# Built-in manifests: overview (part 1 of 2)

This doc comment stood above the built-in manifest lists in
`apps/core/src/plugin_manifest/mod.rs`. It alone was larger than the 20,000 bytes that
`tools/check-file-limits.mjs` allows per file, so the file split of 26 Nov 2026 moved it
here word for word (the `///` markers are stripped, nothing else changed). The rows it
describes are in `mod.rs` (the test only list `BUILTIN_MANIFESTS`) and in
`builtin_manifests_runtime.rs` (the production lists).

```text
Built-in plugin manifests compiled into the binary, always present regardless of
whether the user has a `~/.ryu/plugins/` directory.

(`sample.manifest.json` — the Research Assistant demo — is kept as a test-only
fixture and is deliberately NOT shipped as a built-in.)
- `spider.manifest.json` — Spider web crawler tool. A fully declarative
  `command` plugin (Core-tier, pre-installed): its single runnable IS the crawl
  tool, backed by a BYO `spider` CLI reached through the command-tool
  allowlist. The native `sidecar/mcp/spider.rs` provider was deleted, so the
  fixture is the SOLE owner of the tool (see the exception note below).
- `ripgrep.manifest.json` — the exact local-search sibling of `spider` and
  `rtk`: two fixed `command` tools backed by the BYO `rg` binary, with no
  bundled MCP server or Core Rust provider. Its arguments are paths and
  regular expressions only; the command tool passes them as an argv array.
- `scrapling.manifest.json` — Scrapling adaptive page extraction (BYO local
  install, no API key). The THIRD `web.extract` provider, `selectable` and
  claiming no `default` (`spider` keeps it). Three things about it are
  deliberate and each is silent if reverted:
  1. It is **MCP-backed with empty `runnables`** — its tools come from
     `scrapling mcp`, so the verb binds `web.extract` to `scrapling.get`
     exactly as `agentbrowser` binds `browser.*`. Capability providers are not
     required to be manifest runnables; nothing in `resolve_verbs` reads them.
  2. It is **Core-tier but NOT in `CORE_PREINSTALLED`**. Core-tier is a
     requirement, not a promotion: `may_register_mcp_servers` auto-allows
     manifest `mcp_servers` for Core-tier packages, while a Community-tier
     plugin needs the approved `mcp:server` grant — off the Gateway's default
     allowlist and in a reserved namespace, so operator-only. A Community-tier
     Scrapling would register nothing and be dead on arrival. It stays opt-in
     because it needs a `pip install "scrapling[ai]"` the user must perform,
     the same reason the BYOK search providers are opt-in.
  3. It maps the verb through an **adapter, not a `response` map**, for two
     shape facts verified against a live server rather than the docs: an MCP
     `tools/call` answer is the transport envelope (`{content, structuredContent,
     isError}`), and `ResponseModel.content` is an ARRAY of chunks with empty
     entries. The canonical `content` is a string and `map_item` copies a located
     value verbatim — it has no join — so the flattening lives in the one provider
     whose quirk it is, exactly as `firecrawl` collapses its `metadata.title`
     array. The adapter also passes an `isError`/untyped answer through under
     `raw`, which is what keeps a broken install visible: Scrapling declares
     `mcp>=1.27.0` unbounded and `mcp` 2.x renamed `mcp.server.fastmcp`, so
     `scrapling mcp` crashing on import is reachable, not hypothetical.
  It deliberately does NOT provide `web.crawl`: only Scrapling's Python `Spider`
  class follows links and MCP does not expose it (the `bulk_*` tools fetch a URL
  list you already have). Same reasoning as `firecrawl`'s absent crawl entry — a
  partial `tools` map would join resolution and could win the pick away from
  `spider`, silently killing a layer that works. Absent, not empty.
- `zvec-grep.manifest.json` — zvec-grep's local-first hybrid workspace search.
  It is an opt-in Core-tier MCP plugin whose pinned `npx` stdio bridge starts
  or reuses the upstream daemon and exposes its default indexed-search tool.
- `agentbrowser.manifest.json` — Agent Browser web-browsing tool (system plugin, npx MCP-backed).
- `exa.manifest.json` — Exa neural search tool plugin (U040, BYOK). Provides the
  selectable `web.search` capability and is its declared default.
- `layers.manifest.json` — settings for the swappable capability layers. Owns the
  `layer.<capability>.default.<arg>` preferences the capability tool facade merges
  under every verb call. Deliberately NOT attached to any one provider: the
  defaults apply whichever provider is selected, so hanging them off `exa` would
  make them vanish the moment the user swapped to `tavily`.
- `tavily.manifest.json` — Tavily search+extract tool plugin (BYOK). The second
  provider of `web.search`, which is what makes the layer demonstrably swappable:
  selecting it re-points the stable `web.search` tool without changing the id or
  schema an agent sees.
- `brave.manifest.json` — Brave Search tool plugin (BYOK). A third `web.search`
  provider, and the one that proves the capability SPLIT was right: Brave's API is
  search-only, so it declares `web.search` and neither `web.extract` nor
  `web.crawl`. Its single tool is a GET whose arguments become query parameters,
  so the verb binding renames the canonical `query`/`limit` onto Brave's real
  query params `q`/`count`.
- `serper.manifest.json` — Serper Google-results tool plugin (BYOK, paid/credit-metered).
  A `web.search` provider whose value is that the results are Google's own, and a
  `web.extract` provider through a SEPARATE host: search is `POST
  google.serper.dev/search`, scraping is `POST scrape.serper.dev` with no path at
  all, so the manifest carries two egress grants rather than one. Neither of
  Serper's argument names is canonical — the query is `q` and the result count is
  `num` — so both are renamed in the verb binding. The extract binding declares
  `response.fields` but NO `results` path on purpose: a scrape answers with a
  single record (`text` / `markdown`), not an array, which the contract reads as
  "the response itself is the record".
- `parallel.manifest.json` — Parallel search+extract tool plugin (optional BYOK,
  with anonymous search). An additional `web.search` provider, and the second
  shipped provider after `exa` that works with no credential: Parallel publishes a
  public Search MCP endpoint
  (`search.parallel.ai/mcp`) alongside the keyed REST API, so the manifest
  carries two egress grants and the verb goes through an ADAPTER that falls
  back keyed → keyless, exactly as `exa` does. Unlike exa's, that endpoint is
  stateless plain JSON-RPC — no `initialize`, no session, no SSE and no
  `Accept` header — so the adapter reads `result.structuredContent` instead of
  parsing an event-stream frame. Three further things force the adapter:
  Parallel search takes an `objective` AND `search_queries`, so ONE canonical
  `query` has to fan out to two args; its request bodies are
  `additionalProperties: false` and expose NO result-count knob, so `limit` is
  applied client-side; and each result's `excerpts` is an ARRAY of markdown
  blocks where the canonical `snippet` is a string. `web.extract` needs none of
  that and binds declaratively, asking for `advanced_settings.full_content` so
  the per-URL record carries one markdown string.
- `deepseek.manifest.json` — DeepSeek Search / Fetch tool plugin (BYOK, billed per
  successful request). A `web.search` and `web.extract` provider on ONE host
  (`api.deepseek.com/v1/tools/{search,fetch}`), both bound declaratively: search
  renames `limit` → `count` and maps the model-readable `summary` onto the
  canonical `snippet`; fetch drops `format` (always markdown) and, like Serper's
  scrape, declares no `results` path because it answers with one `{title,
  content}` record. Its key is `RYU_DEEPSEEK_API_KEY`, deliberately not the model
  provider's `DEEPSEEK_API_KEY`, so configuring chat models never turns on a
  billed search layer.
- `cloudflare-search.manifest.json` — Cloudflare Web Search tool plugin (BYOK
  token, billed per request to the account's AI Gateway credits). A `web.search`
  provider only, bound declaratively on ONE host
  (`POST api.cloudflare.com/client/v4/accounts/{account_id}/ai/websearch`). The
  account is a PATH parameter, so the binding fills it from a plain `pref:`
  (`cloudflare-search.account-id`) the way `honcho` fills its workspace; the
  search engine, the provider-key alias and the nested `options.gateway.id` come
  from `pref:` tokens too, and a blank one drops its argument so the tool's
  `body_defaults` supply the `default` gateway Cloudflare requires. `limit` is
  clamped to 1-10 because Cloudflare answers 400 above 10. Its tool slug is
  `cloudflare_search.search`, not `cloudflare.*`, which is the namespace of the
  external Cloudflare Browser Run plugin.
- `ghost.manifest.json` — Ghost desktop-automation MCP tool (system plugin, cross-platform).
- `shadow.manifest.json` — Shadow screen/audio capture + semantic memory (system plugin, cross-platform).

The two sidecar-backed system tools (`agentbrowser`, `ghost`) declare an
**empty** `runnables` list on purpose: their tools are owned by the stdio MCP
server each declares under `mcp_servers` in its own fixture (`ghost` → the
`~/.ryu/bin/ghost mcp` binary; `agentbrowser` → `npx -y agentbrowser`),
registered into the MCP registry on activation by
`sidecar/mcp/register_manifest_mcp_servers` (they moved off the former
hardcoded `sidecar/mcp/mod.rs::builtin_servers`). `scrapling` shares that
empty-runnables shape for the same reason — its tools come from `scrapling mcp` —
but it is NOT a system plugin: there is no sidecar and no Core-managed process,
only a BYO binary Core launches on demand. The plugin record is the
install/enable/tier **governance shell** around that provider; declaring the
tools again here would double-list every one as an `app.<slug>` alias
(`fire_activation_event` → the Tool handler in `server/mod.rs`). Do not
re-add tool runnables to these fixtures.

EXCEPTION: `spider`, `rtk`, `ripgrep`, `advisor` and `shadow` CARRY their tool runnables,
because their Rust providers were deleted — the fixture is the only owner, so
there is nothing to double-list. The "no runnables" rule above exists solely to
avoid double-listing a provider-owned tool; it does not apply once the provider
is gone. `spider`/`rtk`/`ripgrep` are declarative `command`-backend tools; `advisor`
(`advisor.consult`) and `shadow` (`shadow.search`/`semantic_search`/`timeline`/
`recent_context`) are declarative `http`-backend tools reaching Core loopback
bridges (`/api/advisor/consult` and the `/api/shadow/*` proxy). `spider`/`rtk`
are reached through the
command-tool allowlist.
- `headroom.manifest.json` — Headroom gateway egress compression (a `compression` Policy runnable, #425).
- `firewall.manifest.json` — Gateway firewall on/off Policy plugin (#447, Core-tier, opt-in).
- `routing.manifest.json` — Smart (classifier) routing on/off Policy plugin (#447, Core-tier, opt-in).
- `sandbox.manifest.json` — Wasmtime ephemeral sandbox on/off Policy plugin (#448, Core-tier, opt-in).
- `engines.manifest.json` — Local engine bindings (llama.cpp + embeddings) as a pre-installed Core plugin (#448).
- `durable.manifest.json` — Durable workflow execution engine as a pre-installed Core plugin (#448 dogfood).
- `predict.manifest.json` — System-wide predictive typing on/off (a `predict` Policy runnable; Core-tier, opt-in). The plugin is the single switch for the `/api/predict/*` brain.
- `firecrawl.manifest.json` — Firecrawl search+scrape tool plugin (BYOK, v2 API).
  A third provider of `web.search` and `web.extract`, claiming `default` on
  neither (`exa` owns the former, `spider` the latter). It deliberately does NOT
  provide `web.crawl`, even though Firecrawl has a crawl endpoint: `POST
  /v2/crawl` is ASYNCHRONOUS — it answers `{success, id, url}` and the pages only
  arrive from a second `GET /v2/crawl/{id}` poll. A declarative `http` tool is one
  request with no polling loop, so binding `web.crawl` to it would hand the model
  a job id where the verb promises page content. Declaring the capability with a
  partial `tools` map would be worse still: the entry would join resolution for
  `web.crawl` and could win the pick away from `spider`, silently killing a layer
  that currently works. Hence the entry is absent rather than empty.
```
