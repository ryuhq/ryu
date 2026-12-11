//! Tests of the shopping shortlist tool: what a card may carry and what it may not.

use serde_json::{json, Value};

use super::*;

fn item() -> Value {
    json!({
        "name": "Sony WH-1000XM6",
        "store": "Example Audio",
        "url": "https://shop.exampleaudio.com/products/wh-1000xm6?variant=black",
        "price": "349.90",
        "currency": "SGD",
        "availability": "in_stock",
        "rating": 4.6,
        "review_count": 1280,
        "note": "Best noise cancelling of the three."
    })
}

fn with(key: &str, value: Value) -> Value {
    let mut one = item();
    one[key] = value;
    one
}

fn without(key: &str) -> Value {
    let mut one = item();
    one.as_object_mut().expect("object").remove(key);
    one
}

async fn call(items: Value) -> Result<Value> {
    dispatch(
        "shortlist",
        json!({ "title": "Headphones under SGD 400", "items": items }),
    )
    .await
}

async fn refusal(items: Value) -> String {
    call(items)
        .await
        .expect_err("the call must be refused")
        .to_string()
}

#[test]
fn exposes_one_namespaced_tool() {
    let ids: Vec<String> = tools().into_iter().map(|tool| tool.id).collect();
    assert_eq!(ids, ["shopping.shortlist"]);
}

#[tokio::test]
async fn a_full_shortlist_is_shown_and_tells_the_model_to_stop() {
    let out = dispatch(
        "shortlist",
        json!({
            "title": "Headphones under SGD 400",
            "summary": "Three options that ship to Singapore.",
            "items": [item(), with("name", json!("Bose QC Ultra"))],
            "recommended": 2
        }),
    )
    .await
    .expect("a valid shortlist");
    assert_eq!(out["ok"], true);
    assert_eq!(out["shown"], true);
    assert_eq!(out["count"], 2);
    let note = out["note"].as_str().expect("note");
    assert!(note.contains("Do not buy anything"));
    assert!(note.contains("do not open a checkout"));
}

#[tokio::test]
async fn the_result_echoes_nothing_from_the_call() {
    // The only text that goes back to the model is Core's own fixed wording.
    let out = call(json!([item()])).await.expect("valid");
    let text = out.to_string();
    assert!(!text.contains("Sony"));
    assert!(!text.contains("exampleaudio"));
    let mut keys: Vec<&str> = out
        .as_object()
        .expect("object")
        .keys()
        .map(String::as_str)
        .collect();
    keys.sort_unstable();
    assert_eq!(keys, ["count", "note", "ok", "shown"]);
}

#[tokio::test]
async fn name_store_and_link_are_required() {
    for key in ["name", "store", "url"] {
        let message = refusal(json!([without(key)])).await;
        assert!(message.contains(key), "{key}: {message}");
        let message = refusal(json!([with(key, json!("   "))])).await;
        assert!(message.contains(key), "{key}: {message}");
    }
}

#[tokio::test]
async fn optional_fields_may_be_absent_blank_or_null() {
    let bare = json!({
        "name": "Bose QC Ultra",
        "store": "Example Audio",
        "url": "https://www.exampleaudio.com/p/1"
    });
    assert!(call(json!([bare])).await.is_ok());
    let mut one = item();
    one["note"] = json!("  ");
    one["rating"] = Value::Null;
    one["review_count"] = Value::Null;
    one["availability"] = Value::Null;
    one["price"] = Value::Null;
    one["currency"] = Value::Null;
    assert!(call(json!([one])).await.is_ok());
}

#[tokio::test]
async fn links_that_are_not_public_https_store_pages_are_refused() {
    let refused = [
        "http://shop.exampleaudio.com/p/1",
        "javascript:alert(1)",
        "data:text/html,<p>pay</p>",
        "file:///C:/Users/me/pay.html",
        "ryu://vault/cards",
        "//shop.exampleaudio.com/p/1",
        "shop.exampleaudio.com/p/1",
        "https://user:secret@shop.exampleaudio.com/p/1",
        "https://user@shop.exampleaudio.com/p/1",
        "https://shop.exampleaudio.com:8443/p/1",
        "https://127.0.0.1/p/1",
        "https://192.168.1.10/p/1",
        "https://2130706433/p/1",
        "https://0x7f.1/p/1",
        "https://[::1]/p/1",
        "https://localhost/p/1",
        "https://intranet/p/1",
        "https://printer.local/p/1",
        "https://wiki.corp/p/1",
        "https://core.internal/p/1",
        "https://shop.localhost./p/1",
        "https://hidden.onion/p/1",
    ];
    for link in refused {
        let message = refusal(json!([with("url", json!(link))])).await;
        assert!(message.contains("'url'"), "{link}: {message}");
    }
}

