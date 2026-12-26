#!/bin/sh
# make release: name what is on master. Checks master is clean and the tests
# pass on a clean checkout of HEAD (tracked files only, in a temporary worktree), turns docs/CHANGELOG.md's "## Onuitgebracht" section into a dated
# release section, does the same with the admin note in
# internal/version/adminnotes.md (refused without a Dutch "nl:" line, shown in
# Beheer under the running version), commits that, and creates a local annotated calendar tag
# (v2026.12.16; v2026.12.16.2 for a second release on the same day).
# Nothing is pushed: run `git push --atomic origin master refs/tags/$tag` yourself.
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

# The shared flow separates the reviewable changelog from tagging.
# All modes leave publication to the operator.
die() { echo "release: $*" >&2; exit 1; }
clean() {
  [ "$(git rev-parse HEAD)" = "$head" ] && [ -z "$(git status --porcelain)" ] || die "checkout changed or dirty"
}
# The tests run on a clean checkout of HEAD in a temporary worktree: only
# committed, tracked code counts, never untracked or git-excluded local files
# (private notes, scratch packages) or uncommitted edits.
test_head() {
  src=$(mktemp -d "${TMPDIR:-/tmp}/akkoord-release.XXXXXX") || die "cannot make a temporary folder"
  git worktree add -q --detach "$src" "$head" || { rmdir "$src"; die "cannot check out $head for the tests"; }
  status=0
  (cd "$src" && make test "$@") || status=$?
  git worktree remove --force "$src" || echo "release: remove the test checkout $src yourself (git worktree remove --force $src)" >&2
  return "$status"
}
read_remote() {
  refs=$(git ls-remote origin refs/heads/master 'refs/tags/v*') || die "cannot read origin"
  [ "$(printf '%s\n' "$refs" | awk '$2=="refs/heads/master"{print $1}')" = "$head" ] || die "HEAD differs from origin/master"
}
check_tag() {
  ref="refs/tags/$tag"
  other=$(printf '%s\n' "$refs" | awk -v ref="$ref" -v head="$head" '$1==head && $2 ~ /^refs\/tags\/v/ && $2!=ref"^{}"{print $2}')
  [ -z "$other" ] || die "another version already names this commit"
  if git show-ref --verify --quiet "$ref"; then
    [ "$(git cat-file -t "$ref")" = tag ] && [ "$(git rev-parse "$ref^{}")" = "$head" ] || die "conflicting local $tag"
  fi
  if printf '%s\n' "$refs" | awk -v ref="$ref" '$2==ref{found=1} END{exit !found}'; then
    target=$(printf '%s\n' "$refs" | awk -v ref="$ref" '$2==ref"^{}"{print $1}')
    [ "$target" = "$head" ] || die "$tag already exists on origin with a different target or type"
    echo "release: origin already has $tag at $head"
    exit 0
  fi
}
if ! git diff --quiet HEAD -- 2>/dev/null; then
  die "uncommitted changes to tracked files; commit or stash them first (the release tests only committed code)"
fi
mode=${1:-local}
branch=$(git rev-parse --abbrev-ref HEAD)
head=$(git rev-parse HEAD)
case $mode in
  --prepare) [ "$branch" != master ] && [ "$branch" != HEAD ] || die "start a review branch at origin/master" ;;
  local|--reviewed) [ "$branch" = master ] || die "on '$branch', not master" ;;
  *) die "unknown option $mode" ;;
esac
clean
cl=docs/CHANGELOG.md
grep -q '^## Onuitgebracht' "$cl" || die "missing unreleased section"
body=$(awk '/^## Onuitgebracht/{on=1;next} on&&/^## /{exit} on' "$cl" | sed '/^[[:space:]]*$/d')
# Every version carries a Dutch note for the admins (SELFHOST.md "Admin notes").
an=internal/version/adminnotes.md
note() { [ -f "$an" ] && awk -v h="$1" 'index($0,h)==1&&(length($0)==length(h)||substr($0,length(h)+1,1)==" "){on=1;next} on&&/^## /{exit} on' "$an" | grep -Eq '^nl:[[:space:]]*[^[:space:]]'; }
if [ "$mode" != local ]; then
  export TZ=UTC
  read_remote
fi
if [ "$mode" = --reviewed ]; then
  [ "${REVIEWED_SHA:-}" = "$head" ] || die "set REVIEWED_SHA to the full reviewed master commit"
  [ -z "$body" ] || die "prepare and review the changelog first"
  tag=$(awk '/^## v/{print $2;exit}' "$cl")
  printf '%s\n' "$tag" | grep -Eq '^v[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$' || die "missing calendar version"
  git rev-parse --verify HEAD^1 >/dev/null || die "release needs a parent"
  changes=$(git diff --name-only HEAD^1 HEAD -- "$cl" "$an") || die "cannot inspect release commit"
  [ "$changes" = "$(printf '%s\n%s' "$cl" "$an")" ] || die "the reviewed release must update $cl and $an"
  git log -1 --format='%(trailers:key=Signed-off-by,valueonly)' -- "$cl" | grep -q '<.*>' || die "missing changelog sign-off"
  body=$(awk '/^## v/{if(on)exit;on=1;next} on{print}' "$cl" | sed '/^[[:space:]]*$/d')
  [ -n "$body" ] || die "empty release notes"
  note "## $tag" || die "$tag has no Dutch admin note (nl:) in $an"
  check_tag
else
  [ -n "$body" ] || die "'## Onuitgebracht' is empty; nothing to release"
  note "## Onuitgebracht" || die "write the admin note for this version first: a Dutch 'nl:' line under '## Onuitgebracht' in $an"
  day=$(date +%Y.%m.%d)
  tag="v$day"; n=2
  while git show-ref --verify --quiet "refs/tags/$tag" || printf '%s\n' "${refs:-}" | awk -v ref="refs/tags/$tag" '$2==ref{found=1} END{exit !found}'; do
    tag="v$day.$n"; n=$((n+1))
  done
fi
echo "release: testing before $tag"
test_head || { echo "release: make test failed" >&2; exit 1; }
if [ "${RELEASE_E2E:-}" = 1 ]; then make e2e || { echo "release: make e2e failed" >&2; exit 1; }; fi
clean
if [ "$mode" = --reviewed ]; then
  read_remote
  check_tag
  if ! git show-ref --verify --quiet "$ref"; then
    printf 'Akkoord %s\n\n%s\n' "$tag" "$body" | git tag -a "$tag" "$head" -F -
  fi
  echo "release: reviewed $tag at $head. Publish only this ref with git push origin $ref"
  exit 0
fi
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
for f in "$cl" "$an"; do
  awk -v h="## $tag ($today)" '/^## Onuitgebracht/&&!done{print "## Onuitgebracht\n"; print h; done=1; next} {print}' "$f" > "$f.tmp" && mv "$f.tmp" "$f"
done
git add "$cl" "$an"
if [ "$mode" = --prepare ]; then
  echo "release: review staged files for $tag, sign off the commit and open a pull request"
  exit 0
fi
git commit -q -m "Release $tag"
printf 'Akkoord %s\n\n%s\n' "$tag" "$body" | git tag -a "$tag" -F -
echo "release: tagged $tag. Push it yourself: git push --atomic origin master refs/tags/$tag"
