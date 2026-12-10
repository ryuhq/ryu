//! Identity-verified shutdown of the execution host and its process group.
use super::*;

/// Only explicit restart/reset should invoke this identity-verified shutdown.
pub async fn stop_worker(config: &ExecutionConfig) -> Result<()> {
    let _lease = lifecycle_lease(&config.data_dir, Duration::from_secs(15)).await?;
    let Some(record) = read_record(&config.data_dir)? else {
        return Ok(());
    };
    validate_record(&record, config)?;
    if record.version != RECORD_VERSION && process_generation(record.pid).is_some() {
        bail!("legacy execution host cannot authenticate immutable identity; stop the previous development app or its specific execution process using operating-system process controls; ownership retained");
    }
    #[cfg(target_os = "linux")]
    if !worker_is_alive(&record) && process_group_has_live_members(record.pid)? {
        bail!(LEADER_GONE);
    }
    if worker_is_alive(&record) {
        #[cfg(target_os = "linux")]
        let process_handle = open_worker_handle(&record)?;
        authenticate_worker(&record).await?;
        // Without the kernel group signal the live, authenticated host kills its
        // own group: one kernel walk of the group it is in at that instant, which
        // also reaches members that outlive the leader. The member walk in
        // `group_signal.rs` cannot reach those once the leader is reaped.
        #[cfg(target_os = "linux")]
        if !kernel_signals_groups(&process_handle)? {
            stop_worker_group_legacy(&process_handle.leader, &record).await?;
            remove_stopped_record(&record)?;
            return Ok(());
        }
        #[cfg(windows)]
        {
            let mut command = Command::new("taskkill");
            command.args(["/F", "/T", "/PID", &record.pid.to_string()]);
            command.creation_flags(0x08000000);
            command.kill_on_drop(true);
            let result = tokio::time::timeout(Duration::from_secs(5), command.output())
                .await
                .context("execution host taskkill timed out; ownership retained")??;
            if !result.status.success() && worker_is_alive(&record) {
                bail!(
                    "verified execution host stop failed: {}",
                    String::from_utf8_lossy(&result.stderr)
                );
            }
        }
        #[cfg(target_os = "linux")]
        signal_worker_group(&process_handle, libc::SIGTERM)?;
        #[cfg(all(unix, not(target_os = "linux")))]
        unsafe {
            libc::kill(-(record.pid as i32), libc::SIGTERM);
        }
        let is_alive = || -> Result<bool> {
            #[cfg(target_os = "linux")]
            {
                worker_group_is_alive(&process_handle)
            }
            #[cfg(not(target_os = "linux"))]
            {
                Ok(worker_is_alive(&record))
            }
        };
        let deadline = tokio::time::Instant::now() + Duration::from_secs(5);
        while is_alive()? && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        if is_alive()? {
            #[cfg(target_os = "linux")]
            signal_worker_group(&process_handle, libc::SIGKILL)?;
            #[cfg(all(unix, not(target_os = "linux")))]
            unsafe {
                if libc::kill(-(record.pid as i32), libc::SIGKILL) != 0 && worker_is_alive(&record)
                {
                    return Err(std::io::Error::last_os_error())
                        .context("execution host kill failed; ownership retained");
                }
            }
            #[cfg(windows)]
            bail!("execution host is still alive after stop");
        }
        let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
        while is_alive()? && tokio::time::Instant::now() < deadline {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        if is_alive()? {
            bail!("execution host is still alive after escalation; ownership retained");
        }
    }
    remove_stopped_record(&record)?;
    Ok(())
}
#[cfg(target_os = "linux")]
pub(super) async fn stop_worker_group_legacy(_leader: &File, record: &WorkerRecord) -> Result<()> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    // Older kernels cannot signal a group through a pidfd. Only the live,
    // authenticated worker can safely address its own current process group.
    tokio::time::timeout(Duration::from_secs(5), async {
        let mut stream = TcpStream::connect(record.private_bind).await?;
        verify_peer_identity(&mut stream, &record.proof_key, Some(record)).await?;
        let nonce = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
        let proof = signed_identity(record, "stop", &nonce);
        stream.write_all(format!("POST /internal/dev-execution/stop?nonce={nonce}&proof={proof} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\nContent-Length: 0\r\n\r\n").as_bytes()).await?;
        let mut response = [0u8; 1];
        // A successful synchronous group kill closes the socket without a
        // response. A refusal is an HTTP response and never authorizes cleanup.
        match stream.read(&mut response).await {
            Ok(0) => {},
            Ok(_) => bail!("execution host refused identity-bound shutdown; ownership retained"),
            Err(error) if matches!(error.kind(), std::io::ErrorKind::ConnectionReset | std::io::ErrorKind::UnexpectedEof) => {},
            Err(error) => return Err(error.into()),
        }
        Ok::<_, anyhow::Error>(())
    }).await.context("execution host shutdown request timed out; ownership retained")??;
    let deadline = tokio::time::Instant::now() + Duration::from_secs(2);
    while worker_is_alive(record) || process_group_has_live_members(record.pid)? {
        if tokio::time::Instant::now() >= deadline {
            bail!("execution group survived authenticated shutdown; ownership retained");
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    Ok(())
}

pub async fn stop_handler(
    axum::extract::Query(query): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> axum::response::Response {
    use axum::response::IntoResponse;
    #[cfg(target_os = "linux")]
    {
        let Some(record) = EXECUTION_IDENTITY.get() else {
            return axum::http::StatusCode::NOT_FOUND.into_response();
        };
        let (Some(nonce), Some(proof)) = (query.get("nonce"), query.get("proof")) else {
            return axum::http::StatusCode::BAD_REQUEST.into_response();
        };
        if nonce.len() != 64
            || proof.len() != 64
            || !nonce.bytes().all(|byte| byte.is_ascii_hexdigit())
            || !proof.bytes().all(|byte| byte.is_ascii_hexdigit())
        {
            return axum::http::StatusCode::BAD_REQUEST.into_response();
        }
        if std::env::var(WORKER_ENV).as_deref() != Ok("1")
            || record.pid != std::process::id()
            || process_generation(record.pid) != Some(record.start_time)
            || std::env::current_exe()
                .ok()
                .map(|path| normalized_path(&path))
                != Some(record.executable.clone())
            || unsafe { libc::getpgrp() } != record.pid as i32
            || !proof_matches(proof, &signed_identity(record, "stop", nonce))
        {
            return axum::http::StatusCode::FORBIDDEN.into_response();
        }
        // The stop domain is distinct from the readable peer-proof oracle.
        // A valid request is single-use: synchronous SIGKILL terminates this
        // identity and all current group members before any handler can reply.
        // A later worker has a fresh key, generation, executable and identity.
        let result = unsafe { libc::kill(-(std::process::id() as i32), libc::SIGKILL) };
        if result != 0 {
            return axum::http::StatusCode::INTERNAL_SERVER_ERROR.into_response();
        }
        unreachable!("successful execution group SIGKILL cannot return to the handler");
    }
    #[cfg(not(target_os = "linux"))]
    {
        let _ = query;
        axum::http::StatusCode::NOT_FOUND.into_response()
    }
}
