#!/usr/bin/env bash
# The Ryu merge gate: the "install, open, chat" loop test, run once on the
# combined merge branch before main moves (decision of 5 Dec 2026, fitted to
# "merge first, test once"). No per-branch gate: only the final merge branch
# runs this, and main is fast-forwarded only to a commit whose result is pass.
#
#   bash tests/loop/merge-gate.sh run <out-dir>
#       In a clean checkout of the merge branch. Builds ryu-core and
#       ryu-gateway from this exact tree, runs layer (a) of the loop test
#       (run.mjs: install, sign in, pick an agent, chat, connect an app, run a
#       routine) and writes <out-dir>/loop-gate.result:
#           pass|fail <full commit hash> <UTC time> <run.mjs exit code>
#       Exit code: 0 pass, 1 a loop step failed, 2 bad use, 3 tree not clean,
#       4 build failed, 5 the loop could not start (busy port, Core down).
#
#   bash tests/loop/merge-gate.sh check <out-dir> <commit>
#       Exit 0 only when that result is pass for exactly <commit>. Run it right
#       before the fast-forward of main; anything else means main stays put.
#
# On build-1 this runs as the user depbuild (the merge branch can carry bumped
# dependencies), inside the build lock, like every other step of the single
# test pass. Screenshots stay off: layer (a) has no window. The app window
# check (layer c, launch.mjs) runs on the public repo's free runners through
# loop.yml against the canary and release tags built from the new main.
#
# Environment: GATE_TARGET_DIR (cargo target folder, default
# <out-dir>/target), CARGO_BUILD_JOBS (default 2, build-1 has 8 cores and
# 15 GB shared with other jobs).
set -euo pipefail

usage() {
	echo "usage: merge-gate.sh run <out-dir> | check <out-dir> <commit>" >&2
	exit 2
}

cmd="${1:-}"
out="${2:-}"
[ -n "$cmd" ] && [ -n "$out" ] || usage

case "$cmd" in
check)
	want="${3:-}"
	[[ "$want" =~ ^[0-9a-f]{40}$ ]] || { echo "check needs the full 40 character commit hash" >&2; exit 2; }
	file="$out/loop-gate.result"
	[ -f "$file" ] || { echo "no loop gate result in $out: main stays put" >&2; exit 1; }
	read -r result sha _ < "$file"
	if [ "$result" = pass ] && [ "$sha" = "$want" ]; then
		echo "loop gate pass for $want"
		exit 0
	fi
	echo "loop gate is '$result' for $sha, not pass for $want: main stays put" >&2
	exit 1
	;;
run) ;;
*) usage ;;
esac

root="$(git rev-parse --show-toplevel)"
cd "$root"
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
	echo "the tree has uncommitted changes; the gate tests one exact commit" >&2
	exit 3
fi
sha="$(git rev-parse HEAD)"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
result="$out/loop-gate.result"
rm -f "$result"
target="${GATE_TARGET_DIR:-$out/target}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
export CARGO_INCREMENTAL=0

write_result() {
	echo "$1 $sha $(date -u +%Y-%m-%dT%H:%M:%SZ) $2" > "$result"
	echo "loop gate: $1 for $sha (see $out)"
}

echo "loop gate: building ryu-core and ryu-gateway at $sha"
for manifest in apps/core/Cargo.toml apps/gateway/Cargo.toml; do
	if ! cargo build --locked --manifest-path "$manifest" --target-dir "$target" > "$out/build-$(basename "$(dirname "$manifest")").log" 2>&1; then
		echo "build of $manifest failed, log in $out" >&2
		write_result fail build
		exit 4
	fi
done

run_dir="$(mktemp -d)/run"
set +e
node tests/loop/run.mjs \
	--core-bin "$target/debug/ryu-core" \
	--gateway-bin "$target/debug/ryu-gateway" \
	--run-dir "$run_dir" \
	--out "$out/loop-out"
rc=$?
set -e
rm -rf "$(dirname "$run_dir")"

if [ "$rc" -eq 0 ]; then
	write_result pass 0
	exit 0
fi
write_result fail "$rc"
if [ "$rc" -eq 1 ]; then
	exit 1
fi
exit 5
