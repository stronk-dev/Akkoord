// Parse a folder of real-world song files and report structure only (never
// lyrics), to find parser gaps without committing copyrighted text.
//   node test/corpus.ts ~/path/to/songs
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSong } from '../web/src/song/parse.ts';
import { tokenize } from '../web/src/song/chord.ts';
import { fit, a4, headRows } from '../web/src/song/layout.ts';
import { arranged } from '../web/src/song/parse.ts';

const root = process.argv[2];
if (!root) { console.error('usage: node test/corpus.ts DIR'); process.exit(2) }
const files: string[] = [];
(function walk(d: string) {
  for (const f of readdirSync(d)) {
    const p = join(d, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.txt')) files.push(p);
  }
})(root);

for (const f of files.sort()) {
  const s = parseSong(readFileSync(f, 'utf8'));
  const k: Record<string, number> = {};
  // "near misses": lyric lines where most tokens are chords (likely a chord line with junk)
  let near = 0;
  for (const sec of s.sections) for (const l of sec.lines) {
    k[l.kind] = (k[l.kind] ?? 0) + 1;
    if (l.kind === 'lyric') {
      const t = tokenize(l.lyric);
      if (t.length >= 2 && t.filter(x => x.chord).length / t.length >= 0.5) near++;
    }
  }
  const L = fit(arranged(s), a4(headRows(s)));
  const layout = `A4: ${L.pages}p ${L.columns}col ${L.font}pt${L.split ? ' SPLIT' : ''}`;
  console.log(`${relative(root, f)}  ${layout}
  title=${JSON.stringify(s.title.slice(0, 40))} meta=[${Object.keys(s.meta).join(',')}] grips=${s.grips.length} chords=${s.chords.length}
  sections=${s.sections.length} [${s.sections.map(x => x.name).join(' | ').slice(0, 120)}]
  lines ${Object.entries(k).map(([a, b]) => a + '=' + b).join(' ')}${near ? `  NEAR-MISS lyric lines=${near}` : ''}${s.warnings.length ? '  WARN ' + s.warnings.join('; ') : ''}`);
}