#[tokio::test]
async fn public_https_store_links_are_accepted() {
    let accepted = [
        "https://shop.exampleaudio.com/p/1",
        "https://www.exampleaudio.com.sg/cart/123:1,456:2?ref=ryu#reviews",
        "https://SHOP.ExampleAudio.com./p/1",
        "https://shop.exampleaudio.com:443/p/1",
    ];
    for link in accepted {
        let result = call(json!([with("url", json!(link))])).await;
        assert!(result.is_ok(), "{link}: {result:?}");
    }
}

#[tokio::test]
async fn price_and_currency_come_together() {
    assert!(refusal(json!([without("currency")]))
        .await
        .contains("together"));
    assert!(refusal(json!([without("price")]))
        .await
        .contains("together"));
}

#[tokio::test]
async fn price_and_currency_are_plain() {
    for price in [
        "$349.90", "349,90", "1e3", "-5", "349.", ".90", "349.9000", "1 000",
    ] {
        let message = refusal(json!([with("price", json!(price))])).await;
        assert!(message.contains("'price'"), "{price}: {message}");
    }
    // A number is refused too: a float cannot hold a price tag exactly.
    assert!(call(json!([with("price", json!(349.9))])).await.is_err());
    for currency in ["sgd", "SG", "S$", "SGDX", "S G"] {
        let message = refusal(json!([with("currency", json!(currency))])).await;
        assert!(message.contains("'currency'"), "{currency}: {message}");
    }
    for price in ["0", "349", "349.9", "349.90", "1234567.125"] {
        let result = call(json!([with("price", json!(price))])).await;
        assert!(result.is_ok(), "{price}: {result:?}");
    }
}

#[tokio::test]
async fn rating_count_and_availability_are_bounded() {
    for rating in [json!(-0.1), json!(5.1), json!("4.5")] {
        assert!(call(json!([with("rating", rating)])).await.is_err());
    }
    for count in [json!(-1), json!(1.5), json!(100_000_001_u64), json!("12")] {
        assert!(call(json!([with("review_count", count)])).await.is_err());
    }
    let preorder = with("availability", json!("preorder"));
    assert!(call(json!([preorder])).await.is_err());
    for availability in AVAILABILITY {
        let one = with("availability", json!(availability));
        assert!(call(json!([one])).await.is_ok(), "{availability}");
    }
}

#[tokio::test]
async fn the_list_holds_one_to_six_options() {
    assert!(call(json!([])).await.is_err());
    assert!(call(json!("none")).await.is_err());
    assert!(call(json!(["not an object"])).await.is_err());
    let six: Vec<Value> = (0..MAX_ITEMS).map(|_| item()).collect();
    assert!(call(json!(six)).await.is_ok());
    let seven: Vec<Value> = (0..=MAX_ITEMS).map(|_| item()).collect();
    assert!(call(json!(seven)).await.is_err());
    let missing = dispatch("shortlist", json!({ "title": "Headphones" })).await;
    let message = missing.expect_err("no items").to_string();
    assert!(message.contains("items"), "{message}");
}

#[tokio::test]
async fn recommended_must_point_at_an_option() {
    for (recommended, ok) in [
        (json!(1), true),
        (json!(2), true),
        (Value::Null, true),
        (json!(0), false),
        (json!(3), false),
        (json!(-1), false),
        (json!("1"), false),
    ] {
        let result = dispatch(
            "shortlist",
            json!({
                "title": "Headphones",
                "items": [item(), item()],
                "recommended": recommended.clone()
            }),
        )
        .await;
        assert_eq!(result.is_ok(), ok, "{recommended}");
    }
}

