// Only edit header fields. A BPM-looking lyric, a Tempo map or a time
// annotation in a section is never a tempo field.
import { lineKinds } from './parse.ts';
import { MIN_BPM, MAX_BPM, subdivisionSuffix, type Meter } from '../music/beat.ts';

const tempo = /^(tempo|bpm)$/i, time = /^(time|maat|maatsoort|time\s+signature|meter)$/i;
function header(body:string, key:RegExp, label:string, value:(current:string)=>string):string|null {
  const rows=lineKinds(body).flatMap((k,i)=>k.kind==='kv' && key.test(k.key.trim()) ? [i] : []);
  if (rows.length>1) return null;
  if (!rows.length) return label+': '+value('')+(body.match(/\r\n?|\n/)?.[0] ?? '\n')+body;
  const parts=body.split(/(\r\n?|\n)/), line=rows[0]*2;
  parts[line]=parts[line].replace(/^(\s*[^:]+:\s*)(.*?)(\s*)$/,(_,prefix,old,tail)=>prefix+value(old)+tail);
  return parts.join('');
}

export function tempoText(body:string, bpm:number):string|null {
  if (!Number.isInteger(bpm) || bpm<MIN_BPM || bpm>MAX_BPM) return null;
  return header(body,tempo,'Tempo',old=>{
    const suffix=old.match(subdivisionSuffix)?.[1];
    return suffix ? bpm+' '+suffix : String(bpm);
  });
}

/** Preserve the band tempo, including fractional and approximate markings.
 * Even a personal tap or set override must not become the written tempo. */
export function patternText(body:string, m:Meter):string|null {
  const next=header(body,time,'Maat',()=>`${m.beats}/${m.unit}`+(m.groups ? ' '+m.groups.join('+') : ''));
  if (!next) return null;
  const hasTempo=lineKinds(next).some(k=>k.kind==='kv' && tempo.test(k.key.trim()));
  if (!m.subdivision && !hasTempo) return next;
  return header(next,tempo,'Tempo',old=>{
    const base=old.replace(subdivisionSuffix,'').trimEnd();
    const suffix=m.subdivision===3 ? 'triolen' : m.subdivision===2 ? (m.unit===4 ? 'achtsten' : 'dubbel') : '';
    return [base,suffix].filter(Boolean).join(' ');
  });
}

// A band song can occur twice in succession with identical text and grips.
export function tempoKey(s:{song?:number;version?:number;key:string;occurrence?:string}) {
  return JSON.stringify([s.song || s.key,s.version||0,s.occurrence||'']);
}
