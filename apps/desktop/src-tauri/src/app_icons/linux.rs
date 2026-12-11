use super::{data_url, TimelineAppIconRequest};
use std::path::{Path, PathBuf};

const MAX_ICON_SCAN_DEPTH: usize = 4;

pub fn resolve(app: &TimelineAppIconRequest) -> Option<String> {
    let dirs = desktop_dirs();
    let desktop = find_desktop_entry(app, &dirs);
    let icon_name = desktop
        .as_ref()
        .and_then(|entry| entry.icon.as_deref())
        .or_else(|| {
            app.app_path
                .as_deref()
                .map(Path::new)
                .and_then(Path::file_stem)
                .and_then(|stem| stem.to_str())
        })?;
    let icon_path = find_icon_file(icon_name, &icon_roots())?;
    let bytes = std::fs::read(&icon_path).ok()?;
    let mime = match icon_path
        .extension()
        .and_then(|extension| extension.to_str())
    {
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        _ => return None,
    };
    Some(data_url(mime, &bytes))
}

#[derive(Debug)]
struct DesktopEntry {
    exec: Option<String>,
    icon: Option<String>,
    name: Option<String>,
}

fn desktop_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        dirs.push(home.join(".local/share/applications"));
        dirs.push(home.join(".local/share/flatpak/exports/share/applications"));
    }
    let data_dirs = std::env::var("XDG_DATA_DIRS")
        .unwrap_or_else(|_| "/usr/local/share:/usr/share".to_string());
    for data_dir in data_dirs.split(':').filter(|dir| !dir.is_empty()) {
        dirs.push(PathBuf::from(data_dir).join("applications"));
    }
    dirs.push(PathBuf::from("/var/lib/flatpak/exports/share/applications"));
    dirs.push(PathBuf::from("/var/lib/snapd/desktop/applications"));
    dirs
}

fn icon_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    if let Some(home) = std::env::var_os("HOME") {
        let home = PathBuf::from(home);
        roots.push(home.join(".local/share/icons"));
        roots.push(home.join(".icons"));
    }
    let data_dirs = std::env::var("XDG_DATA_DIRS")
        .unwrap_or_else(|_| "/usr/local/share:/usr/share".to_string());
    for data_dir in data_dirs.split(':').filter(|dir| !dir.is_empty()) {
        roots.push(PathBuf::from(data_dir).join("icons"));
        roots.push(PathBuf::from(data_dir).join("pixmaps"));
    }
    roots.push(PathBuf::from("/usr/share/pixmaps"));
    roots
}

fn parse_desktop_entry(contents: &str) -> DesktopEntry {
    let mut in_entry = false;
    let mut entry = DesktopEntry {
        exec: None,
        icon: None,
        name: None,
    };
    for raw_line in contents.lines() {
        let line = raw_line.trim();
        if line.starts_with('[') {
            in_entry = line == "[Desktop Entry]";
            continue;
        }
        if !in_entry {
            continue;
        }
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key == "Name" && entry.name.is_none() {
            entry.name = Some(value.trim().to_string());
        } else if key == "Icon" && entry.icon.is_none() {
            entry.icon = Some(value.trim().to_string());
        } else if key == "Exec" && entry.exec.is_none() {
            entry.exec = Some(value.trim().to_string());
        }
    }
    entry
}

fn find_desktop_entry(app: &TimelineAppIconRequest, dirs: &[PathBuf]) -> Option<DesktopEntry> {
    let path_stem = app
        .app_path
        .as_deref()
        .map(Path::new)
        .and_then(Path::file_stem)
        .and_then(|stem| stem.to_str())
        .map(str::to_lowercase);
    let app_name = app.name.trim().to_lowercase();

    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("desktop") {
                continue;
            }
            let Ok(contents) = std::fs::read_to_string(&path) else {
                continue;
            };
            let desktop = parse_desktop_entry(&contents);
            let name_matches = desktop
                .name
                .as_deref()
                .is_some_and(|name| name.eq_ignore_ascii_case(&app_name));
            let exec_matches = path_stem.as_deref().is_some_and(|stem| {
                desktop.exec.as_deref().is_some_and(|exec| {
                    exec.split_whitespace().next().is_some_and(|command| {
                        Path::new(command)
                            .file_stem()
                            .and_then(|value| value.to_str())
                            .is_some_and(|command_stem| command_stem.eq_ignore_ascii_case(stem))
                    })
                })
            });
            let file_matches = path_stem.as_deref().is_some_and(|stem| {
                path.file_stem()
                    .and_then(|value| value.to_str())
                    .is_some_and(|file_stem| file_stem.eq_ignore_ascii_case(stem))
            });
            if name_matches || exec_matches || file_matches {
                return Some(desktop);
            }
        }
    }
    None
}

fn find_icon_file(icon_name: &str, roots: &[PathBuf]) -> Option<PathBuf> {
    let direct = Path::new(icon_name);
    if direct.is_absolute() && direct.is_file() {
        return Some(direct.to_path_buf());
    }

    for root in roots {
        for extension in ["png", "svg"] {
            let candidate = root.join(format!("{icon_name}.{extension}"));
            if candidate.is_file() {
                return Some(candidate);
            }
        }
        if let Some(found) = find_icon_recursive(root, icon_name, 0) {
            return Some(found);
        }
    }
    None
}

fn find_icon_recursive(root: &Path, icon_name: &str, depth: usize) -> Option<PathBuf> {
    if depth > MAX_ICON_SCAN_DEPTH {
        return None;
    }
    let entries = std::fs::read_dir(root).ok()?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if let Some(found) = find_icon_recursive(&path, icon_name, depth + 1) {
                return Some(found);
            }
            continue;
        }
        let extension = path.extension().and_then(|extension| extension.to_str());
        if !matches!(extension, Some("png") | Some("svg")) {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        if stem == icon_name || stem.strip_suffix("-symbolic") == Some(icon_name) {
            return Some(path);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_desktop_entry_icon_and_exec() {
        let entry = parse_desktop_entry(
            "[Desktop Entry]\nName=WhatsApp\nIcon=whatsapp\nExec=/opt/WhatsApp/whatsapp %U\n",
        );
        assert_eq!(entry.name.as_deref(), Some("WhatsApp"));
        assert_eq!(entry.icon.as_deref(), Some("whatsapp"));
        assert_eq!(entry.exec.as_deref(), Some("/opt/WhatsApp/whatsapp %U"));
    }
}
