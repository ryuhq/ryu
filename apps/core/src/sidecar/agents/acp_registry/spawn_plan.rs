//! Spawn and install plans built from registry rows: package specs, the npx and
//! uvx commands, binary archives and the CLI each bridge wraps.

use super::*;

/// npm / uv package name without a pinned version suffix (`@x.y.z`, `==x.y.z`).
pub fn npm_package_name(spec: &str) -> String {
    let spec = spec.trim();
    if let Some(idx) = spec.find("==") {
        return spec[..idx].to_string();
    }
    if let Some(at) = spec.rfind('@') {
        if at > 0 {
            return spec[..at].to_string();
        }
    }
    spec.to_string()
}

/// Build an `npx -y <package> [args…]` spawn command from registry metadata.
pub fn npx_spawn_from_registry(pkg: &str, args: &[String]) -> String {
    let mut parts = vec!["npx".to_string(), "-y".to_string(), pkg.to_string()];
    parts.extend(args.iter().cloned());
    shell_wrap_npx(&parts.join(" "))
}

#[cfg(target_os = "windows")]
pub(super) fn shell_wrap_npx(cmd: &str) -> String {
    format!("cmd /c {cmd}")
}

#[cfg(not(target_os = "windows"))]
pub(super) fn shell_wrap_npx(cmd: &str) -> String {
    cmd.to_owned()
}

/// Build a `uvx <package> [args…]` spawn command from registry metadata.
pub fn uvx_spawn_from_registry(pkg: &str, args: &[String]) -> String {
    let mut parts = vec!["uvx".to_string(), pkg.to_string()];
    parts.extend(args.iter().cloned());
    parts.join(" ")
}

pub fn direct_archive_for_agent(agent: &RegistryAgent) -> Option<DirectArchiveDist> {
    let platforms = agent.distribution.binary.as_ref()?;
    let platform = host_platform_key();
    let spec = platforms.get(platform)?;
    Some(DirectArchiveDist {
        registry_id: agent.id.clone(),
        archive_url: spec.archive.clone(),
        cmd: spec.cmd.clone(),
        args: spec.args.clone(),
        install_dir: crate::paths::runtime_dir("acp-agents").join(&agent.id),
    })
}

/// Registry ids overridden by curated first-class entries in `AcpAgentRegistry`.
pub const CURATED_OVERRIDE_IDS: &[&str] = &["claude-acp", "codex-acp", "gemini", "pi-acp", "kiro"];

/// Spawn metadata derived from a registry agent row.
#[derive(Debug, Clone)]
pub struct RegistrySpawnPlan {
    pub spawn_cmd: String,
    pub direct_archive: Option<DirectArchiveDist>,
    /// npm package name of the ACP bridge, without its version (npx agents).
    pub bridge_npm_package: Option<String>,
}

/// Build spawn/install metadata from a registry distribution block.
pub fn spawn_plan_for(agent: &RegistryAgent) -> Option<RegistrySpawnPlan> {
    if let Some(npx) = &agent.distribution.npx {
        if !safe_registry_argument(&npx.package)
            || npx.args.iter().any(|arg| !safe_registry_argument(arg))
        {
            return None;
        }
        let pkg_base = npm_package_name(&npx.package);
        // One exact version: the lock row when Ryu pins the package, else the
        // version this registry row names. A row that fixes no version is not
        // launched at all.
        let pinned = match pins::resolve_npm_spec(&npx.package) {
            Ok(pinned) => pinned,
            Err(unpinned) => {
                tracing::warn!(agent = %agent.id, %unpinned, "registry agent skipped");
                return None;
            }
        };
        return Some(RegistrySpawnPlan {
            spawn_cmd: npx_spawn_from_registry(&pinned.spec(), &npx.args),
            direct_archive: None,
            bridge_npm_package: Some(pkg_base),
        });
    }
    if let Some(uvx) = &agent.distribution.uvx {
        if !safe_registry_argument(&uvx.package)
            || uvx.args.iter().any(|arg| !safe_registry_argument(arg))
        {
            return None;
        }
        // `name@version` from the lock row, else the exact version this
        // registry row names. `uvx` owns the install, so no hash is checked.
        let spec = pins::pinned_uvx_spec(&uvx.package);
        return Some(RegistrySpawnPlan {
            spawn_cmd: uvx_spawn_from_registry(&spec, &uvx.args),
            direct_archive: None,
            bridge_npm_package: None,
        });
    }
    if let Some(dist) = direct_archive_for_agent(agent) {
        if safe_archive_command(&dist.cmd).is_none()
            || dist.args.iter().any(|arg| !safe_registry_argument(arg))
        {
            return None;
        }
        return Some(RegistrySpawnPlan {
            spawn_cmd: spawn_cmd_for_direct_archive(&dist),
            direct_archive: Some(dist),
            bridge_npm_package: None,
        });
    }
    None
}

