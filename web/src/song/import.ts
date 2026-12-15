// File and clipboard imports. The caller reviews plain source before saving.
import { fmtClock, headerName, parseClock, parseSong } from './parse.ts';
import { isChordLine, tokenize } from './chord.ts';
import { looksLikeChordPro, fromChordPro } from './chordpro.ts';

interface Cue { at?: number; text: string; split?: boolean; words?: { offset: number; col: number }[] }
export interface Imported { title: string; artist: string; duration: string; cues: Cue[]; body: string; format: string }
const tag = /\[(\d{1,4}:[0-5]?\d(?:\.\d+)?)\]/g;
const single = (s: unknown) => typeof s === 'string' ? s.replace(/\s+/g,' ').trim() : '';
const stamp = (cue: Cue) => cue.at === undefined ? '' : ' @' + fmtClock(cue.at);
const fail = (why: string): never => { throw new Error(why) };
const length = (s: string) => new TextEncoder().encode(s).length;
export function checkSize(text: string) {
  if (!text.trim() || text.includes('\0')) fail('Kies een tekstbestand met inhoud.');
  if (length(text) > 204800) fail('Het resultaat is groter dan 200 kB.');
}

// Never turn arbitrary bracketed lines of vocal text into public section names.
function vocal(text: string) {
  const s = text.trim();
  return /^\[.*\]$/.test(s) ? '(' + s.slice(1,-1) + ')' : s;
}

export function readImport(source: string, file = ''): Imported {
  let src = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
  let title = '', artist = '', duration = '', format = 'Tekst';
  if (length(src) > 1024 * 1024) fail('Bestand te groot (maximaal 1 MB).');
  if (/\.json$/i.test(file) || /^\s*\{\s*"/.test(src)) {
    let r;
    try { r = JSON.parse(src) } catch { return fail('Ongeldig JSON-bestand.') }
    if (!r || typeof (r.syncedLyrics || r.plainLyrics) !== 'string') fail('Geen liedtekst in dit bestand.');
    src = (r.syncedLyrics || r.plainLyrics).replace(/\r\n?/g,'\n').trim();
    title = single(r.trackName); artist = single(r.artistName);
    if (Number.isFinite(r.duration) && r.duration > 0 && r.duration < 86400) duration = fmtClock(r.duration);
    format = 'LRCLIB';
  }
  checkSize(src);
  const cues: Cue[] = [];
  let cueBytes = 0;
  const fallback = single(file.replace(/\.[^.]+$/, '')) || 'Nieuw liedje';
  if (/^\s*\[\d{1,4}:[0-5]?\d(?:\.\d+)?\]/m.test(src)) {
    const meta = (key: string) => single(src.match(new RegExp('^\\s*\\[' + key + ':([^\\]\\n]+)\\]', 'im'))?.[1]);
    title ||= meta('ti'); artist ||= meta('ar');
    const d = parseClock(meta('length'));
    if (!duration && d && d > 0) duration = fmtClock(d);
    const shift = (Number(meta('offset')) || 0) / 1000;
    for (const line of src.split('\n')) {
      const prefix = line.match(/^(?:\s*\[\d{1,4}:[0-5]?\d(?:\.\d+)?\])+/)?.[0];
      if (!prefix) {
        if (line.trim() && !/^\s*\[[a-z]+:.*\]\s*$/i.test(line)) fail('Een regel mist een tijdcode. Controleer het LRC-bestand.');
        continue;
      }
      const raw = line.slice(prefix.length).trim();
      const words: NonNullable<Cue['words']> = [];
      const base = parseClock(prefix.match(tag)![0].slice(1,-1))!;
      let removed = 0;
      const text = vocal(raw.replace(/<(\d{1,4}:[0-5]?\d(?:\.\d+)?)>(\s*)/g,(full,time,spaces,i)=>{
        const col = i-removed+spaces.length;
        removed+=full.length-spaces.length;
        words.push({offset:parseClock(time)!-base,col});
        return spaces;
      }));
      if (!text || /^[♪♫\s]+$/.test(text)) continue;
      for (const m of prefix.matchAll(tag)) {
        const at = Math.max(0, Math.round(1000 * (parseClock(m[1])! - shift)) / 1000);
        if (!Number.isFinite(at) || at > 86400 || cues.length >= 2000) fail('Te veel regels of ongeldige tijdcode.');
        cueBytes += length(text);
        if (cueBytes>204800) fail('Uitgewerkt blad te groot.');
        cues.push({ text, at, words });
      }
    }
    cues.sort((a,b) => a.at! - b.at!);
    for (let i=1;i<cues.length;i++) if (cues[i].at! - cues[i-1].at! >= 8) cues[i].split = true;
    format = 'LRC';
  } else if (format === 'Tekst' && (/\.cho(?:rdpro|pro)?$|\.(?:crd|pro)$/i.test(file) || looksLikeChordPro(src) ||
      /^(?:title|titel|artist|artiest|key|capo|tempo|order|volgorde)\s*:/im.test(src) ||
      src.split('\n').some(l => (isChordLine(l) && !/^[A-G]$/.test(l.trim())) || /^\s*\[(?:verse|couplet|chorus|refrein|intro|brug|bridge|solo|outro)\b.*\]\s*$/i.test(l)))) {
    const cp = looksLikeChordPro(src) || /\.(?:cho|chopro|chordpro|crd|pro)$/i.test(file);
    const lines = (cp ? fromChordPro(src) : src).split('\n');
    // Keep an unlabelled opening out of the public title/artist fields, even
    // when the first explicit section only appears halfway through the file.
    const start = lines.findIndex(l => l.trim() && !/^\s*(?:[A-Za-z ]{1,20}:|\S+\s+[xX0-9]{6}\s*$)/.test(l));
    const header = lines.slice(0,start<0 ? lines.length : start);
    if (start>=0 && !/^\s*\[[^\]]{1,60}\]\s*$/.test(lines[start])) lines.splice(start,0,'[Zang]');
    if (!header.some(l=>/^\s*(?:title|titel)\s*:/i.test(l))) lines.unshift('Title: '+fallback);
    const body = lines.join('\n');
    checkSize(body);
    const parsed = parseSong(body);
    return { title: parsed.title, artist: parsed.artist, duration: parsed.meta.duration || '', cues,
      format: cp ? 'ChordPro' : 'Akkoord', body };
  } else {
    if (/\.lrc$/i.test(file)) fail('Geen geldige tijdcodes in het LRC-bestand.');
    for (const block of src.trim().split(/\n\s*\n/)) {
      block.split('\n').forEach((l,i) => { if (l.trim()) cues.push({ text: vocal(l), split: i===0 }) });
    }
  }
  if (!cues.length || cues.length > 2000) fail('Verwacht 1 tot 2.000 zangregels.');
  title ||= fallback;
  const lines = ['Title: ' + title, 'Artist: ' + artist];
  if (duration) lines.push('Duration: ' + duration);
  let group = 0, size = 0;
  for (const cue of cues) {
    if (!size || size >= 4 || cue.split) {
      lines.push('', `[Zang ${++group}${stamp(cue)}]`);
      size = 0;
    }
    lines.push(cue.text); size++;
  }
  const body = lines.join('\n');
  checkSize(body);
  return { title, artist, duration, format, cues, body };
}

