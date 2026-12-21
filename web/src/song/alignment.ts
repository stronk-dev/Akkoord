// Pure alignment. Times are seconds, line and character indices are zero-based.
import { layoutPair, type Mark } from './anchor.ts';
import { isChordLine, tokenize } from './chord.ts';
import { isBeatDot, isHeld } from './gridline.ts';
import { placeColumn } from './place.ts';
import { spread as loop } from './progression.ts';

export interface Cue {
  at?: number; end?: number; text: string; split?: boolean; label?: string;
  words?: { offset: number; col: number }[];
}
export interface Part { name: string; at?: number; weight: number }
export interface Boundary { start: number; reason: string }
const normal = (s:string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,'');
const chorus = (s:string) => /\b(?:refrein|chorus|hook|refrain)\b/i.test(s) && !/pre[- ]?chorus/i.test(s);
export const sung = (s:string) => /(?:^|\s)(?:couplet|verse|refrein|chorus|voorrefrein|pre[- ]?chorus|brug|bridge|zang|vocal|hook|refrain|strofe|[vc])(?:\b|\d)/i.test(s);
function category(s:string) {
  if (chorus(s)) return 'chorus';
  if (/couplet|verse|strofe/i.test(s)) return 'verse';
  if (/bridge|brug/i.test(s)) return 'bridge';
  return normal(s.replace(/\d+$/,''));
}

// Repeated phrases are stronger evidence for a chorus than equal line counts.
// Prefer a prefix recurring in every chorus. Extend it until the words diverge.
export function refrain(cues:Cue[], count?:number) {
  const keys=cues.map(c=>normal(c.text));
  const pairs=new Map<string,number[]>();
  for (let i=0;i<keys.length-1;i++) {
    if (!keys[i] || !keys[i+1]) continue;
    const k=keys[i]+' '+keys[i+1];
    if (!pairs.has(k)) pairs.set(k,[]);
    pairs.get(k)!.push(i);
  }
  let best=0, starts:number[]=[], length=0;
  for (const group of pairs.values()) {
    if (group.length<2 || group.length>24) continue;
    const hits=group.filter((v,i)=>!i || v-group[i-1]>=2);
    if (hits.length<2) continue;
    let n=2;
    const limit=Math.min(16,...hits.slice(1).map((v,i)=>v-hits[i]));
    while (n<limit) {
      const counts=new Map<string,number>();
      for (const i of hits) if (keys[i+n]) counts.set(keys[i+n],(counts.get(keys[i+n])||0)+1);
      if (Math.max(0,...counts.values())<Math.max(2,Math.ceil(hits.length*2/3))) break;
      n++;
    }
    const score=(count && hits.length===count ? 20 : 0)+Math.min(4,hits.length)*2+n+
      hits.filter(i=>cues[i].split).length;
    if (score>best) { best=score; starts=hits; length=n }
  }
  return {starts,length};
}

// Fix high-confidence boundaries first. In each remaining interval distribute
// by musical length, preferring nearby stanza breaks and vocal pauses.
export function boundaries(parts:Part[], cues:Cue[], useTimes=true):Boundary[] {
  if (!parts.length || parts.length>cues.length) throw new Error('Onvoldoende zangregels of geen zangsecties gevonden.');
  const points=new Map<number,Boundary>();
  points.set(0,{start:0,reason:'Begin'});
  points.set(parts.length,{start:cues.length,reason:'Einde'});
  function pin(i:number,start:number,reason:string) {
    if (points.has(i) || i<1 || i>=parts.length) return;
    for (const [j,p] of points) if (j<i ? start-p.start<i-j : p.start-start<j-i) return;
    points.set(i,{start,reason});
  }
  if (useTimes) parts.forEach((p,i)=>{
    if (p.at===undefined) return;
    const start=cues.findIndex(c=>c.at!==undefined && c.at>=p.at!-.10);
    if (start>0) pin(i,start,'Tijdcode');
  });
  const marked=cues.flatMap((c,i)=>c.label?[i]:[]);
  let last=-1;
  for (let i=0;i<parts.length;i++) {
    const j=marked.find(k=>k>last && category(cues[k].label!)===category(parts[i].name));
    if (j!==undefined) { pin(i,j,'Sectienaam'); last=j }
  }
  const breaks=cues.flatMap((c,i)=>i && c.split?[i]:[]);
  if (breaks.length===parts.length-1) breaks.forEach((j,i)=>pin(i+1,j,'Strofe'));
  const cs=parts.flatMap((p,i)=>chorus(p.name)?[i]:[]);
  const rep=refrain(cues,cs.length);
  if (cs.length===rep.starts.length && cs.length>=2) {
    cs.forEach((i,j)=>pin(i,rep.starts[j],'Herhaling'));
    cs.forEach((i,j)=>{
      if (points.get(i)?.start===rep.starts[j] && !chorus(parts[i+1]?.name || ''))
        pin(i+1,rep.starts[j]+rep.length,'Na herhaling');
    });
  }
  const fixed=[...points.keys()].sort((a,b)=>a-b);
  for (let k=1;k<fixed.length;k++) {
    const a=fixed[k-1], b=fixed[k], end=points.get(b)!.start;
    let start=points.get(a)!.start;
    let total=parts.slice(a,b).reduce((n,p)=>n+p.weight,0);
    for (let i=a+1;i<b;i++) {
      const expected=start+(end-start)*parts[i-1].weight/total;
      const lo=start+1, hi=end-(b-i);
      let idx=Math.min(hi,Math.max(lo,Math.round(expected))), best=Infinity;
      for (let j=lo;j<=hi;j++) {
        const gap=(cues[j].at??0)-(cues[j-1].at??0);
        const score=Math.abs(j-expected)-(cues[j].split?2.5:Math.min(1,gap/8));
        if (score<best) { best=score; idx=j }
      }
      points.set(i,{start:idx,reason:cues[idx].split?'Strofe':'Geschat'});
      start=idx; total-=parts[i-1].weight;
    }
  }
  return parts.map((_,i)=>points.get(i)!);
}

