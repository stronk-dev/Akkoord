# Storage worker (retired)

The separate storage worker (`cmd/akkoord-storage`, `make storage`,
`make storage-setup`) is retired. Recording storage on an operator-owned
disk is now a duty of a linked machine: see
[deploy/machine/README.md](../machine/README.md).

This page stays so that links in released changelog entries keep working.

## Upgrading an existing installation

Take an existing storage worker over as a machine in one step with
`make machine HOST=… ADOPT=storage`. The steps, and what happens to the
pairing, keys and stored objects, are in
[Moving from the old workers](../machine/README.md#moving-from-the-old-workers).
