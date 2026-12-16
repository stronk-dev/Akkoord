#!/bin/sh
# Prints the version to build into the binary (-ldflags -X, internal/version):
# the nearest tag when there is one (git describe), else the commit date plus
# the short hash (2026.12.16-3faf1e5), with -dirty for uncommitted changes;
# "dev" outside a git checkout.
cd "$(dirname "$0")/.." || exit 1
if ! git rev-parse --git-dir >/dev/null 2>&1; then echo dev; exit 0; fi
if v=$(git describe --tags --dirty 2>/dev/null); then echo "$v"; exit 0; fi
v="$(git log -1 --format=%cd --date=format:%Y.%m.%d)-$(git rev-parse --short=7 HEAD)"
git diff --quiet HEAD -- 2>/dev/null || v="$v-dirty"
echo "$v"