// One bar of a grid: chords, optionally with beat dots between them
// ("Am . . F"), or "%" for a held bar (gridline.ts).
const measure=(s:string)=>{
  const t=tokenize(s);
  return t.length===1 && isHeld(t[0].text) || t.some(x=>x.chord) && t.every(x=>x.chord || isBeatDot(x.text));
};
/** A grid line ("| Am7 | % | Am . . F |", "x2" after it): its bars as written, repeats expanded; null for any other line. */
export function grid(line:string):string[] | null {
  const m=/^\s*\|(.+)\|\s*(?:[x×]([1-9]\d?))?\s*$/i.exec(line);
  if (!m || Number(m[2])>16) return null;
  const bars=m[1].split('|').map(s=>s.trim());
  if (!bars.every(s=>s && measure(s))) return null;
  return Array(Number(m[2] || 1)).fill(bars).flat();
}
export const weight = (lines:string[])=>Math.max(1,lines.reduce((n,l)=>n+(isChordLine(l)?grid(l)?.length??1:0),0));

export function wordColumn(c:Cue, fraction:number, span:number) {
  const timed=c.words?.filter(w=>w.col<c.text.length && w.offset>=0 && (!span || w.offset<=span));
  // A single initial marker provides no evidence about later words. For
  // a final line without an end tag allow one more average word interval.
  if (timed && timed.length>1) {
    const last=timed.at(-1)!.offset;
    const target=fraction*(span || last+last/(timed.length-1));
    return timed.reduce((a,b)=>Math.abs(a.offset-target)<=Math.abs(b.offset-target)?a:b).col;
  }
  const words=[...c.text.matchAll(/\S+/g)];
  return words[Math.min(words.length-1,Math.floor(fraction*words.length))]?.index ?? 0;
}

// A leading barline occupies its own columns, never the first sung character.
// Attach closing bars to the preceding mark so layoutPair can widen the lyric.
function paired(line:string,c:Cue,span:number,en?:boolean,bar?:number|null,at?:number[],written=false) {
  // A repeat on the band's own grid stays written once, including its suffix.
  const repeat=written ? /\s*[x×][1-9]\d?\s*$/i.exec(line)?.[0] ?? '' : '';
  const bars=grid(repeat ? line.slice(0,-repeat.length) : line), groups=bars || [line];
  const marks:Mark[]=[];
  const prefix=bars?'  ':'';
  // Beat dots set the next chord’s share of the bar. Keep them on an existing chart.
  const count=groups.reduce((n,g)=>n+tokenize(g).filter(t=>!isBeatDot(t.text)).length,0);
  for (const [i,g] of groups.entries()) {
    const tokens=tokenize(g);
    if (!tokens.every(t=>t.chord || bars && (isHeld(t.text) || isBeatDot(t.text)))) return [line,c.text];
    const lastTok=tokens.findLastIndex(t=>!isBeatDot(t.text));
    if (written && bars && isBeatDot(tokens[0].text)) return [line,c.text];
    for (const [j,t] of tokens.entries()) {
      if (isBeatDot(t.text)) continue;
      // Spread with the rest of the song (spread.ts); else three or more chords on a line: the last one comes on its last beat.
      const col=!bars && at?.length===count ? at[marks.length] : placeColumn(c,(i+j/tokens.length)/groups.length,span,{last:count>=3 && marks.length===count-1,en,bar:bar??undefined,bars:bars?groups.length:count});
      let text=t.text;
      if (written && bars) {
        for (let k=j+1;k<tokens.length && isBeatDot(tokens[k].text);k++) text+=' '+tokens[k].text;
      }
      marks.push({at:prefix.length+col,text:text+(bars && j===lastTok?' |':'')});
    }
  }
  const pair=layoutPair(prefix+c.text,marks);
  return [bars?'|'+pair.chords.slice(1)+repeat:pair.chords,pair.lyric];
}

