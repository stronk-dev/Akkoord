.PHONY: run build build-linux test vet e2e deploy invite clean

BIN := bin/akkoord
DATA ?= akkoord.db
ADDR ?= 127.0.0.1:8080

run:
	go run ./cmd/akkoord -addr $(ADDR) -data $(DATA)

build:
	CGO_ENABLED=0 go build -trimpath -o $(BIN) ./cmd/akkoord

build-linux:
	CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-s -w" -o $(BIN)-linux-amd64 ./cmd/akkoord

test:
	CGO_ENABLED=0 go test ./...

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

clean:
	rm -rf bin
