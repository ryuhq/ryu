#!/usr/bin/env bash
# .github/scripts/stable-updater-feed.sh
#
# The hub release's `updater-feed` job: assembles `latest.json` from the signed
# desktop artifacts on release TAG, then copies it to `latest-beta.json`.
#
# Without a feed a release ships installers and `.sig` files but `tauri.conf.json`'s
# updater endpoint 404s and the app can never self-update, which is exactly what
# happened to every release from v0.0.2 through v0.1.0. assemble-channel-feed.sh
# omits any platform whose `.sig` is missing and refuses to publish an empty feed.
#
# beta has no rolling train: it tracks Stable, and the desktop's beta channel
# dials `releases/latest/download/latest-beta.json`. This mirrors the private
# release's `channel-feeds` job so an overlay-built release does not 404 every
# beta-channel desktop.
#
# Stable is an allowlist, as in promote-release.sh: only a tag of the exact form
# vX.Y.Z gets a feed. Any other tag (v1.0.0-rc.1, v1.0.0-beta.2) is a release
# candidate and gets no feed file at all: neither `latest.json` nor
# `latest-beta.json` is uploaded to its release, so a later flip of that release
# by hand cannot offer the candidate to a stable or a beta desktop. Both feeds
# are only ever read from `releases/latest`, which a prerelease never is.
#
# Environment: GH_TOKEN, TAG and GITHUB_REPOSITORY.
set -euo pipefail

if [[ ! "$TAG" =~ ^v[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "::notice::$TAG is not of the form vX.Y.Z: its release gets no updater feed (no latest.json, no latest-beta.json)."
  exit 0
fi
version="${TAG#v}"
bash scripts/release/assemble-channel-feed.sh \
  stable "$version" "$GITHUB_REPOSITORY" "$TAG"
feeds="$(mktemp -d)"
if gh release download "$TAG" -R "$GITHUB_REPOSITORY" -p latest.json -D "$feeds" --clobber; then
  cp "$feeds/latest.json" "$feeds/latest-beta.json"
  gh release upload "$TAG" -R "$GITHUB_REPOSITORY" "$feeds/latest-beta.json" --clobber
fi