// A sung line's window: to its end tag or the next line, at most 8 s.
const lineSpan=(chunk:Cue[],j:number,end?:number)=>Math.min(8,Math.max(0,(chunk[j].end??chunk[j+1]?.at??end??0)-(chunk[j].at??0)));

/**
 * A section whose only chord line is a progression ("Verse: G D Em C") over
 * several sung lines: its chords over the lines in order, a short loop
 * repeating per line (progression.ts spread), one chord line per sung line.
 */
export function loopRows(lines:string[],n:number):string[] {
  const rows=lines.filter(l=>isChordLine(l));
  if (rows.length!==1 || n<2 || grid(rows[0])) return lines;
  const t=tokenize(rows[0]);
  if (t.length<2 || !t.every(x=>x.chord)) return lines;
  const per=loop(t.map(x=>x.text),n);
  return lines.flatMap(l=>l===rows[0]?per.map(c=>c.join(' ')):[l]);
}

/** The lines of a section with one chord line per sung line and no word times, for spreading the song's chords at once (spread.ts). */
export function listEvidence(lines:string[],chunk:Cue[]) {
  const rows=loopRows(lines,chunk.length).filter(l=>isChordLine(l));
  if (rows.length!==chunk.length || rows.some(l=>grid(l))) return [];
  return rows.flatMap((l,j)=>{
    const t=tokenize(l), marks=chunk[j].words?.filter(w=>w.col<chunk[j].text.length && w.offset>=0).length??0;
    return marks<2 && t.length && t.every(x=>x.chord) ? [{c:chunk[j],n:t.length}] : [];
  });
}

/** The lines of a section with one chord line per sung line, as evidence for the song's bar length (place.ts barLength). */
export function barEvidence(lines:string[],chunk:Cue[],end?:number) {
  const rows=lines.filter(l=>isChordLine(l));
  if (rows.length!==chunk.length || rows.some(l=>grid(l))) return [];
  return rows.map((l,j)=>({c:chunk[j],n:tokenize(l).length,span:lineSpan(chunk,j,end)}));
}

// en: the song's language (syllable and stress rules), when known. bar: the
// song's bar length in seconds from word times (barLength), when it has one.
export function align(lines:string[],chunk:Cue[],end?:number,en?:boolean,bar?:number|null,spread?:Map<Cue,number[]>,written=false) {
  const out:string[]=[];
  let i=0, used=0;
  // Reflow an earlier import as one continuous grid even when the previous
  // importer happened to split it into a separate row per lyric.
  const compact:string[]=[];
  let run:string[]=[];
  function flush() { if (run.length) compact.push('| '+run.join(' | ')+' |'); run=[] }
  for (const line of lines) {
    const bars=grid(line);
    if (!written && bars && run.length+bars.length<=256) run.push(...bars);
    else { flush(); compact.push(line) }
  }
  flush();
  lines=loopRows(compact,chunk.length);
  const total=weight(lines);
  // A bounded window keeps long solos from stretching the last sung line.
  const span=(j:number)=>lineSpan(chunk,j,end);
  const durations=chunk.map((_,j)=>span(j));
  const sorted=durations.filter(n=>n>0).sort((a,b)=>a-b);
  const median=sorted[Math.floor(sorted.length/2)] || 1;
  const times=[0];
  for (const d of durations) times.push(times.at(-1)!+Math.min(1.7*median,Math.max(.5*median,d||median)));
  const timed=chunk.every(c=>c.at!==undefined) && chunk.length>1;
  // One chord line per sung line (the usual chart): pair them in order (place.ts).
  const rows=lines.filter(l=>isChordLine(l));
  if (rows.length===chunk.length && rows.every(l=>!grid(l))) return lines.flatMap(l=>isChordLine(l)?paired(l,chunk[i],span(i),en,bar,spread?.get(chunk[i++])):[l]);
  const fraction=(j:number)=>timed?times[j]/times.at(-1)!:j/chunk.length;
  for (const line of lines) {
    if (!isChordLine(line)) { out.push(line); continue }
    const bars=grid(line);
    const before=used;
    used+=bars?.length??1;
    let limit=Math.round(used*chunk.length/total);
    if (timed) {
      limit=i;
      while (limit<chunk.length && (fraction(limit)+fraction(limit+1))/2<=used/total) limit++;
    }
    // Written rows retain their boundaries and symbols. Extra lyrics in
    // this unequal-length section are always reviewed before acceptance.
    if (written || !bars || limit<=i) {
      if (limit>i) { out.push(...paired(line,chunk[i],span(i),en,bar,undefined,written)); i++ }
      else out.push(line);
      while (i<limit) out.push(chunk[i++].text);
      continue;
    }
    let from=0;
    while (i<limit) {
      const to=i+1===limit?bars.length:Math.min(bars.length,Math.max(from,Math.round(fraction(i+1)*total-before)));
      if (from<to) out.push(...paired('| '+bars.slice(from,to).join(' | ')+' |',chunk[i],span(i),en));
      else out.push(chunk[i].text);
      from=to; i++;
    }
  }
  while (i<chunk.length) out.push(chunk[i++].text);
  return out;
}
