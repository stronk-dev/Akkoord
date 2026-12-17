# Why the rules are what they are

Not legal advice. A summary of the findings behind the hard rules in
[AGENTS.md](../AGENTS.md).

## Lyrics vs chords (rules 1 and 2)

- Commonplace chord progressions are treated as unprotectable building blocks
  (2nd Cir., 2024, the *Structured Asset Sales v. Sheeran* line of cases).
  Melody and lyrics are the protected parts; titles are not.
  - https://law.justia.com/cases/federal/appellate-courts/ca2/23-905/23-905-2024-11-01.html
- Showing lyrics publicly requires licences: large chord sites license them
  from publishers, unlicensed lyric sites have received takedown notices, and
  in the Netherlands Buma/Stemra negotiates agreements with lyric sites.
  Licensed lyric APIs come with display obligations and paid tiers.
  - https://www.ultimate-guitar.com/article/blog/licensing
  - https://www.networkworld.com/article/682774/data-center-music-industry-seeks-a-refrain-from-unlicensed-lyrics-sites.html
  - https://www.emerce.nl/?p=331550
- **Conclusion:** chords, structure and voicings may be public; third-party
  lyrics stay private to the band; public views use an irreversible scat
  rendering made on the server.

## Song format (rule 3)

- The source of truth is plain chords-over-lyrics text with `[Section]`
  headers. ChordPro (sections via
  `{start_of_x}`/`{end_of_x}`, optional labels) is supported for import and
  export rather than as the stored format.
  - https://chordpro.org/beta/directives-env/
- ChordSheetJS parses both formats but is GPL-2.0; Akkoord has no npm
  dependencies and implements parsing itself.
