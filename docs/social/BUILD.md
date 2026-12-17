# Social layer: parallel build contract (16 Dec 2026)

Four agents build in parallel from master. Read docs/SOCIAL.md (§6 decisions). This file fixes the shared pieces so the branches merge cleanly.

## Migrations
Each agent uses its own number; the merger renumbers if needed, and nobody adds placeholders:
- **T (trust):** 0032
- **P (public profile + Muzikantkaart):** 0033
- **E (social events + open jams):** 0034
- **C (pleinen):** 0035

Placeholders break the contiguity check, so test your branch with a *local, uncommitted* copy of the lower numbers if you need them. The simplest way is to write each migration so it does not depend on the others.

## The shared trust hook (owned by T)
`internal/server/trust.go`, implemented by T:

```go
// mayReach: may account `from` do `action` toward account `to` (0 = no specific target)?
// Actions: "contact", "post", "jam-signup", "rsvp", "channel-create", "link".
// nil = allowed; errBlocked / errProbation / errMinor otherwise (each maps to a Dutch message).
func (s *server) mayReach(ctx context.Context, from, to int64, action string) error
```

- **E and C:** call it at every social write, without implementing it. Put a permissive stub with that exact signature in `internal/server/trust_stub.go`, containing only `func (s *server) mayReach(...) error { return nil }` plus the three error vars. The merger deletes the stub when T lands.
- **T:** also exposes `reportButton(kind, id)` in `web/src/app/report.ts`, which returns the HTML for a *Melden* menu item. **E/C/P:** add a call to it in your own menus, guarded with `typeof reportButton === 'function'`, or leave a `// TODO(report)` marker; the merger wires it.

## Speaking identity (everyone)
A post or signup is made as a **band member profile** (`members.id`). Show it as "Naam · Band", or as the band itself when the poster chooses *als band* (lid only).
- Never show the account picture in social places: use the member's band-profile picture, or initials. Pleinen show it (16 Dec: initials only was too strict), served per message (`GET /api/pleinen/{id}/messages/{msg}/avatar`, plein audience, not for a blocked author); a post *als band* shows the band logo. The Muzikantkaart shows it only with *Foto tonen* (`GET /api/muzikanten/{id}/photo`).
- Never reveal which other bands an account is in, unless the person ticked it on their Muzikantkaart (P).

## Tiers (everyone)
- **lid / invaller:** musicians. They post everywhere they are allowed.
- **aanhang:** a core group.
  - They write in channels marked open to aanhang, and read the agenda.
  - They sign up for events in their own category: **publiek** (audience), shown as aanhang. Playing at a jam needs lid/invaller somewhere.
- **wacht:** nothing.
- Add every new route to the allow-lists in `internal/server/tiers.go`. The gate denies by default.

## Signed-in only, except P's public profile
Everything social requires sign-in. The one public surface is P's opt-in public band page. It never contains lyrics, chords text or private recordings: only takes a lid explicitly marks *Openbaar*, with a warning that sung words are audible.

## Tests
- Use `make e2e-changed` while iterating, and do one full `make e2e` before reporting.
- New e2e scripts go into the `JOBS` table in `test/e2e/runner.mjs` and into `test/e2e/map.txt`.
- Ports: T 20800/11800, P 21000/12000, E 21200/12200, C 21400/12400.
- Never use port 9333, and never kill processes you didn't start.

## Commits
- Don't push, and don't touch master.
- Update DESIGN, UX and BANDS where relevant, with test names.
