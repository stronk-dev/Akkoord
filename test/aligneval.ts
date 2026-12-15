// Placement accuracy of the importer on testdata/align (docs/ANCHORING.md §7).
// usage: node test/aligneval.ts [-v]   (prints chords on the right syllable per input style)
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STYLES, importAs, score } from '../web/src/song/aligneval.ts';

const dir = join(import.meta.dirname, '..', 'testdata', 'align');
const verbose = process.argv.includes('-v');
const files = readdirSync(dir).filter(f => f.endsWith('.txt')).sort();
const total: Record<string, [number, number]> = {};
console.log(['song'.padEnd(14), ...STYLES.map(s => s.padStart(9))].join(' '));
for (const f of files) {
  const truth = readFileSync(join(dir, f), 'utf8');
  const row = [f.replace('.txt', '').padEnd(14)];
  for (const s of STYLES) {
    let r;
    try { r = score(truth, importAs(truth, s)) } catch (e) { row.push('err'.padStart(9)); if (verbose) console.log(f, s, (e as Error).message); continue }
    const t = total[s] ??= [0, 0];
    t[0] += r.right; t[1] += r.chords;
    row.push(`${(100 * r.right / r.chords).toFixed(0)}%`.padStart(9));
    if (verbose) for (const w of r.wrong) console.log(`  ${f} ${s}: "${w.lyric.trim()}" want ${w.want} got ${w.got}`);
  }
  console.log(row.join(' '));
}
console.log(['all'.padEnd(14), ...STYLES.map(s => total[s] ? `${(100 * total[s][0] / total[s][1]).toFixed(1)}%`.padStart(9) : 'err'.padStart(9))].join(' '));
console.log(`chords: ${total.mono?.[1] ?? 0} per style, ${files.length} songs`);
