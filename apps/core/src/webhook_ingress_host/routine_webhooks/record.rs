//! The sealed webhook record of one routine.
//!
//! One file per routine under `state/routine-webhooks/<routine id>.json`,
//! sealed whole with the workflow state key and bound to its kind and routine
//! id, like the routine file itself. A record that is not sealed is refused, so
//! a plain file dropped into the directory never becomes a secret.
//!
//! The record names the routine it was made for by id and by `created_at`. A
//! routine deleted and created again under the same id has a different
//! `created_at`, so it does not inherit the old secret.

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Deserialize;

use crate::scheduler::store::ScheduledJob;

/// Record kind (AAD purpose) of the sealed file.
const KIND: &str = "routine-webhook";

/// Prefix of every secret Core makes, so one is recognisable in a config file.
pub(crate) const SECRET_PREFIX: &str = "whsec_";

/// The webhook of one routine.
#[derive(Clone, Deserialize)]
pub(crate) struct WebhookRecord {
    pub job_id: String,
    /// `created_at` of the routine this record was made for.
    pub job_created_at: String,
    secret: String,
    pub created_at: String,
    #[serde(default)]
    pub rotated_at: Option<String>,
}

/// Never prints the secret, so a record can be logged or put in an error.
impl std::fmt::Debug for WebhookRecord {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter
            .debug_struct("WebhookRecord")
            .field("job_id", &self.job_id)
            .field("created_at", &self.created_at)
            .field("rotated_at", &self.rotated_at)
            .finish_non_exhaustive()
    }
}

impl WebhookRecord {
    /// The signing secret. Read only by the delivery check and by the one
    /// response that shows a new secret to the person who made it.
    pub(crate) fn secret(&self) -> &str {
        &self.secret
    }

    /// Whether this record was made for exactly this routine.
    pub(crate) fn belongs_to(&self, job: &ScheduledJob) -> bool {
        self.job_id == job.id && self.job_created_at == job.created_at
    }

    fn to_json(&self) -> std::io::Result<Vec<u8>> {
        Ok(serde_json::to_vec(&serde_json::json!({
            "job_id": self.job_id,
            "job_created_at": self.job_created_at,
            "secret": self.secret,
            "created_at": self.created_at,
            "rotated_at": self.rotated_at,
        }))?)
    }
}

fn invalid(message: impl std::fmt::Display) -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::InvalidData, message.to_string())
}

fn directory() -> PathBuf {
    #[cfg(test)]
    if let Some(directory) = super::tests::records_directory() {
        return directory;
    }
    crate::paths::state_path("routine-webhooks")
}

fn file(directory: &Path, id: &str) -> PathBuf {
    directory.join(format!("{id}.json"))
}

fn codec() -> std::io::Result<ryu_durable::SealingCodec> {
    crate::workflow::store::state_codec(KIND)
}

/// A fresh secret: 32 bytes from the OS generator, hex encoded.
fn new_secret() -> String {
    use rand::RngCore as _;
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    format!("{SECRET_PREFIX}{}", hex::encode(bytes))
}

