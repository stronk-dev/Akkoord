// A chord chart from the catalogue (Chordonomicon, ChoCo) placed into a
// song as a suggestion. A chart has chords per part (<verse_1>) but no word
// positions or timing, so placement is a proposal the member previews and
// then fixes in the editor. Pure logic: no DOM, no requests.
import { parseChord, isChordLine } from './chord.ts';
import { headerName, headerLine, isHeaderLine, metaEnd, parseSong } from './parse.ts';
import { layoutPair } from './anchor.ts';
import { applySource } from './slots.ts';
import type { Progression } from './discovery.ts';

export interface Part { kind: string; n: number; chords: string[] }

/** Dutch names for the catalogue's part kinds, as new section headers. */
export const PART_NAME: Record<string, string> = {
  intro: 'Intro', verse: 'Couplet', chorus: 'Refrein', bridge: 'Brug', outro: 'Outro',
  solo: 'Solo', instrumental: 'Instrumentaal', interlude: 'Tussenspel', schema: 'Schema',
};
export const partLabel = (p: Part) => PART_NAME[p.kind] + (p.n > 0 && p.kind !== 'schema' ? ' ' + p.n : '');

/** The chart's parts; a chart without part tags is one "Schema" part. */
export function chartParts(p: Progression): Part[] {
  const ok = (p.parts || []).filter(x => PART_NAME[x.kind] && x.chords?.length);
  return ok.length ? ok : [{ kind: 'schema', n: 1, chords: p.chords }];
}

/** The part kind a song section name stands for, or '' (pre-chorus, own names). */
export function sectionKind(name: string): string {
  const n = name.trim().toLowerCase();
  if (/^pre[- ]?(chorus|refrein)/.test(n)) return '';
  if (/^(verse|couplet|vers|strofe)\b/.test(n)) return 'verse';
  if (/^(chorus|refrein|hook)\b/.test(n)) return 'chorus';
  if (/^(bridge|brug|middle ?8)\b/.test(n)) return 'bridge';
  if (/^intro\b/.test(n)) return 'intro';
  if (/^(outro|coda|end|ending|slot)\b/.test(n)) return 'outro';
  if (/^solo\b/.test(n)) return 'solo';
  if (/^(instrumental|instrumentaal)\b/.test(n)) return 'instrumental';
  if (/^(interlude|tussenspel|break)\b/.test(n)) return 'interlude';
  return '';
}

