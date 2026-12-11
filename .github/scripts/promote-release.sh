#!/usr/bin/env bash
# .github/scripts/promote-release.sh
#
# The hub release's `promote` job, the last thing that happens: it flips the
# release from prerelease to stable.
#
# Stable is an allowlist. Only a tag of the exact form vX.Y.Z is made a stable
# release and `releases/latest`. Every other tag (v1.0.0-rc.1, v1.0.0-beta.2, a
# malformed one) stays the prerelease that `notes` created and is never given
# `--latest`: `releases/latest` is what install.sh, install.ps1 and the stable
# desktop feed resolve, so a release candidate there is offered to every stable
# user. The rule is Core's own, "stable means no prerelease suffix"
# (apps/core/src/update/mod.rs), and stable-updater-feed.sh applies it to the
# feed.
#
# Environment: GH_TOKEN, GH_REPO and TAG. TAG arrives through `env:`, never
# interpolated into `run:`. GH_REPO is load-bearing when the job has no checkout
# (v0.1.10 built all 41 assets green and then sat as a prerelease without it).
set -euo pipefail

if [[ "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "All hub build jobs green: promoting $TAG to stable."
  gh release edit "$TAG" --prerelease=false --latest
else
  echo "::notice::$TAG is not of the form vX.Y.Z, so it stays a prerelease and is not made the latest release."
fi
gh release view "$TAG" --json tagName,isPrerelease,isDraft \
  --jq '"release: \(.tagName) prerelease=\(.isPrerelease) draft=\(.isDraft)"'