pub(super) fn safe_registry_argument(value: &str) -> bool {
    !value.trim().is_empty()
        && !value.chars().any(|ch| {
            ch.is_control()
                || matches!(
                    ch,
                    '&' | '|' | ';' | '<' | '>' | '`' | '$' | '(' | ')' | '^' | '%' | '!' | '"'
                )
        })
}

/// Absolute spawn command for a direct-archive agent (runs from `install_dir`),
/// falling back to the user's own copy of the CLI when Ryu never downloaded the
/// archive.
///
/// The fallback is what makes a self-installed binary agent actually usable.
/// `list_infos` reports a registry agent as **installed** purely from
/// `detect_binary` being on `PATH` (`opencode`, `goose`, `cursor-agent`, …), so
/// an agent the user installed themselves shows up as ready and is selectable -
/// but a binary-distribution agent's spawn command pointed unconditionally at
/// `~/.ryu/agents/<id>/<cmd>`, a path that only exists once Ryu has downloaded
/// the archive. Selecting such an agent therefore spawned a file that was not
/// there: `session/new` never answered, `probe_acp_config` failed, and the
/// composer's Model / Approval / thinking submenus stayed empty while npx-
/// distributed agents (Claude, Codex) worked - because npx self-fetches and
/// needs no install directory. That asymmetry was the whole bug.
///
/// So: prefer Ryu's own copy when it is present (it is the version Ryu pins and
/// updates), otherwise spawn the detected CLI by bare name and let `PATH`
/// resolve it. The registry's `args` are carried over unchanged in both cases -
/// `cmd` and the user's binary are the same program, only reached differently.
/// Falling all the way back to the archive path when neither exists is
/// deliberate: the failure then names the path the install flow will fill.
pub fn spawn_cmd_for_direct_archive(dist: &DirectArchiveDist) -> String {
    let cmd_rel = safe_archive_command(&dist.cmd).unwrap_or_else(|| {
        // Keep an invalid registry row inside the Ryu-owned install directory so
        // a malicious absolute/parent path can only produce a failed spawn.
        "__invalid_registry_command__".to_owned()
    });
    let bin = dist.install_dir.join(&cmd_rel);
    let program = if bin.is_file() {
        bin.display().to_string()
    } else {
        underlying_cli_probe(&dist.registry_id)
            .map(|(binary, _)| binary)
            .filter(|binary| crate::sidecar::adapters::acp::binary_in_path(binary))
            .map_or_else(|| bin.display().to_string(), str::to_owned)
    };
    let mut parts = vec![program];
    parts.extend(dist.args.clone());
    let joined = parts.join(" ");
    shell_wrap_npx(&joined)
}

pub(super) fn safe_archive_command(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || std::path::Path::new(trimmed).is_absolute() {
        return None;
    }
    let normalized = trimmed.trim_start_matches("./").replace('\\', "/");
    if normalized.is_empty()
        || normalized
            .split('/')
            .any(|segment| segment.is_empty() || segment == "..")
    {
        return None;
    }
    Some(normalized.replace('/', std::path::MAIN_SEPARATOR_STR))
}

