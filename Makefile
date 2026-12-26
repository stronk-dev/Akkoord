.PHONY: hooks e2e-remote verify-remote load-remote web run dev demo build build-linux notices test test-go test-web vet e2e e2e-changed e2e-clean samples screenshots screenshots-remote release corpus deploy deploy-plan test-roles stems stems-setup test-stems machine invite admin clean

BIN := bin/akkoord
DATA ?= akkoord.db
ADDR ?= 127.0.0.1:8080
# The version in the binary (internal/version): the nearest tag, or the commit
# date plus a short hash (deploy/version.sh). /healthz and Over Akkoord show it.
VERSION ?= $(shell deploy/version.sh)
LDFLAGS := -X github.com/stronk-dev/akkoord/internal/version.Version=$(VERSION)

# Bundle web/src -> web/dist (esbuild via Go, no npm). Commit the result.
web:
	go run ./cmd/webbuild

run: web
	go run -ldflags "$(LDFLAGS)" ./cmd/akkoord -addr $(ADDR) -data $(DATA)

# Development in one terminal (DEVELOPING.md): bundle web, then serve $(DATA).
# An empty database gets the band "Testband" and prints its invite link;
# later runs print a sign-in link for the first account.
dev: web
	CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o $(BIN) ./cmd/akkoord
	$(BIN) dev -data $(DATA) -base-url http://$(ADDR)
	exec $(BIN) -addr $(ADDR) -data $(DATA)

# A populated band on a throwaway server (DEVELOPING.md): De Demoband with
# songs, a set, planning, recordings and chat, one sign-in link per member.
# bin/demo is wiped on each run; DEMO_DB=path keeps a database between runs
# (the seeder refuses one that holds anything but the demo).
DEMO_DB ?=
demo: web
	CGO_ENABLED=0 go build -ldflags "$(LDFLAGS)" -o $(BIN) ./cmd/akkoord
	@db='$(DEMO_DB)'; if [ -z "$$db" ]; then rm -rf bin/demo; db=bin/demo/akkoord.db; fi; \
	$(BIN) demo -data "$$db" -base-url http://$(ADDR) && exec $(BIN) -addr $(ADDR) -data "$$db"

build: web
	CGO_ENABLED=0 go build -trimpath -ldflags "$(LDFLAGS)" -o $(BIN) ./cmd/akkoord

build-linux: web
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w $(LDFLAGS)" -o $(BIN)-linux-amd64 ./cmd/akkoord

# Third-party licence notices of everything linked into the binary (Go
# modules, the Go runtime, embedded fonts) -> web/notices.txt, served at
# /licenties; also the contributors for Over Akkoord. Commit the result: a Go
# test fails when go.mod changed since.
notices:
	go run ./cmd/notices

test: test-go test-web

# The server suite includes real media processing; every test starts from a
# database migrated once per test process (internal/db/dbtest). Serially it
# takes about ten minutes on a laptop, around Go's default timeout.
GO_TEST_TIMEOUT ?= 20m
# GO_SHARDS=N (the wide test slot sets it) runs ./internal/server, by far the
# longest package, as N parallel test processes (test/goshard.sh) next to
# the other packages; same tests, every one exactly once.
GO_SHARDS ?= 0
SHARDED_PKG := github.com/stronk-dev/akkoord/internal/server
test-go:
ifeq ($(GO_SHARDS),0)
	CGO_ENABLED=0 go test -timeout=$(GO_TEST_TIMEOUT) ./...
else
	@set -u; export CGO_ENABLED=0; \
	pkgs=$$(go list ./... | grep -vxF '$(SHARDED_PKG)') || exit 1; \
	echo "go test ./... except internal/server, with internal/server in $(GO_SHARDS) processes"; \
	go test -timeout=$(GO_TEST_TIMEOUT) $$pkgs & rest=$$!; \
	bash test/goshard.sh ./internal/server $(GO_SHARDS) $(GO_TEST_TIMEOUT); shard=$$?; \
	wait $$rest; others=$$?; \
	test $$shard = 0 && test $$others = 0
endif

# Pure TS modules, run by Node's built-in type stripping + test runner (no npm deps).
test-web:
	node --test 'web/src/**/*.test.ts'

# Structure-only report over a folder of real song files (prints no lyrics), e.g.
#   make corpus DIR=~/repos/Guitar-Sheet-Parser/test
corpus:
	node test/corpus.ts $(DIR)

