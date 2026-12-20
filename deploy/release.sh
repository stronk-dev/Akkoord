#!/bin/sh
# make release: name what is on master. Checks master is clean and the tests
# pass, turns docs/CHANGELOG.md's "## Onuitgebracht" section into a dated
# release section, commits that, and creates a local annotated calendar tag
# (v2026.12.16; v2026.12.16.2 for a second release on the same day).
# Nothing is pushed: run `git push && git push --tags` yourself.
# RELEASE_E2E=1 also runs the full browser suite first.
#
# README images: after the tests, when anything the gallery shows changed since
# the last commit that touched docs/img, it runs the remote gallery job,
# which installs only the images that really changed (gallery.mjs), and puts
# them in the release commit. SKIP_SHOTS=1 explicitly skips the refresh.
# deploy/release.sh --shots-plan prints the decision and stops.
set -eu
cd "$(dirname "$0")/.."

shot_inputs='web test/e2e/screenshots.mjs test/e2e/demo-band.mjs test/e2e/run-screenshots.sh test/e2e/gallery.mjs testdata/songs testdata/align testdata/scat'
shots_plan() {
  if [ "${SKIP_SHOTS:-0}" = 1 ]; then echo "skip: SKIP_SHOTS=1"; return; fi
  if [ "${RELEASE_SHOTS:-1}" = 0 ]; then echo "skip: RELEASE_SHOTS=0"; return; fi
  last=$(git log -1 --format=%H -- docs/img)
  if [ -z "$last" ]; then echo "refresh: docs/img has no earlier commit"; return; fi
  # shellcheck disable=SC2086 # the inputs are a list of paths
  n=$(git diff --name-only "$last" HEAD -- $shot_inputs | wc -l | tr -d ' ')
  if [ "$n" -gt 0 ]; then echo "refresh: $n gallery input files changed since $(git log -1 --format='%h (%ad)' --date=short "$last")"
  else echo "skip: nothing the gallery shows changed since $(git log -1 --format='%h (%ad)' --date=short "$last")"; fi
}
if [ "${1:-}" = --shots-plan ]; then shots_plan; exit 0; fi

branch=$(git rev-parse --abbrev-ref HEAD)
[ "$branch" = master ] || { echo "release: on '$branch', not master" >&2; exit 1; }
git diff --quiet && git diff --cached --quiet || { echo "release: uncommitted changes" >&2; exit 1; }
cl=docs/CHANGELOG.md
grep -q '^## Onuitgebracht' "$cl" || { echo "release: no '## Onuitgebracht' section in $cl" >&2; exit 1; }
body=$(awk '/^## Onuitgebracht/{on=1;next} on&&/^## /{exit} on' "$cl" | sed '/^[[:space:]]*$/d')
[ -n "$body" ] || { echo "release: '## Onuitgebracht' is empty; nothing to release" >&2; exit 1; }
day=$(date +%Y.%m.%d); tag="v$day"; n=2
while git rev-parse -q --verify "refs/tags/$tag" >/dev/null; do tag="v$day.$n"; n=$((n+1)); done
echo "release: testing before $tag"
make test >/dev/null || { echo "release: make test failed" >&2; exit 1; }
if [ "${RELEASE_E2E:-}" = 1 ]; then make e2e || { echo "release: make e2e failed" >&2; exit 1; }; fi
plan=$(shots_plan)
echo "release: README images: $plan"
case $plan in refresh*)
  # Call the same command directly. Make collapses the runner's exit 75 to 2.
  if bash test/e2e/remote.sh gallery; then
    imgs=$(git diff --name-only -- docs/img)
    if [ -n "$imgs" ]; then
      # shellcheck disable=SC2086 # file names without spaces (gallery.mjs)
      git add -- $imgs
      echo "release: $(echo "$imgs" | wc -l | tr -d ' ') README images go into the release commit"
    else echo "release: no README image changed"; fi
  else
    status=$?
    if [ "$status" = 75 ]; then
      echo "release: screenshot runner unavailable. No tag created." >&2
    else
      echo "release: gallery capture or installation failed. See the failed shot above. No tag created." >&2
    fi
    echo "Fix the problem and retry. To keep the current images explicitly, use SKIP_SHOTS=1 make release." >&2
    exit "$status"
  fi
esac
today=$(date +%Y-%m-%d)
awk -v h="## $tag ($today)" '/^## Onuitgebracht/&&!done{print "## Onuitgebracht\n"; print h; done=1; next} {print}' "$cl" > "$cl.tmp" && mv "$cl.tmp" "$cl"
git add "$cl"
git commit -q -m "Release $tag"
printf 'Akkoord %s\n\n%s\n' "$tag" "$body" | git tag -a "$tag" -F -
echo "release: tagged $tag. Push it yourself: git push && git push --tags"
