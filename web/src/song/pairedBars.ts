// A chord above a word has a fixed column. Use only the space between
// anchors. Reflowing this row as a free-standing grid would move the chords.
import { tokenize } from './chord.ts';
import { gridLine } from './gridline.ts';
import { rowOf, type Song } from './parse.ts';
import type { Change, Scope } from './proposal.ts';

function markRow(line: string): string | null {
  if (line.includes('|') || line.includes('\t')) return null;
  const tokens = tokenize(line);
  if (!tokens.length || tokens.some(t => !t.chord)) return null;
  const chars = line.split('');
  const opens = tokens[0].col >= 2;
  for (const [i, t] of tokens.entries()) {
    if (!i && !opens) continue;
    const prev = tokens[i - 1];
    const end = prev ? prev.col + prev.text.length : 0;
    // Keep at least one space between tokens. A trailing | can touch
    // the previous chord when there are only two spaces.
    if (t.col - end < 2) return null;
    chars[t.col - 2] = '|';
  }
  // With no opening mark, a closing mark would turn the first chord
  // into a pickup. Use internal dividers only, except for a lone chord.
  const marked = chars.join('') + (opens || tokens.length === 1 ? ' |' : '');
  const grid = gridLine(marked);
  return grid && !grid.pickup && grid.measures.length === tokens.length ? marked : null;
}

export function pairedBars(song: Song, src: string, scope: Scope) {
  const rows = src.split('\n'), changes: Change[] = [];
  let skipped = 0;
  song.sections.forEach((s, section) => {
    if (scope.sections && !scope.sections.includes(section)) return;
    for (const l of s.lines) {
      if (l.kind !== 'pair') continue;
      const from = rowOf.get(l)!;
      if (scope.rows && (from < scope.rows[0] || from >= scope.rows[1])) continue;
      const before = rows[from];
      if (before.includes('|')) continue;
      const after = markRow(before.replace(/\r$/, ''));
      if (!after) { skipped++; continue }
      const why = 'Eén maat per akkoord geschat';
      changes.push({
        id: `bars:${from}`, kind: 'bars', paired: true, section, where: s.name,
        from, to: from + 1, before: [before], after: [after + (before.endsWith('\r') ? '\r' : '')],
        level: 'Nakijken', take: false, why,
        bars: Array.from(after.matchAll(/\|/g), m => ({ line: 0, col: m.index!, conf: 0, level: 'Nakijken', why })),
      });
    }
  });
  return { changes, skipped };
}

// A written one-chord-per-bar grid is useful evidence for a repeated
// sequence. Match whole rows within a section, never the tail of a phrase.
// Only offer a group when the reference is unambiguous. Timing remains a
// guess, so the group starts unchecked just like the individual rows.
export function repeatedGrid(song: Song, changes: readonly Change[]) {
  let pattern: string[] | undefined;
  for (const section of song.sections) for (const l of section.lines) {
    if (l.kind !== 'chords') continue;
    const g = gridLine(l.chords);
    if (!g) continue;
    if (g.pickup || g.measures.length < 2 || g.measures.length > 16 ||
        g.measures.some(m => m.tokens.length !== 1 || !tokenize(m.tokens[0])[0]?.chord)) return;
    const names = g.measures.map(m => m.tokens[0]);
    if (pattern && names.join(' ') !== pattern.join(' ')) return;
    pattern = names;
  }
  if (!pattern) return;
  let repeats = 0;
  const ids: string[] = [];
  const pairs = changes.filter(c => c.paired && !c.tool).map(c => ({ c, names: tokenize(c.before[0]).map(t => t.text) }));
  for (let i = 0; i < pairs.length; i++) {
    let n = 0;
    for (let j = i; j < pairs.length; j++) {
      const { c, names } = pairs[j];
      if (c.section !== pairs[i].c.section || c.from !== pairs[i].c.from + 2 * (j-i) ||
          !names.every((name, k) => name === pattern![n+k])) break;
      n += names.length;
      if (n === pattern.length) {
        repeats++;
        for (let k = i; k <= j; k++) ids.push(pairs[k].c.id);
        i = j;
        break;
      }
    }
  }
  if (repeats >= 2) return { grid: '| ' + pattern.join(' | ') + ' |', repeats, ids };
}
