// Read only the timing fields of Lyricsfile 1.x block sequences. No general
// YAML evaluation, tags, aliases or implicit types. LRC/plain is authoritative
// for the text. An unsupported layout simply leaves its original timing intact.
import type { Cue } from './alignment.ts';

interface Timed { text?: string; start_ms?: number; end_ms?: number }
interface Row extends Timed { words?: Timed[] }
function scalar(s:string) {
  if (s.startsWith('"')) { try { const v=JSON.parse(s); return typeof v==='string'?v:'' } catch { return '' } }
  if (s.startsWith("'")) return s.endsWith("'")?s.slice(1,-1).replace(/''/g,"'"):'';
  return s;
}

function readRows(source:string):Row[] {
  const rows:Row[]=[];
  let indent=-1, inWords=false, active=false, row:Row|undefined, target:Timed|undefined;
  for (const line of source.split(/\r?\n/)) {
    if (!active) { if (/^lines:\s*$/.test(line)) active=true; continue }
    if (!line.trim() || /^\s*#/.test(line)) continue;
    if (/^[^\s-]/.test(line)) break;
    const m=/^( *)(- +)?(text|words|start_ms|end_ms):\s*(.*?)\s*$/.exec(line);
    if (!m) continue;
    const [,pad,dash,key,value]=m;
    if (dash && indent<0) indent=pad.length;
    if (dash && pad.length===indent) {
      row={}; target=row; rows.push(row); inWords=false;
    } else if (dash && inWords && row) {
      target={}; row.words!.push(target);
    } else if (pad.length===indent+2) {
      target=row; inWords=false;
    }
    if (!target || !row) continue;
    if (key==='words') { inWords=true; row.words=[] }
    else if (key==='text') target.text=scalar(value);
    else if ((key==='start_ms'||key==='end_ms') && /^\d{1,8}$/.test(value)) target[key]=Number(value);
  }
  return rows;
}

export function enrichTiming(cues:Cue[],source:unknown) {
  if (typeof source!=='string' || source.length>1048576) return;
  const rows=readRows(source);
  const normalize=(s:string)=>s.trim().replace(/\s+/g,' ');
  let cursor=0;
  for (const c of cues) {
    // Match in order, never borrow a timing from another repeat.
    let index=cursor;
    while (index<Math.min(rows.length,cursor+6)) {
      const row=rows[index];
      const at=row.start_ms??row.words?.[0]?.start_ms;
      if (at!==undefined && at<=86400000 && normalize(row.text||'')===normalize(c.text) &&
          (c.at===undefined || Math.abs(c.at-at/1000)<.2)) {
        cursor=index+1;
        c.at=at/1000;
        if (row.end_ms && row.end_ms>at && row.end_ms<=86400000) c.end=row.end_ms/1000;
        const words:NonNullable<Cue['words']>=[];
        let pos=0, prev=at;
        for (const w of row.words||[]) {
          const word=w.text?.trim();
          if (!word) continue;
          const col=c.text.indexOf(word,pos);
          if (col<0 || w.start_ms===undefined || w.start_ms<prev || w.start_ms>(row.end_ms??86400000)) { words.length=0; break }
          words.push({col,offset:(w.start_ms-at)/1000});
          pos=col+word.length; prev=w.start_ms;
        }
        if (words.length) c.words=words;
        break;
      }
      index++;
    }
  }
}
