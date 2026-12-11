//! Validators for everything a catalog document can put into a launch command
//! or an `mcp.json` entry.

use anyhow::{anyhow, bail, Result};

use crate::wire::PackageJson;

/// Sanitize a registry server name into a safe mcp.json key. The name is the map
/// key (not executed), but it must not contain the `__` legacy tool-id separator or
/// whitespace, and must be non-empty.
pub(crate) fn sanitize_server_name(name: &str) -> Result<String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        bail!("server name is empty");
    }
    if trimmed.contains("__") {
        bail!("server name `{trimmed}` contains the reserved `__` separator");
    }
    if trimmed.chars().any(char::is_whitespace) {
        bail!("server name `{trimmed}` contains whitespace");
    }
    Ok(trimmed.to_string())
}

/// Validate a package identifier (npm/pypi name or oci image ref). This becomes
/// part of an executed launch command, so it is treated as untrusted: reject
/// shell metacharacters and path traversal. Allows the characters real package
/// names use: letters, digits, and `@ / . _ - : +`.
pub(crate) fn validate_package_identifier(identifier: &str) -> Result<()> {
    if identifier.is_empty() {
        bail!("package identifier is empty");
    }
    // Path traversal guard (an identifier must never escape into a path).
    if identifier.contains("..") {
        bail!("package identifier `{identifier}` contains `..`");
    }
    // Reject a leading non [A-Za-z0-9@] char (argv flag-smuggling guard): an
    // identifier like `--foo` or `-x` would otherwise be parsed as an *option* by
    // npx / uvx / docker (not a package name) when the server is later launched.
    let first = identifier.chars().next().unwrap_or(' ');
    if !(first.is_ascii_alphanumeric() || first == '@') {
        bail!("package identifier `{identifier}` must start with a letter, digit, or `@`");
    }
    // Reject any character outside the safe package-name set. This rejects shell
    // metacharacters (; | & $ ` > < ( ) { } * ? ! \ ' " space newline …) outright.
    let ok = identifier
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '@' | '/' | '.' | '_' | '-' | ':' | '+'));
    if !ok {
        bail!("package identifier `{identifier}` contains disallowed characters");
    }
    Ok(())
}

/// Validate a package version string. Versions are simple semver-ish tokens; we
/// allow letters, digits, and `. - + _` (covers `1.2.3`, `1.2.3-rc.1`, `latest`).
pub(crate) fn validate_version(version: &str) -> Result<()> {
    // A version is concatenated into the spec (`pkg@ver` / `pkg==ver` / `pkg:ver`),
    // so a leading `-` could still smuggle a flag; reject it for consistency.
    if version.starts_with('-') {
        bail!("package version `{version}` may not start with `-`");
    }
    let lowered = version.to_ascii_lowercase();
    if matches!(
        lowered.as_str(),
        "latest" | "stable" | "next" | "dev" | "canary" | "*"
    ) || !version.chars().any(|c| c.is_ascii_digit())
    {
        bail!("package version `{version}` is not an immutable version");
    }
    let ok = version
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+' | '_'));
    if !ok {
        bail!("package version `{version}` contains disallowed characters");
    }
    Ok(())
}

pub(crate) fn validate_oci_digest(identifier: &str) -> Result<()> {
    let Some((_, digest)) = identifier.rsplit_once("@sha256:") else {
        bail!("OCI package `{identifier}` must use an immutable @sha256 digest instead of a tag");
    };
    if digest.len() != 64 || !digest.chars().all(|c| c.is_ascii_hexdigit()) {
        bail!("OCI package `{identifier}` has an invalid sha256 digest");
    }
    Ok(())
}

pub(crate) fn validate_registry_base(package: &PackageJson, expected: &str) -> Result<()> {
    if let Some(base) = package
        .registry_base_url
        .as_deref()
        .map(str::trim)
        .filter(|base| !base.is_empty())
    {
        let normalized = base.trim_end_matches('/');
        if normalized != expected {
            bail!("package registry `{normalized}` is not the verified `{expected}` registry");
        }
    }
    Ok(())
}

pub(crate) fn validate_optional_file_sha256(package: &PackageJson) -> Result<()> {
    let Some(digest) = package.file_sha256.as_deref() else {
        return Ok(());
    };
    if digest.len() != 64
        || !digest
            .chars()
            .all(|character| character.is_ascii_hexdigit() && !character.is_ascii_uppercase())
    {
        bail!("package file_sha256 must be 64 lowercase hexadecimal characters");
    }
    Ok(())
}

/// Validate a remote URL: it must be a well-formed `https`/`http` URL. (We allow
/// `http` for localhost-style dev remotes; the SSRF guard only applies to *our*
/// fetches, not to a URL the user explicitly installs and later connects to.)
pub(crate) fn validate_remote_url(url: &str) -> Result<String> {
    let trimmed = url.trim();
    let parsed = url::Url::parse(trimmed)
        .map_err(|e| anyhow!("remote URL `{trimmed}` is not a valid URL: {e}"))?;
    match parsed.scheme() {
        "https" | "http" => Ok(trimmed.to_string()),
        other => bail!("remote URL scheme `{other}` is not supported (expected http/https)"),
    }
}
