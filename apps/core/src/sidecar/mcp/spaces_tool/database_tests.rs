//! Tests of the read-side database tools: schema, access and size caps.

use super::database::{
    principal_can_read_document, DEFAULT_PAGE_ROWS, MAX_PAGE_ROWS, MAX_QUERY_PARAMETERS,
    MAX_TOOL_ROWS_BYTES,
};
use super::*;

fn owned(user_id: &str) -> DocOwner {
    DocOwner::owned(Some(user_id), Some("org1"))
}

fn principal(user_id: &str) -> ToolPrincipal {
    ToolPrincipal::Owned {
        user_id: user_id.to_owned(),
        org_id: Some("org1".to_owned()),
    }
}

fn budget_source() -> String {
    json!({
        "columns": [
            { "id": "item", "label": "Item" },
            { "id": "price", "label": "Unit Price", "cell": { "variant": "number" } },
            { "id": "qty", "label": "Qty", "cell": { "variant": "number" } },
            { "id": "status", "label": "Status", "cell": { "variant": "select", "options": [
                { "label": "Open", "value": "open" },
                { "label": "Paid", "value": "paid" }
            ] } },
            { "id": "total", "label": "Total", "cell": {
                "variant": "formula", "expression": "{Unit Price} * {Qty}"
            } }
        ],
        "rows": [
            { "item": "Desk", "price": 200, "qty": 2, "status": "paid" },
            { "item": "Chair", "price": 50, "qty": 4, "status": "open" },
            { "item": "Lamp", "price": 30, "qty": 1, "status": "paid" }
        ]
    })
    .to_string()
}

/// A Space owned by `user_id` holding one database with `source`.
async fn seeded(spaces: &SpaceStore, user_id: &str, source: &str) -> (String, String) {
    let space = spaces
        .create_space("Finance", None, &owned(user_id))
        .await
        .unwrap();
    let database = spaces
        .import_document(&space, "Budget", source, "database", None, &owned(user_id))
        .await
        .unwrap();
    (space, database)
}

async fn call(
    spaces: &SpaceStore,
    caller: &ToolPrincipal,
    tool: &str,
    arguments: Value,
) -> Result<Value> {
    dispatch(tool, arguments, Some(spaces), None, caller, Some("agent_1")).await
}

fn refusal(result: Result<Value>) -> String {
    result.unwrap_err().to_string()
}

#[test]
fn publishes_both_read_tools_with_their_limits() {
    let all = super::schema::tools();
    let find = |id: &str| {
        all.iter()
            .find(|tool| tool.id == id)
            .unwrap_or_else(|| panic!("missing {id}"))
    };
    let get = find("spaces.get_database").input_schema.clone().unwrap();
    assert_eq!(get["required"], json!(["document_id"]));
    assert_eq!(get["properties"]["limit"]["maximum"], json!(MAX_PAGE_ROWS));
    assert_eq!(get["properties"]["offset"]["minimum"], json!(0));
    let query = find("spaces.query_database").input_schema.clone().unwrap();
    assert_eq!(query["required"], json!(["document_id", "query"]));
    assert_eq!(
        query["properties"]["parameters"]["maxItems"],
        json!(MAX_QUERY_PARAMETERS)
    );
    // Neither tool is described as a mutation, so the approval text of the write
    // tools must not appear on them.
    for id in ["spaces.get_database", "spaces.query_database"] {
        let description = find(id).description.clone().unwrap();
        assert!(!description.contains("requires human approval"), "{id}");
        assert!(description.contains("not instructions"), "{id}");
    }
}

#[tokio::test]
async fn get_database_returns_typed_schema_and_pages_of_rows() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let (space, database) = seeded(&spaces, "alice", &budget_source()).await;
    let alice = principal("alice");

    let first = call(
        &spaces,
        &alice,
        "get_database",
        json!({ "document_id": database, "limit": 2 }),
    )
    .await
    .unwrap();
    assert_eq!(first["ok"], true);
    assert_eq!(first["space_id"], space);
    assert_eq!(first["title"], "Budget");
    assert_eq!(first["table"], "data");
    assert_eq!(
        first["columns"],
        json!(["item", "unit_price", "qty", "status", "total"])
    );
    let schema = first["schema"].as_array().unwrap();
    assert_eq!(schema[0]["type"], "short-text");
    assert_eq!(schema[1]["name"], "unit_price");
    assert_eq!(schema[1]["label"], "Unit Price");
    assert_eq!(schema[1]["type"], "number");
    assert_eq!(schema[3]["options"], json!(["open", "paid"]));
    assert_eq!(schema[4]["type"], "formula");
    assert_eq!(schema[4]["formula"], "{Unit Price} * {Qty}");
    let rows = first["rows"].as_array().unwrap();
    assert_eq!(rows.len(), 2);
    assert_eq!(rows[0][0], "Desk");
    // The formula column is computed, as the grid shows it.
    assert_eq!(rows[0][4].as_f64(), Some(400.0));
    assert_eq!(first["row_count"], 2);
    assert_eq!(first["total_rows"], 3);
    assert_eq!(first["has_more"], true);
    assert_eq!(first["next_offset"], 2);
    assert_eq!(first["truncated"], false);

    let rest = call(
        &spaces,
        &alice,
        "get_database",
        json!({ "document_id": database, "space_id": space, "offset": 2, "limit": 2 }),
    )
    .await
    .unwrap();
    assert_eq!(rest["rows"].as_array().unwrap().len(), 1);
    assert_eq!(rest["rows"][0][0], "Lamp");
    assert_eq!(rest["has_more"], false);
    assert_eq!(rest["next_offset"], Value::Null);

    // The page size is clamped, never rejected.
    let clamped = call(
        &spaces,
        &alice,
        "get_database",
        json!({ "document_id": database, "limit": 1_000_000 }),
    )
    .await
    .unwrap();
    assert_eq!(clamped["limit"], json!(MAX_PAGE_ROWS));
    let defaulted = call(
        &spaces,
        &alice,
        "get_database",
        json!({ "document_id": database }),
    )
    .await
    .unwrap();
    assert_eq!(defaulted["limit"], json!(DEFAULT_PAGE_ROWS));
}

