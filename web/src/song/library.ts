// Readable exports only. The vendor project databases have no documented
// interchange schema. Never execute expressions, import private preferences
// or infer links from a song's position in a database.
import { bracketedLine, readBulk, titleKey, type BulkSong } from './bulk.ts';
import { splitInline } from './chordpro.ts';
import { parseChord } from './chord.ts';

export interface Ref { title: string; artist?: string }
export interface List { name: string; items: Ref[] }
export interface Library { songs: BulkSong[]; lists: List[]; errors: string[] }

const key = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, '');
const oneLine = (s: string) => s.replace(/\s+/g,' ').trim();
const base = (name: string) => name.split('/').pop()!.replace(/\.[^.]+$/, '');
const setFile = (name: string) => /(?:^|\/)(?:sets?|set[ _-]?lists?|setlijsten|setlijst|song lists?)(?:\/|[ ._-])/i.test(name);
const allowed = (n: number) => { if (n > 1000) throw new Error('Meer dan 1000 regels. Splits de lijst eerst op.') };

/** Quoted fields can contain line breaks, delimiters and doubled quotes.
 *  Accept comma, semicolon (decimal-comma locales) and tabular text. */
export function table(raw: string): string[][] {
  let s = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const sep = /^sep=(.)\n/i.exec(s);
  if (sep) s = s.slice(sep[0].length);
  const head = s.split('\n', 1)[0];
  if (head.length > 32768) throw new Error('Te lange kopregel in de tabel.');
  const delimiter = sep?.[1] || ['\t',';',','].sort((a,b) => head.split(b).length - head.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [], v = '', quoted = false;
  for (let i=0; i<=s.length; i++) {
    if (v.length>204800) throw new Error('Te veel tekst in één veld.');
    const c = s[i] ?? '\n';
    if (quoted) {
      if (c !== '"') v += c;
      else if (s[i+1] === '"') { v += '"'; i++ }
      else quoted = false;
    } else if (c === '"' && !v) quoted = true;
    else if (c === delimiter || c === '\n') {
      row.push(v); v = '';
      if (row.length > 256) throw new Error('Te veel kolommen in de tabel.');
      if (c === '\n') {
        if (row.some(x => x.trim())) rows.push(row);
        allowed(rows.length - 1);
        row = [];
      }
    } else v += c;
  }
  if (quoted) throw new Error('Niet afgesloten aanhalingsteken in de tabel.');
  return rows;
}

function sheetText(lyrics: string, chords: string): string {
  const convert = (s: string) => s.replace(/\r\n?/g, '\n').split('\n').flatMap(l => {
    const label = /^\s*([^:\n]{1,48}):\s*$/.exec(l);
    const bracketed = bracketedLine(label ? '[' + label[1].trim() + ']' : l);
    if (bracketed) return [label && !bracketed.startsWith('[') ? l : bracketed];
    if (![...l.matchAll(/\[([^\]]{1,24})\]/g)].some(m => parseChord(m[1].trim()))) return [l];
    return splitInline(l);
  }).join('\n').trimEnd();
  // A separate chord chart has no syllable anchors. Keep it intact.
  const vocal = convert(lyrics);
  const first = /^\s*\[([^\]]+)\]\s*$/.exec(vocal.split('\n',1)[0]);
  return [chords.trim() && '[Akkoorden]\n' + convert(chords),
    vocal && (first && !parseChord(first[1]) ? '' : '[Couplet]\n') + vocal
  ].filter(Boolean).join('\n\n') || '[Couplet]';
}

/** Return null for ordinary text files. Setlist-only rows reference songs
 *  by title and optional artist and never create empty duplicate songs. */
