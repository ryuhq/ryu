//! One minimal turn on exactly one saved Claude account, for scheduled
//! warmups.

use serde_json::json;

use super::{client, unreachable_message, UPSTREAM};

/// The smallest Messages request that still counts as a turn. Claude OAuth
/// logins only accept requests that identify as Claude Code, so the system
/// block and beta header match what Pi sends through [`super::messages`].
fn ping_body(model: &str, prompt: &str) -> serde_json::Value {
    json!({
        "model": model,
        "max_tokens": 16,
        "stream": false,
        "system": [{
            "type": "text",
            "text": "You are Claude Code, Anthropic's official CLI for Claude.",
        }],
        "messages": [{ "role": "user", "content": prompt }],
    })
}

/// Send one minimal turn on exactly `account_id`, bypassing pool selection.
///
/// Scheduled warmups use this to open a specific account's rolling usage
/// window: routing through [`super::messages`] would let the pool policy pick a
/// different login, which is exactly the account the user did not ask for.
pub async fn ping_account(account_id: &str, model: &str, prompt: &str) -> anyhow::Result<()> {
    let credential =
        crate::pi_config::subscription_request_credential_for_account("claude-pro-max", account_id)
            .await?;
    let access = credential
        .get("access")
        .or_else(|| credential.get("access_token"))
        .and_then(serde_json::Value::as_str)
        .map(str::trim)
        .filter(|access| !access.is_empty())
        .ok_or_else(|| anyhow::anyhow!("Claude account has no access token"))?;
    let response = client()
        .map_err(|reason| anyhow::anyhow!(reason))?
        .post(UPSTREAM)
        .bearer_auth(access)
        .header("content-type", "application/json")
        .header("anthropic-version", "2023-06-01")
        .header("anthropic-beta", "claude-code-20250219,oauth-2025-04-20")
        .header("x-app", "cli")
        .json(&ping_body(model, prompt))
        .send()
        .await
        .map_err(|_| anyhow::anyhow!(unreachable_message()))?;
    let status = response.status();
    if !status.is_success() {
        anyhow::bail!("Claude returned {status} for this account");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::ping_body;

    #[test]
    fn the_ping_is_one_small_turn_that_identifies_as_claude_code() {
        let body = ping_body("claude-haiku-4-5", "hi");
        assert_eq!(body["model"], "claude-haiku-4-5");
        assert_eq!(body["max_tokens"], 16);
        assert_eq!(body["stream"], false);
        assert_eq!(body["messages"][0]["role"], "user");
        assert_eq!(body["messages"][0]["content"], "hi");
        assert!(body["system"][0]["text"]
            .as_str()
            .is_some_and(|text| text.starts_with("You are Claude Code")));
    }
}