// Spread whole chord tokens over the line. This is a draft, not beat detection.
function space(line: string, text: string) {
  const tokens = tokenize(line);
  if (!tokens.length || !tokens.every(t=>t.chord || t.text==='|')) return line;
  const words = [...text.matchAll(/\S+/g)];
  let out = '';
  const count = tokens.filter(t=>t.chord).length;
  let i = 0;
  for (const t of tokens) {
    const at = t.chord ? words[Math.floor(i++*words.length/count)]?.index ?? 0 : 0;
    out = out.padEnd(Math.max(at,out.length ? out.length+1 : 0)) + t.text;
  }
  return out;
}

// Split complete bar grids at bar boundaries, expanding explicit repeats.
// Other notation (including performance remarks) stays verbatim.
function grid(line: string): string[] | null {
  const m = /^\s*\|(.+)\|\s*(?:[x×]([1-9]\d?))?\s*$/i.exec(line);
  if (!m || Number(m[2])>16) return null;
  const bars = m[1].split('|').map(s=>s.trim());
  if (!bars.every(s=>s && tokenize(s).every(t=>t.chord))) return null;
  return Array(Number(m[2] || 1)).fill(bars).flat();
}

function align(lines: string[], chunk: Cue[]) {
  const out: string[] = [];
  let i = 0;
  const total = lines.filter(isChordLine).reduce((n,l)=>n+(grid(l)?.length ?? 1),0);
  let weight = 0;
  for (const line of lines) {
    if (!isChordLine(line)) { out.push(line); continue }
    const bars = grid(line);
    weight += bars?.length ?? 1;
    const limit = Math.round(weight*chunk.length/total);
    if (!bars || limit<=i+1) {
      out.push(limit>i ? space(line,chunk[i].text) : line);
      while (i<limit) out.push(chunk[i++].text);
      continue;
    }
    const count = limit-i;
    for (let j=0;j<count;j++) {
      const row = bars.slice(Math.ceil(j*bars.length/count),Math.ceil((j+1)*bars.length/count));
      const text = chunk[i++].text;
      if (row.length) out.push(space('| '+row.join(' | ')+' |',text));
      out.push(text);
    }
  }
  while (i<chunk.length) out.push(chunk[i++].text);
  return out;
}

