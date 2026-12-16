# Akkoord in a container (SELFHOST.md). Published images are built from this
# file by .github/workflows/image.yml on a pushed tag:
#
#   ghcr.io/stronk-dev/akkoord:latest, :vX            with ffmpeg (this file's default)
#   ghcr.io/stronk-dev/akkoord:slim,   :vX-slim       distroless, no ffmpeg
#
# Building it yourself:
#
#   docker build -t akkoord .                                  # with ffmpeg
#   docker build -t akkoord:slim --target slim .               # distroless, no ffmpeg
#   docker build --build-arg VERSION=$(deploy/version.sh) .    # the version /healthz shows
#
# web/dist is committed, so the build needs Go only (CGO_ENABLED=0). The Go
# stage runs on the build machine and cross-compiles, so multi-platform
# builds need emulation only for the ffmpeg stage's apt-get.

FROM --platform=$BUILDPLATFORM golang:1.27 AS build
ARG TARGETOS TARGETARCH
# The build context has no .git, so deploy/version.sh can't run here: pass it.
ARG VERSION=dev
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath \
      -ldflags "-s -w -X github.com/stronk-dev/akkoord/internal/version.Version=${VERSION}" \
      -o /out/akkoord ./cmd/akkoord \
 && mkdir -p /out/data /out/recordings /out/media

# slim: distroless static, non-root (uid 65532). Recordings work without
# ffmpeg: they are analysed and exported in the browser (DESIGN §9).
FROM gcr.io/distroless/static-debian12:nonroot AS slim
LABEL org.opencontainers.image.title="Akkoord" \
      org.opencontainers.image.description="A private workspace for a band: chords, songs, setlists, rehearsals and recordings" \
      org.opencontainers.image.source="https://github.com/stronk-dev/Akkoord" \
      org.opencontainers.image.licenses="Unlicense"
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/data /data
COPY --from=build --chown=65532:65532 /out/recordings /recordings
COPY --from=build --chown=65532:65532 /out/media /media
USER 65532:65532
VOLUME ["/data", "/recordings", "/media"]
EXPOSE 8080
# `akkoord healthcheck` asks /healthz on 127.0.0.1:8080 (no curl needed).
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/usr/local/bin/akkoord", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/akkoord", "-addr", "0.0.0.0:8080", "-data", "/data/akkoord.db", "-recordings", "/recordings", "-media", "/media"]

# ffmpeg (the default, last stage): with ffmpeg the server makes listening
# proxies, zoomable waveforms and renders of recordings, and video thumbnails.
FROM debian:bookworm-slim AS ffmpeg
LABEL org.opencontainers.image.title="Akkoord" \
      org.opencontainers.image.description="A private workspace for a band: chords, songs, setlists, rehearsals and recordings" \
      org.opencontainers.image.source="https://github.com/stronk-dev/Akkoord" \
      org.opencontainers.image.licenses="Unlicense"
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 65532 akkoord \
 && useradd --system --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin akkoord
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/data /data
COPY --from=build --chown=65532:65532 /out/recordings /recordings
COPY --from=build --chown=65532:65532 /out/media /media
USER 65532:65532
VOLUME ["/data", "/recordings", "/media"]
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["/usr/local/bin/akkoord", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/akkoord", "-addr", "0.0.0.0:8080", "-data", "/data/akkoord.db", "-recordings", "/recordings", "-media", "/media"]
