//! On-disk layout of Ryu's own copies of npm-distributed agents.
//!
//! One folder per package, `<store>/<package key>/`, holding:
//!
//! - `v<version>-<stamp>/` - one staged install per folder, never changed
//!   after it is validated;
//! - `current` - the folder name agents start from;
//! - `previous` - the folder `current` replaced, kept as the working copy to
//!   fall back to;
//! - `pending` - a validated folder waiting for the agent's sessions to end;
//! - `failed.json` - why the last install of a version did not finish.
//!
//! Installs made before versions were pinned sit in `<store>/<key of
//! name@latest>/<stamp>/` (or, for a spec without a version, in this folder
//! under a numeric name). They are read as a previous copy, never as the
//! pinned one.

use super::*;

pub(super) const PREVIOUS_FILE: &str = "previous";
pub(super) const PENDING_FILE: &str = "pending";
const FAILED_FILE: &str = "failed.json";
const RECORD_FILE: &str = "ryu-pin.json";
/// How long a failed install of one version waits before it is tried again.
pub(super) const RETRY_AFTER: Duration = Duration::from_secs(6 * 60 * 60);

/// Written into a staged folder once its hash and its handshake are checked.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct PinRecord {
    pub(super) package: String,
    pub(super) version: String,
    /// sha512 of the tarball this folder was installed from.
    pub(super) integrity: String,
    /// Whether that hash was compared with a lock file row.
    pub(super) hash_checked: bool,
    /// What the agent called itself when it answered `initialize`.
    #[serde(default)]
    pub(super) agent_name: Option<String>,
    #[serde(default)]
    pub(super) agent_version: Option<String>,
    pub(super) installed_at: u64,
}

/// Why an install did not finish, and whether trying again can help.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "snake_case")]
pub(super) enum FailureKind {
    /// The tarball is not the one the lock file pins. Never started.
    HashMismatch,
    /// The package has no Node entry point; it keeps running through `npx`.
    NoNodeBin,
    /// A step failed or timed out. Tried again after [`RETRY_AFTER`].
    Other,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct FailureRecord {
    pub(super) version: String,
    pub(super) kind: FailureKind,
    pub(super) reason: String,
    pub(super) at: u64,
}

/// An installed copy and the version its own manifest reports.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct InstalledCopy {
    pub(super) install: InstalledBin,
    pub(super) version: String,
    pub(super) folder: String,
}

pub(super) fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |elapsed| elapsed.as_secs())
}

/// A pointer file may only name a folder directly inside the package folder.
fn safe_folder_name(name: &str) -> bool {
    !name.is_empty()
        && name != "."
        && name != ".."
        && name.len() <= 120
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_' | b'+'))
}

/// The version in `<prefix>/node_modules/<name>/package.json`, when that
/// manifest is the named package and its version is exact.
pub(super) fn package_version(prefix: &Path, name: &str) -> Option<String> {
    let manifest = name
        .split('/')
        .fold(prefix.join("node_modules"), |dir, part| dir.join(part))
        .join("package.json");
    let value: serde_json::Value = serde_json::from_slice(&std::fs::read(manifest).ok()?).ok()?;
    if value.get("name").and_then(|field| field.as_str()) != Some(name) {
        return None;
    }
    let version = value.get("version").and_then(|field| field.as_str())?;
    semver::Version::parse(version).ok()?;
    Some(version.to_owned())
}

fn stamp_of(folder: &str) -> u64 {
    folder
        .rsplit('-')
        .next()
        .and_then(|stamp| stamp.parse().ok())
        .unwrap_or(0)
}

pub(super) struct PackageStore {
    pub(super) dir: PathBuf,
    name: String,
}

impl PackageStore {
    pub(super) fn new(root: &Path, name: &str) -> Self {
        Self {
            dir: root.join(spec_key(name)),
            name: name.to_owned(),
        }
    }

    fn pointer(&self, file: &str) -> Option<String> {
        let text = std::fs::read_to_string(self.dir.join(file)).ok()?;
        let folder = text.trim();
        safe_folder_name(folder).then(|| folder.to_owned())
    }

    fn copy_in(dir: &Path, folder: &str, name: &str) -> Option<InstalledCopy> {
        let prefix = dir.join(folder);
        let bin = resolve_package_bin(&prefix, name)?;
        let version = package_version(&prefix, name)?;
        Some(InstalledCopy {
            install: InstalledBin {
                prefix,
                bin,
                installed_at: stamp_of(folder),
            },
            version,
            folder: folder.to_owned(),
        })
    }

    fn copy(&self, folder: &str) -> Option<InstalledCopy> {
        Self::copy_in(&self.dir, folder, &self.name)
    }

    pub(super) fn current(&self) -> Option<InstalledCopy> {
        self.copy(&self.pointer(CURRENT_FILE)?)
    }

