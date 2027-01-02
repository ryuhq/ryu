// Windows DLL sideloading hardening (the "Yoba" pattern: a genuine, signed
// executable plus a planted `winmm.dll` or `version.dll` beside it). On MSVC
// targets, link Core's executables with `/DEPENDENTLOADFLAG:0x800` so their
// static DLL imports resolve from System32 only, never from the directory the
// executable runs from (`~/.ryu/bin` or the desktop's per-user install). The
// shared logic and its unit tests live in
// `ryu_sidecar_runtime::dll_search::link_arg`; every other target gets no flag.
// On Windows targets, also embed Ryu's icon and VersionInfo resource so the
// binary carries Ryu's logo, product name, publisher and version.
include!("../../crates/core/sidecar-runtime/src/dll_search/link_arg.rs");
include!("../../crates/core/sidecar-runtime/src/win_resource/embed.rs");

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=../../crates/core/sidecar-runtime/src/dll_search/link_arg.rs");
    println!("cargo:rerun-if-changed=../../crates/core/sidecar-runtime/src/win_resource/embed.rs");
    emit_dependent_load_flag_link_arg();
    emit_windows_binary_resource(&WinBinaryMetadata {
        bin_name: "ryu-core",
        product_name: "Ryu Core",
        file_description: "Ryu Core",
        internal_name: "ryu-core",
        original_filename: "ryu-core.exe",
        company_name: RYU_COMPANY_NAME,
        legal_copyright: RYU_LEGAL_COPYRIGHT,
        version: env!("CARGO_PKG_VERSION"),
        icon_path: "../../apps/desktop/src-tauri/icons/icon.ico",
    });
}
