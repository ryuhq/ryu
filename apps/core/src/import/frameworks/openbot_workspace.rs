//! The workspace folder of an OpenBot agent. Its path comes from the database
//! (`agent_json.workspacePath`) and lies outside the scanned folder, so it is
//! untrusted: a database a user was handed could name any folder.
//!
//! A path is accepted only when all of this holds:
//!
//! - it is absolute, has no `..` segment and, on Windows, starts with a plain
//!   drive letter. A network (`\\host\share`) or device path is refused,
//!   because merely looking at one makes Windows sign in to that host;
//! - its last segment is `agent-<uuid>` for the uuid of that agent's id;
//! - it is an existing folder that is not a symlink or a junction;
//! - its canonical form still ends in that segment.
//!
//! From an accepted workspace only three things are read, each bounded and
//! each refused when a link leads out of the workspace: `AGENTS.md`,
//! `.openbot/skills-lock.json`, and the skill folders that lock lists under
//! `.agents/skills/<slug>/`. The agent's own files, `attachments/` and
//! `.claude/` are not read.

use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};

use serde_json::Value;

/// Largest `AGENTS.md` read, the cap of an imported instructions file.
const MAX_AGENTS_MD_BYTES: u64 = 256 * 1024;
/// Largest `skills-lock.json` read.
const MAX_LOCK_BYTES: u64 = 1024 * 1024;
/// Largest `SKILL.md` of a skill that is offered.
const MAX_SKILL_MD_BYTES: u64 = 1024 * 1024;
/// Most skills taken from one workspace.
const MAX_SKILLS_PER_WORKSPACE: usize = 50;

/// The folder name of the workspace of agent `agent_id`, `agent-<uuid>`.
/// OpenBot stores the id with or without the `agent-` prefix. `None` when the
/// id holds no uuid.
pub(super) fn workspace_segment(agent_id: &str) -> Option<String> {
    let uuid = agent_id.strip_prefix("agent-").unwrap_or(agent_id);
    is_uuid(uuid).then(|| format!("agent-{}", uuid.to_ascii_lowercase()))
}

fn is_uuid(text: &str) -> bool {
    text.len() == 36
        && text.bytes().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

/// The canonical workspace of agent `agent_id`, when `workspace_path` passes
/// every check of this module.
pub(super) fn trusted_workspace(agent_id: &str, workspace_path: &str) -> Option<PathBuf> {
    let segment = workspace_segment(agent_id)?;
    let raw = workspace_path.trim();
    if raw.is_empty() || raw.len() > 1024 || raw.contains('\0') {
        return None;
    }
    if raw.split(['/', '\\']).any(|part| part == "..") {
        return None;
    }
    let path = Path::new(raw);
    if !path.is_absolute() {
        return None;
    }
    for component in path.components() {
        match component {
            Component::Prefix(prefix)
                if !matches!(prefix.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_)) =>
            {
                return None
            }
            Component::ParentDir => return None,
            _ => {}
        }
    }
    let ends_in_segment = |path: &Path| {
        path.file_name()
            .and_then(|name| name.to_str())
            .is_some_and(|name| name.eq_ignore_ascii_case(&segment))
    };
    if !ends_in_segment(path) {
        return None;
    }
    // Not followed: a symlink or a junction with the right name is refused.
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    let canonical = fs::canonicalize(path).ok()?;
    ends_in_segment(&canonical).then_some(canonical)
}

/// A regular file below `workspace`, read whole when it holds at most `max`
/// bytes of UTF-8. `None` when a link leads out of the workspace.
fn read_workspace_file(workspace: &Path, segments: &[&str], max: u64) -> Option<String> {
    use std::io::Read;

    let mut path = workspace.to_path_buf();
    path.extend(segments);
    let canonical = fs::canonicalize(&path).ok()?;
    if !canonical.starts_with(workspace) {
        return None;
    }
    let meta = fs::metadata(&canonical).ok()?;
    if !meta.is_file() || meta.len() > max {
        return None;
    }
    let mut text = String::new();
    fs::File::open(&canonical)
        .ok()?
        .take(max + 1)
        .read_to_string(&mut text)
        .ok()?;
    (text.len() as u64 <= max).then_some(text)
}

/// The agent's standing instructions, when the workspace has an `AGENTS.md`
/// with text in it.
pub(super) fn agents_md(workspace: &Path) -> Option<String> {
    read_workspace_file(workspace, &["AGENTS.md"], MAX_AGENTS_MD_BYTES)
        .map(|text| text.trim().to_string())
        .filter(|text| !text.is_empty())
}

/// True when `slug` is one safe folder name.
pub(super) fn is_skill_slug(slug: &str) -> bool {
    (1..=64).contains(&slug.len())
        && !slug.starts_with('.')
        && !slug.contains("..")
        && slug
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
}

/// The slugs of the skills the user installed for this agent, from
/// `.openbot/skills-lock.json` (`skills.<id>.slug`), sorted. OpenBot's
/// built-in skills are not in the lock.
pub(super) fn locked_slugs(workspace: &Path) -> Vec<String> {
    let Some(raw) =
        read_workspace_file(workspace, &[".openbot", "skills-lock.json"], MAX_LOCK_BYTES)
    else {
        return Vec::new();
    };
    let Ok(lock) = serde_json::from_str::<Value>(&raw) else {
        return Vec::new();
    };
    let mut slugs: Vec<String> = lock
        .get("skills")
        .and_then(Value::as_object)
        .map(|skills| {
            skills
                .values()
                .filter_map(|skill| skill.get("slug").and_then(Value::as_str))
                .filter(|slug| is_skill_slug(slug))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    slugs.sort();
    slugs.dedup();
    slugs.truncate(MAX_SKILLS_PER_WORKSPACE);
    slugs
}

/// The folder of the locked skill `slug`, `.agents/skills/<slug>/` with a
/// regular `SKILL.md` of at most 1 MB, inside the workspace and not reached
/// through a link.
pub(super) fn skill_dir(workspace: &Path, slug: &str) -> Option<PathBuf> {
    if !is_skill_slug(slug) {
        return None;
    }
    let dir = workspace.join(".agents").join("skills").join(slug);
    let meta = fs::symlink_metadata(&dir).ok()?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return None;
    }
    let canonical = fs::canonicalize(&dir).ok()?;
    if !canonical.starts_with(workspace) {
        return None;
    }
    let skill_md = fs::symlink_metadata(canonical.join("SKILL.md")).ok()?;
    (skill_md.is_file() && skill_md.len() <= MAX_SKILL_MD_BYTES).then_some(canonical)
}

/// Every locked skill of the workspace that has a folder, as `(slug, folder)`.
pub(super) fn locked_skills(workspace: &Path) -> Vec<(String, PathBuf)> {
    locked_slugs(workspace)
        .into_iter()
        .filter_map(|slug| skill_dir(workspace, &slug).map(|dir| (slug, dir)))
        .collect()
}

#[cfg(test)]
#[path = "openbot_workspace_tests.rs"]
mod tests;
