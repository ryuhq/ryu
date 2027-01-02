use super::*;
use std::fs;
use std::path::Path;

#[test]
fn parses_stable_four_part_and_prerelease_versions() {
    assert_eq!(parse_windows_version_quad("0.5.6"), (0, 5, 6, 0));
    assert_eq!(parse_windows_version_quad("v1.2.3.4"), (1, 2, 3, 4));
    assert_eq!(
        parse_windows_version_quad("0.5.6-nightly.20261215.377+abc123"),
        (0, 5, 6, 0)
    );
    assert_eq!(parse_windows_version_quad("0.5"), (0, 5, 0, 0));
    assert_eq!(parse_windows_version_quad(""), (0, 0, 0, 0));
}

#[test]
fn escapes_backslashes_and_quotes_for_rc_strings() {
    assert_eq!(
        escape_rc_string(r#"C:\ryu\icons\"logo".ico"#),
        r#"C:\\ryu\\icons\\""logo"".ico"#
    );
}

#[test]
fn renders_utf8_rc_with_icon_and_all_version_fields() {
    let meta = WinBinaryMetadata {
        bin_name: "ryu-core",
        product_name: "Ryu Core",
        file_description: "Ryu Core",
        internal_name: "ryu-core",
        original_filename: "ryu-core.exe",
        company_name: RYU_COMPANY_NAME,
        legal_copyright: RYU_LEGAL_COPYRIGHT,
        version: "0.5.6-canary.20261215.1",
        icon_path: "../../apps/desktop/src-tauri/icons/icon.ico",
    };
    let rc = render_rc_script(&meta, r"C:\pool\ryu\apps\desktop\src-tauri\icons\icon.ico");
    assert!(rc.starts_with("#pragma code_page(65001)\n"));
    assert!(rc.contains(r#"1 ICON "C:\\pool\\ryu\\apps\\desktop\\src-tauri\\icons\\icon.ico""#));
    assert!(rc.contains("FILEVERSION 0,5,6,0\n"));
    assert!(rc.contains("PRODUCTVERSION 0,5,6,0\n"));
    assert!(rc.contains(r#"VALUE "CompanyName", "A Major Pte. Ltd.\0""#));
    assert!(rc.contains(r#"VALUE "FileDescription", "Ryu Core\0""#));
    assert!(rc.contains(r#"VALUE "FileVersion", "0.5.6-canary.20261215.1\0""#));
    assert!(rc.contains(r#"VALUE "InternalName", "ryu-core\0""#));
    assert!(rc.contains(r#"VALUE "LegalCopyright", "Copyright © 2026 A Major Pte. Ltd.\0""#));
    assert!(rc.contains(r#"VALUE "OriginalFilename", "ryu-core.exe\0""#));
    assert!(rc.contains(r#"VALUE "ProductName", "Ryu Core\0""#));
    assert!(rc.contains(r#"VALUE "ProductVersion", "0.5.6-canary.20261215.1\0""#));
}

#[test]
fn maps_target_arch_to_windows_sdk_subdir() {
    assert_eq!(rc_arch_dir("x86_64"), "x64");
    assert_eq!(rc_arch_dir("aarch64"), "arm64");
    assert_eq!(rc_arch_dir("x86"), "x86");
}

#[test]
fn finds_highest_numeric_windows_sdk_rc_version() {
    let base = std::env::temp_dir().join(format!("ryu-winres-test-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    for ver in ["10.0.9999.0", "10.0.22621.0", "10.0.26100.0"] {
        let dir = base.join(ver).join("x64");
        fs::create_dir_all(&dir).expect("create fake sdk dir");
        fs::write(dir.join("rc.exe"), b"").expect("write fake rc.exe");
    }
    let found = find_windows_kit_rc(&base, "x64").expect("should locate highest rc.exe");
    assert_eq!(found, base.join("10.0.26100.0").join("x64").join("rc.exe"));
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn canonical_desktop_ico_exists_and_has_valid_header() {
    let icon = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../apps/desktop/src-tauri/icons/icon.ico");
    let bytes = fs::read(&icon)
        .unwrap_or_else(|err| panic!("expected canonical Ryu icon at {}: {err}", icon.display()));
    assert!(bytes.len() > 22, "icon.ico must not be empty");
    assert_eq!(
        &bytes[0..4],
        &[0x00, 0x00, 0x01, 0x00],
        "icon.ico must begin with a Windows ICO header"
    );
}
