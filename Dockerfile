# Akkoord in a container (SELFHOST.md). Published images are built from this
# file by .github/workflows/image.yml on a pushed tag:
#
#   ghcr.io/stronk-dev/akkoord:latest, :vX            with ffmpeg (this file's default)
#   ghcr.io/stronk-dev/akkoord:slim,   :vX-slim       distroless, no ffmpeg
#   ghcr.io/stronk-dev/akkoord-machine:latest, :vX    a machine (`akkoord machine`), with ffmpeg
#   ghcr.io/stronk-dev/akkoord-machine:cuda, :vX-cuda the same on NVIDIA's CUDA base (NVENC)
#   ghcr.io/stronk-dev/akkoord-machine:parts, :vX-parts the CUDA machine with the Partijen runtime
#
# Building it yourself:
#
#   docker build -t akkoord .                                  # with ffmpeg
#   docker build -t akkoord:slim --target slim .               # distroless, no ffmpeg
#   docker build -t akkoord-machine --target machine .         # a machine (deploy/machine/README.md)
#   docker build -t akkoord-machine:cuda --target machine-cuda .
#   docker build -t akkoord-machine:parts --target machine-parts .
#   docker build --build-arg VERSION=$(deploy/version.sh) .    # the version /healthz shows
#
# web/dist is committed, so the build needs Go only (CGO_ENABLED=0). The Go
# stage runs on the build machine and cross-compiles, so multi-platform
# builds need emulation only for the ffmpeg stage's apt-get.

# The CUDA machine's base: only the driver libraries come from the host
# (NVIDIA Container Toolkit, `docker run --gpus all`).
ARG CUDA_BASE=nvidia/cuda:12.8.1-base-ubuntu24.04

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
 && mkdir -p /out/data /out/recordings /out/media \
 && mkdir -m 0700 /out/state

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

# machine: the same binary in machine mode (deploy/machine/README.md "With
# Docker"). It listens on nothing: it dials the app's private machine
# listener with the single-use code in AKKOORD_MACHINE_CODE, then keeps its
# key and certificate in /state (a named volume keeps the link across
# upgrades). Folders for Beheer are granted with arguments after the image:
#   docker run … -v /srv/akkoord:/srv/akkoord ghcr.io/stronk-dev/akkoord-machine -spaces /srv/akkoord
# The host folder must belong to uid 65532 and not be group or world writable.
FROM debian:bookworm-slim AS machine
LABEL org.opencontainers.image.title="Akkoord machine" \
      org.opencontainers.image.description="An operator's machine for Akkoord: storage, backups, catalogue and processing over a mutual TLS link" \
      org.opencontainers.image.source="https://github.com/stronk-dev/Akkoord" \
      org.opencontainers.image.licenses="Unlicense"
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 65532 akkoord \
 && useradd --system --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin akkoord
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/state /state
USER 65532:65532
VOLUME ["/state"]
ENTRYPOINT ["/usr/local/bin/akkoord", "machine", "-state", "/state", "-join", "/state/join"]

# machine-cuda: the machine on NVIDIA's CUDA base, for NVENC video work on a
# GPU host (`docker run --gpus all …`). Partijen need their own runtime
# (deploy/stems/README.md); without it this machine offers no Partijen.
FROM ${CUDA_BASE} AS machine-cuda
LABEL org.opencontainers.image.title="Akkoord machine (CUDA)" \
      org.opencontainers.image.description="An operator's machine for Akkoord on a GPU host: NVENC video processing over a mutual TLS link" \
      org.opencontainers.image.source="https://github.com/stronk-dev/Akkoord" \
      org.opencontainers.image.licenses="Unlicense"
# AKKOORD_MACHINE_GPU=1: Beheer shows this machine's GPU readiness, also
# when the container was started without --gpus all and sees no driver.
ENV NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=compute,video,utility \
    AKKOORD_MACHINE_GPU=1
RUN apt-get update && DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends ffmpeg ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 65532 akkoord \
 && useradd --system --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin akkoord
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/state /state
USER 65532:65532
VOLUME ["/state"]
ENTRYPOINT ["/usr/local/bin/akkoord", "machine", "-state", "/state", "-join", "/state/join"]

# machine-parts: the CUDA machine with the Partijen runtime (deploy/stems/
# README.md): Python 3.14, the pinned CUDA packages and the separator
# scripts, so a GPU host needs no checkout, no Python of its own and no
# root. No models: read their licences (tools/stems/README.md), fetch them
# once into a volume with this image's weights.py and mount it read-only:
#   docker run --rm -v akkoord-models:/opt/akkoord-stems/models --entrypoint python \
#     ghcr.io/stronk-dev/akkoord-machine:parts /opt/akkoord-stems/weights.py /opt/akkoord-stems/models --download
#   docker run -d --gpus all -e AKKOORD_MACHINE_CODE=… -v akkoord-machine:/state \
#     -v akkoord-models:/opt/akkoord-stems/models:ro ghcr.io/stronk-dev/akkoord-machine:parts
# The pip wheels bring CUDA 13 and cuDNN; only the driver comes from the
# host (NVIDIA Container Toolkit). Linux x86_64 only.
FROM python:3.14-slim-trixie AS machine-parts
LABEL org.opencontainers.image.title="Akkoord machine (Partijen, CUDA)" \
      org.opencontainers.image.description="An operator's machine for Akkoord on a GPU host: Partijen and NVENC video processing over a mutual TLS link" \
      org.opencontainers.image.source="https://github.com/stronk-dev/Akkoord" \
      org.opencontainers.image.licenses="Unlicense"
ENV NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=compute,video,utility \
    AKKOORD_MACHINE_GPU=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --system --gid 65532 akkoord \
 && useradd --system --uid 65532 --gid 65532 --no-create-home --shell /usr/sbin/nologin akkoord \
 && install -d -m 0755 /opt/akkoord-stems \
 && install -d -o 65532 -g 65532 -m 0755 /opt/akkoord-stems/models
WORKDIR /opt/akkoord-stems
COPY tools/stems/requirements-cuda.txt ./
RUN python -m pip install --no-cache-dir -r requirements-cuda.txt
COPY tools/stems/worker.py tools/stems/trial.py tools/stems/separate.py tools/stems/weights.py ./
COPY --from=build /out/akkoord /usr/local/bin/akkoord
COPY --from=build --chown=65532:65532 /out/state /state
USER 65532:65532
VOLUME ["/state"]
ENTRYPOINT ["/usr/local/bin/akkoord", "machine", "-state", "/state", "-join", "/state/join", "-python", "python", "-script", "/opt/akkoord-stems/worker.py", "-models", "/opt/akkoord-stems/models"]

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
