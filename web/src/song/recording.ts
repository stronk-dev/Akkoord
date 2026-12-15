import type { Change, Hints } from '../music/estimate.ts';
import { progressions } from '../music/progressions.ts';
import { fmtClock, parseClock } from './parse.ts';
import { layoutPair, type Mark } from './anchor.ts';
import { refrain } from './alignment.ts';
import { timingFields, checkSize, type Imported } from './import.ts';

// Input is a local recording and, optionally, a timed vocal from the same
// version. Keep instrumental runs in their own sections between verses.
export function recordingDraft(changes: Change[], seconds: number, filename: string, vocal?: Imported, hints?:Hints) {
  if (!changes.length) throw new Error('Geen akkoorden herkend. Probeer een andere opname.');
  const title = vocal?.title || filename.replace(/\.[^.]+$/,'').replace(/\s+/g,' ').trim() || 'Nieuw liedje';
  const lines = ['Title: '+title,'Artist: '+(vocal?.artist || ''),'Duration: '+fmtClock(seconds),'Status: Uitzoeken'];
  const cues = vocal?.cues || [];
  lines.push(...timingFields(cues));
  if (hints?.key) lines.push('Key: '+hints.key);
  if (hints?.bpm) lines.push('Tempo: '+hints.bpm);
  if (hints?.tempos?.length) lines.push('Tempo map: '+hints.tempos.map(s=>fmtClock(s.start)+'='+s.bpm).join(' '));
  const patterns=new Map<number,{name:string;size:number}>();
  if (!cues.length) for (const group of hints?.patterns??progressions(changes)) {
    group.starts.forEach((i,n)=>patterns.set(i,{name:group.name+(n?' '+(n+1):''),size:group.chords.length}));
  }
  const repeated=refrain(cues);
  let chorus=0;
  const duration = parseClock(vocal?.duration || '');
  if (cues.some(c=>c.at===undefined || c.at>=seconds) || (cues.length && duration && Math.abs(duration-seconds)>Math.max(5,seconds*.03))) {
    throw new Error('De tijden komen niet overeen met de opname. Kies dezelfde versie of importeer de audio apart.');
  }
  let index=0, voice=0, run=0, rows=0;
  function instrumental(until: number) {
    while (index<changes.length && changes[index].at<until) {
      const row = [], start = changes[index].at;
      const pattern=patterns.get(index);
      const name=pattern?.name??'Spel '+(++run);
      while (index<changes.length && changes[index].at<until && row.length<(pattern?.size??8)) {
        if (row.length && patterns.has(index)) break;
        row.push(changes[index++].chord);
      }
      lines.push('','['+name+' @'+fmtClock(start)+']',row.join('   '));
      rows=0;
    }
  }
  for (const [i,c] of cues.entries()) {
    const start = c.at!, end = Math.min(cues[i+1]?.at ?? seconds,c.end??start+Math.max(5,(c.words?.at(-1)?.offset ?? 0)+1));
    instrumental(start-.18);
    const hook=repeated.starts.includes(i);
    if (!rows || rows===8 || c.split || hook || repeated.starts.includes(i-repeated.length)) {
      lines.push('',hook?'[Refrein '+(++chorus)+' @'+fmtClock(start)+']':`[Zang ${++voice} @${fmtClock(start)}]`);
      rows=0;
    }
    const words = c.words?.filter(w=>w.col<c.text.length) || [];
    const marks = words.length ? words : Array.from(c.text.matchAll(/\S+/g),m=>({
      col:m.index, offset:(end-start)*m.index/c.text.length
    }));
    const anchors:Mark[]=[];
    while (index<changes.length && changes[index].at<end-.18) {
      const change=changes[index++];
      const distance = (m: typeof marks[number]) => Math.abs(m.offset+start-change.at);
      const col=marks.reduce((a,b)=>distance(a)<=distance(b)?a:b).col;
      anchors.push({at:col,text:change.chord});
    }
    const pair=layoutPair(c.text,anchors);
    if (pair.chords) lines.push(pair.chords);
    lines.push(pair.lyric); rows++;
  }
  instrumental(Infinity);
  const body=lines.join('\n');
  checkSize(body);
  return body;
}
