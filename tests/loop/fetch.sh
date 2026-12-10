#!/usr/bin/env bash
# Download release assets for the Ryu loop test and verify each one against
# its `.sha256` sibling before anything runs it. Needs the GitHub CLI.
#
# Usage: REPO=amajorai/ryu bash tests/loop/fetch.sh <tag> <dest dir> <asset>...
#   asset names are full file names, for example ryu-core-linux-x86_64 or
#   ryu-core-windows-x86_64.exe (see .github/scripts/package-binary.sh).
# Exit codes: 0 all verified, 1 a download failed, 2 a checksum did not match.
set -euo pipefail

TAG="${1:?usage: fetch.sh <tag> <dest dir> <asset>...}"
DEST="${2:?usage: fetch.sh <tag> <dest dir> <asset>...}"
shift 2
REPO="${REPO:-amajorai/ryu}"
mkdir -p "$DEST"

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | cut -d' ' -f1
  else
    shasum -a 256 "$1" | cut -d' ' -f1
  fi
}

for asset in "$@"; do
  if ! gh release download "$TAG" -R "$REPO" -D "$DEST" --clobber \
    -p "$asset" -p "$asset.sha256"; then
    echo "fetch: download of $asset from $REPO $TAG failed" >&2
    exit 1
  fi
  if [ ! -f "$DEST/$asset" ] || [ ! -f "$DEST/$asset.sha256" ]; then
    echo "fetch: $REPO $TAG has no $asset or no $asset.sha256" >&2
    exit 1
  fi
  want="$(cut -d' ' -f1 < "$DEST/$asset.sha256" | tr -d '\r\n' | tr 'A-F' 'a-f')"
  have="$(sha256_of "$DEST/$asset")"
  if [ "$want" != "$have" ]; then
    echo "fetch: sha256 mismatch for $asset (want $want, have $have)" >&2
    rm -f "$DEST/$asset"
    exit 2
  fi
  chmod +x "$DEST/$asset" 2>/dev/null || true
  echo "fetch: $asset verified ($have)"
done
