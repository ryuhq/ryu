//! The ownership receipt on disk and the lifecycle lease that guards it.
use super::*;

pub(super) fn normalized_path(path: &Path) -> PathBuf {
    // Windows process inspection and canonicalize can use different extended
    // path spellings for the same file. Compare the resolved filesystem path.
    std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf())
}
// Keep the lock outside the data tree: a worker can consume a pending reset
// immediately after its receipt is published. Deleting a locked file would let
// another launcher lock a different inode and acquire the same ownership.
pub(super) async fn lifecycle_lease(data_dir: &Path, timeout: Duration) -> Result<File> {
    let root = dirs::cache_dir()
        .context("execution lifecycle cache directory")?
        .join("ryu-dev-execution");
    std::fs::create_dir_all(&root)?;
    let key = Sha256::digest(normalized_path(data_dir).as_os_str().as_encoded_bytes());
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(root.join(format!("{}.lock", hex::encode(key))))?;
    let deadline = tokio::time::Instant::now() + timeout;
    loop {
        match file.try_lock() {
            Ok(()) => return Ok(file),
            Err(TryLockError::WouldBlock) if tokio::time::Instant::now() < deadline => {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
            Err(TryLockError::WouldBlock) => {
                bail!("execution lifecycle is busy; timed out waiting for ownership")
            }
            Err(TryLockError::Error(error)) => return Err(error.into()),
        }
    }
}
pub fn worker_is_alive(record: &WorkerRecord) -> bool {
    if record.version == RECORD_VERSION {
        return process_generation(record.pid) == Some(record.start_time);
    }
    matches!(record.version, 1 | 2)
        && identity(record.pid).is_some_and(|(exe, start)| {
            normalized_path(&exe) == normalized_path(&record.executable)
                && start == record.start_time
        })
}
pub(super) fn read_record(data_dir: &Path) -> Result<Option<WorkerRecord>> {
    match std::fs::read(record_path(data_dir)) {
        Ok(bytes) => {
            let value: serde_json::Value =
                serde_json::from_slice(&bytes).context("invalid execution identity record")?;
            if value.get("identity").is_some() {
                let receipt: BootstrapReceipt = serde_json::from_value(value)?;
                if receipt.identity.version != RECORD_VERSION
                    || !proof_matches(
                        &receipt.proof,
                        &signed_identity(&receipt.identity, "ownership", ""),
                    )
                {
                    bail!("execution ownership receipt authentication failed; ownership retained");
                }
                Ok(Some(receipt.identity))
            } else {
                let record: WorkerRecord = serde_json::from_value(value)?;
                if !matches!(record.version, 1 | 2) {
                    bail!("execution ownership receipt is unsigned; refusing startup");
                }
                Ok(Some(record))
            }
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}
pub(super) fn validate_record(record: &WorkerRecord, config: &ExecutionConfig) -> Result<()> {
    if !matches!(record.version, 1 | 2 | RECORD_VERSION)
        || record.data_dir != config.data_dir
        || record.public_bind != config.public_bind
        || !record.private_bind.ip().is_loopback()
        || record.private_bind.port() == 0
        || !normalized_path(&record.executable)
            .starts_with(normalized_path(&execution_root(&config.data_dir)))
    {
        bail!("execution identity does not match this dev node; refusing a competing store owner");
    }
    Ok(())
}
pub(super) fn persist_record(record: &WorkerRecord) -> Result<()> {
    let path = record_path(&record.data_dir);
    let mut file = tempfile::NamedTempFile::new_in(path.parent().context("identity directory")?)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(
            path.parent().unwrap(),
            std::fs::Permissions::from_mode(0o700),
        )?;
        file.as_file()
            .set_permissions(std::fs::Permissions::from_mode(0o600))?;
    }
    let bytes = if record.version == RECORD_VERSION {
        serde_json::to_vec(&BootstrapReceipt {
            identity: record.clone(),
            proof: signed_identity(record, "ownership", ""),
        })?
    } else {
        serde_json::to_vec(record)?
    };
    file.write_all(&bytes)?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|error| error.error)?;
    Ok(())
}
// Called under the lifecycle lease. Checking the full receipt additionally
// protects a replacement written by an older launcher without this lease.
pub(super) fn remove_stopped_record(record: &WorkerRecord) -> Result<()> {
    match read_record(&record.data_dir)? {
        None => return Ok(()),
        Some(current) if current == *record => {}
        Some(_) => bail!("execution ownership changed during stop; replacement retained"),
    }
    match std::fs::remove_file(record_path(&record.data_dir)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.into()),
    }
}
