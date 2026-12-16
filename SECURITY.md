# Security policy

Akkoord holds things bands don't want public: unreleased lyrics, rehearsal recordings, photos, who plays where and when. Please report problems privately so they can be fixed before anyone else finds them.

## How to report

Use GitHub's **private vulnerability reporting**: <https://github.com/stronk-dev/Akkoord/security/advisories/new>. Only the maintainers see the report. Please don't open a public issue, pull request or discussion for a security problem, and don't test against servers or bands that aren't yours.

Every Akkoord server also answers [`/.well-known/security.txt`](https://www.rfc-editor.org/rfc/rfc9116) with the same contact. There is no security email address.

A useful report says what an attacker can do, against which version or commit, and how to reproduce it (ideally on a local server: see [SELFHOST.md](SELFHOST.md)). Use made-up song text, never a band's real lyrics.

## What to expect

- An acknowledgement within a week (it's a small volunteer project).
- For a **critical** issue (below): a fix or a mitigation within days, then a public advisory crediting you, unless you prefer not to be named.
- For other issues: a fix in a normal release, with credit.

There is no bug bounty.

## Severity

**Critical**, always:

- **A lyrics leak.** Song text reaching anyone outside the band: an unauthenticated client, a public share or *scat* link (DESIGN §6), the calendar feed, a link preview, a band-to-band space, an error message or a cache. Lyrics hidden in the client with CSS or JavaScript count as leaked.
- **Reversible scat.** Recovering any part of the real lyrics (letters, words, initials) from scat output, beyond syllable counts and structure (AGENTS.md rule 2).
- **A breach of band isolation.** A member of one band reading or changing another band's songs, recordings, media, planner, conversations or members, or a former member keeping access after leaving.
- **Private recordings or media** reaching anyone but the uploader before they are shared (server-enforced, DESIGN §9), including through live events or file URLs.
- **Account takeover**: sign-in, passkeys, passwords, recovery phrases, device codes, pairing, invites, band reclaim, admin claim codes (DESIGN §6.1–6.4).

**High**: CSRF on a mutating route (they all need the `X-Akkoord: 1` header), stored XSS, getting admin rights, bypassing a band's read-only state, or deleting another member's work.

**In scope**: the code in this repository (the Go server, the embedded web app, the CLI) and the deploy scripts in `deploy/`.

**Out of scope**:

- A particular server's configuration (TLS, reverse proxy, firewall, backups). Report those to that server's admin.
- Denial of service by sheer volume, and rate limits that could be stricter, unless a small request causes outsized work.
- Missing hardening headers without a working attack.
- Optional third parties the band chose to use: YouTube and Spotify players, LRCLIB lookups (AGENTS.md rule 5), within what that rule allows.
- Social engineering of band members or the maintainer.

## Supported versions

Only the latest commit on `master` (there are no releases yet). Self-hosters should upgrade to it; see [SELFHOST.md](SELFHOST.md#upgrades).