/// Optional underlying agent CLI to probe (`binary`, npm package name).
pub fn underlying_cli_probe(registry_id: &str) -> Option<(&'static str, &'static str)> {
    match registry_id {
        "claude-acp" => Some(("claude", "@anthropic-ai/claude-code")),
        "codex-acp" => Some(("codex", "@openai/codex")),
        "gemini" => Some(("gemini", "@google/gemini-cli")),
        "pi-acp" => Some(("pi", "@earendil-works/pi-coding-agent")),
        "github-copilot-cli" => Some(("copilot", "@github/copilot")),
        "qwen-code" => Some(("qwen", "@qwen-code/qwen-code")),
        "goose" => Some(("goose", "goose")),
        "cursor" => Some(("cursor-agent", "cursor-agent")),
        // The long tail. Every row above was a first-class agent; these are the
        // rest of the registry whose ACP entry wraps a CLI the user installs
        // separately. Without a row here `detect_binary` is `None`, so the agent
        // can never be reported as found - onboarding's "Found on your system"
        // section could only ever name the eight agents above, no matter what was
        // actually installed. The mapping is registry id → (the binary the USER
        // has, the npm package that upgrades it); an agent whose underlying CLI
        // name is not publicly settled is deliberately left out rather than
        // guessed, since a wrong name detects some unrelated binary.
        "opencode" => Some(("opencode", "opencode-ai")),
        "grok-build" => Some(("grok", "@xai-official/grok")),
        "factory-droid" => Some(("droid", "droid")),
        "auggie" => Some(("auggie", "@augmentcode/auggie")),
        "cline" => Some(("cline", "cline")),
        "kilo" => Some(("kilo", "@kilocode/cli")),
        "codebuddy-code" => Some(("codebuddy", "@tencent-ai/codebuddy-code")),
        "qoder" => Some(("qoder", "@qoder-ai/qodercli")),
        "dimcode" => Some(("dimcode", "dimcode")),
        "dirac" => Some(("dirac", "dirac-cli")),
        "nova" => Some(("nova", "@compass-ai/nova")),
        "sigit" => Some(("sigit", "@smbcloud/sigit")),
        "stakpak" => Some(("stakpak", "stakpak")),
        "vtcode" => Some(("vtcode", "vtcode")),
        "devin" => Some(("devin", "devin")),
        _ => None,
    }
}

/// Default gateway-bypass for a registry agent (most ACP subprocesses self-route).
///
/// A registry ACP agent's *chat* egress is governable only when BOTH (a) its CLI
/// honours a base-URL env var Core injects at spawn AND (b) the Gateway speaks
/// that wire format (OpenAI `/v1`, or the Anthropic / OpenAI-Responses
/// passthroughs). Only `codex-acp` and `pi-acp` satisfy both here - they honour
/// `OPENAI_BASE_URL` and are wrapped by their dedicated cmd builders - so every
/// other registry agent bypasses the Gateway for chat and carries `true`. The cases are these.
///   - `gemini` reads `GOOGLE_GEMINI_BASE_URL` / `CODE_ASSIST_ENDPOINT` (Google
///     format), which the Gateway has no ingress for - governing it needs a new
///     Gateway passthrough, not Core injection.
///   - the self-fetching long tail (`cline`/`goose`/`opencode`/`qwen-code`/…)
///     makes its own provider calls; only `qwen-code` is known to read
///     `OPENAI_BASE_URL`, and only under its `openai` auth type, so it is
///     coverable solely via the fully-configured BYO `acp-exec:` path - not here.
/// See `docs/routing-planes.md` (the per-agent chat-egress coverage matrix).
pub fn registry_gateway_bypass(registry_id: &str) -> bool {
    !matches!(registry_id, "codex-acp" | "pi-acp")
}

/// Download and extract a registry `binary` distribution into `install_dir`.
pub async fn ensure_direct_archive(
    dist: &DirectArchiveDist,
    downloads: &crate::downloads::DownloadCenter,
) -> Result<()> {
    let marker = dist.install_dir.join(".installed");
    if marker.exists() {
        return Ok(());
    }
    let _ = downloads;
    anyhow::bail!(
        "registry agent archive {} has no trusted digest; refusing to download or execute it",
        dist.registry_id
    )
}

/// Look up a registry row by id from cache/CDN.
pub fn find_registry_agent(registry_id: &str) -> Option<RegistryAgent> {
    load_registry_agents()
        .into_iter()
        .find(|a| a.id == registry_id)
}