    pub(super) fn previous(&self) -> Option<InstalledCopy> {
        self.copy(&self.pointer(PREVIOUS_FILE)?)
    }

    pub(super) fn pending(&self) -> Option<InstalledCopy> {
        self.copy(&self.pointer(PENDING_FILE)?)
    }

    /// The copy an older build installed for `name@latest`.
    pub(super) fn legacy(&self, root: &Path) -> Option<InstalledCopy> {
        let install = installed_bin(root, &format!("{}@latest", self.name))?;
        let version = package_version(&install.prefix, &self.name)?;
        let folder = install.prefix.file_name()?.to_str()?.to_owned();
        Some(InstalledCopy {
            install,
            version,
            folder,
        })
    }

    pub(super) fn record(&self, copy: &InstalledCopy) -> Option<PinRecord> {
        let bytes = std::fs::read(copy.install.prefix.join(RECORD_FILE)).ok()?;
        serde_json::from_slice(&bytes).ok()
    }

    pub(super) fn write_record(prefix: &Path, record: &PinRecord) -> anyhow::Result<()> {
        std::fs::write(prefix.join(RECORD_FILE), serde_json::to_vec_pretty(record)?)?;
        Ok(())
    }

    /// Whether `copy` is the pinned version and went through the hash and
    /// handshake checks of this installer.
    pub(super) fn is_pinned_copy(
        &self,
        copy: &InstalledCopy,
        pinned: &crate::sidecar::agents::acp_registry::pins::PinnedSpec,
    ) -> bool {
        copy.version == pinned.version
            && self.record(copy).is_some_and(|record| {
                record.package == pinned.name
                    && record.version == pinned.version
                    && (pinned.integrity.is_none()
                        || (record.hash_checked
                            && pinned.integrity.as_deref() == Some(record.integrity.as_str())))
            })
    }

    fn write_pointer(&self, file: &str, folder: &str) -> std::io::Result<()> {
        std::fs::create_dir_all(&self.dir)?;
        let staged = self.dir.join(format!("{file}.tmp"));
        std::fs::write(&staged, folder)?;
        std::fs::rename(&staged, self.dir.join(file))
    }

    pub(super) fn set_pending(&self, folder: &str) -> std::io::Result<()> {
        self.write_pointer(PENDING_FILE, folder)
    }

    /// Start new agents from `folder`. The folder it replaces becomes the
    /// previous copy; nothing is deleted here.
    pub(super) fn activate(&self, folder: &str) -> std::io::Result<()> {
        let replaced = self.pointer(CURRENT_FILE);
        if replaced.as_deref() == Some(folder) {
            return Ok(());
        }
        if let Some(replaced) = replaced.as_deref() {
            self.write_pointer(PREVIOUS_FILE, replaced)?;
        }
        self.write_pointer(CURRENT_FILE, folder)?;
        if self.pointer(PENDING_FILE).as_deref() == Some(folder) {
            let _ = std::fs::remove_file(self.dir.join(PENDING_FILE));
        }
        Ok(())
    }

    /// Switch to a validated copy that waited for the agent's sessions to end.
    pub(super) fn activate_pending(&self) -> bool {
        let Some(pending) = self.pending() else {
            return false;
        };
        self.activate(&pending.folder).is_ok()
    }

    pub(super) fn failure(&self) -> Option<FailureRecord> {
        serde_json::from_slice(&std::fs::read(self.dir.join(FAILED_FILE)).ok()?).ok()
    }

    pub(super) fn record_failure(&self, failure: &FailureRecord) {
        if std::fs::create_dir_all(&self.dir).is_ok() {
            if let Ok(bytes) = serde_json::to_vec_pretty(failure) {
                let _ = std::fs::write(self.dir.join(FAILED_FILE), bytes);
            }
        }
    }

    pub(super) fn clear_failure(&self) {
        let _ = std::fs::remove_file(self.dir.join(FAILED_FILE));
    }

    /// Whether an install of `version` should be started at `now`.
    pub(super) fn should_install(&self, version: &str, now: u64) -> bool {
        match self.failure() {
            Some(failure) if failure.version == version => match failure.kind {
                FailureKind::NoNodeBin => false,
                FailureKind::HashMismatch | FailureKind::Other => {
                    now.saturating_sub(failure.at) >= RETRY_AFTER.as_secs()
                }
            },
            _ => true,
        }
    }

    /// Remove staged folders that nothing points at. A folder still in use
    /// fails to delete and is tried again after the next install.
    pub(super) fn prune(&self) {
        let keep: Vec<String> = [CURRENT_FILE, PREVIOUS_FILE, PENDING_FILE]
            .iter()
            .filter_map(|file| self.pointer(file))
            .collect();
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name();
            let Some(name) = name.to_str() else {
                continue;
            };
            let staged = name.starts_with('v') || name.parse::<u64>().is_ok();
            if staged && !keep.iter().any(|kept| kept == name) && entry.path().is_dir() {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
}
