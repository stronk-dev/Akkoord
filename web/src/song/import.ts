// File and clipboard imports. The caller reviews plain source before saving.
import { type Song, arranged, fmtClock, headerName, parseClock, parseSong, headerLine, isHeaderLine } from './parse.ts';
import { kantMarks } from './kant.ts';
import { isChordLine } from './chord.ts';
import { looksLikeChordPro, fromChordPro } from './chordpro.ts';

import { align, barEvidence, boundaries, listEvidence, refrain, sung, weight, type Cue } from './alignment.ts';
import { spreadSong } from './spread.ts';
import { barLength } from './place.ts';
import { restoreWords, wordField } from './wordtimes.ts';
import { enrichTiming } from './lyricsfile.ts';
import { respace } from './respace.ts';
import { english } from './syllable.ts';
// Sentinel for a pasted sheet with no title or filename, independent of the UI language.
export const UNTITLED_IMPORT = 'Nieuw liedje';
export interface Imported { metadataOnly?: boolean; title: string; artist: string; duration: string; cues: Cue[]; body: string; format: string }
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

// A section's chords in one line, as chord sites and notes write them:
// "Verse: G D Em C", "Chorus 2 - C G D G", "[Bridge] Am F C G".
const PART = /^\s*(?:\[\s*)?((?:intro|verse|couplet|vers|strofe|pre[- ]?chorus|voorrefrein|chorus|refrein|hook|bridge|brug|middle ?8|solo|instrumental|instrumentaal|interlude|tussenspel|outro|coda|slot)(?:\s*\d{1,2})?)\s*(?:\]\s*:?|:|\s[-–]|\s(?=\S))\s*(\S.*)$/i;
/** "Verse: G D Em C" → "[Verse]" over the chord line "G D Em C"; other lines stay. */
export function partLines(src: string): string {
  return src.split('\n').map(l => {
    const m = PART.exec(l);
    return m && isChordLine(m[2]) ? `[${m[1].trim().replace(/^./, c => c.toUpperCase())}]\n${m[2].trim()}` : l;
  }).join('\n');
}