const vocalPart = /\b(?:couplet|verse|refrein|chorus|voorrefrein|prechorus|brug|bridge|zang|vocal)\b/i;
export function combine(original: string, data: Imported): string {
  const song = parseSong(original);
  if (!data.cues.length) fail('Dit is al een blad met akkoorden of secties. Open het als nieuw liedje.');
  if (song.sections.some(s => s.lines.some(l => l.kind==='lyric' || l.kind==='pair'))) {
    fail('Dit liedje bevat al tekst. Open de import als nieuw liedje om beide versies te bewaren.');
  }
  const lines = original.replace(/\r\n?/g,'\n').split('\n');
  const indices = lines.flatMap((l,i) => /^\s*\[[^\]]{1,60}\]\s*$/.test(l) ? [i] : []);
  if (!indices.length || song.warnings.length || lines.slice(0,indices[0]).filter(l=>/^\s*(order|volgorde)\s*:/i.test(l)).length>1) fail('Controleer eerst de secties en speelvolgorde van je blad.');
  const parts = indices.map((pos,i) => {
    const h = headerName(lines[pos].trim().slice(1,-1));
    return { ...h, lines: lines.slice(pos+1,indices[i+1]), count: 0 };
  });
  const byName = new Map(parts.map(p => [p.name.toLowerCase(), p]));
  if (byName.size !== parts.length) fail('Geef elke sectie eerst een unieke naam.');
  if (parts.length > 500) fail('Te veel secties.');
  const order = song.order.length ? song.order.map(n => byName.get(n.toLowerCase())!) : parts;
  if (order.length > 500 || order.reduce((sum,p) => sum+p.lines.length, 0) > 10000) fail('De speelvolgorde is te lang.');
  const vocals = order.filter(p => vocalPart.test(p.name));
  if (!vocals.length || vocals.length > data.cues.length) fail('Onvoldoende zangregels of geen coupletten en refreinen gevonden.');
  const meta = lines.slice(0,indices[0]);
  if (!song.meta.duration && data.duration) meta.splice(0,0,'Duration: ' + data.duration);
  const used = new Set(byName.keys());
  let expanded = 0;
  const sections: string[] = [], names: string[] = [];
  let start=0, seq=0;
  const splits = data.cues.flatMap((c,i) => c.split && i ? [i] : []);
  for (const p of order) {
    if (!vocalPart.test(p.name)) {
      names.push(p.name);
      if (!p.count++) sections.push(...lines.slice(indices[parts.indexOf(p)],indices[parts.indexOf(p)+1]));
      continue;
    }
    expanded += p.lines.reduce((n,l) => n+l.length,0);
    if (expanded>204800) fail('Uitgewerkt blad te groot.');
    let name = p.name;
    const occ = p.count++;
    if (occ) {
      let n = occ+1;
      while (used.has((p.name+' '+n).toLowerCase())) n++;
      name += ' '+n; used.add(name.toLowerCase());
    }
    names.push(name);
    // Prefer actual stanza breaks when the counts match. Otherwise balance
    // lines across each vocal occurrence, never across instrumental parts.
    seq++;
    const end = splits.length === vocals.length-1 ? splits[seq-1] ?? data.cues.length : Math.round(seq*data.cues.length/vocals.length);
    const chunk = data.cues.slice(start,end); start=end;
    const at = p.times[occ] ?? chunk[0].at;
    const header = `[${name}${at === undefined ? '' : ' @'+fmtClock(at)}]`;
    if (header.length>62) fail('Een sectienaam is te lang voor een tijdcode.');
    sections.push(header);
    sections.push(...align(p.lines,chunk),'');
  }
  if (song.order.length) {
    const i = meta.findIndex(l=>/^\s*(?:order|volgorde)\s*:/i.test(l));
    if (i<0) fail('Controleer de speelvolgorde.');
    meta[i] = 'Order: '+names.join(', ');
  }
  const body = [...meta,...sections].join('\n').replace(/\n{3,}/g,'\n\n').trimEnd();
  checkSize(body);
  return body;
}
