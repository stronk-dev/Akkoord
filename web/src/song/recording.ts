import type { Change } from '../music/estimate.ts';
import { fmtClock, parseClock } from './parse.ts';
import { checkSize, type Imported } from './import.ts';

// Input is a local recording and, optionally, a timed vocal from the same
// version. Keep instrumental runs in their own sections between verses.
export function recordingDraft(changes: Change[], seconds: number, filename: string, vocal?: Imported) {
  if (!changes.length) throw new Error('Geen akkoorden herkend. Probeer een andere opname.');
  const title = vocal?.title || filename.replace(/\.[^.]+$/,'').replace(/\s+/g,' ').trim() || 'Nieuw liedje';
  const lines = ['Title: '+title,'Artist: '+(vocal?.artist || ''),'Duration: '+fmtClock(seconds),'Status: Uitzoeken'];
  const cues = vocal?.cues || [];
  const duration = parseClock(vocal?.duration || '');
  if (cues.some(c=>c.at===undefined || c.at>=seconds) || (duration && Math.abs(duration-seconds)>Math.max(5,seconds*.03))) {
    throw new Error('De tijden komen niet overeen met de opname. Kies dezelfde versie of importeer de audio apart.');
  }
  let index=0, voice=0, run=0, rows=0;
  function instrumental(until: number) {
    while (index<changes.length && changes[index].at<until) {
      const row = [], start = changes[index].at;
      while (index<changes.length && changes[index].at<until && row.length<8) row.push(changes[index++].chord);
      lines.push('',`[Spel ${++run} @${fmtClock(start)}]`,row.join('   '));
      rows=0;
    }
  }
  for (const [i,c] of cues.entries()) {
    const start = c.at!, end = Math.min(cues[i+1]?.at ?? seconds,start+Math.max(5,(c.words?.at(-1)?.offset ?? 0)+1));
    instrumental(start-.18);
    if (!rows || rows===4 || c.split) {
      lines.push('',`[Zang ${++voice} @${fmtClock(start)}]`);
      rows=0;
    }
    const words = c.words?.filter(w=>w.col<c.text.length) || [];
    const marks = words.length ? words : Array.from(c.text.matchAll(/\S+/g),m=>({
      col:m.index, offset:(end-start)*m.index/c.text.length
    }));
    let chords = '';
    while (index<changes.length && changes[index].at<end-.18) {
      const change=changes[index++];
      const distance = (m: typeof marks[number]) => Math.abs(m.offset+start-change.at);
      const col=marks.reduce((a,b)=>distance(a)<=distance(b)?a:b).col;
      chords=chords.padEnd(Math.max(col,chords.length ? chords.length+1 : 0))+change.chord;
    }
    if (chords) lines.push(chords);
    lines.push(c.text); rows++;
  }
  instrumental(Infinity);
  const body=lines.join('\n');
  checkSize(body);
  return body;
}
