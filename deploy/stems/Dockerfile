# A processing machine (`akkoord machine`) with the Partijen runtime. Build
# only from a clean Git archive. The image never downloads models and holds
# no join code: pass it once as AKKOORD_MACHINE_CODE (deploy/machine/README.md).
FROM --platform=$BUILDPLATFORM golang:1.27 AS build
ARG TARGETOS TARGETARCH
WORKDIR /src
COPY . .
RUN CGO_ENABLED=0 GOOS=$TARGETOS GOARCH=$TARGETARCH go build -trimpath -o /runner ./cmd/akkoord

FROM python:3.14-slim-trixie AS base
WORKDIR /opt/akkoord-stems
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libgomp1 \
 && rm -rf /var/lib/apt/lists/* \
 && install -d -o 65532 -g 65532 -m 0700 /var/lib/akkoord-stems
COPY --from=build /runner /usr/local/bin/akkoord
COPY tools/stems/worker.py tools/stems/trial.py tools/stems/separate.py tools/stems/weights.py ./
ENTRYPOINT ["/usr/local/bin/akkoord","machine","-state","/var/lib/akkoord-stems/state","-join","/var/lib/akkoord-stems/join",\
  "-python","python","-script","/opt/akkoord-stems/worker.py","-models","/opt/akkoord-stems/models"]

FROM base AS cuda
COPY tools/stems/requirements-cuda.txt ./
RUN python -m pip install --no-cache-dir -r requirements-cuda.txt
ENV NVIDIA_DRIVER_CAPABILITIES=compute,utility
USER 65532:65532
CMD ["-devices","cuda"]

FROM base AS cpu
COPY tools/stems/requirements.txt ./
RUN python -m pip install --no-cache-dir -r requirements.txt
USER 65532:65532
CMD ["-devices","cpu"]