const HEADER = { test: isHeaderLine, exec: (l: string) => { const h = headerLine(l); return h ? [l, h.raw] as const : null } };
const SKIP = /^\s*(?:>|\{|[a-gA-G][#b]?\s*\|)/;

interface SectionAt { name: string; head: number; end: number; kind: string; n: number }
function sections(lines: string[]): SectionAt[] {
  const out: SectionAt[] = [], seen: Record<string, number> = {};
  for (let i = metaEnd(lines); i < lines.length; i++) {
    const h = HEADER.exec(lines[i]);
    if (!h) continue;
    if (out.length) out[out.length - 1].end = i;
    const name = headerName(h[1]).name, kind = sectionKind(name);
    const num = /(\d+)\s*$/.exec(name);
    seen[kind] = (seen[kind] || 0) + 1;
    out.push({ name, head: i, end: lines.length, kind, n: num ? +num[1] : seen[kind] });
  }
  return out;
}
const lyricLine = (l: string) => !!l.trim() && !HEADER.test(l) && !isChordLine(l) && !SKIP.test(l);

/** One row of the preview: a song section and the chart part it gets. */
export interface PlanRow {
  section: string; part?: Part;
  action: 'over' | 'kept' | 'inserted' | 'none';
  lines: number;
}
export interface Placement { body: string; plan: PlanRow[]; unused: Part[] }

/** Which part fits a song section: same kind and number, else that kind's nearest lower number, else its first. */
function pick(parts: Part[], kind: string, n: number): Part | undefined {
  const same = parts.filter(p => p.kind === kind);
  return same.find(p => p.n === n) ?? same.filter(p => p.n <= n).at(-1) ?? same[0];
}

/** Chords for a line: spread over the line's word starts, never past its end. */
function overLyric(lyric: string, chords: string[]) {
  const starts: number[] = [];
  for (let i = 0; i < lyric.length; i++) if (lyric[i] !== ' ' && (i === 0 || lyric[i - 1] === ' ')) starts.push(i);
  if (!starts.length) starts.push(0);
  const marks = chords.map((text, j) => ({ text, at: starts[Math.floor(j * starts.length / chords.length)] }));
  const pair = layoutPair(lyric, marks);
  return [pair.chords, pair.lyric];
}

/** A section's chords over its lyric lines: evenly in order; a short loop repeats per line. */
export function spread(chords: string[], lines: number): string[][] {
  if (!lines) return [];
  if (chords.length >= lines) return Array.from({ length: lines }, (_, i) => chords.slice(Math.floor(i * chords.length / lines), Math.floor((i + 1) * chords.length / lines)));
  return Array.from({ length: lines }, (_, i) => [chords[i % chords.length]]);
}
const chordRows = (chords: string[]) => {
  const out: string[] = [];
  for (let i = 0; i < chords.length; i += 4) out.push(chords.slice(i, i + 4).join('   '));
  return out;
};

/** The credit line the song keeps: source, chart id and licence. */
export const creditOf = (p: Progression) => [p.source, p.id, p.license, p.shift ? 'omgezet ' + (p.shift > 0 ? '+' : '−') + Math.abs(p.shift) : ''].filter(Boolean).join(' · ').replace(/\s+/g, ' ');

/**
 * Place a chart into a song (the rule shown in the preview):
 * - A song section gets the chart part of the same kind and number
 *   (Couplet 2 ← verse_2; else the nearest lower verse; else verse_1).
 * - Its chords go over the section's lyric lines in order, spread evenly
 *   over each line's word starts; a short loop repeats per line.
 * - A section that already has chords is left alone.
 * - A matched section without lyrics gets chord-only lines.
 * - Without any matching names, sections take the parts in order.
 * - A song without sections or lyrics gets the chart's parts as new sections.
 * Never a block at the end of a song with lyrics. Adds "Chord source:".
 */
export function placeProgression(body: string, chart: Progression): Placement {
  const parts = chartParts(chart);
  return place(applySource(body, { slot: 'chords', source: creditOf(chart) }), parts, secs => {
    const named = secs.some(s => s.kind && pick(parts, s.kind, s.n));
    const ordered = parts.filter(p => p.kind !== 'intro');
    return (s, i) => named ? (s.kind ? pick(parts, s.kind, s.n) : undefined) : ordered[i] ?? parts[i];
  });
}

/**
 * Place the band's own chord loop: every refrein gets the chorus loop (the
 * verse loop when there is none), every other section the verse loop, by
 * the same rule as a chart. No "Chord source:" line: the chords are the band's.
 */
export function placeLoop(body: string, verse: string[], chorus: string[] = []): Placement {
  const main: Part = { kind: 'verse', n: 1, chords: verse }, hook: Part = { kind: 'chorus', n: 1, chords: chorus.length ? chorus : verse };
  const parts = chorus.length ? [main, hook] : [main];
  return place(body, parts, () => s => s.kind === 'chorus' ? hook : main);
}

function place(text: string, parts: Part[], chooser: (secs: SectionAt[]) => (s: SectionAt, i: number) => Part | undefined): Placement {
  const ok = parts.every(p => p.chords.length && p.chords.length <= 1024 && p.chords.every(c => parseChord(c)));
  if (!ok || !parts.length) throw new Error('Dit schema heeft geen bruikbare akkoorden.');
  const lines = text.split('\n');
  const secs = sections(lines);
  const plan: PlanRow[] = [], used = new Set<Part>();
  if (!secs.length) {
    const start = metaEnd(lines), lyric = lines.slice(start).filter(lyricLine);
    if (lyric.length) {
      const all = parts.flatMap(p => p.chords), part: Part = { kind: 'schema', n: 1, chords: all };
      if (lines.slice(start).some(l => l.trim() && isChordLine(l))) {
        plan.push({ section: 'Tekst', part, action: 'kept', lines: lyric.length });
        return { body: text, plan, unused: parts };
      }
      // Lyrics without headers: the chart's chords in order over all lines.
      const per = spread(all, lyric.length);
      let k = 0;
      const out = lines.slice(0, start);
      for (const l of lines.slice(start)) out.push(...(lyricLine(l) ? overLyric(l, per[k++]) : [l]));
      plan.push({ section: 'Tekst', part, action: 'over', lines: lyric.length });
      return { body: out.join('\n'), plan, unused: [] };
    }
    while (lines.length && !lines.at(-1)!.trim()) lines.pop();
    for (const p of parts) {
      lines.push('', '[' + partLabel(p) + ']', ...chordRows(p.chords));
      plan.push({ section: partLabel(p), part: p, action: 'inserted', lines: 0 });
    }
    return { body: lines.join('\n') + '\n', plan, unused: [] };
  }
  const choose = chooser(secs);
  const out: string[] = lines.slice(0, secs[0].head);
  secs.forEach((s, i) => {
    const part = choose(s, i);
    const own = lines.slice(s.head, s.end);
    const lyric = own.filter(lyricLine).length;
    if (!part) { out.push(...own); plan.push({ section: s.name, action: 'none', lines: lyric }); return }
    if (own.slice(1).some(l => l.trim() && isChordLine(l))) { out.push(...own); plan.push({ section: s.name, part, action: 'kept', lines: lyric }); return }
    used.add(part);
    out.push(own[0]);
    if (!lyric) {
      const rest = own.slice(1);
      while (rest.length && !rest[0].trim()) rest.shift();
      out.push(...chordRows(part.chords), ...(rest.length ? rest : own.length > 1 ? [''] : []));
      plan.push({ section: s.name, part, action: 'inserted', lines: 0 });
      return;
    }
    const per = spread(part.chords, lyric);
    let k = 0;
    for (const l of own.slice(1)) out.push(...(lyricLine(l) ? overLyric(l, per[k++]) : [l]));
    plan.push({ section: s.name, part, action: 'over', lines: lyric });
  });
  out.push(...lines.slice(secs.at(-1)!.end));
  return { body: out.join('\n'), plan, unused: parts.filter(p => !used.has(p)) };
}

// ---------- a key check, so a guess never looks certain ----------
const MAJOR = [0, 2, 4, 5, 7, 9, 11];
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
/** The most likely key of a chord list ("Bm", "G"), or '' when unclear. */
export function estimateKey(chords: string[]): string {
  const cs = chords.map(c => parseChord(c)).filter(c => !!c);
  if (cs.length < 3) return '';
  const minor = (q: string) => /^m(?!aj)/.test(q) || /^min/.test(q);
  let best = '', score = -1;
  for (let t = 0; t < 12; t++) {
    for (const mode of ['', 'm']) {
      const tonic = mode ? (t + 3) % 12 : t; // the relative major's scale
      const scale = MAJOR.map(x => (x + tonic) % 12);
      let s = 0;
      for (const c of cs) {
        const deg = scale.indexOf(c.root);
        if (deg < 0) continue;
        const wantMinor = [1, 2, 5].includes(deg);
        if (deg === 6 ? /dim|m7b5/.test(c.quality) : minor(c.quality) === wantMinor || /^7$|^sus|^5$|^add|^6$|^9$/.test(c.quality)) s += 2;
        else s += 1;
        if (c.root === t && minor(c.quality) === (mode === 'm')) s += 1.5;
      }
      if (cs[0].root === t && minor(cs[0].quality) === (mode === 'm')) s += 2;
      if (cs.at(-1)!.root === t && minor(cs.at(-1)!.quality) === (mode === 'm')) s += 1;
      if (s > score) { score = s; best = NAMES[t] + mode }
    }
  }
  return best;
}
const pcOf = (key: string) => { const c = parseChord(key); return c ? { root: c.root, minor: /^m/.test(c.quality) } : null };
/** Same key, allowing enharmonic spelling. */
export function sameKey(a: string, b: string) {
  const x = pcOf(a), y = pcOf(b);
  return !!x && !!y && x.root === y.root && x.minor === y.minor;
}

/** How the chart fits the song: its key, the song's key and a plain warning when they differ. */
export function keyCheck(chart: Progression, body: string, others: Progression[] = []) {
  const key = estimateKey(chart.chords);
  const song = parseSong(body);
  const own = (song.meta.key || '').trim() || (song.chords.length >= 3 ? estimateKey(song.chords) : '');
  const ownFrom = song.meta.key ? 'je toonsoort' : 'de akkoorden in je tekst';
  let warn = '';
  if (key && own && !sameKey(key, own)) warn = `Dit schema staat in ${key}, ${ownFrom} in ${own}: mogelijk een capo, een andere versie of een fout schema.`;
  else if (key && !own) {
    const differ = [...new Set(others.filter(o => o !== chart).map(o => estimateKey(o.chords)).filter(k => k && !sameKey(k, key)))];
    if (differ.length) warn = `Andere schema's voor dit nummer staan in ${differ.join(', ')}: mogelijk een capo of live-versie. Luister het na.`;
  }
  return { key, own, warn };
}

/** Why the chart belongs to this song, in words, and how sure that is. */
export function matchText(p: Progression): { label: string; how: string } {
  const how = p.via === 'spotify' ? 'via de Spotify-link van dit liedje (dezelfde opname)' :
    p.via === 'musicbrainz' ? 'via MusicBrainz: een opname met dezelfde titel en artiest' :
    p.via === 'spotify-search' ? 'via Spotify: een uitgave met dezelfde titel en artiest' :
    p.via === 'title' ? (p.match === 'twijfel' ? 'alleen dezelfde titel, artiest onbekend' : 'dezelfde titel en artiest') : '';
  const label = p.match === 'zeker' ? 'Zeker' : p.match === 'twijfel' ? 'Twijfel' : 'Waarschijnlijk';
  return { label, how };
}

/** The chord source a song names ("Chordonomicon · 232052 · CC BY-NC 4.0") as source and chart id. */
export function creditParts(credit: string): { source: string; id: string } {
  const [source = '', id = ''] = credit.split(' · ').map(s => s.trim());
  return { source, id };
}
