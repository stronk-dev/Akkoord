# Federation build contract (16 Dec 2026)

The implemented scope is the identity subset of F0 (TOPOLOGY §11, DESIGN §7.0a).
Other entries below describe future work. There is no outgoing client, global
naming, band transfer, register, peer setting or change to rule 5 in this phase.

The signature profile checks [RFC 9421](https://www.rfc-editor.org/rfc/rfc9421.html#appendix-B.2.6)
and [RFC 9530](https://www.rfc-editor.org/rfc/rfc9530.html#appendix-D) vectors.
An Akkoord signature uses Ed25519 and tag akkoord-v1. Verification checks the
method, target URI, SHA-256 content digest, date and host, a five-minute window,
the host and key ID through the caller's trusted lookup and a single-use nonce
for writes. No incoming app route accepts these signatures as user authorization.

## Shared primitives (F0 owns; F1 codes against them)
- **Package `internal/fed`:**
  - `ServerKey`: Ed25519, generated on first start and stored in the DB (`fed_keys`: id, public, private, created, retired_at). Rotation: a new key is signed by the old one.
  - `Sign(req *http.Request, key)` / `Verify(req) (host string, keyID string, err)`: RFC 9421 HTTP Message Signatures over `@method`, `@target-uri`, `content-digest`, `date` (±5 min) and `host`.
  - `Fetch(ctx, url)`: the ONLY outgoing federation HTTP client. It refuses anything when federation is off, refuses hosts not allowed by the peer policy, enforces timeouts and a size cap, and never sends cookies.
- **`GET /.well-known/akkoord`** (JSON):
  `{ "software":"akkoord", "version":"…", "protocols":["akkoord-fed/0"], "keys":[{"id":"…","ed25519":"base64","created":"…"}], "operator":{"name":"…","contact":"…"}, "federation":"off|on", "register": false|true }`
- **Global names:** `band@domain` (band slug) and an opaque `p_<random>@domain` per person per host. No global person handles.
- **Settings** (/beheer, admin only):
  - `federation` off/on (default off);
  - `register_urls` (list; default empty; in production docs, the main instance's URL — never commit a hostname: an empty default with documentation);
  - `register_mode` off/on;
  - `blocked_servers`, `extra_peers`.
- **Rule 5 amendment** (F0 edits AGENTS.md): "Federation (off by default): signed server-to-server requests only to registers and peers the admin allowed (docs/FEDERATION.md)."

## Migrations

The identity schema uses 0059_node_identity.sql. Further work takes the
next available number at integration.

## Tests

- internal/fed uses two in-process HTTP servers to verify signed requests through rotation.
- test/e2e/identity.mjs checks the public response and persistence over two successive real server processes.
