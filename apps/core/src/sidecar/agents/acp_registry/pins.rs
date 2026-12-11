//! Exact versions, hashes and floors for the agent packages Ryu installs itself.
//!
//! `apps/core/src/agent_pins.lock.json` (next to the managed Pi baseline in
//! `required_update_runtime.rs`) is the one place a version is chosen. Core embeds it, so a build always launches and installs the versions
//! it was released with. A row changes only through `bun tools/bump-agent-pin.mjs`,
//! run by a person or a routine, never by the app.
//!
//! Three kinds of launch exist:
//!
//! - a package with a row here: installed at the row's exact version, and the
//!   downloaded tarball must match the row's hash;
//! - a package the ACP registry names with an exact version and that has no row:
//!   installed at that exact version, with no hash from this file;
//! - anything else (a floating spec such as `name@latest` that a user wrote for
//!   their own agent): never installed by Ryu and never treated as pinned.

use std::sync::OnceLock;

use serde::Deserialize;

const LOCK_SOURCE: &str = include_str!("../../../agent_pins.lock.json");
const SCHEMA: u32 = 1;

/// A package that must be present in a pinned package's installed tree.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Requirement {
    pub package: String,
    pub min_version: String,
}

/// One npm package Ryu installs itself.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct NpmPin {
    pub package: String,
    /// The exact version every install and launch uses.
    pub version: String,
    /// Subresource integrity of the registry tarball (`sha512-<base64>`).
    pub integrity: String,
    /// The day the version was published (`YYYY-MM-DD`).
    pub published: String,
    /// The day the row was written (`YYYY-MM-DD`).
    pub pinned: String,
    /// The oldest version of this package this build accepts.
    pub min_version: String,
    /// Versions that are never started, whatever their order.
    #[serde(default)]
    pub blocked: Vec<String>,
    #[serde(default)]
    pub requires: Vec<Requirement>,
}

/// One Python package `uvx` runs for Ryu. `uvx` owns the install, so the row
/// fixes the version only.
#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct UvxPin {
    pub package: String,
    pub version: String,
    pub published: String,
    pub pinned: String,
}

#[derive(Debug, Clone, Deserialize, PartialEq, Eq)]
pub struct LockFile {
    pub schema: u32,
    #[serde(default)]
    pub npm: Vec<NpmPin>,
    #[serde(default)]
    pub uvx: Vec<UvxPin>,
}

/// Parse and check a lock file. Every problem is an error, so a bad row can
/// never reach a launch.
pub fn parse(source: &str) -> Result<LockFile, String> {
    let lock: LockFile =
        serde_json::from_str(source).map_err(|error| format!("agent pins: {error}"))?;
    if lock.schema != SCHEMA {
        return Err(format!(
            "agent pins: schema {} is not supported",
            lock.schema
        ));
    }
    let mut seen = std::collections::HashSet::new();
    for pin in &lock.npm {
        let package = pin.package.as_str();
        if !seen.insert(format!("npm:{package}")) {
            return Err(format!("agent pins: {package} has two rows"));
        }
        if split_npm_spec(package) != Some((package, None)) {
            return Err(format!("agent pins: {package} is not a package name"));
        }
        if !is_exact_version(&pin.version) {
            return Err(format!(
                "agent pins: {package} version {} is not exact",
                pin.version
            ));
        }
        if !is_sha512_integrity(&pin.integrity) {
            return Err(format!("agent pins: {package} has no sha512 hash"));
        }
        if !is_exact_version(&pin.min_version) || !version_at_least(&pin.version, &pin.min_version)
        {
            return Err(format!(
                "agent pins: {package} floor {} is above its version {}",
                pin.min_version, pin.version
            ));
        }
        if pin.blocked.iter().any(|blocked| blocked == &pin.version) {
            return Err(format!("agent pins: {package} blocks its own version"));
        }
        if pin
            .blocked
            .iter()
            .chain(pin.requires.iter().map(|required| &required.min_version))
            .any(|version| !is_exact_version(version))
        {
            return Err(format!(
                "agent pins: {package} names a version that is not exact"
            ));
        }
        if !(is_day(&pin.published) && is_day(&pin.pinned)) {
            return Err(format!("agent pins: {package} needs YYYY-MM-DD dates"));
        }
    }
    for pin in &lock.uvx {
        let package = pin.package.as_str();
        if !seen.insert(format!("uvx:{package}")) {
            return Err(format!("agent pins: {package} has two rows"));
        }
        if !is_python_package_name(package) || !is_python_version(&pin.version) {
            return Err(format!("agent pins: uvx row {package} is not exact"));
        }
        if !(is_day(&pin.published) && is_day(&pin.pinned)) {
            return Err(format!("agent pins: {package} needs YYYY-MM-DD dates"));
        }
    }
    Ok(lock)
}

/// The lock file this build was compiled with.
pub fn lock() -> &'static LockFile {
    static LOCK: OnceLock<LockFile> = OnceLock::new();
    LOCK.get_or_init(|| match parse(LOCK_SOURCE) {
        Ok(lock) => lock,
        // The embedded file is checked by this module's tests, so this only
        // happens in a build that skipped them. Launch nothing as pinned then.
        Err(error) => {
            tracing::error!(%error, "embedded agent pins are invalid; no package is pinned");
            LockFile {
                schema: SCHEMA,
                npm: Vec::new(),
                uvx: Vec::new(),
            }
        }
    })
}

pub fn npm_pin(package: &str) -> Option<&'static NpmPin> {
    lock().npm.iter().find(|pin| pin.package == package)
}

