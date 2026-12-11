//! Install plans: turn a parsed server into a validated `mcp.json` entry.

use anyhow::{anyhow, bail, Result};

use crate::provenance::verify_package_metadata;
use crate::registry::find_server;
use crate::validate::{
    sanitize_server_name, validate_oci_digest, validate_package_identifier, validate_remote_url,
    validate_version,
};
use crate::wire::{PackageJson, ServerJson};
use crate::{registry_base, DEFAULT_REGISTRY_BASE};

// ── Install: build a validated mcp.json entry ───────────────────────────────

/// The kind of mcp.json entry an install resolves to: a local stdio launch
/// command, or a remote URL. Kept as an enum so the route can report which path
/// was taken.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum McpEntryPlan {
    /// A local stdio server: a launch command + its args.
    Stdio { command: String, args: Vec<String> },
    /// A hosted remote server reached by URL.
    Remote { url: String },
}

/// The resolved install plan: the server name (the mcp.json key) plus the entry
/// to write and a human description. Returned by [`plan_install`] so the route
/// can write the entry and surface the command to the user.
#[derive(Debug, Clone)]
pub struct InstallPlan {
    /// The mcp.json key (sanitized server name; no `__`, no whitespace).
    pub server_name: String,
    /// The entry to write.
    pub entry: McpEntryPlan,
    /// Human description carried into the mcp.json entry's `description`.
    pub description: Option<String>,
    /// Registry version at install time (recorded so an update can be detected).
    pub version: Option<String>,
    /// The catalog id (registry server name) — how to look the server up later.
    pub catalog_id: String,
}

/// Resolve a registry server `id` into a verified [`InstallPlan`]. Prefers a
/// stdio package (the local launch path) and falls back to the first remote URL.
/// Executable packages must prove exact registry ownership before they are baked
/// into a launch command. **This never launches or downloads anything** — it only
/// builds the descriptor.
pub async fn plan_install(base_url: Option<&str>, id: &str) -> Result<InstallPlan> {
    let server = find_server(base_url, id).await?;
    if has_stdio_package(&server) && registry_base(base_url) != DEFAULT_REGISTRY_BASE {
        bail!(
            "refusing executable MCP packages from a non-official registry mirror; use a hosted remote or the official MCP registry"
        );
    }
    verify_and_plan(&server).await
}

/// Verify the package registry metadata before turning a parsed server into a
/// launch command. Remote-only servers do not need package verification.
///
/// This is the boundary that prevents a public instruction/catalog file from
/// becoming `npx`, `uvx`, or `docker` execution. The package manager still owns
/// its normal artifact-integrity checks, but Ryu first requires an exact package
/// name/version and the ownership marker used by the upstream MCP registries.
pub async fn verify_and_plan(server: &ServerJson) -> Result<InstallPlan> {
    let mut verified = server.clone();
    if let Some(package) = server.packages.iter().find(|package| package.is_stdio()) {
        verify_package_metadata(server, package).await?;
        verified.mark_package_provenance_verified();
    }
    plan_from_server(&verified)
}

/// Build an [`InstallPlan`] from a parsed server (shared by [`plan_install`] and
/// the no-network tests).
///
/// `pub(crate)` so sibling Mcp sources (Smithery #465, Ryu-hosted #465) map their
/// own parsed data into a [`ServerJson`] and get the exact same validation
/// (`validate_package_identifier` / `validate_version` / `sanitize_server_name` /
/// `validate_remote_url`) for free — no hand-built launch commands.
pub fn plan_from_server(server: &ServerJson) -> Result<InstallPlan> {
    let server_name = sanitize_server_name(&server.name)?;
    let description = server.description.clone();
    // Recorded on the installed entry so an update check can compare later.
    let version = server.version.clone();
    let catalog_id = server.name.clone();

    // Prefer a stdio package (a local launch). Fall back to a remote URL.
    if let Some(pkg) = server.packages.iter().find(|p| p.is_stdio()) {
        if !server.package_provenance_verified {
            bail!(
                "refusing to install executable MCP package `{}` without verified registry provenance",
                pkg.identifier.as_deref().unwrap_or("<unknown>")
            );
        }
        let entry = stdio_entry_for_package(pkg)?;
        return Ok(InstallPlan {
            server_name,
            entry,
            description,
            version,
            catalog_id,
        });
    }
    if let Some(remote) = server.remotes.iter().find_map(|r| {
        r.url
            .as_deref()
            .filter(|u| !u.trim().is_empty())
            .map(str::to_string)
    }) {
        let url = validate_remote_url(&remote)?;
        return Ok(InstallPlan {
            server_name,
            entry: McpEntryPlan::Remote { url },
            description,
            version,
            catalog_id,
        });
    }
    // A non-stdio package with no remote (e.g. an http package carrying a URL).
    if let Some(pkg) = server.packages.first() {
        if let Some(t) = pkg.transport.as_ref() {
            if let Some(url) = t.url.as_deref().filter(|u| !u.trim().is_empty()) {
                let url = validate_remote_url(url)?;
                return Ok(InstallPlan {
                    server_name,
                    entry: McpEntryPlan::Remote { url },
                    description,
                    version,
                    catalog_id,
                });
            }
        }
    }
    bail!(
        "MCP server `{}` has no installable stdio package or remote URL",
        server.name
    )
}

/// Build a stdio launch entry for a package: pick the runner for its ecosystem
/// (`npx` for npm, `uvx` for pypi, `docker run` for oci) and append the validated
/// exact version or digest. Provenance is checked by [`verify_and_plan`] first.
fn stdio_entry_for_package(pkg: &PackageJson) -> Result<McpEntryPlan> {
    let identifier = pkg
        .identifier
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("package has no identifier"))?;
    validate_package_identifier(identifier)?;

    let version = match pkg
        .version
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(v) => {
            validate_version(v)?;
            Some(v.to_string())
        }
        None => bail!("executable package `{identifier}` must declare an immutable version"),
    };

    let registry = pkg
        .registry_type
        .as_deref()
        .unwrap_or("npm")
        .to_ascii_lowercase();

    let (command, args) = match registry.as_str() {
        "npm" => {
            let spec = match &version {
                Some(v) => format!("{identifier}@{v}"),
                None => identifier.to_string(),
            };
            (
                "npx".to_string(),
                vec!["--ignore-scripts".to_string(), "-y".to_string(), spec],
            )
        }
        "pypi" => {
            // uvx runs a python tool; pin the version with `package==x.y.z`.
            let spec = match &version {
                Some(v) => format!("{identifier}=={v}"),
                None => identifier.to_string(),
            };
            ("uvx".to_string(), vec![spec])
        }
        "oci" | "docker" => {
            // OCI tags are mutable. Only an image digest is launchable from a
            // catalog; the package version is metadata, not an OCI tag.
            validate_oci_digest(identifier)?;
            let spec = identifier.to_string();
            (
                "docker".to_string(),
                vec![
                    "run".to_string(),
                    "-i".to_string(),
                    "--rm".to_string(),
                    spec,
                ],
            )
        }
        other => bail!("unsupported package registry_type `{other}`"),
    };

    Ok(McpEntryPlan::Stdio { command, args })
}

fn has_stdio_package(server: &ServerJson) -> bool {
    server.packages.iter().any(PackageJson::is_stdio)
}
