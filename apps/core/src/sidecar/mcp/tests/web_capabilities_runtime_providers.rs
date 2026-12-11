//! The marketplace web providers the canonical web matrix
//! (`web_capabilities_runtime`) hydrates, and what each one must send to and
//! answer from the loopback fixture for every canonical verb it declares.
use serde_json::Value;

/// The page every search result names and every extract and crawl fetches.
pub(super) const PAGE: &str = "https://fixture.invalid/page";
/// The account `cloudflare-search` reads from its plain preference. It fills the
/// `{account_id}` path segment of the Cloudflare Web Search URL.
pub(super) const CLOUDFLARE_ACCOUNT: &str = "0123456789abcdef0123456789abcdef";
/// Each provider package directory under `plugins-store/plugins`, with its
/// authored manifest compiled in.
pub(super) const PACKAGES: &[(&str, &str)] = &[
    (
        "brave",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/brave/manifest.json"),
    ),
    (
        "exa",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/exa/manifest.json"),
    ),
    (
        "tavily",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/tavily/manifest.json"),
    ),
    (
        "firecrawl",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/firecrawl/manifest.json"),
    ),
    (
        "serper",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/serper/manifest.json"),
    ),
    (
        "parallel",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/parallel/manifest.json"),
    ),
    (
        "deepseek",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/deepseek/manifest.json"),
    ),
    (
        "cloudflare-search",
        include_str!("../../../../../../generated/ryu-runtime/plugins-store/plugins/cloudflare-search/manifest.json"),
    ),
];

/// The environment variable a package names in its `secret_headers`. Cloudflare
/// calls its credential an API token, and `cloudflare-search` uses the name the
/// `cloudflare-clef` plugin already uses for the same kind of token.
pub(super) fn secret_env(package: &str) -> String {
    match package {
        "cloudflare-search" => "RYU_CLOUDFLARE_API_TOKEN".to_owned(),
        other => format!("RYU_{}_API_KEY", other.to_uppercase()),
    }
}

