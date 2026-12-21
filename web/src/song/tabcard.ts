// Placement and fret correction operate on the original plain text.
// Neither the sheet nor a folded textarea is a source of editable rows.
import { headRow, parseSong, rowOf } from './parse.ts';
import { instOf, familyOf } from '../music/instruments.ts';
import { namesFor } from './tabgrid.ts';

export interface TabTarget {
  after: number;
  section: string;
  label: string;
  lyric?: string;
  chord?: string;
  loose?: boolean;
}

export function tabTargets(source: string, row: number, labels: string[] = []) {
  const song = parseSong(source, labels), lines = source.split('\n');
  const targets: TabTarget[] = [];
  let selected = 0;
  for (const [i, s] of song.sections.entries()) {
    const section = s.name || 'Liedje';
    const header = headRow.get(s) ?? -1;
    let last = (headRow.get(song.sections[i+1]) ?? lines.length) - 1;
    while (last > header && !lines[last].trim()) last--;
    const inside = row >= header && row < (headRow.get(song.sections[i+1]) ?? lines.length);
    if (inside) selected = targets.length;
    const inPart = new Set(s.lanes?.flatMap(l => l.lines));
    const entries = s.lines.filter(l => !inPart.has(l) && ['pair','chords','lyric'].includes(l.kind));
    if (header >= 0 && !entries.length && header !== last) targets.push({after: header, section, label: 'Na de kop van ' + section});
    for (const line of entries) {
      const first = rowOf.get(line)!;
      let after = first + Number(line.kind === 'pair');
      const chord = 'chords' in line ? line.chords : undefined;
      // Stacked parts stay together and a margin note stays on its line.
      while (lines[after+1]?.trimStart().startsWith('>>')) after++;
      for (const lane of s.lanes ?? []) if (lane.anchor === first) after = lane.end - 1;
      if (inside && row >= first && row <= after) selected = targets.length;
      const lyric = lines[first + Number(line.kind === 'pair')].trim().slice(0,64);
      targets.push({after,section,lyric,label:'Onder “'+lyric+'”',chord});
    }
    if (inside && row >= last && (!entries.length || row > last)) selected = targets.length;
    targets.push({after:last, section, loose:true, label:'Los in ' + section});
  }
  if (!targets.length) targets.push({after: lines.length-1, section:'Liedje', label:'Los aan het einde', loose:true});
  return {targets, selected};
}

export function placeTab(source: string, target: TabTarget, rows: string[]): string {
  const lines = source.split('\n');
  const at = target.after + 1;
  const separator = target.loose && lines[target.after]?.trim() && !/^\s*\[/.test(lines[target.after]) ? [''] : [];
  lines.splice(at, 0, ...separator, ...rows);
  return lines.join('\n');
}

export const drumNames = ['HH','SD','BD'];
export const defaultNames = ['e','B','G','D','A','E'];
export function stringsFor(part: string, fallback: string[]) {
  if (familyOf(part) === 'drums') return [...drumNames];
  const inst = instOf(part);
  if (inst?.strings?.length) return namesFor(inst.strings);
  return fallback.length ? fallback : defaultNames;
}
export function usesNotes(part: string) {
  const family = familyOf(part);
  return !!part && !!family && family !== 'fretted' && family !== 'drums' && !instOf(part)?.strings?.length;
}

export function changeFret(line: string, column: number, fret: string): string {
  const old = /^\d{1,2}/.exec(line.slice(column))?.[0];
  if (!old || !/^(?:\d|1\d|2[0-4])?$/.test(fret)) return line;
  const before = line.slice(0, column), after = line.slice(column + old.length);
  const extra = fret.length - old.length;
  if (extra <= 0) return before + fret.padEnd(old.length, '-') + after;
  if (after.startsWith('-')) return before + fret + after.slice(1);
  if (before.endsWith('-')) return before.slice(0,-1) + fret + after;
  return line;
}
