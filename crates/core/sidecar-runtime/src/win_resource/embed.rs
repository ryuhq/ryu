// Build-script half of Windows PE icon and version-info embedding.
//
// Compiled as `ryu_sidecar_runtime::win_resource::embed` (where its tests run)
// and pulled through `include!` into the build script of Ryu's standalone Rust
// executables (`ryu-core`, `ryu-gateway`). Build scripts cannot depend on the
// crate they build, so this stays a dependency-free std-only fragment with
// plain `//` comments (an included file may not carry inner doc attributes).

pub const RYU_COMPANY_NAME: &str = "A Major Pte. Ltd.";
pub const RYU_LEGAL_COPYRIGHT: &str = "Copyright © 2026 A Major Pte. Ltd.";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct WinBinaryMetadata<'a> {
    pub bin_name: &'a str,
    pub product_name: &'a str,
    pub file_description: &'a str,
    pub internal_name: &'a str,
    pub original_filename: &'a str,
    pub company_name: &'a str,
    pub legal_copyright: &'a str,
    pub version: &'a str,
    pub icon_path: &'a str,
}

#[must_use]
pub fn parse_windows_version_quad(version: &str) -> (u16, u16, u16, u16) {
    let trimmed = version.trim().trim_start_matches(['v', 'V']);
    let core = trimmed.split(['-', '+']).next().unwrap_or("");
    let mut parts = core.split('.').map(|part| part.parse::<u16>().unwrap_or(0));
    (
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
        parts.next().unwrap_or(0),
    )
}

#[must_use]
pub fn escape_rc_string(value: &str) -> String {
    let mut escaped = String::with_capacity(value.len());
    for ch in value.chars() {
        match ch {
            '\\' => escaped.push_str("\\\\"),
            '"' => escaped.push_str("\"\""),
            _ => escaped.push(ch),
        }
    }
    escaped
}

#[must_use]
pub fn render_rc_script(meta: &WinBinaryMetadata<'_>, resolved_icon_path: &str) -> String {
    let (v1, v2, v3, v4) = parse_windows_version_quad(meta.version);
    let icon = escape_rc_string(resolved_icon_path);
    let company = escape_rc_string(meta.company_name);
    let description = escape_rc_string(meta.file_description);
    let version = escape_rc_string(meta.version);
    let internal = escape_rc_string(meta.internal_name);
    let copyright = escape_rc_string(meta.legal_copyright);
    let original = escape_rc_string(meta.original_filename);
    let product = escape_rc_string(meta.product_name);

    format!(
        "#pragma code_page(65001)\n\
1 ICON \"{icon}\"\n\
1 VERSIONINFO\n\
FILEVERSION {v1},{v2},{v3},{v4}\n\
PRODUCTVERSION {v1},{v2},{v3},{v4}\n\
FILEFLAGSMASK 0x3fL\n\
FILEFLAGS 0x0L\n\
FILEOS 0x40004L\n\
FILETYPE 0x1L\n\
FILESUBTYPE 0x0L\n\
BEGIN\n\
  BLOCK \"StringFileInfo\"\n\
  BEGIN\n\
    BLOCK \"040904B0\"\n\
    BEGIN\n\
      VALUE \"CompanyName\", \"{company}\\0\"\n\
      VALUE \"FileDescription\", \"{description}\\0\"\n\
      VALUE \"FileVersion\", \"{version}\\0\"\n\
      VALUE \"InternalName\", \"{internal}\\0\"\n\
      VALUE \"LegalCopyright\", \"{copyright}\\0\"\n\
      VALUE \"OriginalFilename\", \"{original}\\0\"\n\
      VALUE \"ProductName\", \"{product}\\0\"\n\
      VALUE \"ProductVersion\", \"{version}\\0\"\n\
    END\n\
  END\n\
  BLOCK \"VarFileInfo\"\n\
  BEGIN\n\
    VALUE \"Translation\", 0x0409, 1200\n\
  END\n\
END\n"
    )
}

#[must_use]
pub fn rc_arch_dir(target_arch: &str) -> &'static str {
    match target_arch {
        "aarch64" => "arm64",
        "x86" => "x86",
        _ => "x64",
    }
}

fn parse_sdk_version_key(name: &str) -> Option<(u32, u32, u32, u32)> {
    let mut parts = name.split('.');
    let a = parts.next()?.parse::<u32>().ok()?;
    let b = parts.next()?.parse::<u32>().ok()?;
    let c = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    let d = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    Some((a, b, c, d))
}

#[must_use]
pub fn find_windows_kit_rc(
    kits_bin_root: &std::path::Path,
    arch_dir: &str,
) -> Option<std::path::PathBuf> {
    let mut candidates: Vec<((u32, u32, u32, u32), std::path::PathBuf)> = Vec::new();
    if let Ok(entries) = std::fs::read_dir(kits_bin_root) {
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let Some(name) = file_name.to_str() else {
                continue;
            };
            let Some(ver_key) = parse_sdk_version_key(name) else {
                continue;
            };
            let rc_path = entry.path().join(arch_dir).join("rc.exe");
            if rc_path.is_file() {
                candidates.push((ver_key, rc_path));
            }
        }
    }
    candidates.sort_by_key(|(ver_key, _)| *ver_key);
    if let Some((_, best)) = candidates.pop() {
        return Some(best);
    }
    let flat = kits_bin_root.join(arch_dir).join("rc.exe");
    flat.is_file().then_some(flat)
}

