//! Windows PE icon and VersionInfo resource embedding for Ryu executables.
//!
//! Standalone Rust executables (`ryu-core`, `ryu-gateway`) include [`embed`]
//! from their `build.rs` so Windows Explorer and Properties > Details show the
//! Ryu logo, product name, publisher (`A Major Pte. Ltd.`), copyright and
//! matching version instead of a blank default executable.

pub mod embed;

pub use embed::{
    emit_windows_binary_resource, escape_rc_string, find_rc_compiler, find_windows_kit_rc,
    parse_windows_version_quad, rc_arch_dir, render_rc_script, WinBinaryMetadata, RYU_COMPANY_NAME,
    RYU_LEGAL_COPYRIGHT,
};

#[cfg(test)]
mod tests;