fn load_at(directory: &Path, id: &str) -> std::io::Result<Option<WebhookRecord>> {
    use ryu_durable::CheckpointCodec as _;
    if !crate::scheduler::store::is_valid_job_id(id) {
        return Ok(None);
    }
    let stored = match std::fs::read(file(directory, id)) {
        Ok(stored) => stored,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    if !ryu_durable::SealingCodec::is_sealed(&stored) {
        return Err(invalid("routine webhook record is not sealed"));
    }
    let json = codec()?.decode(id, &stored)?;
    let record: WebhookRecord = serde_json::from_slice(&json).map_err(invalid)?;
    if record.job_id != id {
        return Err(invalid("routine webhook record names another routine"));
    }
    Ok(Some(record))
}

fn write_at(directory: &Path, record: &WebhookRecord) -> std::io::Result<()> {
    use ryu_durable::CheckpointCodec as _;
    use std::io::Write as _;
    if !crate::scheduler::store::is_valid_job_id(&record.job_id) {
        return Err(invalid("invalid routine id"));
    }
    std::fs::create_dir_all(directory)?;
    let sealed = codec()?.encode(&record.job_id, &record.to_json()?)?;
    let mut temporary = tempfile::NamedTempFile::new_in(directory)?;
    temporary.write_all(&sealed)?;
    temporary.as_file().sync_all()?;
    temporary
        .persist(file(directory, &record.job_id))
        .map_err(|error| error.error)?;
    Ok(())
}

/// Serializes the read, check and write of enable, rotate and disable.
static WRITES: Mutex<()> = Mutex::new(());

fn writes() -> std::sync::MutexGuard<'static, ()> {
    WRITES
        .lock()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn no_webhook() -> std::io::Error {
    std::io::Error::new(std::io::ErrorKind::NotFound, "this routine has no webhook")
}

fn current_at(directory: &Path, job: &ScheduledJob) -> std::io::Result<WebhookRecord> {
    load_at(directory, &job.id)?
        .filter(|record| record.belongs_to(job))
        .ok_or_else(no_webhook)
}

/// The webhook made for exactly this routine. `NotFound` when it has none.
pub(crate) fn current(job: &ScheduledJob) -> std::io::Result<WebhookRecord> {
    current_at(&directory(), job)
}

/// The record stored under routine id `id`, if any. It may have been made for
/// an earlier routine of the same id; check [`WebhookRecord::belongs_to`].
pub(crate) fn load(id: &str) -> std::io::Result<Option<WebhookRecord>> {
    load_at(&directory(), id)
}

/// Give `job` a webhook with a new secret. `AlreadyExists` when it has one; a
/// record left by an earlier routine of the same id is replaced.
pub(crate) fn enable(job: &ScheduledJob) -> std::io::Result<WebhookRecord> {
    let directory = directory();
    let _writes = writes();
    if load_at(&directory, &job.id)
        .ok()
        .flatten()
        .is_some_and(|record| record.belongs_to(job))
    {
        return Err(std::io::Error::new(
            std::io::ErrorKind::AlreadyExists,
            "this routine already has a webhook; rotate its secret instead",
        ));
    }
    let record = WebhookRecord {
        job_id: job.id.clone(),
        job_created_at: job.created_at.clone(),
        secret: new_secret(),
        created_at: chrono::Utc::now().to_rfc3339(),
        rotated_at: None,
    };
    write_at(&directory, &record)?;
    Ok(record)
}

/// Replace the secret of `job`'s webhook. The old secret stops working at
/// once. `NotFound` when the routine has no webhook.
pub(crate) fn rotate(job: &ScheduledJob) -> std::io::Result<WebhookRecord> {
    let directory = directory();
    let _writes = writes();
    let current = current_at(&directory, job)?;
    let record = WebhookRecord {
        secret: new_secret(),
        rotated_at: Some(chrono::Utc::now().to_rfc3339()),
        ..current
    };
    write_at(&directory, &record)?;
    Ok(record)
}

/// Remove the webhook stored under routine id `id`. `true` when one existed.
pub(crate) fn disable(id: &str) -> std::io::Result<bool> {
    if !crate::scheduler::store::is_valid_job_id(id) {
        return Ok(false);
    }
    let directory = directory();
    let _writes = writes();
    match std::fs::remove_file(file(&directory, id)) {
        Ok(()) => Ok(true),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// Whether any webhook record exists on this node.
pub(crate) fn any() -> bool {
    std::fs::read_dir(directory()).is_ok_and(|entries| {
        entries
            .flatten()
            .any(|entry| entry.path().extension().and_then(|e| e.to_str()) == Some("json"))
    })
}

#[cfg(test)]
mod tests {
    use super::super::tests::{routine, with_records_directory};
    use super::*;

    #[tokio::test]
    async fn the_secret_is_made_by_core_and_sealed_on_disk() {
        let directory = tempfile::tempdir().unwrap();
        with_records_directory(directory.path().to_owned(), async {
            let job = routine("sealed");
            let record = enable(&job).unwrap();
            let secret = record.secret().to_owned();
            assert!(secret.starts_with(SECRET_PREFIX));
            assert_eq!(secret.len(), SECRET_PREFIX.len() + 64);

            let stored = std::fs::read(file(directory.path(), &job.id)).unwrap();
            assert!(stored.starts_with(b"encb:v1:"));
            assert!(!String::from_utf8_lossy(&stored).contains(&secret));
            assert!(!format!("{record:?}").contains(&secret));

            let loaded = load(&job.id).unwrap().expect("record");
            assert_eq!(loaded.secret(), secret);
            assert!(loaded.belongs_to(&job));
            assert!(any());
        })
        .await;
    }

    #[tokio::test]
    async fn two_routines_never_share_a_secret_and_rotation_replaces_it() {
        let directory = tempfile::tempdir().unwrap();
        with_records_directory(directory.path().to_owned(), async {
            let (a, b) = (routine("a"), routine("b"));
            let first = enable(&a).unwrap();
            assert_ne!(first.secret(), enable(&b).unwrap().secret());
            assert_eq!(
                enable(&a).unwrap_err().kind(),
                std::io::ErrorKind::AlreadyExists
            );
            let rotated = rotate(&a).unwrap();
            assert_ne!(rotated.secret(), first.secret());
            assert_eq!(rotated.created_at, first.created_at);
            assert!(rotated.rotated_at.is_some());
            assert_eq!(load(&a.id).unwrap().unwrap().secret(), rotated.secret());
        })
        .await;
    }

    #[tokio::test]
    async fn a_record_does_not_open_under_another_id_and_plain_files_are_refused() {
        let directory = tempfile::tempdir().unwrap();
        with_records_directory(directory.path().to_owned(), async {
            let (a, b) = (routine("moved-a"), routine("moved-b"));
            enable(&a).unwrap();
            std::fs::copy(file(directory.path(), &a.id), file(directory.path(), &b.id)).unwrap();
            assert!(load(&b.id).is_err(), "a copied record must not open");

            let c = routine("plain");
            std::fs::write(
                file(directory.path(), &c.id),
                format!(
                    r#"{{"job_id":"{}","job_created_at":"{}","secret":"guess","created_at":"x"}}"#,
                    c.id, c.created_at
                ),
            )
            .unwrap();
            assert!(load(&c.id).is_err(), "a plain file is not a record");
        })
        .await;
    }

    #[tokio::test]
    async fn a_recreated_routine_does_not_inherit_the_old_webhook() {
        let directory = tempfile::tempdir().unwrap();
        with_records_directory(directory.path().to_owned(), async {
            let old = routine("recreated");
            let old_record = enable(&old).unwrap();
            let mut new = old.clone();
            new.created_at = "2027-01-01T00:00:00Z".to_owned();
            assert!(!old_record.belongs_to(&new));
            assert_eq!(
                rotate(&new).unwrap_err().kind(),
                std::io::ErrorKind::NotFound
            );
            // Enabling replaces the stale record with a new secret.
            let new_record = enable(&new).unwrap();
            assert_ne!(new_record.secret(), old_record.secret());
            assert!(new_record.belongs_to(&new));
        })
        .await;
    }

    #[tokio::test]
    async fn disabling_removes_the_record() {
        let directory = tempfile::tempdir().unwrap();
        with_records_directory(directory.path().to_owned(), async {
            assert!(!any());
            let job = routine("off");
            enable(&job).unwrap();
            assert!(disable(&job.id).unwrap());
            assert!(!disable(&job.id).unwrap());
            assert!(load(&job.id).unwrap().is_none());
            assert!(!any());
            assert!(!disable("../escape").unwrap());
        })
        .await;
    }
}
