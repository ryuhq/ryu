use super::{data_url, TimelineAppIconRequest};
use cocoa::base::{id, nil};
use cocoa::foundation::NSString;
use objc::{class, msg_send, sel, sel_impl};
use std::path::Path;

pub fn resolve(app: &TimelineAppIconRequest) -> Option<String> {
    // `NSWorkspace` and AppKit image conversion both use autoreleased
    // objects. Keep the pool local to this IPC call so repeated journal
    // polling cannot accumulate native image objects.
    unsafe {
        let pool: id = msg_send![class!(NSAutoreleasePool), new];
        let result = resolve_inner(app);
        let _: () = msg_send![pool, drain];
        result
    }
}

unsafe fn resolve_inner(app: &TimelineAppIconRequest) -> Option<String> {
    let workspace: id = msg_send![class!(NSWorkspace), sharedWorkspace];
    if workspace == nil {
        return None;
    }

    let app_path = app
        .app_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty());
    let fallback_path = app_path
        .map(str::to_string)
        .or_else(|| application_path_for_name(&app.name));
    let bundle_id = app
        .bundle_id
        .as_deref()
        .map(str::trim)
        .filter(|bundle_id| !bundle_id.is_empty());

    let path: id = if let Some(bundle_id) = bundle_id {
        let bundle_id = NSString::alloc(nil).init_str(bundle_id);
        let url: id = msg_send![workspace, URLForApplicationWithBundleIdentifier: bundle_id];
        if url == nil {
            return fallback_path.as_deref().and_then(|path| {
                if !Path::new(path).exists() {
                    return None;
                }
                let path = NSString::alloc(nil).init_str(path);
                icon_for_path(workspace, path)
            });
        }
        msg_send![url, path]
    } else if let Some(path) = fallback_path.as_deref() {
        if !Path::new(path).exists() {
            return None;
        }
        NSString::alloc(nil).init_str(path)
    } else {
        return None;
    };

    icon_for_path(workspace, path)
}

fn application_path_for_name(name: &str) -> Option<String> {
    let mut roots = vec![
        std::path::PathBuf::from("/Applications"),
        std::path::PathBuf::from("/System/Applications"),
    ];
    if let Some(home) = std::env::var_os("HOME") {
        roots.push(std::path::PathBuf::from(home).join("Applications"));
    }

    for root in roots {
        let Ok(entries) = std::fs::read_dir(root) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|extension| extension.to_str()) != Some("app") {
                continue;
            }
            let Some(stem) = path.file_stem().and_then(|stem| stem.to_str()) else {
                continue;
            };
            if stem.eq_ignore_ascii_case(name.trim()) {
                return Some(path.to_string_lossy().into_owned());
            }
        }
    }
    None
}

unsafe fn icon_for_path(workspace: id, path: impl Into<id>) -> Option<String> {
    let path: id = path.into();
    if path == nil {
        return None;
    }
    let icon: id = msg_send![workspace, iconForFile: path];
    if icon == nil {
        return None;
    }
    let tiff: id = msg_send![icon, TIFFRepresentation];
    if tiff == nil {
        return None;
    }
    let bitmap: id = msg_send![class!(NSBitmapImageRep), imageRepWithData: tiff];
    if bitmap == nil {
        return None;
    }
    // NSBitmapImageFileTypePNG is 4 in AppKit's public enum.
    let png: id = msg_send![bitmap, representationUsingType: 4usize properties: nil];
    if png == nil {
        return None;
    }
    let length: usize = msg_send![png, length];
    let bytes: *const u8 = msg_send![png, bytes];
    if length == 0 || bytes.is_null() {
        return None;
    }
    Some(data_url(
        "image/png",
        std::slice::from_raw_parts(bytes, length),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_app_that_is_not_installed_has_no_path_and_no_icon() {
        let name = "Definitely Not Installed 7f3a9c";
        assert_eq!(application_path_for_name(name), None);
        let app = TimelineAppIconRequest {
            app_path: Some("/definitely/missing/application".to_string()),
            bundle_id: None,
            key: "macos-missing-test".to_string(),
            name: name.to_string(),
        };
        assert_eq!(resolve(&app), None);
    }
}
