#!/bin/sh
# make release: name what is on master. Checks master is clean and the tests
# pass, turns docs/CHANGELOG.md's "## Onuitgebracht" section into a dated
# release section, commits that, and creates a local annotated calendar tag
# (v2026.12.16; v2026.12.16.2 for a second release on the same day).
# Nothing is pushed: run `git push && git push --tags` yourself.
# RELEASE_E2E=1 also runs the full browser suite first.
set -eu
cd "$(dirname "$0")/.."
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
today=$(date +%Y-%m-%d)
awk -v h="## $tag ($today)" '/^## Onuitgebracht/&&!done{print "## Onuitgebracht\n"; print h; done=1; next} {print}' "$cl" > "$cl.tmp" && mv "$cl.tmp" "$cl"
git add "$cl"
git commit -q -m "Release $tag"
printf 'Akkoord %s\n\n%s\n' "$tag" "$body" | git tag -a "$tag" -F -
echo "release: tagged $tag. Push it yourself: git push && git push --tags"