pub fn uvx_pin(package: &str) -> Option<&'static UvxPin> {
    lock().uvx.iter().find(|pin| pin.package == package)
}

/// One version such as `1.2.3` or `1.2.3-rc.1`, never a range or a tag.
pub fn is_exact_version(version: &str) -> bool {
    semver::Version::parse(version).is_ok()
}

/// Whether `version` is at or above `floor`. Unreadable versions are not.
pub fn version_at_least(version: &str, floor: &str) -> bool {
    match (
        semver::Version::parse(version),
        semver::Version::parse(floor),
    ) {
        (Ok(version), Ok(floor)) => version >= floor,
        _ => false,
    }
}

fn is_sha512_integrity(integrity: &str) -> bool {
    integrity.strip_prefix("sha512-").is_some_and(|digest| {
        digest.len() == 88
            && digest
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'+' | b'/' | b'='))
    })
}

fn is_day(day: &str) -> bool {
    let bytes = day.as_bytes();
    bytes.len() == 10
        && bytes.iter().enumerate().all(|(index, byte)| {
            if index == 4 || index == 7 {
                *byte == b'-'
            } else {
                byte.is_ascii_digit()
            }
        })
}

fn is_python_package_name(name: &str) -> bool {
    !name.is_empty()
        && name
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
}

fn is_python_version(version: &str) -> bool {
    version.as_bytes().first().is_some_and(u8::is_ascii_digit)
        && version
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'.')
}

/// `@scope/name@1.2.3` as (`@scope/name`, `Some("1.2.3")`). `None` when the
/// text is not an npm spec.
pub fn split_npm_spec(spec: &str) -> Option<(&str, Option<&str>)> {
    let name = crate::sidecar::adapters::acp_direct_spawn::package_name(spec)?;
    match spec[name.len()..].strip_prefix('@') {
        Some("") => None,
        Some(version) => Some((name, Some(version))),
        None if spec.len() == name.len() => Some((name, None)),
        None => None,
    }
}

/// What Ryu may install for one npm launch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PinnedSpec {
    pub name: String,
    pub version: String,
    /// The lock row's tarball hash. `None` for a version the ACP registry
    /// named, which has no row in the lock file.
    pub integrity: Option<String>,
    /// The oldest copy that may run while this version is not installed.
    pub min_version: Option<String>,
    pub blocked: Vec<String>,
    pub requires: Vec<Requirement>,
}

impl PinnedSpec {
    /// `name@version`, the only spec Ryu's installer accepts.
    pub fn spec(&self) -> String {
        format!("{}@{}", self.name, self.version)
    }

    /// Whether an installed copy at `version` may be started.
    pub fn accepts(&self, version: &str) -> bool {
        !self.blocked.iter().any(|blocked| blocked == version)
            && self
                .min_version
                .as_deref()
                .is_none_or(|floor| version_at_least(version, floor))
    }
}

/// A spec Ryu refuses to install because nothing fixes its version.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UnpinnedSpec {
    pub spec: String,
}

impl std::fmt::Display for UnpinnedSpec {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            formatter,
            "{} has no exact version and no row in the agent lock file",
            self.spec
        )
    }
}

impl std::error::Error for UnpinnedSpec {}

/// Resolve an npm spec to the one version Ryu installs for it. A lock row wins
/// over the version in the spec; a spec without a row must name an exact
/// version itself.
pub fn resolve_npm_spec(spec: &str) -> Result<PinnedSpec, UnpinnedSpec> {
    let spec = spec.trim();
    let unpinned = || UnpinnedSpec {
        spec: spec.to_owned(),
    };
    let (name, version) = split_npm_spec(spec).ok_or_else(unpinned)?;
    if let Some(pin) = npm_pin(name) {
        return Ok(PinnedSpec {
            name: pin.package.clone(),
            version: pin.version.clone(),
            integrity: Some(pin.integrity.clone()),
            min_version: Some(pin.min_version.clone()),
            blocked: pin.blocked.clone(),
            requires: pin.requires.clone(),
        });
    }
    match version {
        Some(version) if is_exact_version(version) => Ok(PinnedSpec {
            name: name.to_owned(),
            version: version.to_owned(),
            integrity: None,
            min_version: None,
            blocked: Vec::new(),
            requires: Vec::new(),
        }),
        _ => Err(unpinned()),
    }
}

/// The spec a launch declaration carries for an npm package: the pinned
/// `name@version`. A spec nothing pins comes back unchanged, so a floating
/// spec a user wrote stays theirs and is never treated as pinned.
pub fn pinned_npm_spec(spec: &str) -> String {
    resolve_npm_spec(spec).map_or_else(|_| spec.trim().to_owned(), |pinned| pinned.spec())
}

/// The spec a `uvx` launch carries: `name@version` from the lock row, else the
/// exact version the ACP registry named (`name==1.2.3` or `name@1.2.3`), else
/// the bare name.
pub fn pinned_uvx_spec(spec: &str) -> String {
    let spec = spec.trim();
    let (name, version) = match spec.split_once("==") {
        Some((name, version)) => (name, Some(version)),
        None => match spec.split_once('@') {
            Some((name, version)) => (name, Some(version)),
            None => (spec, None),
        },
    };
    if let Some(pin) = uvx_pin(name) {
        return format!("{}@{}", pin.package, pin.version);
    }
    match version {
        Some(version) if is_python_package_name(name) && is_python_version(version) => {
            format!("{name}@{version}")
        }
        _ => name.to_owned(),
    }
}

#[cfg(test)]
#[path = "pins_tests.rs"]
mod tests;
