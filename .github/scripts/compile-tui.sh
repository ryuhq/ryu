#!/usr/bin/env bash
# .github/scripts/compile-tui.sh
#
# Compiles the terminal client (apps/cli, Bun/TypeScript) into a standalone
# executable for this runner's platform, plus its `.sha256`, under dist/. Used
# by the `tui` job of the hub's release, canary and nightly workflows.
#
# apps/cli is Bun, not Rust, so it cannot ride the cargo matrix. It must be built
# NATIVELY on each OS: @opentui/core pulls a platform-specific native package
# (@opentui/core-<plat>), so cross-compiling from one runner fails to resolve the
# others.
#
# The assets are named `ryu-cli-*`: install.sh, install.ps1, and Core's updater
# fetch that exact name. Keeping the name means the deprecated Rust CLI simply
# disappears without breaking a single installer or updater contract.
#
# Environment: RUNNER_OS (set by the Actions runner).
set -euo pipefail

ext=""; [ "$RUNNER_OS" = "Windows" ] && ext=".exe"
case "$RUNNER_OS" in
  Linux)   plat="linux-x86_64" ;;
  macOS)   if [ "$(uname -m)" = "x86_64" ]; then plat="macos-x86_64"; else plat="macos-aarch64"; fi ;;
  Windows) plat="windows-x86_64" ;;
esac

win_flags=()
if [ "$RUNNER_OS" = "Windows" ]; then
  cli_raw="$(grep -m1 '"version"' apps/cli/package.json | sed -E 's/.*"version"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/')"
  cli_core="${cli_raw%%[-+]*}"
  IFS='.' read -r v1 v2 v3 v4 <<< "$cli_core"
  cli_win_ver="${v1:-0}.${v2:-0}.${v3:-0}.${v4:-0}"
  win_flags=(
    "--windows-icon=../../apps/desktop/src-tauri/icons/icon.ico"
    "--windows-title=Ryu CLI"
    "--windows-description=Ryu CLI"
    "--windows-publisher=A Major Pte. Ltd."
    "--windows-version=${cli_win_ver}"
    "--windows-copyright=Copyright © 2026 A Major Pte. Ltd."
  )
fi

mkdir -p dist
( cd apps/cli && bun build --compile ${win_flags[@]+"${win_flags[@]}"} src/index.tsx --outfile "../../dist/ryu-cli-${plat}${ext}" )
( cd dist
  if command -v sha256sum >/dev/null 2>&1; then sha256sum "ryu-cli-${plat}${ext}" > "ryu-cli-${plat}${ext}.sha256"
  elif command -v shasum >/dev/null 2>&1; then shasum -a 256 "ryu-cli-${plat}${ext}" > "ryu-cli-${plat}${ext}.sha256"; fi )