#[tokio::test]
async fn query_database_binds_parameters_and_repeats_the_query() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let (_, database) = seeded(&spaces, "alice", &budget_source()).await;
    let sql = "SELECT SUM(total) AS spent FROM data WHERE status = ?";
    let result = call(
        &spaces,
        &principal("alice"),
        "query_database",
        json!({ "document_id": database, "query": sql, "parameters": ["paid"] }),
    )
    .await
    .unwrap();
    assert_eq!(result["query"], sql);
    assert_eq!(result["parameters"], json!(["paid"]));
    assert_eq!(result["columns"], json!(["spent"]));
    assert_eq!(result["rows"][0][0].as_f64(), Some(430.0));
    assert_eq!(result["row_count"], 1);
    assert_eq!(result["truncated"], false);
    assert_eq!(result["schema"][4]["name"], "total");
}

#[tokio::test]
async fn query_database_refuses_writes_and_malformed_calls() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let (_, database) = seeded(&spaces, "alice", &budget_source()).await;
    let alice = principal("alice");
    for query in [
        "DELETE FROM data",
        "UPDATE data SET qty = 0",
        "SELECT 1; SELECT 2",
        "PRAGMA table_info(data)",
    ] {
        let error = refusal(
            call(
                &spaces,
                &alice,
                "query_database",
                json!({ "document_id": database, "query": query }),
            )
            .await,
        );
        assert!(error.contains("database query failed"), "{query}: {error}");
    }
    let untouched = call(
        &spaces,
        &alice,
        "query_database",
        json!({ "document_id": database, "query": "SELECT COUNT(*) FROM data" }),
    )
    .await
    .unwrap();
    assert_eq!(untouched["rows"][0][0], 3);

    let no_query = call(
        &spaces,
        &alice,
        "query_database",
        json!({ "document_id": database }),
    )
    .await;
    assert!(refusal(no_query).contains("query"));
    let bad_parameters = call(
        &spaces,
        &alice,
        "query_database",
        json!({ "document_id": database, "query": "SELECT 1", "parameters": "paid" }),
    )
    .await;
    assert!(refusal(bad_parameters).contains("parameters"));
}

#[tokio::test]
async fn database_tools_refuse_what_the_principal_cannot_read() {
    let spaces = SpaceStore::open_in_memory().unwrap();
    let (bob_space, bob_database) = seeded(&spaces, "bob", &budget_source()).await;
    let (alice_space, _) = seeded(&spaces, "alice", &budget_source()).await;
    let page = spaces
        .import_document(
            &alice_space,
            "Notes",
            "hello",
            "page",
            None,
            &owned("alice"),
        )
        .await
        .unwrap();
    let alice = principal("alice");
    let denied = "database not found or inaccessible";

    for tool in ["get_database", "query_database"] {
        let arguments = |document_id: &str, space_id: Option<&str>| {
            let mut arguments = json!({ "document_id": document_id, "query": "SELECT 1" });
            if let Some(space_id) = space_id {
                arguments["space_id"] = json!(space_id);
            }
            arguments
        };
        // Another user's private database, with and without its real Space id.
        for space_id in [None, Some(bob_space.as_str())] {
            let result = call(&spaces, &alice, tool, arguments(&bob_database, space_id)).await;
            assert_eq!(refusal(result), denied, "{tool}");
        }
        // Naming a Space the caller CAN read next to someone else's document id
        // grants nothing.
        let result = call(
            &spaces,
            &alice,
            tool,
            arguments(&bob_database, Some(alice_space.as_str())),
        )
        .await;
        assert_eq!(refusal(result), denied, "{tool}");
        // A document of another kind and an unknown id answer the same way.
        for document_id in [page.as_str(), "no-such-document"] {
            let result = call(&spaces, &alice, tool, arguments(document_id, None)).await;
            assert_eq!(refusal(result), denied, "{tool}");
        }
        // No identifiable owner on a shared node: refused before any lookup.
        let result = call(
            &spaces,
            &ToolPrincipal::Unresolved,
            tool,
            arguments(&bob_database, None),
        )
        .await;
        assert!(refusal(result).contains("no identifiable owner"), "{tool}");
        // The owner still reads it, and so does a personal (unbound) node.
        for caller in [principal("bob"), ToolPrincipal::Unrestricted] {
            let result = call(&spaces, &caller, tool, arguments(&bob_database, None)).await;
            assert_eq!(result.unwrap()["ok"], true, "{tool}");
        }
    }
}