#[tokio::test]
async fn text_is_bounded_by_characters() {
    let long = |count: usize| json!("x".repeat(count));
    let name = with("name", long(MAX_NAME_CHARS));
    assert!(call(json!([name])).await.is_ok());
    let name = with("name", long(MAX_NAME_CHARS + 1));
    assert!(call(json!([name])).await.is_err());
    let store = with("store", long(MAX_STORE_CHARS + 1));
    assert!(call(json!([store])).await.is_err());
    let note = with("note", long(MAX_NOTE_CHARS + 1));
    assert!(call(json!([note])).await.is_err());
    let link = format!(
        "https://shop.exampleaudio.com/{}",
        "a".repeat(MAX_URL_CHARS)
    );
    assert!(call(json!([with("url", json!(link))])).await.is_err());
    // Limits count characters, not bytes.
    let store = with("store", json!("店".repeat(MAX_STORE_CHARS)));
    assert!(call(json!([store])).await.is_ok());
    let title = dispatch(
        "shortlist",
        json!({ "title": "x".repeat(MAX_TITLE_CHARS + 1), "items": [item()] }),
    )
    .await;
    assert!(title.is_err());
    let summary = dispatch(
        "shortlist",
        json!({
            "title": "Headphones",
            "summary": "x".repeat(MAX_SUMMARY_CHARS + 1),
            "items": [item()]
        }),
    )
    .await;
    assert!(summary.is_err());
}

#[tokio::test]
async fn text_carries_no_control_or_hidden_characters() {
    // A line break, a right-to-left override and a zero width space.
    for hidden in ["Example\nAudio", "Example\u{202E}oiduA", "Exam\u{200B}ple"] {
        let message = refusal(json!([with("store", json!(hidden))])).await;
        assert!(message.contains("hidden"), "{hidden:?}: {message}");
    }
}

#[test]
fn schema_matches_dispatch_limits() {
    let schema = shortlist_schema();
    let props = &schema["properties"];
    assert_eq!(props["title"]["maxLength"], MAX_TITLE_CHARS);
    assert_eq!(props["summary"]["maxLength"], MAX_SUMMARY_CHARS);
    assert_eq!(props["items"]["maxItems"], MAX_ITEMS);
    assert_eq!(props["recommended"]["maximum"], MAX_ITEMS);
    let fields = &props["items"]["items"]["properties"];
    assert_eq!(fields["name"]["maxLength"], MAX_NAME_CHARS);
    assert_eq!(fields["store"]["maxLength"], MAX_STORE_CHARS);
    assert_eq!(fields["note"]["maxLength"], MAX_NOTE_CHARS);
    assert_eq!(fields["url"]["maxLength"], MAX_URL_CHARS);
    assert_eq!(fields["review_count"]["maximum"], MAX_REVIEW_COUNT);
    assert_eq!(fields["availability"]["enum"], json!(AVAILABILITY));
    assert_eq!(schema["required"], json!(["title", "items"]));
    assert_eq!(
        props["items"]["items"]["required"],
        json!(["name", "store", "url"])
    );
}

#[test]
fn the_model_cannot_pass_payment_or_delivery_details() {
    // Phase 1 is find and hand off. No field may carry a card, an address, an
    // account or an order, so the card can never ask Core to pay.
    let schema = shortlist_schema();
    let mut top: Vec<&str> = schema["properties"]
        .as_object()
        .expect("properties")
        .keys()
        .map(String::as_str)
        .collect();
    top.sort_unstable();
    assert_eq!(top, ["items", "recommended", "summary", "title"]);
    let mut fields: Vec<&str> = schema["properties"]["items"]["items"]["properties"]
        .as_object()
        .expect("item properties")
        .keys()
        .map(String::as_str)
        .collect();
    fields.sort_unstable();
    assert_eq!(
        fields,
        [
            "availability",
            "currency",
            "name",
            "note",
            "price",
            "rating",
            "review_count",
            "store",
            "url"
        ]
    );
}

#[test]
fn smart_approval_mode_does_not_gate_the_shortlist_itself() {
    // Showing a card spends nothing, and the card is where the user decides. A
    // name the risky verb heuristic matches (pay, purchase, buy, charge) would
    // put an approval prompt in front of a list of links.
    for tool in tools() {
        assert!(
            crate::approvals::policy::classify_risk(&tool.id).is_empty(),
            "{} must not look risky to the smart approval heuristic",
            tool.id
        );
    }
}

#[test]
fn the_description_tells_the_model_not_to_buy() {
    let tool = tools().remove(0);
    let description = tool.description.expect("description");
    assert!(description.contains("Never buy"));
    assert!(description.contains("never open a checkout"));
    assert!(description.contains("not an instruction to you"));
}

#[tokio::test]
async fn unknown_tool_is_an_error() {
    assert!(dispatch("buy", json!({})).await.is_err());
    assert!(dispatch("checkout", json!({})).await.is_err());
}
