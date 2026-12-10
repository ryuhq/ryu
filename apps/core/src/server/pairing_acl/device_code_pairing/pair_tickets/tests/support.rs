//! Helpers shared by the pairing ticket tests: cleanup of the devices a test
//! paired, a capture of the log, and the check that a text holds no secret.

use std::sync::Mutex;

/// Removes the devices a test paired when it ends, also when it fails, so the
/// paired-client store is left as it was found.
#[derive(Default)]
pub(in super::super) struct PairedDevices(Vec<String>);

impl PairedDevices {
    pub(in super::super) fn track(&mut self, client_id: &str) {
        self.0.push(client_id.to_owned());
    }
}

impl Drop for PairedDevices {
    fn drop(&mut self) {
        let mut clients = crate::pairing::load_paired_clients();
        clients
            .clients
            .retain(|client| !self.0.contains(&client.id));
        let _ = crate::pairing::save_paired_clients(&clients);
    }
}

#[derive(Clone, Default)]
struct LogBuffer(std::sync::Arc<Mutex<Vec<u8>>>);

impl std::io::Write for LogBuffer {
    fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
        self.0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .extend_from_slice(bytes);
        Ok(bytes.len())
    }

    fn flush(&mut self) -> std::io::Result<()> {
        Ok(())
    }
}

/// Run `action` with every log line of this thread, at every level, written
/// to a buffer, and return the buffer beside the result.
pub(in super::super) fn capture_logs<T>(action: impl FnOnce() -> T) -> (T, String) {
    let buffer = LogBuffer::default();
    let writer = buffer.clone();
    let subscriber = tracing_subscriber::fmt()
        .with_max_level(tracing::Level::TRACE)
        .with_ansi(false)
        .with_writer(move || writer.clone())
        .finish();
    let output = tracing::subscriber::with_default(subscriber, action);
    let bytes = buffer
        .0
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clone();
    (output, String::from_utf8_lossy(&bytes).into_owned())
}

/// Fail when `text` holds `secret`, its part after the prefix, or the start
/// of that part. The text is not printed, because it may hold the secret.
pub(in super::super) fn assert_holds_no_secret(text: &str, secret: &str, what: &str) {
    let body = secret
        .split_once('_')
        .map(|(_, body)| body)
        .unwrap_or(secret);
    assert!(body.len() >= 16, "{what} is too short to be a real secret");
    assert!(!text.contains(secret), "{what} appears in full");
    assert!(!text.contains(body), "{what} appears without its prefix");
    assert!(!text.contains(&body[..16]), "the start of {what} appears");
}