fn find_on_path(names: &[&str]) -> Option<std::path::PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        for name in names {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }
    None
}

#[must_use]
pub fn find_rc_compiler(target_arch: &str, target_env: &str) -> Option<std::path::PathBuf> {
    if let Some(explicit) = std::env::var_os("RC") {
        let path = std::path::PathBuf::from(explicit);
        if path.is_file() {
            return Some(path);
        }
    }
    if target_env == "gnu" {
        return find_on_path(&[
            "windres.exe",
            "windres",
            "x86_64-w64-mingw32-windres",
            "llvm-rc",
        ]);
    }
    if let Some(on_path) = find_on_path(&["rc.exe"]) {
        return Some(on_path);
    }
    let arch = rc_arch_dir(target_arch);
    let mut roots: Vec<std::path::PathBuf> = Vec::new();
    if let Some(sdk_dir) = std::env::var_os("WindowsSdkDir") {
        roots.push(std::path::PathBuf::from(sdk_dir).join("bin"));
    }
    if let Some(pf86) = std::env::var_os("ProgramFiles(x86)") {
        roots.push(
            std::path::PathBuf::from(pf86)
                .join("Windows Kits")
                .join("10")
                .join("bin"),
        );
    }
    if let Some(pf) = std::env::var_os("ProgramFiles") {
        roots.push(
            std::path::PathBuf::from(pf)
                .join("Windows Kits")
                .join("10")
                .join("bin"),
        );
    }
    roots.push(std::path::PathBuf::from(
        r"C:\Program Files (x86)\Windows Kits\10\bin",
    ));
    roots.push(std::path::PathBuf::from(
        r"C:\Program Files\Windows Kits\10\bin",
    ));
    for root in roots {
        if let Some(found) = find_windows_kit_rc(&root, arch) {
            return Some(found);
        }
    }
    None
}

/// Compile and link a Windows icon and VersionInfo resource for the named
/// binary when targeting Windows. No-op on non-Windows targets.
pub fn emit_windows_binary_resource(meta: &WinBinaryMetadata<'_>) {
    let target_os = std::env::var("CARGO_CFG_TARGET_OS").unwrap_or_default();
    if target_os != "windows" {
        return;
    }
    let target_arch = std::env::var("CARGO_CFG_TARGET_ARCH").unwrap_or_default();
    let target_env = std::env::var("CARGO_CFG_TARGET_ENV").unwrap_or_default();
    let manifest_dir = std::path::PathBuf::from(
        std::env::var("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"),
    );
    let out_dir = std::path::PathBuf::from(std::env::var("OUT_DIR").expect("OUT_DIR must be set"));
    let icon_abs = manifest_dir.join(meta.icon_path);
    let icon_canonical = std::fs::canonicalize(&icon_abs).unwrap_or(icon_abs);
    assert!(
        icon_canonical.is_file(),
        "Windows icon file missing at {}",
        icon_canonical.display()
    );
    let icon_display = icon_canonical.to_string_lossy();
    let icon_plain = icon_display.strip_prefix(r"\\?\").unwrap_or(&icon_display);

    println!("cargo:rerun-if-changed={icon_plain}");
    println!("cargo:rerun-if-env-changed=RC");

    let rc_path = out_dir.join(format!("{}.rc", meta.bin_name));
    let res_path = out_dir.join(format!("{}.res", meta.bin_name));
    let rc_script = render_rc_script(meta, icon_plain);
    std::fs::write(&rc_path, rc_script).expect("write Windows resource script");

    let compiler = find_rc_compiler(&target_arch, &target_env).unwrap_or_else(|| {
        panic!(
            "Windows resource compiler (rc.exe / windres) not found for {target_arch}-{target_env}; \
             install Windows SDK or set RC"
        )
    });

    let status = if target_env == "gnu" {
        std::process::Command::new(&compiler)
            .args(["-O", "coff", "-i"])
            .arg(&rc_path)
            .arg("-o")
            .arg(&res_path)
            .status()
    } else {
        std::process::Command::new(&compiler)
            .arg("/nologo")
            .arg("/fo")
            .arg(&res_path)
            .arg(&rc_path)
            .status()
    }
    .unwrap_or_else(|err| panic!("failed to run {}: {err}", compiler.display()));

    assert!(
        status.success(),
        "resource compiler {} failed with {status} for {}",
        compiler.display(),
        rc_path.display()
    );
    println!(
        "cargo:rustc-link-arg-bin={}={}",
        meta.bin_name,
        res_path.display()
    );
}