export function readImport(source: string, file = ''): Imported {
  let src = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimEnd();
  let timing:unknown;
  let title = '', artist = '', duration = '', format = 'Tekst';
  if (length(src) > 1024 * 1024) fail('Bestand te groot (maximaal 1 MB).');
  if (/\.json$/i.test(file) || /^\s*\{\s*"/.test(src)) {
    let r;
    try { r = JSON.parse(src) } catch { return fail('Ongeldig JSON-bestand.') }
    if (!r || typeof r!=='object') fail('Geen liedtekst in dit bestand.');
    const text = [r.syncedLyrics,r.plainLyrics].find(v=>typeof v==='string' && v.trim());
    title = single(r.trackName); artist = single(r.artistName);
    if (Number.isFinite(r.duration) && r.duration > 0 && r.duration < 86400) duration = fmtClock(r.duration);
    if (r.instrumental===true || !text) {
      const blank = (v:unknown) => v==null || (typeof v==='string' && !v.trim());
      if (!title || !(r.instrumental===true || (('plainLyrics' in r || 'syncedLyrics' in r)
          && blank(r.plainLyrics) && blank(r.syncedLyrics)))) fail('Geen liedtekst in dit bestand.');
      const body = ['Title: '+title,'Artist: '+artist,...(duration?['Duration: '+duration]:[]),
        'Status: Uitzoeken','','[Spel]',''].join('\n');
      checkSize(body);
      return { title, artist, duration, body, cues:[], metadataOnly:true,
        format:r.instrumental===true?'Instrumentaal':'Zonder tekst' };
    }
    src = text.replace(/\r\n?/g,'\n').trim();
    timing = r.lyricsfile;
    format = 'LRCLIB';
  }
  checkSize(src);
  if (format === 'Tekst' && !/\.lrc$/i.test(file)) src = partLines(src);
  let cues: Cue[] = [];
  let cueBytes = 0;
  const fallback = single(file.replace(/\.[^.]+$/, '')) || UNTITLED_IMPORT;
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
      const plain = raw.replace(/<(\d{1,4}:[0-5]?\d(?:\.\d+)?)>(\s*)/g,(full,time,spaces,i)=>{
        const col = i-removed+spaces.length;
        removed+=full.length-spaces.length;
        words.push({offset:parseClock(time)!-base,col});
        return spaces;
      });
      const text=vocal(plain);
      const padding=plain.length-plain.trimStart().length;
      if (padding) for (const w of words) w.col-=padding;
      // Enhanced LRC may include an end tag after the last sung word.
      const tail=words.at(-1);
      const end=tail && tail.col>=text.length ? words.pop()?.offset : undefined;
      if (!text || /^[♪♫\s]+$/.test(text)) continue;
      for (const m of prefix.matchAll(tag)) {
        const at = Math.max(0, Math.round(1000 * (parseClock(m[1])! - shift)) / 1000);
        if (!Number.isFinite(at) || at > 86400 || cues.length >= 2000) fail('Te veel regels of ongeldige tijdcode.');
        cueBytes += length(text);
        if (cueBytes>204800) fail('Uitgewerkt blad te groot.');
        cues.push({ text, at, words, ...(end && end>0 ? {end:at+end} : {}) });
      }
    }
    cues.sort((a,b) => a.at! - b.at!);

    format = 'LRC';
  } else if (format === 'Tekst' && (/\.cho(?:rdpro|pro)?$|\.(?:crd|pro)$/i.test(file) || looksLikeChordPro(src) ||
      /^(?:title|titel|artist|artiest|key|capo|tempo|order|volgorde)\s*:/im.test(src) ||
      src.split('\n').some(l => isChordLine(l) && !/^[A-G]$/.test(l.trim())))) {
    const cp = looksLikeChordPro(src) || /\.(?:cho|chopro|chordpro|crd|pro)$/i.test(file);
    const lines = (cp ? fromChordPro(src) : respace(src).body).split('\n'); // respace.ts: tabs, proportional fonts, chord lists
    // Keep an unlabelled opening out of the public title/artist fields, even
    // when the first explicit section only appears halfway through the file.
    const start = lines.findIndex(l => l.trim() && !/^\s*(?:[A-Za-z ]{1,20}:|\S+\s+[xX0-9]{6}\s*$)/.test(l));
    const header = lines.slice(0,start<0 ? lines.length : start);
    if (start>=0 && !isHeaderLine(lines[start])) lines.splice(start,0,'[Zang]');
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
  enrichTiming(cues,timing);
  let label='';
  cues=cues.filter(c=>{
    const m=/^(?:\[|\()((?:verse|couplet|refrein|chorus|pre[- ]?chorus|voorrefrein|hook|bridge|brug|strofe)(?:\s*\d+)?)(?:\]|\))$/i.exec(c.text);
    if (m) { label=m[1]; return false }
    if (label) { c.label=label; c.split=true; label='' }
    return true;
  });
  if (!cues.length) fail('Geen zangregels gevonden.');
  for (let i=1;i<cues.length;i++) if (cues[i].at! - cues[i-1].at! >= 8) cues[i].split=true;
  title ||= fallback;
  const lines = ['Title: ' + title, 'Artist: ' + artist];
  if (duration) lines.push('Duration: ' + duration);
  lines.push(...timingFields(cues));
  const repeat=refrain(cues);
  let group=0, size=0, chorus=0;
  const labels=new Map<string,number>();
  for (const [i,cue] of cues.entries()) {
    const hook=repeat.starts.includes(i);
    if (!size || size >= 8 || cue.split || hook || repeat.starts.includes(i-repeat.length)) {
      let name=hook?'Refrein '+(++chorus):'Zang '+(++group);
      if (cue.label) name=cue.label;
      const n=(labels.get(name)??0)+1;
      labels.set(name,n);
      lines.push('', '['+name+(n>1?' '+n:'')+stamp(cue)+']');
      size=0;
    }
    lines.push(cue.text); size++;
  }
  const body = lines.join('\n');
  checkSize(body);
  return { title, artist, duration, format, cues, body };
}

// Band-only source metadata. A mismatch after hand editing invalidates the
// whole set on reflow instead of silently shifting every subsequent line.
export function cueField(cues:Cue[]) {
  return cues.length && cues.every((c,i)=>c.at!==undefined && (!i || c.at>=cues[i-1].at!))
    ? 'Line times: '+cues.map(c=>c.at).join(' ') : '';
}

export function timingFields(cues:Cue[]) {
  const times=cueField(cues);
  return times ? [times,wordField(cues)].filter(Boolean) : [];
}

export function vocalNames(song:Song) {
  const names=song.sections.map(s=>s.name);
  const selected=song.meta['vocal parts']?.split(/\s*,\s*/);
  return selected?.length && selected.every(n=>names.includes(n)) ? selected : names.filter(sung);
}

export function lineTimes(song:Song,count:number) {
  const value=song.meta['line times'];
  if (!value) return;
  const times=value.split(/\s+/).map(Number);
  if (times.length===count && times.every((t,i)=>Number.isFinite(t)&&t>=0&&t<=86400&&(!i||t>=times[i-1])))
    return times;
}

