//! Pieces shared by every install of an npm-distributed agent: finding the
//! package's Node entry point and running npm with a scrubbed environment.

use super::*;

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct InstalledBin {
    pub(super) prefix: PathBuf,
    pub(super) bin: PathBuf,
    pub(super) installed_at: u64,
}

/// The copy a build from before version pins recorded for exactly `spec`
/// (a folder named by its install time).
pub(super) fn installed_bin(root: &Path, spec: &str) -> Option<InstalledBin> {
    let spec_dir = root.join(spec_key(spec));
    let stamp = std::fs::read_to_string(spec_dir.join(CURRENT_FILE)).ok()?;
    let stamp = stamp.trim();
    let installed_at = stamp.parse::<u64>().ok()?;
    let prefix = spec_dir.join(stamp);
    let bin = resolve_package_bin(&prefix, package_name(spec)?)?;
    Some(InstalledBin {
        prefix,
        bin,
        installed_at,
    })
}

/// The JavaScript entry `npx` would run for `name` under `prefix`, or `None`
/// when the bin is not plain Node JavaScript (those keep going through `npx`).
pub(super) fn resolve_package_bin(prefix: &Path, name: &str) -> Option<PathBuf> {
    let package_dir = name
        .split('/')
        .fold(prefix.join("node_modules"), |dir, part| dir.join(part));
    let manifest: serde_json::Value =
        serde_json::from_str(&std::fs::read_to_string(package_dir.join("package.json")).ok()?)
            .ok()?;
    let unscoped = name.rsplit('/').next().unwrap_or(name);
    let relative = match manifest.get("bin")? {
        serde_json::Value::String(path) => path.clone(),
        serde_json::Value::Object(bins) => match bins.get(unscoped) {
            Some(path) => path.as_str()?.to_owned(),
            None if bins.len() == 1 => bins.values().next()?.as_str()?.to_owned(),
            None => return None,
        },
        _ => return None,
    };
    let relative = Path::new(&relative);
    if relative.is_absolute()
        || relative.components().any(|part| {
            !matches!(
                part,
                std::path::Component::Normal(_) | std::path::Component::CurDir
            )
        })
    {
        return None;
    }
    let package_dir = package_dir.canonicalize().ok()?;
    let bin = package_dir.join(relative).canonicalize().ok()?;
    if !bin.starts_with(&package_dir) {
        return None;
    }
    is_node_script(&bin).then_some(bin)
}

pub(super) fn is_node_script(path: &Path) -> bool {
    let by_extension = path
        .extension()
        .and_then(|extension| extension.to_str())
        .is_some_and(|extension| matches!(extension, "js" | "mjs" | "cjs"));
    if by_extension {
        return path.is_file();
    }
    let Ok(head) = std::fs::read(path).map(|bytes| bytes.into_iter().take(128).collect::<Vec<_>>())
    else {
        return false;
    };
    let head = String::from_utf8_lossy(&head);
    head.starts_with("#!")
        && head
            .lines()
            .next()
            .is_some_and(|line| line.contains("node"))
}

pub(super) fn npm_command() -> std::process::Command {
    // Rust spawns `.cmd` files through cmd.exe with batch-safe argument escaping.
    if cfg!(windows) {
        std::process::Command::new("npm.cmd")
    } else {
        std::process::Command::new("npm")
    }
}

/// Environment variables the installer keeps. Everything else Core inherited
/// (`RYU_TOKEN`, provider keys, cloud credentials, …) is dropped, so a
/// compromised package or dependency cannot read it while npm runs.
pub(super) const INSTALLER_ENV_ALLOWLIST: &[&str] = &[
    "PATH",
    "HOME",
    "USERPROFILE",
    "APPDATA",
    "LOCALAPPDATA",
    "TMP",
    "TEMP",
    "TMPDIR",
    "SystemRoot",
    "SYSTEMROOT",
    "SystemDrive",
    "ComSpec",
    "COMSPEC",
    "PATHEXT",
    "WINDIR",
    "LANG",
    "LC_ALL",
    "HTTPS_PROXY",
    "https_proxy",
    "HTTP_PROXY",
    "http_proxy",
    "NO_PROXY",
    "no_proxy",
    "NODE_EXTRA_CA_CERTS",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
];

pub(super) fn installer_env_allowed(name: &str) -> bool {
    INSTALLER_ENV_ALLOWLIST.contains(&name)
        || name.starts_with("NPM_CONFIG_")
        || name.starts_with("npm_config_")
}

/// Replace `command`'s environment with only the allowlisted entries of
/// `inherited` that npm needs (PATH, home/temp dirs, proxy, CA and npm
/// registry configuration).
pub(super) fn scrub_installer_env<I>(command: &mut std::process::Command, inherited: I)
where
    I: IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
{
    command.env_clear();
    for (name, value) in inherited {
        if name.to_str().is_some_and(installer_env_allowed) {
            command.env(name, value);
        }
    }
}

/// `npm install` for one spec into `prefix`, with a scrubbed environment and
/// lifecycle scripts disabled. The direct-spawn launcher only needs the
/// package's plain Node bin (see [`resolve_package_bin`]); the built-in agents'
/// bins resolve platform binaries from `optionalDependencies` at runtime, and
/// the only install script among them (`cline`'s `postinstall`, which is
/// `|| true`) is a startup cache the launcher falls back from.
pub(super) fn npm_install_command<I>(
    prefix: &Path,
    spec: &str,
    inherited: I,
) -> std::process::Command
where
    I: IntoIterator<Item = (std::ffi::OsString, std::ffi::OsString)>,
{
    let mut command = npm_command();
    scrub_installer_env(&mut command, inherited);
    command
        .arg("install")
        .arg("--prefix")
        .arg(prefix)
        .args([
            "--ignore-scripts",
            "--no-audit",
            "--no-fund",
            "--no-save",
            "--omit=dev",
            "--loglevel=error",
        ])
        .arg(spec)
        .stdin(std::process::Stdio::null());
    command
}