export function readTable(name: string, raw: string): Library | null {
  const forced = /\.(csv|tsv)$/i.test(name);
  if (!forced) {
    const header = raw.split('\n',1)[0];
    if (!/[\t,;]/.test(header) || !/\b(title|song(?:[_-]?(?:title|name))?|titel|liedje|naam|name|sep)\b/i.test(header)) return null;
  }
  const [header,...data] = table(raw);
  const cols = (header ?? []).map(key);
  // A set export can put a generic Name or Title before Song Title.
  // The more specific column wins regardless of spreadsheet order.
  const index = (...aliases: string[]) => {
    for (const alias of aliases) {
      const n = cols.indexOf(alias);
      if (n >= 0) return n;
    }
    return -1;
  };
  const title = index('songtitle','songname','title','titel','song','liedje','naam','name');
  const artist = index('songartist','artist','artiest','band','performer');
  const list = index('setlist','setlistname','setlijst','set','setname','list');
  const lyrics = index('lyrics','lyrics/chords','text','tekst','songtext','songlyrics','liedtekst','chordpro');
  const chords = index('chords','chordchart','akkoorden');
  const order = index('position','order','volgorde','track','index','#');
  const fields: [string,number][] = [['Artist',artist], ['Key',index('key','songkey','toonsoort')],['Tempo',index('tempo','bpm','tempobpm')],
    ['Time',index('time','timesignature','maatsoort')],['Capo',index('capo')],['Duration',index('duration','duur','length')],['Notes',index('notes','note','notities','opmerkingen')]];
  const music = list >= 0 || setFile(name) || lyrics >= 0 || chords >= 0 || artist >= 0;
  if (title < 0 || !music && (!forced || ['naam','name'].includes(cols[title]))) {
    if (forced) throw new Error('Kolom Title of Song ontbreekt. Gebruik een CSV- of tabbestand met kolomnamen.');
    return null;
  }
  const out: Library = { songs: [], lists: [], errors: [] };
  const sets = new Map<string, (Ref & { pos: number })[]>();
  const seen = new Set<string>();
  for (const [i,row] of data.entries()) {
    const col = (n: number) => oneLine(row[n] || '');
    const t = col(title);
    const group = col(list) || (setFile(name) ? base(name) : '');
    if (group) {
      if (!sets.has(group)) sets.set(group, []);
      // Preserve an unresolved slot so a missing title blocks the full
      // list in review rather than silently dropping a performance.
      sets.get(group)!.push({title:t, artist:col(artist), pos:Number(col(order)) || i+1});
    }
    if (!t) { out.errors.push(`Regel ${i+2} heeft geen titel.`); continue }
    if (group && !col(lyrics) && !col(chords)) continue;
    const metadata = fields.flatMap(([label,k]) => col(k) ? [label+': '+col(k)] : []);
    const body = ['Title: '+t, ...metadata,'',sheetText(row[lyrics] || '',row[chords] || '')].join('\n')+'\n';
    if (group && seen.has(body)) continue;
    seen.add(body);
    try { out.songs.push(readBulk('song.txt',body)) }
    catch (e) { out.errors.push(t+' · '+(e as Error).message) }
  }
  for (const [name,items] of sets) out.lists.push({name, items:items.sort((a,b)=>a.pos-b.pos).map(({title,artist})=>({title,artist}))});
  if (!data.length) out.errors.push('Alleen kolomnamen, geen liedjes gevonden.');
  return out;
}

// Portable setlist sidecars: an ordered title list, or named lists with
// title/artist records. No implicit links from opaque IDs or file paths.
export function readSets(name: string, input: unknown): List[] {
  const arr = (v: unknown) => Array.isArray(v) ? v : [];
  const clean = (x: unknown) => typeof x === 'string' ? oneLine(x) : '';
  const row = (x: unknown): Record<string,unknown> => x && typeof x==='object' && !Array.isArray(x) ?
    Object.fromEntries(Object.entries(x).map(([k,v])=>[key(k),v])) : {};
  const root = row(input);
  let sets = arr(root.setlists ?? root.sets);
  if (!sets.length && (root.items && setFile(name) || root.songs && (root.name || root.title || setFile(name)))) sets = [input];
  if (!sets.length && Array.isArray(input)) {
    allowed(input.length);
    sets = input.some(i=>row(i).songs || (setFile(name) && row(i).items)) ? input : setFile(name) ? [{name:base(name),items:input}] : [];
  }
  allowed(sets.length);
  let count = 0;
  return sets.map(x => {
    const o = row(x);
    const items = arr(o.items ?? o.songs);
    allowed(count += items.length);
    return { name: clean(o.name || o.title) || base(name), items: items.map(r => {
      const song = row(r);
      return { title:clean(song.songtitle || song.songname || song.title || song.name || song.song || r), artist:clean(song.songartist || song.artist) };
    }) };
  }).filter(s => s.items.length);
}

export function textSet(name: string, text: string): List | null {
  if (!/\.setlist$/i.test(name) && !setFile(name)) return null;
  const lines = text.trim().split(/\r\n?|\n/,1001);
  allowed(lines.length);
  const items = lines.map(s => s.trim().replace(/^\d+[.)]\s+/, '')).filter(Boolean).map(title=>({title}));
  allowed(items.length);
  return items.length ? {name:base(name),items} : null;
}

/** Unique title, and the same artist where supplied. Never take the last
 *  duplicate just because it happened to come last in the export. */
export function matches<T extends Ref>(ref: Ref, candidates: T[]): T | null {
  return referenceResolver(candidates)(ref);
}

/** Match only against the band and the current selection. Keep the same
 * targets between review and save even when a file fails to upload. */
export function referenceResolver<T extends Ref>(candidates: T[]) {
  const index = new Map<string,T | null>();
  const add = (key: string, song: T) => index.set(key, index.has(key) ? null : song);
  for (const song of candidates) {
    const title = titleKey(song.title), artist = titleKey(song.artist ?? '');
    if (!title) continue;
    add(title, song);
    if (artist) add(title+'|'+artist, song);
  }
  return (ref: Ref) => index.get(titleKey(ref.title) + (ref.artist ? '|'+titleKey(ref.artist) : '')) ?? null;
}