export function savedVocals(body:string):Imported {
  const song=parseSong(body);
  const cues:Cue[]=[];
  const names=vocalNames(song);
  for (const s of arranged(song)) if (names.includes(s.name))
    for (const l of s.lines) if (l.kind==='pair'||l.kind==='lyric') cues.push({text:l.lyric.trim().replace(/ +/g,' ')});
  if (!cues.length || cues.length>2000) fail('Geen bruikbare zangregels gevonden.');
  const times=lineTimes(song,cues.length);
  if (times) {
    cues.forEach((c,i)=>c.at=times[i]);
    restoreWords(cues,song.meta['word times']);
  }
  return {body,title:song.title,artist:song.artist,duration:song.meta.duration||'',format:'Eigen tekst',cues};
}

// Transfer only verified line starts. Never guess which occurrence to use
// when a version has extra lines or a different repeat order.
export function timingDraft(body:string, data:Imported):string | undefined {
  const field=cueField(data.cues);
  if (!field) return;
  const song=parseSong(body);
  const duration=parseClock(song.meta.duration||''), source=parseClock(data.duration);
  if (duration && (data.cues.at(-1)!.at!>=duration || (source && Math.abs(source-duration)>Math.max(5,duration*.03)))) return;
  const lines=body.split('\n');
  const first=lines.findIndex(isHeaderLine);
  if (first<0 || song.warnings.some(w=>w.startsWith('Order:')) ||
      new Set(song.sections.map(s=>s.name.toLowerCase())).size!==song.sections.length) return;
  const norm=(s:string)=>s.normalize('NFC').toLowerCase().replace(/\p{P}/gu,'').trim().replace(/\s+/g,' ');
  const names=vocalNames(song);
  let index=0;
  for (const part of arranged(song)) {
    if (!names.includes(part.name)) continue;
    for (const l of part.lines) if (l.kind==='pair'||l.kind==='lyric') {
      const expected=norm(l.lyric);
      if (!expected || index>=data.cues.length || norm(data.cues[index++].text)!==expected) return;
    }
  }
  if (index!==data.cues.length) return;
  const meta=lines.slice(0,first);
  const keys=meta.flatMap((l,i)=>/^\s*line +times\s*:/i.test(l)?[i]:[]);
  if (keys.length>1) return;
  if (keys.length) meta[keys[0]]=field;
  else meta.splice(meta.findLastIndex(l=>!!l.trim())+1,0,field);
  // Keep the existing word marks for lines that did not move when
  // the new recording only supplies line starts.
  const prior=savedVocals(body).cues;
  const words=wordField(data.cues.map((c,i)=>!c.words?.length && c.at===prior[i].at
    ? {...c,words:prior[i].words,end:c.end??prior[i].end} : c));
  const old=meta.findIndex(l=>/^\s*word +times\s*:/i.test(l));
  if (old>=0) meta.splice(old,1);
  if (words) meta.splice(meta.findLastIndex(l=>!!l.trim())+1,0,words);
  const draft=[...meta,...lines.slice(first)].join('\n');
  return draft!==body && length(draft)<=204800 ? draft : undefined;
}