vet:
	go vet ./...

# Host/dir come from args, env or deploy/deploy.env (gitignored), e.g.
#   make deploy DEPLOY_HOST=user@host
deploy:
	deploy/deploy.sh

deploy-plan:
	deploy/deploy.sh --plan

test-roles:
	python3 -B deploy/test_roles.py
	node --test deploy/install.test.mjs deploy/update.test.mjs

# Partijen on the deployment host. Defaults to status. See deploy/stems/README.md.
#   make stems ACTION=plan STEMS_WORKSPACE=42
#   make stems ACTION=install STEMS_DEVICES=0,2
stems:
	deploy/stems.sh

# Explicit automatic backfill for all bands, or one chosen workspace.
stems-setup:
	STEMS_WORKSPACE="$${STEMS_WORKSPACE-all}" deploy/stems.sh plan
	deploy/stems.sh install
	@echo "Runtime installed. Link it: make machine HOST=<this host> ADOPT=stems"

test-stems:
	python3 -B deploy/stems/test_manage.py
	deploy/stems_test.sh
	python3 -B deploy/stems/test_registration.py

# Add a machine (machine mode of the same binary) over SSH, e.g.
# make machine HOST=user@kelder NAME=kelder STORE=/srv/akkoord, or take over an
# old storage or Partijen worker with ADOPT=storage|stems. See deploy/machine/README.md.
machine:
	deploy/machine.sh

# Browser test of login/sync/share (needs node + a Chromium-based browser).
# Browser tests (test/e2e/README.md): all scripts in parallel lanes (E2E_JOBS=1
# for serial), ARGS='--only songs,align' or '--rerun-failed' to narrow or retry.
e2e:
	test/e2e/run.sh $(ARGS)

e2e-remote:
	bash test/e2e/remote.sh

verify-remote:
	bash test/e2e/remote.sh verify

# The live-stream and API load test (test/load) on the disposable runner:
# make load-remote LOAD=-bands,100,-members,6,-devices,4
load-remote:
	bash test/e2e/remote.sh load

# Only the scripts test/e2e/map.txt picks for the changes since BASE.
BASE ?= master
e2e-changed:
	test/e2e/run.sh --changed $(BASE) $(ARGS)

# Sample songs' backing tracks and the Voorbeeld-sessie (internal/samples):
# rendered from each song's chords, sections and tempo, encoded with the local
# ffmpeg (FFMPEG=...), committed. Rewrites the songs' section stamps to match.
samples:
	node internal/samples/samplegen.ts $(FFMPEG)

# Kill headless browsers and servers left behind by e2e runs that are gone.
e2e-clean:
	test/e2e/run.sh --clean

# README screenshots: a demo band (original and public-domain songs from
# testdata/ only) on a fresh server, desktop and phone, light and dark, into
# docs/img/. The e2e suite checks the same views without writing images.
# Name what is on master: date the changelog's Onuitgebracht section, refresh the
# README images whose inputs changed (SKIP_SHOTS=1 skips) and make a local tag
# (deploy/release.sh). Never pushes.
release:
	deploy/release.sh

.PHONY: release-prepare release-reviewed
release-prepare:
	deploy/release.sh --prepare

release-reviewed:
	deploy/release.sh --reviewed

screenshots:
	test/e2e/run-screenshots.sh

screenshots-remote:
	bash test/e2e/remote.sh gallery

# First invite on the server, e.g. make invite ARGS='-new-workspace "De Band"'
invite:
	deploy/invite.sh $(ARGS)

# Server admin on the deployed instance, e.g. make admin ARGS=claim (docs/DESIGN.md §6.4)
admin:
	deploy/admin.sh $(ARGS)

clean:
	rm -rf bin

# Install the repository hooks (refuse merge commits and tool attribution in
# commits and pushes) and keep history linear: fast-forward merges, rebasing pulls.
hooks:
	git config core.hooksPath "$(CURDIR)/.githooks"
	git config merge.ff only
	git config pull.rebase true

.PHONY: release-package release-verify
release-package:
	node deploy/package.mjs prepare "$(DRAFT)" "$(TAG)" "$(REVIEWED_SHA)" "$(COMPATIBILITY)"
release-verify:
	node deploy/package.mjs verify "$(DRAFT)" "$(TAG)" "$(REVIEWED_SHA)" "$(MANIFEST_SHA256)"