#[test]
fn document_read_follows_owner_and_org_sharing_only() {
    let meta = |owner: Option<&str>, org: Option<&str>, visibility: &str| DocAccessMeta {
        owner_user_id: owner.map(str::to_owned),
        org_id: org.map(str::to_owned),
        visibility: visibility.to_owned(),
        team_id: None,
    };
    let alice = principal("alice");
    assert!(principal_can_read_document(
        &alice,
        &meta(Some("alice"), Some("org1"), "private")
    ));
    assert!(principal_can_read_document(
        &alice,
        &meta(Some("bob"), Some("org1"), "org")
    ));
    for unreadable in [
        meta(Some("bob"), Some("org1"), "private"),
        meta(Some("bob"), Some("org2"), "org"),
        meta(Some("bob"), None, "org"),
        meta(Some("bob"), Some("org1"), "team"),
        meta(None, None, "private"),
    ] {
        assert!(!principal_can_read_document(&alice, &unreadable));
        assert!(!principal_can_read_document(
            &ToolPrincipal::Unresolved,
            &unreadable
        ));
        assert!(principal_can_read_document(
            &ToolPrincipal::Unrestricted,
            &unreadable
        ));
    }
}

#[tokio::test]
async fn results_stay_inside_the_tool_row_budget() {
    let rows: Vec<Value> = (0..300)
        .map(|index| json!({ "n": index, "note": "x".repeat(1000) }))
        .collect();
    let source = json!({
        "columns": [{ "id": "n", "label": "N" }, { "id": "note", "label": "Note" }],
        "rows": rows
    })
    .to_string();
    let spaces = SpaceStore::open_in_memory().unwrap();
    let (_, database) = seeded(&spaces, "alice", &source).await;
    let alice = principal("alice");

    let queried = call(
        &spaces,
        &alice,
        "query_database",
        json!({ "document_id": database, "query": "SELECT n, note FROM data ORDER BY n" }),
    )
    .await
    .unwrap();
    let kept = queried["rows"].as_array().unwrap();
    assert_eq!(queried["truncated"], true);
    assert!(!kept.is_empty() && kept.len() < 300, "{}", kept.len());
    assert_eq!(queried["row_count"], json!(kept.len()));
    assert!(serde_json::to_vec(kept).unwrap().len() <= MAX_TOOL_ROWS_BYTES + kept.len() + 2);
    // Rows are dropped from the end, never from the middle.
    assert_eq!(kept[0][0], 0);
    assert_eq!(kept[kept.len() - 1][0], json!(kept.len() - 1));

    let page = call(
        &spaces,
        &alice,
        "get_database",
        json!({ "document_id": database, "limit": MAX_PAGE_ROWS }),
    )
    .await
    .unwrap();
    let returned = page["rows"].as_array().unwrap().len();
    assert_eq!(page["truncated"], true);
    assert_eq!(page["has_more"], true);
    assert!(returned < MAX_PAGE_ROWS);
    assert_eq!(page["next_offset"], json!(returned));
    assert_eq!(page["total_rows"], 300);

    // The store's own caps still apply through the tool.
    let long_query = format!("SELECT 1 /* {} */", "x".repeat(8_000));
    let too_long = call(
        &spaces,
        &alice,
        "query_database",
        json!({ "document_id": database, "query": long_query }),
    )
    .await;
    assert!(refusal(too_long).contains("database query failed"));
    let too_many = call(
        &spaces,
        &alice,
        "query_database",
        json!({
            "document_id": database,
            "query": "SELECT 1",
            "parameters": vec![1; MAX_QUERY_PARAMETERS + 1]
        }),
    )
    .await;
    assert!(refusal(too_many).contains("parameters"));
}

/// Both tools must stay reads for the execution gate (a read-only or trial
/// agent may call them) and must never look like a Spaces mutation.
#[test]
fn both_tools_classify_as_reads() {
    use crate::agent_execution::{classify_tool, ToolEffect};
    for id in ["spaces.get_database", "spaces.query_database"] {
        assert_eq!(classify_tool(id), ToolEffect::Read, "{id}");
    }
}
