//! Package ownership checks against npm and PyPI before a package may become a
//! launch command.

use anyhow::{anyhow, bail, Context, Result};
use serde_json::Value;

use crate::registry::urlencode;
use crate::validate::{
    validate_oci_digest, validate_optional_file_sha256, validate_package_identifier,
    validate_registry_base, validate_version,
};
use crate::wire::{PackageJson, ServerJson};
use crate::{host, NPM_REGISTRY_BASE, PYPI_REGISTRY_BASE};

pub(crate) async fn verify_package_metadata(
    server: &ServerJson,
    package: &PackageJson,
) -> Result<()> {
    let identifier = package
        .identifier
        .as_deref()
        .map(str::trim)
        .filter(|identifier| !identifier.is_empty())
        .ok_or_else(|| anyhow!("package has no identifier"))?;
    validate_package_identifier(identifier)?;
    let version = package
        .version
        .as_deref()
        .map(str::trim)
        .filter(|version| !version.is_empty())
        .ok_or_else(|| anyhow!("package `{identifier}` has no immutable version"))?;
    validate_version(version)?;
    validate_optional_file_sha256(package)?;

    let registry = package
        .registry_type
        .as_deref()
        .unwrap_or("npm")
        .to_ascii_lowercase();
    match registry.as_str() {
        "npm" => {
            validate_registry_base(package, NPM_REGISTRY_BASE)?;
            let url = format!(
                "{NPM_REGISTRY_BASE}/{}/{}",
                urlencode(identifier),
                urlencode(version)
            );
            let body = host()
                .guarded_get_bytes(&url)
                .await
                .with_context(|| format!("verifying npm package `{identifier}@{version}`"))?;
            let metadata: Value = serde_json::from_slice(&body)
                .with_context(|| format!("parsing npm metadata for `{identifier}@{version}`"))?;
            let actual_name = metadata.get("name").and_then(Value::as_str);
            let actual_version = metadata.get("version").and_then(Value::as_str);
            let mcp_name = metadata.get("mcpName").and_then(Value::as_str);
            if actual_name != Some(identifier)
                || actual_version != Some(version)
                || mcp_name != Some(server.name.as_str())
            {
                bail!(
                    "npm package `{identifier}@{version}` does not prove ownership of MCP server `{}`",
                    server.name
                );
            }
        }
        "pypi" => {
            validate_registry_base(package, PYPI_REGISTRY_BASE)?;
            let url = format!(
                "{PYPI_REGISTRY_BASE}/pypi/{}/{}/json",
                urlencode(identifier),
                urlencode(version)
            );
            let body = host()
                .guarded_get_bytes(&url)
                .await
                .with_context(|| format!("verifying PyPI package `{identifier}=={version}`"))?;
            let metadata: Value = serde_json::from_slice(&body)
                .with_context(|| format!("parsing PyPI metadata for `{identifier}=={version}`"))?;
            let info = metadata
                .get("info")
                .ok_or_else(|| anyhow!("PyPI metadata has no `info` object"))?;
            let actual_name = info.get("name").and_then(Value::as_str);
            let actual_version = info.get("version").and_then(Value::as_str);
            let description = info
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            if actual_name
                .is_none_or(|name| normalize_python_name(name) != normalize_python_name(identifier))
                || actual_version != Some(version)
                || !has_mcp_name_marker(description, &server.name)
            {
                bail!(
                    "PyPI package `{identifier}=={version}` does not prove ownership of MCP server `{}`",
                    server.name
                );
            }
        }
        "oci" | "docker" => {
            validate_oci_digest(identifier)?;
        }
        other => bail!("unsupported package registry_type `{other}`"),
    }
    Ok(())
}

fn normalize_python_name(name: &str) -> String {
    name.chars()
        .map(|character| match character {
            '_' | '.' => '-',
            other => other.to_ascii_lowercase(),
        })
        .collect()
}

pub(crate) fn has_mcp_name_marker(description: &str, server_name: &str) -> bool {
    let marker = format!("mcp-name: {server_name}");
    let mut offset = 0;
    while let Some(relative) = description[offset..].find(&marker) {
        let start = offset + relative;
        let before_ok = start == 0
            || description[..start]
                .chars()
                .next_back()
                .is_some_and(|character| character.is_whitespace() || character == '<');
        let end = start + marker.len();
        let after_ok = description[end..]
            .chars()
            .next()
            .is_none_or(|character| character.is_whitespace() || character == '<');
        if before_ok && after_ok {
            return true;
        }
        offset = end;
    }
    false
}
