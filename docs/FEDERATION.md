# Federation: synthesis (16 Dec 2026)

## Where both agree
- **No global master that everyone must reach.** Being *listed* in a registry is separate from being *peered* with a server.
  - The registry signs attestations that expire after 30 days ("exists, signed the covenant, in good standing").
  - Each server keeps its own list of peers and subscribes to registries; ours is the default.
  - If our server is down, existing links keep working; only new admissions wait.
- **The registry starts as a mode of the same binary** (hub / `-registry`) with its own key, in its own Go package, so it can split into a separate service later.
- **Phase 0, without network calls:** an Ed25519 server key; `/.well-known/akkoord` (version, protocols, key, operator, `federation: off`); global band names (`band@domain`); band export and import with a signed *Verhuisd naar* record; and tagged, versioned releases, which federation needs first.
- **Phase 1:**
  - The registry, and opted-in band directory cards that travel only between listed servers.
  - Contact requests go straight to the band's server, signed (RFC 9421).
  - No person and no lyrics cross servers. An e2e proves that nothing leaks.
- **Phase 2:** guests. Someone signs in with their own Akkoord to join jams and events on another server; the host's trust layer applies and nothing is copied. Passkeys stay at home, and the home server acts for the person.
- **Phase 3:** shared spaces across servers, only between servers that both allowed each other (the signed protocol in SCALE §3.3).
- **Ruled out for private data:** ActivityPub, Nostr and AT Protocol style designs. A read-only ActivityPub actor for public band profiles remains a separate idea.
- **The full server list is not public.** In July 2024 some countries used chatmail's public relay list as a block list.
- **Rule 5 needs an amendment:** federation requests may go only to registries or peers the admin has entered.

## Decisions
- **Re-sequenced (16 Dec 2026, TOPOLOGY.md §11):** only the F0 core (node key, signatures) is merged now and reused by runners; F1/F2 wait until after band runners. See DESIGN §7.0a. The original band-move prototype stays in commit 32538d9. F1 remains parked on the federation/f1 branch.
Dialog, 16 Dec 2026:
- **Register as a mode of the same binary:** fine. Open at the time: how peers of peers work, whether every server would depend on one registry, and how each server keeps its own peer list. Answered in §Topology.
- **Admission:** approval plus the covenant plus 90 days' probation; a vouch shortens it.
- **First scope: full cross-server spaces now**, not just the directory and guests. This overrides the researchers' phasing.
- **Cut-off and minors:** evidence stays on the host, marked "(server niet meer verbonden)", with 7 days' notice. The `beschermd` bit crosses servers and honouring it is a covenant duty.

## Topology (peers of peers)
- **The register is a notary, not a switchboard.** It signs "server X is admitted, valid 30 days". Traffic never goes through it.
- **Servers talk directly.**
  - Koperkapel (Utrecht) and the Zwolle school both carry an attestation from your register, so they talk to each other directly. Your server is not involved and sees nothing.
  - A server's "peer list" is mostly automatic: every server with a valid attestation from a register it trusts, minus its own blocks, plus servers it has allowed by hand. It is cached, so a week of register downtime breaks nothing (attestations last 30 days).
- **Trust is not transitive.** A server trusts registers, not its peers' peers. A scene can run its own register; a server trusts the registers in its settings (yours by default).
- **A cross-server space lives on one host,** the server where it was made, which holds the authoritative copy. Members on other servers read and post through their own server, which signs for them; the host applies its trust rules. No full replication, unlike Matrix. If the host disappears, the members' servers keep a read-only copy of what they saw.

- **Topology confirmed (dialog):** build it as described. Phase 0, register mode, direct peering and host-owned cross-server spaces, all behind *federation off* by default. Build contract: docs/federation/CONTRACT.md.
