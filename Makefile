.PHONY: web run build build-linux test test-go test-web vet e2e corpus deploy invite admin clean

BIN := bin/akkoord
DATA ?= akkoord.db
ADDR ?= 127.0.0.1:8080

# Bundle web/src -> web/dist (esbuild via Go, no npm). Commit the result.
web:
	go run ./cmd/webbuild

run: web
	go run ./cmd/akkoord -addr $(ADDR) -data $(DATA)

build: web
	CGO_ENABLED=0 go build -trimpath -o $(BIN) ./cmd/akkoord

build-linux: web
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o $(BIN)-linux-amd64 ./cmd/akkoord

test: test-go test-web

test-go:
	CGO_ENABLED=0 go test ./...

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

# Browser test of login/sync/share (needs node + a Chromium-based browser).
e2e:
	test/e2e/run.sh

# First invite on the server, e.g. make invite ARGS='-new-workspace "De Band"'
invite:
	deploy/invite.sh $(ARGS)

# Server admin on the deployed instance, e.g. make admin ARGS=claim (docs/DESIGN.md §6.4)
admin:
	deploy/admin.sh $(ARGS)

clean:
	rm -rf bin