pub(super) fn cases() -> Vec<(&'static str, &'static str, &'static str, Value, Value)> {
    let mut cases = Vec::new();
    for (package, path, body, query) in [
        (
            "brave",
            "/brave/brave.search/res/v1/web/search",
            Value::Null,
            serde_json::json!({"q":"fixture","count":"2"}),
        ),
        (
            "exa",
            "/exa/exa.search/search",
            serde_json::json!({"query":"fixture","numResults":2,"contents":{"text":true}}),
            Value::Null,
        ),
        (
            "tavily",
            "/tavily/tavily.search/search",
            serde_json::json!({"query":"fixture","max_results":2,"search_depth":"basic"}),
            Value::Null,
        ),
        (
            "firecrawl",
            "/firecrawl/firecrawl.search/v2/search",
            serde_json::json!({"query":"fixture","limit":2}),
            Value::Null,
        ),
        (
            "serper",
            "/serper/serper.search/search",
            serde_json::json!({"q":"fixture","num":2}),
            Value::Null,
        ),
        (
            "parallel",
            "/parallel/parallel.search/v1/search",
            serde_json::json!({"objective":"fixture","search_queries":["fixture"],"mode":"basic"}),
            Value::Null,
        ),
        (
            "deepseek",
            "/deepseek/deepseek.search/v1/tools/search",
            serde_json::json!({"query":"fixture","count":2}),
            Value::Null,
        ),
        (
            "cloudflare-search",
            // The account preference fills the path segment and stays out of the
            // body. The engine preference is sent, the unset alias is not, and the
            // unset gateway name falls back to the tool's `default`.
            "/cloudflare-search/cloudflare_search.search/client/v4/accounts/0123456789abcdef0123456789abcdef/ai/websearch",
            serde_json::json!({"query":"fixture","limit":2,"provider":"linkup","options":{"gateway":{"id":"default"}}}),
            Value::Null,
        ),
    ] {
        cases.push((package, "web.search", "search", serde_json::json!({"query":"fixture","limit":2}), serde_json::json!({"method":if package == "brave" {"GET"} else {"POST"},"path":path,"body":body,"query":query})));
    }
    // Omitted canonical limit follows each shipped provider's declared defaults.
    let defaults = cases.clone();
    for (package, verb, slug, _, mut request) in defaults {
        match package {
            "brave" => {
                request["query"].as_object_mut().unwrap().remove("count");
            }
            "exa" => request["body"]["numResults"] = serde_json::json!(10),
            "tavily" => request["body"]["max_results"] = serde_json::json!(10),
            "serper" => request["body"]["num"] = serde_json::json!(10),
            "firecrawl" => {
                request["body"].as_object_mut().unwrap().remove("limit");
            }
            "parallel" => {}
            "deepseek" => request["body"]["count"] = serde_json::json!(10),
            "cloudflare-search" => request["body"]["limit"] = serde_json::json!(10),
            _ => unreachable!(),
        }
        cases.push((
            package,
            verb,
            slug,
            serde_json::json!({"query":"fixture"}),
            request,
        ));
    }
    for (package, path, body) in [
        (
            "tavily",
            "/tavily/tavily.extract/extract",
            // Tavily's extract `format` accepts the canonical `text` value.
            serde_json::json!({"urls":[PAGE],"format":"text"}),
        ),
        (
            "serper",
            "/serper/serper.scrape/",
            serde_json::json!({"url":PAGE,"includeMarkdown":true}),
        ),
        (
            "parallel",
            "/parallel/parallel.extract/v1/extract",
            serde_json::json!({"urls":[PAGE],"advanced_settings":{"full_content":true}}),
        ),
        (
            "firecrawl",
            "/firecrawl/firecrawl.scrape/v2/scrape",
            serde_json::json!({"url":PAGE}),
        ),
        (
            "deepseek",
            "/deepseek/deepseek.fetch/v1/tools/fetch",
            // Canonical `format` is dropped: DeepSeek always answers in markdown.
            serde_json::json!({"url":PAGE}),
        ),
    ] {
        cases.push((
            package,
            "web.extract",
            "extract",
            serde_json::json!({"url":PAGE,"format":"text"}),
            serde_json::json!({"method":"POST","path":path,"body":body,"query":null}),
        ));
    }
    cases.push(("firecrawl", "web.crawl", "crawl", serde_json::json!({"url":PAGE,"depth":0,"limit":1}), serde_json::json!({"method":"POST","path":"/firecrawl/firecrawl.crawl_start/v2/crawl","body":{"url":PAGE,"maxDiscoveryDepth":0,"limit":1},"query":null})));
    cases
}

pub(super) fn raw_item(package: &str, verb: &str) -> Value {
    if verb == "web.search" {
        match package {
            "brave" | "firecrawl" | "cloudflare-search" => {
                serde_json::json!({"title":"Fixture page","url":PAGE,"description":"Fixture text"})
            }
            "exa" => serde_json::json!({"title":"Fixture page","url":PAGE,"text":"Fixture text"}),
            "tavily" => {
                serde_json::json!({"title":"Fixture page","url":PAGE,"content":"Fixture text"})
            }
            "serper" => {
                serde_json::json!({"title":"Fixture page","link":PAGE,"snippet":"Fixture text"})
            }
            "parallel" => {
                serde_json::json!({"title":"Fixture page","url":PAGE,"excerpts":["Fixture text"]})
            }
            "deepseek" => {
                serde_json::json!({"title":"Fixture page","url":PAGE,"summary":"Fixture text"})
            }
            _ => unreachable!(),
        }
    } else {
        match package {
            "tavily" => serde_json::json!({"url":PAGE,"raw_content":"Fixture text"}),
            "serper" => serde_json::json!({"text":"Fixture text","markdown":"Fixture text"}),
            "parallel" => serde_json::json!({"url":PAGE,"full_content":"Fixture text"}),
            "deepseek" => serde_json::json!({"title":"Fixture page","content":"Fixture text"}),
            "firecrawl" => {
                serde_json::json!({"metadata":{"sourceURL":PAGE,"title":["Fixture page"]},"markdown":"Fixture text"})
            }
            _ => unreachable!(),
        }
    }
}
