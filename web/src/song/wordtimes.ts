// Word marks are private source metadata, one group per line in play order.
// Non-punctuation character positions survive widening a lyric to fit a chord.
// The checksum only detects edits. No lyrics or provider payload in this field.
import type { Cue } from './alignment.ts';

function positions(text:string) {
  const columns:number[]=[];
  let hash=2166136261;
  for (let i=0;i<text.length;i++) {
    if (/[\s\p{P}]/u.test(text[i])) continue;
    columns.push(i);
    hash=Math.imul(hash^text[i].toLowerCase().charCodeAt(0),16777619);
  }
  return {columns,key:(hash>>>0).toString(36)};
}

export function wordField(cues:Cue[]) {
  if (!cues.some(c=>c.words?.length || c.end!==undefined)) return '';
  const groups=cues.map((cue,i)=>{
    if (cue.at===undefined || (!cue.words?.length && cue.end===undefined)) return '-';
    const {columns,key}=positions(cue.text);
    const limit=Math.round(((cues[i+1]?.at??86400)-cue.at)*1000);
    const end=Math.min(limit,Math.round(((cue.end??cue.at)-cue.at)*1000));
    const marks:string[]=[];
    let n=0, last=-1;
    for (const w of cue.words||[]) {
      const ms=Math.round(w.offset*1000);
      while (n<columns.length && columns[n]<w.col) n++;
      if (n>=columns.length || (n && w.col<=columns[n-1]) || ms<0 || ms<last || ms>(end>0?end:limit)) continue;
      marks.push(n+'@'+ms);
      last=ms; n++;
    }
    return marks.length || end>0 ? [key,Math.max(0,end),...marks].join(':') : '-';
  });
  return groups.some(g=>g!=='-') ? 'Word times: '+groups.join(' ') : '';
}

export function restoreWords(cues:Cue[],field?:string) {
  const groups=field?.trim().split(/\s+/);
  if (!groups || groups.length!==cues.length) return;
  cues.forEach((c,i)=>{
    if (c.at===undefined || groups[i]==='-') return;
    const [checksum,duration,...marks]=groups[i].split(':');
    const {columns,key}=positions(c.text);
    const limit=Math.round(((cues[i+1]?.at??86400)-c.at)*1000);
    if (key!==checksum || !/^\d{1,8}$/.test(duration) || +duration>limit) return;
    const words:NonNullable<Cue['words']>=[];
    for (const mark of marks) {
      const match=/^(\d{1,6})@(\d{1,8})$/.exec(mark);
      if (!match) return;
      const col=columns[+match[1]], offset=+match[2]/1000, prev=words.at(-1);
      if (col===undefined || +match[2]>(+duration||limit) || (prev && (col<=prev.col || offset<prev.offset))) return;
      words.push({col,offset});
    }
    if (+duration) c.end=(Math.round(c.at*1000)+Number(duration))/1000;
    if (words.length) c.words=words;
  });
}
