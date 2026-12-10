#!/usr/bin/env bash
# Install the downloaded Ryu desktop app silently on a CI runner (layer c of
# the loop test) and print `app=<binary>` and `identifier=<bundle id>` for
# $GITHUB_OUTPUT. Diagnostics go to stderr. Meant for throwaway runners only:
# it installs system-wide on Linux and per-user on Windows.
#
# Usage: bash tests/loop/install-app.sh <installer dir> <apps dir>
#   Windows: <dir>/*_x64-setup.exe (NSIS, /S)
#   macOS:   <dir>/*.dmg (copied out of the image into <apps dir>)
#   Linux:   <dir>/*_amd64.deb (apt-get)
set -euo pipefail

SRC="${1:?usage: install-app.sh <installer dir> <apps dir>}"
APPS="${2:?usage: install-app.sh <installer dir> <apps dir>}"
IDENTIFIER="ai.amajor.ryu.desktop"
mkdir -p "$APPS"

first() { for f in "$@"; do [ -e "$f" ] && { echo "$f"; return 0; }; done; return 1; }

case "$(uname -s)" in
  MINGW*|MSYS*|CYGWIN*)
    setup="$(first "$SRC"/*Desktop*_x64-setup.exe "$SRC"/*_x64-setup.exe)" \
      || { echo "install-app: no *_x64-setup.exe in $SRC" >&2; exit 1; }
    echo "install-app: running $setup /S" >&2
    powershell -NoProfile -Command \
      "Start-Process -FilePath '$(cygpath -w "$setup")' -ArgumentList '/S' -Wait"
    programs="$(cygpath -u "$LOCALAPPDATA")/Programs"
    app=""
    for exe in "$programs"/*/*.exe; do
      name="$(basename "$exe")"
      case "$name" in
        [Uu]ninstall*) continue ;;
      esac
      case "$exe" in
        *[Rr]yu*) app="$exe"; break ;;
      esac
    done
    [ -n "$app" ] || { echo "install-app: no Ryu exe under $programs" >&2; ls -R "$programs" >&2 || true; exit 1; }
    app="$(cygpath -w "$app")"
    ;;
  Darwin)
    dmg="$(first "$SRC"/*Desktop*_aarch64.dmg "$SRC"/*_aarch64.dmg "$SRC"/*.dmg)" \
      || { echo "install-app: no .dmg in $SRC" >&2; exit 1; }
    mnt="$(mktemp -d)"
    hdiutil attach "$dmg" -nobrowse -readonly -mountpoint "$mnt" >&2
    bundle="$(first "$mnt"/*.app)" || { hdiutil detach "$mnt" >&2; echo "install-app: no .app in $dmg" >&2; exit 1; }
    cp -R "$bundle" "$APPS/"
    hdiutil detach "$mnt" >&2
    bundle="$APPS/$(basename "$bundle")"
    plist="$bundle/Contents/Info.plist"
    exe="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleExecutable' "$plist")"
    IDENTIFIER="$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$plist")"
    app="$bundle/Contents/MacOS/$exe"
    ;;
  Linux)
    deb="$(first "$SRC"/*Desktop*_amd64.deb "$SRC"/*_amd64.deb)" \
      || { echo "install-app: no *_amd64.deb in $SRC" >&2; exit 1; }
    sudo apt-get install -y "$(realpath "$deb")" >&2
    app="/$(dpkg -c "$deb" | awk '{print $6}' | sed 's#^\./##' | grep '^usr/bin/.' | head -n1)"
    [ "$app" != "/" ] || { echo "install-app: no usr/bin entry in $deb" >&2; exit 1; }
    ;;
  *)
    echo "install-app: unsupported OS $(uname -s)" >&2
    exit 1
    ;;
esac

echo "install-app: app binary $app, identifier $IDENTIFIER" >&2
echo "app=$app"
echo "identifier=$IDENTIFIER"
