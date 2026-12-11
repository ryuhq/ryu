//! Time limit for the live ACP `initialize` handshake.
//!
//! An agent that starts but never answers used to hold its chat open with no
//! error. The first message of a chat now fails with a clear reason instead.

use super::*;

/// An agent started from an installed program must answer `initialize` within
/// this time.
pub(crate) const HANDSHAKE_TIMEOUT: Duration = Duration::from_secs(60);
/// A launch through a package runner may download the agent first, so its
/// handshake gets as long as an install does.
pub(crate) const HANDSHAKE_TIMEOUT_WITH_DOWNLOAD: Duration = Duration::from_secs(300);
/// JSON-RPC code of the error Ryu itself raises when the handshake times out.
/// Outside the ranges JSON-RPC and ACP define, so no agent can send it.
pub(crate) const ACP_HANDSHAKE_TIMEOUT_CODE: i32 = -31001;

const PACKAGE_RUNNERS: &[&str] = &["npx", "uvx", "bunx", "pnpx", "dlx"];

fn names_a_package_runner(spawn_cmd: &str) -> bool {
    spawn_cmd
        .split(|character: char| !character.is_ascii_alphanumeric())
        .any(|token| PACKAGE_RUNNERS.contains(&token))
}

/// How long the agent `spawn_cmd` starts may take to answer `initialize`.
/// `installed` says whether Ryu's own copy of the package is on disk, in which
/// case nothing is downloaded at start.
pub(super) fn handshake_timeout_for(spawn_cmd: &str, installed: bool) -> Duration {
    if names_a_package_runner(spawn_cmd) && !installed {
        HANDSHAKE_TIMEOUT_WITH_DOWNLOAD
    } else {
        HANDSHAKE_TIMEOUT
    }
}

pub(super) fn handshake_timeout(spawn_cmd: &str) -> Duration {
    let installed =
        super::super::acp_direct_spawn::pinned_launch_of(spawn_cmd).is_some_and(|(pinned, _)| {
            super::super::acp_direct_spawn::installed_version(&pinned.name).is_some()
        });
    handshake_timeout_for(spawn_cmd, installed)
}

/// The error for an agent that did not answer `initialize` in time.
pub(super) fn handshake_timed_out(limit: Duration) -> agent_client_protocol::Error {
    agent_client_protocol::Error::new(
        ACP_HANDSHAKE_TIMEOUT_CODE,
        format!(
            "The agent did not answer the ACP handshake within {} seconds",
            limit.as_secs()
        ),
    )
    .data(serde_json::json!({ "seconds": limit.as_secs() }))
}

/// `initialize`, bounded by `limit`.
pub(super) async fn initialize_within<F>(
    limit: Duration,
    handshake: F,
) -> Result<InitializeResponse, agent_client_protocol::Error>
where
    F: std::future::Future<Output = Result<InitializeResponse, agent_client_protocol::Error>>,
{
    match tokio::time::timeout(limit, handshake).await {
        Ok(answer) => answer,
        Err(_) => Err(handshake_timed_out(limit)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_launch_that_may_download_gets_the_long_limit() {
        for spawn_cmd in [
            "npx -y some-agent@1.2.3 --acp",
            "cmd /c set A=b&& npx -y some-agent@1.2.3",
            "uvx agentpool@2.9.22 serve-acp",
            r#"{"command":"cmd","args":["/d","/s","/c","npx -y @scope/agent@1.0.0"]}"#,
        ] {
            assert_eq!(
                handshake_timeout_for(spawn_cmd, false),
                HANDSHAKE_TIMEOUT_WITH_DOWNLOAD,
                "{spawn_cmd}"
            );
            assert_eq!(
                handshake_timeout_for(spawn_cmd, true),
                HANDSHAKE_TIMEOUT,
                "{spawn_cmd}"
            );
        }
        for spawn_cmd in ["hermes acp", "opencode acp", "/usr/local/bin/gemini --acp"] {
            assert_eq!(handshake_timeout_for(spawn_cmd, false), HANDSHAKE_TIMEOUT);
        }
        // A name that only contains a runner's letters is not a runner.
        assert_eq!(
            handshake_timeout_for("npxish serve", false),
            HANDSHAKE_TIMEOUT
        );
    }

    #[tokio::test(start_paused = true)]
    async fn an_agent_that_never_answers_fails_with_the_timeout_code() {
        let limit = Duration::from_secs(60);
        let never =
            std::future::pending::<Result<InitializeResponse, agent_client_protocol::Error>>();
        let started = tokio::time::Instant::now();

        let error = initialize_within(limit, never).await.unwrap_err();

        assert_eq!(i32::from(error.code), ACP_HANDSHAKE_TIMEOUT_CODE);
        assert!(
            error.message.contains("within 60 seconds"),
            "{}",
            error.message
        );
        assert_eq!(error.data, Some(serde_json::json!({ "seconds": 60 })));
        assert_eq!(started.elapsed(), limit);
    }

    #[tokio::test(start_paused = true)]
    async fn an_answer_in_time_and_an_agent_error_pass_through() {
        let limit = Duration::from_secs(60);
        let answer = async {
            tokio::time::sleep(Duration::from_secs(59)).await;
            Ok(InitializeResponse::new(ProtocolVersion::V1))
        };
        let response = initialize_within(limit, answer).await.unwrap();
        assert_eq!(response.protocol_version, ProtocolVersion::V1);

        let refusal = async { Err(agent_client_protocol::Error::new(-32000, "sign in first")) };
        let error = initialize_within(limit, refusal).await.unwrap_err();
        assert_eq!(i32::from(error.code), -32000);
    }
}
