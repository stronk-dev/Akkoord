// Named staves and note grids stay in the shared song source. Row ranges
// include the label and exclude the trailing blank and next section.
import { familyOf, known, meets, normWord, partWord } from '../music/instruments.ts';
import { isChordLine } from './chord.ts';
import { sameHead, type Line, type Section } from './parse.ts';

export interface LaneRange { row: number; end: number; part: string; remark: string }
export interface Lane extends LaneRange { lines: Line[] }
export const drumRow = /^\s*(HHf?|SD|BD|T1|T2|FT|CR|RD|CB)\s*\|[-xXoO.*+| \d]+(?:\s+x\d+)?\s*$/;
export const capital = (word: string) => word.slice(0,1).toUpperCase()+word.slice(1);

/** Match complete names only. A musician named Bas can still sing a line. */
export function lanePart(raw: string, parts: readonly string[] = []): string {
  const name = raw.trim().replace(/^bass? riff$/i, 'Bas').replace(/^horns$/i,'Blazers');
  const custom = parts.find(p => normWord(p) === normWord(name));
  if (custom) return custom;
  if (/^zang \d+$/i.test(name)) return capital(name.toLowerCase());
  return known(name) ? capital(partWord(name)) : '';
}
export function laneRanges(lines: string[], tabs: number[], header: (line:string)=>boolean, parts: readonly string[]=[]): LaneRange[] {
  const out: LaneRange[] = [];
  for (let row = 0; row < lines.length; row++) {
    const m = /^\s*([^:]{1,60}?)\s*:\s*(.*)$/.exec(lines[row]);
    if (!m || header(lines[row])) continue;
    const part = lanePart(m[1],parts);
    if (!part) continue;
    let i = row+1;
    while (i < lines.length && !lines[i].trim()) i++;
    if (i === lines.length || header(lines[i])) continue;
    if (!tabs[i] && !(isChordLine(lines[i]) && (lines[i].includes('|') || tabs[i+1]))) continue;
    let end = i+1;
    while (end < lines.length && lines[end].trim() && !header(lines[end]) &&
      !/^\s*[^:|]{1,60}:/.test(lines[end])) end++;
    out.push({row, end, part, remark:m[2]});
    row = end-1;
  }
  return out;
}

export function visibleParts(s: Section, mine: readonly string[], reveal = false): Section {
  if (!s.lanes?.length || !mine.length || reveal) return s;
  const drop = new Set<Line>(), hidden = new Set<string>();
  for (const l of s.lanes) {
    if (mine.some(p => meets(l.part, p))) continue;
    hidden.add(l.part);
    l.lines.forEach(line => drop.add(line));
  }
  if (!drop.size) return s;
  const lines = s.lines.filter(l => !drop.has(l)).filter((l,i,a) => l.kind!=='blank'||i>0&&i<a.length-1&&a[i-1].kind!=='blank');
  return sameHead(s, {...s, lines, hiddenParts: [...hidden]});
}

export function namesForPart(part: string, fallback: string[]): string[] {
  if (familyOf(part)==='drums') return ['HH','SD','BD'];
  if (meets(part,'bas')) return ['G','D','A','E', ...(/5|vijf/i.test(part) ? ['B'] : [])];
  return fallback;
}
