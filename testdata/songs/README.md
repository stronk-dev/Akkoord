Test songs. **Only original or public-domain lyrics** (AGENTS.md hard rule).

- `zomerregen.txt` — written for this repo (original, Unlicense), exercises the
  metadata block, grip table, bar marks, labels, lyric-only lines and `Order:`.
- `amazing-grace.txt` — John Newton (1779), public domain.

The tour's examples (`web/src/app/tourmocksongs.ts`) use `zomerregen.txt`,
`../scat/nachtbus.txt` and `../align/{fietsen,lantaarn}.txt` (all written for this repo,
original) and two public-domain samples from `internal/samples/songs`;
`../tour/voorbeeld.golden.json` pins how they parse.

`*.golden.json` are parser snapshots; regenerate with `UPDATE=1 make test-web`.
- `samenzang.txt` — written for this repo (original, Unlicense), exercises part
  cues: who sings which line (`> Zang: …`) and the keys sound per section
  (`> Toetsen: …`), next to a plain pencil note (W79, W80).
