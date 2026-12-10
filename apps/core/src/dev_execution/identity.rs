//! Process identity of the execution host and the bootstrap receipt that proves it.
use super::*;

pub(super) fn identity(pid: u32) -> Option<(PathBuf, u64)> {
    let system = System::new_all();
    let process = system.process(Pid::from_u32(pid))?;
    Some((process.exe()?.to_path_buf(), process.start_time()))
}
// Linux start ticks are readable without ptrace permission, unlike exe/environ.
// A version-three receipt uses this kernel generation rather than epoch seconds.
#[cfg(target_os = "linux")]
pub(super) fn process_generation(pid: u32) -> Option<u64> {
    let stat = process_stat(pid)?;
    stat.live.then_some(stat.start_time)
}
#[cfg(not(target_os = "linux"))]
pub(super) fn process_generation(pid: u32) -> Option<u64> {
    let system = System::new_all();
    Some(system.process(Pid::from_u32(pid))?.start_time())
}
pub(super) fn signed_identity(record: &WorkerRecord, domain: &str, nonce: &str) -> String {
    let mut public = record.clone();
    public.proof_key.clear();
    let mut payload = format!("ryu-dev-execution-{domain}-v3:{nonce}:").into_bytes();
    payload.extend(serde_json::to_vec(&public).expect("execution identity serialization"));
    ryu_crypto::hmac_sha256_hex(record.proof_key.as_bytes(), &payload)
}
pub(super) fn proof_matches(actual: &str, expected: &str) -> bool {
    actual.len() == expected.len()
        && actual
            .bytes()
            .zip(expected.bytes())
            .fold(0u8, |difference, (a, b)| difference | (a ^ b))
            == 0
}
#[derive(Serialize, Deserialize)]
pub(super) struct BootstrapReceipt {
    pub(super) identity: WorkerRecord,
    pub(super) proof: String,
}
pub(super) async fn publish_worker_identity(data_dir: &Path) -> Result<WorkerRecord> {
    use tokio::io::AsyncWriteExt;
    let pid = std::process::id();
    let record = WorkerRecord {
        version: RECORD_VERSION,
        pid,
        executable: std::fs::canonicalize(std::env::current_exe()?)?,
        start_time: process_generation(pid).context("read protected worker generation")?,
        private_bind: std::env::var("RYU_BIND")?.parse()?,
        public_bind: std::env::var(PUBLIC_BIND_ENV)?.parse()?,
        data_dir: data_dir.to_owned(),
        proof_key: std::env::var(PROOF_ENV)?,
    };
    let nonce = std::env::var(BOOTSTRAP_NONCE_ENV)?;
    let mut receipt = BootstrapReceipt {
        proof: signed_identity(&record, "bootstrap", &nonce),
        identity: record.clone(),
    };
    receipt.identity.proof_key.clear();
    let address: SocketAddr = std::env::var(BOOTSTRAP_ENV)?.parse()?;
    if !address.ip().is_loopback() || record.proof_key.len() != 64 || nonce.len() != 64 {
        bail!("invalid execution bootstrap coordinates");
    }
    let mut stream = TcpStream::connect(address).await?;
    stream.write_all(&serde_json::to_vec(&receipt)?).await?;
    stream.shutdown().await?;
    Ok(record)
}
pub(super) async fn accept_worker_identity(
    listener: &TcpListener,
    expected: &WorkerRecord,
    nonce: &str,
) -> Result<()> {
    use tokio::io::AsyncReadExt;
    let (stream, peer) = listener.accept().await?;
    if !peer.ip().is_loopback() {
        bail!("execution bootstrap requires loopback");
    }
    let mut bytes = Vec::new();
    stream.take(8193).read_to_end(&mut bytes).await?;
    if bytes.len() > 8192 {
        bail!("execution bootstrap receipt is too large");
    }
    let receipt: BootstrapReceipt = serde_json::from_slice(&bytes)?;
    let mut public = expected.clone();
    public.proof_key.clear();
    if receipt.identity != public
        || !proof_matches(
            &receipt.proof,
            &signed_identity(expected, "bootstrap", nonce),
        )
    {
        bail!("execution bootstrap identity authentication failed");
    }
    if process_generation(expected.pid) != Some(expected.start_time) {
        bail!("execution host changed during bootstrap");
    }
    Ok(())
}
