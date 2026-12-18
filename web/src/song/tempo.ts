// An explicit song edit changes just one header. A BPM-looking lyric, a
// Tempo map or a time annotation in a section is never a tempo field.
import { lineKinds } from './parse.ts';
import { MIN_BPM, MAX_BPM } from '../music/beat.ts';

export function tempoText(body:string, bpm:number):string|null {
  if (!Number.isInteger(bpm) || bpm<MIN_BPM || bpm>MAX_BPM) return null;
  const rows=lineKinds(body).flatMap((k,i)=>k.kind==='kv' && /^(tempo|bpm)$/i.test(k.key.trim()) ? [i] : []);
  if (rows.length>1) return null;
  if (!rows.length) return 'Tempo: '+bpm+(body.match(/\r\n?|\n/)?.[0] ?? '\n')+body;
  const parts=body.split(/(\r\n?|\n)/), line=rows[0]*2;
  parts[line]=parts[line].replace(/^(\s*[^:]+:\s*).*?(\s*)$/,(_,key,tail)=>key+bpm+tail);
  return parts.join('');
}

// A band song can occur twice in succession with identical text and grips.
export function tempoKey(s:{song?:number;version?:number;key:string;occurrence?:string}) {
  return JSON.stringify([s.song || s.key,s.version||0,s.occurrence||'']);
}
