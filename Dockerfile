# Akkoord in a container, for local builds (SELFHOST.md). No image is
# published: build it yourself.
#
#   docker build -t akkoord .                    # distroless, no ffmpeg
#   docker build -t akkoord:ffmpeg --target ffmpeg .   # with ffmpeg for recordings
#   docker compose up -d                          # compose.yaml
#
# web/dist is committed, so the build needs Go only (CGO_ENABLED=0).

FROM golang:1.27 AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 go build -trimpath -ldflags "-s -w" -o /out/akkoord ./cmd/akkoord \
 && mkdir -p /out/data /out/recordings /out/media

# Default: distroless static, non-root (uid 65532). Recordings work without
# ffmpeg: they are analysed and exported in the browser (DESIGN §9).
FROM gcr.io/distroless/static-debian12:nonroot AS app
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/data /data
COPY --from=build --chown=65532:65532 /out/recordings /recordings
COPY --from=build --chown=65532:65532 /out/media /media
USER 65532:65532
VOLUME ["/data", "/recordings", "/media"]
EXPOSE 8080
ENTRYPOINT ["/usr/local/bin/akkoord", "-addr", "0.0.0.0:8080", "-data", "/data/akkoord.db", "-recordings", "/recordings", "-media", "/media"]

# Optional: with ffmpeg the server makes listening proxies, zoomable
# waveforms and renders of recordings, and video thumbnails.
FROM debian:bookworm-slim AS ffmpeg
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
ENTRYPOINT ["/usr/local/bin/akkoord", "-addr", "0.0.0.0:8080", "-data", "/data/akkoord.db", "-recordings", "/recordings", "-media", "/media"]

# The last stage is what a plain `docker build` makes: the distroless one.
FROM app
