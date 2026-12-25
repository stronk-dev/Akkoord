# Contributing to Akkoord

Thanks for wanting to help. Akkoord is a small project with strong opinions about privacy, so please read this page and [AGENTS.md](AGENTS.md) first. AGENTS.md is the spec for humans and coding agents alike: its hard rules apply to every change.

Not a programmer? Bug reports and ideas are welcome as [issues](https://github.com/stronk-dev/Akkoord/issues/new/choose). Never paste real lyrics or band data into them: issues are public.

## Setup

You need Go (the version in [go.mod](go.mod)), Node 22.18 or newer (for the TypeScript tests; there are no npm dependencies) and, for the browser tests, a Chromium-based browser (Chromium, Chrome or Brave; set `CHROME=/path` if it isn't found).

```sh
git clone https://github.com/stronk-dev/Akkoord.git
cd Akkoord
make dev          # bundles web/src into web/dist, serves on 127.0.0.1:8080 with ./akkoord.db
```

On an empty database `make dev` creates the band "Testband" and prints its invite link; open it to join. Later runs print a sign-in link instead. `make demo` serves a throwaway server with a populated demo band. [DEVELOPING.md](DEVELOPING.md) has the code map, the rules every change keeps and how to run a single test; [SELFHOST.md](SELFHOST.md) explains the flags.

## Tests

| Command | When |
|---|---|
| `make test` | Always. Go tests plus the pure TypeScript modules on Node's built-in test runner. |
| `make e2e-changed` | While iterating: only the browser scripts that [test/e2e/map.txt](test/e2e/map.txt) picks for your diff against `master`. |
| `make e2e` | The integration owner verifies one full browser run on the combined candidate before merge. Record the commit and any scoped repairs. |
| `make verify-remote REMOTE=my-ssh-alias` | Run TypeScript, Go vet, Go tests and the complete browser suite in one temporary job. |
| `make e2e-remote REMOTE=my-ssh-alias` | Run the same browser suite on a [disposable Linux runner](test/e2e/README.md#disposable-remote-run) from a clean commit. |
| `make e2e-clean` | Kills browsers and servers left behind by an interrupted run. |

[test/e2e/README.md](test/e2e/README.md) explains the runner (lanes, ports, logs). To run next to another run on the same machine, give it its own ports: `PORT=20000 CDP_PORT=11000 make e2e`. If you add a source file, add a line for it to `map.txt` (a Go test checks the map).

Music logic (voicings, fingering, embellishments, parsing, transposing, scat) is pinned by golden files under `testdata/`. Refactor it only with those tests green; regenerate goldens (`UPDATE=1 make test-web`) only for an intended change, and say so in the PR.

If you change `web/src`, run `make web` and commit `web/dist` (a Go test fails when the bundle is stale).

`make screenshots` regenerates the README images in `docs/img/` from a demo band. Use [`make screenshots-remote REMOTE=my-runner`](test/e2e/README.md#the-readme-gallery) to run the browser off your machine. Refresh and review the images explicitly after visual changes.

## Conventions

These come from [AGENTS.md](AGENTS.md); read it for the full list.

- **Lyrics are never public.** Song text stays inside the band. Anything shown without signing in gets the server-side *scat* rendering only, and scat must be irreversible. A change that could leak lyrics is the worst bug this project can have.
- **No external services at runtime**, beyond the exceptions listed in AGENTS.md rule 5. No analytics, no CDNs, and no update checks beyond the optional version check (off by default).
- **Every save is a revision.** Never overwrite on a stale base.
- **Share codes** (`ak2-`, `ak2z-`, `AK1:`) stay importable forever.
- **Test songs must be original or public domain.** Never commit copyrighted lyrics, not even a line, not even in a test or a comment. For real band files use `make corpus DIR=…`, which prints structure only.
- **Language: Dutch UI, English code.** Everything the user sees is Dutch. Code, comments, commit messages, docs and issues are English. Bands are Dutch musicians; please match the existing tone of the app's text (short, plain, *je*-form).
- **No frameworks, no npm dependencies.** TypeScript without a framework, bundled by esbuild through Go. Go uses the standard library plus SQLite; a new dependency needs a very good reason.
- **Small PRs, one thing each**, ideally one step of a workflow in [the map](docs/UX.md#the-bands-way-of-working--19-december-2026). Read [docs/DESIGN.md](docs/DESIGN.md) before changing anything structural.
- Mutating API calls need the `X-Akkoord: 1` header (the CSRF guard).
- Keep public documentation, code comments, test names and commit messages focused on product decisions, user journeys, architecture and contracts. Use fictional names for examples and fixtures. Keep chat quotations, real member names, profanity, production details, deployment hostnames, research, finances and strategy out of public files and commit history. Keep project context in private notes.
- Never commit hostnames, secrets or databases. Local deploy settings go in the gitignored `deploy/deploy.env`.

## Public-domain dedication and sign-off

Akkoord is released under the [Unlicense](UNLICENSE): it is in the public domain. That only stays true if every contribution is too. Code under someone's copyright, even with a permissive licence, would turn the project into a mix that nobody can simply call public domain.

This is the approach [SQLite](https://www.sqlite.org/copyright.html) takes: the best-known public-domain project only accepts code from people who have dedicated it to the public domain. Akkoord does the same, in a lighter form. In your first pull request, include this statement (the PR template has a checkbox for it):

> I dedicate any and all copyright interest in this software to the public domain. I make this dedication for the benefit of the public at large and to the detriment of my heirs and successors. I intend this dedication to be an overt act of relinquishment in perpetuity of all present and future rights to this software under copyright law.

The wording is the Unlicense's own, in the first person. Where a jurisdiction doesn't allow giving up copyright, the Unlicense's permissive fallback applies to your contribution as it does to the rest of the code.

Also sign off every commit with `git commit -s`. It adds a line like

```
Signed-off-by: Your Name <you@example.com>
```

By signing off you certify the [Developer Certificate of Origin](https://developercertificate.org): you wrote the change, or otherwise have the right to submit it, under the project's terms. A sign-off ties each commit to a person who made that promise, which a checkbox alone doesn't.

Check before you contribute: **some employers own what you write**, even in your free time, and some forbid public-domain contributions. If you aren't sure you may dedicate your work, ask first.

## AI-assisted contributions

Much of Akkoord is written with an AI coding assistant, so assisted contributions are welcome. The same bar applies as for any other code:

- **You are the author.** You have read every line, can explain it, and answer review questions yourself.
- **You ran the tests**: `make test`, and the browser tests (`make e2e-changed` while working, a full `make e2e` before the PR).
- **Say which tools you used** in the PR template ("Tools used"). It helps the review; it is not held against you.
- **No generated lyrics in test data.** A model can reproduce copyrighted song text from memory without telling you. Test songs must be written by you, or be verifiably public domain (and say which).
- **No generated bulk.** Don't send large changes nobody asked for, or rewrites of working code for style. One roadmap item per PR.
- **Keep the hard rules.** A model may "helpfully" add a CDN, an analytics snippet, a dependency or a client-side lyrics filter. Those are rejected.
- Credit people only in commit trailers. Do not add tool names as co-authors or append generated-by or “Generated with” messages. Disclose the tools you used in the pull request. The dedication and sign-off must come from you, a person.

## Pull requests

1. Fork, branch from `master`, keep the change to one thing.
2. Run the tests above.
3. Open the PR with the template filled in, including the dedication and the tools used.
4. Expect review on privacy first: what does a signed-out visitor, a member of another band, or a former member see after this change?

Security problems go through [private reporting](SECURITY.md), not a PR or an issue.

Everyone taking part follows the [code of conduct](.github/CODE_OF_CONDUCT.md).

## Preparing a release with a second maintainer

The hosted test job checks vet and unit tests at the exact event commit. Review the dedication and every contributor sign-off in the PR before merging. Never send an unreviewed PR to a private runner. A maintainer records browser evidence for the integrated version, including changes since the tested commit.

1. Fetch master and tags. Start a clean review branch at origin/master. Check the admin note under `## Onuitgebracht` in [internal/version/adminnotes.md](internal/version/adminnotes.md): a Dutch `nl:` line in plain words for a non-developer operator, `markers: action` when the admin must do something and `markers: security` for a security fix ([SELFHOST.md](SELFHOST.md#admin-notes)). Run `make release-prepare`. It tests, checks the README gallery and stages the UTC calendar version and notes for review. Review the staged files, commit with `git commit -s` and open the PR. If master moves, reconcile and review again.
2. After independent review and merge, check out the exact merged master with its history. Confirm the green hosted check for that commit and review any difference from the browser evidence. Run `make release-reviewed REVIEWED_SHA=<full-commit-id>`. It checks origin/master, the signed-off changelog and admin note change, an empty unreleased section, local tests and existing tags. The operation only creates a local annotated tag.
3. The designated publisher pushes only the printed tag ref, without force. A competing push for that name cannot overwrite the winner. Retry the same reviewed command to confirm the published target. A conflicting target requires review. Never move a published tag. `make release` remains the local single-maintainer workflow.

### Repository settings for maintainers

Require review and the hosted test on master. Require an independent maintainer for deployment, workflow and release changes. Restrict creation of version tags to publishers and prohibit tag updates and deletions. The operator configures these protections separately. A commit ID or a sign-off trailer alone cannot prove independent approval. Publishers need no access to the application host.

### Local release proof

Use a clean checkout of the reviewed annotated tag on a build host with Go, Node and tar. The draft must be a new directory outside the checkout. Supply a reviewed JSON file with integer schemaBefore, schemaAfter and minimumUpdater, an images object with full and slim OCI index digests (sha256 followed by a colon and 64 hex digits), and a models array of SHA-256 hex digests for separately verified weights. Review any change to that list and its processing cost before approving the manifest.

    make release-package DRAFT="$dir" TAG="$tag" REVIEWED_SHA="$sha" COMPATIBILITY="$json"
    make release-verify DRAFT="$dir" TAG="$tag" REVIEWED_SHA="$sha" MANIFEST_SHA256="$approved"

Build once per Linux architecture (amd64 and arm64). Each package contains the app, both service templates and the role guide. Processing and storage use the same executable in machine mode. Keep the two packages, the developer section for this tag, the reviewed Dutch news feed, SHA256SUMS and manifest.json together. Check the printed manifest digest through the independent review channel against the build provenance, image digests, dependency lock, schema and worker protocols. Verify a downloaded copy against that approved digest. A digest supplied only by the download site gives no independent assurance.

These commands have no publishing credentials. The local alias plan models an operator holding the publication lock after verifying the complete immutable release. It accepts a newer published calendar tag and refuses drafts, branch builds, late versions and retries. The existing registry workflow is separate. This rehearsal does not enable automated publication or installation.