export interface MergeOptions {
  replace?: boolean;
  useTimes?: boolean;
  starts?: Record<number,number>;
  voices?: string[];
}
export function planImport(original:string,data:Imported,opts:MergeOptions={}) {
  const song=parseSong(original);
  if (!data.cues.length) fail('Dit is al een blad met akkoorden of secties. Open het als nieuw liedje.');
  const lines=original.replace(/\r\n?/g,'\n').split('\n');
  const indices=lines.flatMap((l,i)=>isHeaderLine(l)?[i]:[]);
  if (!indices.length || song.warnings.some(w=>w.startsWith('Order:')) ||
      lines.slice(0,indices[0]).filter(l=>/^\s*(order|volgorde)\s*:/i.test(l)).length>1)
    fail('Controleer eerst de secties en speelvolgorde van je blad.');
  const selected=opts.voices??vocalNames(song);
  const parts=indices.map((pos,i)=>{
    const h=headerName(headerLine(lines[pos])!.raw);
    const raw=lines.slice(pos+1,indices[i+1]);
    const vocal=selected.includes(h.name);
    const parsed=song.sections.find(s=>s.name===h.name)!;
    const existing=parsed.lines.some(l=>l.kind==='lyric'||l.kind==='pair');
    const keep:string[]=[], km=kantMarks(parsed.lines);
    for (const l of parsed.lines) {
      for (const k of km.before.get(l)??[]) keep.push('>> '+k);
      if (l.kind==='chords'||l.kind==='pair') keep.push(l.chords);
      else if (l.kind==='tab'||l.kind==='label') keep.push(l.text);
      else if (l.kind==='note') keep.push('> '+l.text);
      else if (l.kind==='blank') keep.push('');
      for (const k of km.after.get(l)??[]) keep.push('>> '+k);
    }
    const grid=existing?keep:raw;
    return {...h,raw,grid,vocal,existing,weight:weight(grid),count:0,pos,i};
  });
  const byName=new Map(parts.map(p=>[p.name.toLowerCase(),p]));
  if (byName.size!==parts.length) fail('Geef elke sectie eerst een unieke naam.');
  if (parts.length>500) fail('Te veel secties.');
  const order=song.order.length?song.order.map(n=>byName.get(n.toLowerCase())!):parts;
  if (order.length>500 || order.some(p=>!p) || order.reduce((sum,p)=>sum+p.raw.length,0)>10000) fail('Controleer de speelvolgorde.');
  const used=new Set(byName.keys());
  const play=order.map(p=>{
    const occ=p.count++;
    let name=p.name;
    if (p.vocal && occ) {
      let n=occ+1;
      while (used.has((p.name+' '+n).toLowerCase())) n++;
      name+=' '+n; used.add(name.toLowerCase());
    }
    return {p,name,occ,at:p.times[occ],weight:p.weight};
  });
  const voices=play.filter(x=>x.p.vocal);
  const replacing=voices.some(x=>x.p.existing);
  if (replacing && !opts.replace) fail('Dit liedje bevat al tekst. Kies expliciet voor opnieuw indelen.');
  const joins=boundaries(voices,data.cues,opts.useTimes!==false);
  for (const [i,b] of joins.entries()) if (i && opts.starts?.[i]!==undefined)
    joins[i]={start:opts.starts[i],reason:'Handmatig'};
  if (joins.some((b,i)=>!Number.isInteger(b.start)||b.start>=data.cues.length||(i && b.start<=joins[i-1].start)))
    fail('Geef elke zangsectie minstens één regel.');
  const meta=lines.slice(0,indices[0]).filter(l=>!/^\s*(line +times|word +times|vocal +parts)\s*:/i.test(l));
  if (play.some(x=>x.p.vocal!==sung(x.name)) && voices.every(v=>!v.name.includes(','))) {
    meta.splice(meta.findLastIndex(l=>!!l.trim())+1,0,'Vocal parts: '+voices.map(x=>x.name).join(', '));
  }
  if (!song.meta.duration && data.duration) meta.splice(0,0,'Duration: '+data.duration);
  meta.splice(meta.findLastIndex(l=>!!l.trim())+1,0,...timingFields(data.cues));
  const sections:string[]=[];
  const en=english(data.cues.map(c=>c.text));
  const mapping=voices.map((v,i)=>({...joins[i],name:v.name,end:joins[i+1]?.start??data.cues.length}));
  // One tempo for the whole song, from the word times of every vocal section.
  const bar=barLength(voices.flatMap((v,i)=>barEvidence(v.p.grid,data.cues.slice(mapping[i].start,mapping[i].end),data.cues[mapping[i].end]?.at)),en);
  // Lines without word times: the chords of the whole song spread at once (spread.ts).
  const listed=voices.flatMap((v,i)=>listEvidence(v.p.grid,data.cues.slice(mapping[i].start,mapping[i].end)));
  const spread=new Map(spreadSong(listed.map(x=>({text:x.c.text,n:x.n})),en).map((s,k)=>[listed[k].c,s.cols]));
  let seq=0, expanded=0;
  for (const {p,name,occ,at} of play) {
    if (!p.vocal) {
      if (!occ) sections.push(lines[p.pos],...p.raw);
      continue;
    }
    expanded+=p.grid.reduce((n,l)=>n+l.length,0);
    if (expanded>204800) fail('Uitgewerkt blad te groot.');
    const {start,end}=mapping[seq];
    const chunk=data.cues.slice(start,end);
    const time=(opts.useTimes===false || opts.starts?.[seq]!==undefined ? chunk[0].at??at : at??chunk[0].at);
    const header='['+name+(time===undefined?'':' @'+fmtClock(time))+']';
    if (header.length>62) fail('Een sectienaam is te lang voor een tijdcode.');
    sections.push(header,...align(p.grid,chunk,data.cues[end]?.at,en,bar,spread),'');
    seq++;
  }
  if (song.order.length) {
    const i=meta.findIndex(l=>/^\s*(?:order|volgorde)\s*:/i.test(l));
    if (i<0) fail('Controleer de speelvolgorde.');
    meta[i]='Order: '+play.map(x=>x.name).join(', ');
  }
  // Unplayed alternatives still belong to the source. Keep their headers,
  // notes, tabs and lyrics without adding them to the play order.
  for (const p of parts) if (!p.count) sections.push(lines[p.pos],...p.raw);
  const body=[...meta,...sections].join('\n').replace(/\n{3,}/g,'\n\n').trimEnd();
  checkSize(body);
  return {body,mapping,replacing,order:play.map(p=>p.name)};
}

export function combine(original:string,data:Imported) { return planImport(original,data).body }
