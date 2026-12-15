// Small edits on a disposable import preview. Always keep chord/lyric pairs
// together and update explicit Order lists when splitting or joining sections.
import { parseSong, rowOf } from './parse.ts';
import { tokenize } from './chord.ts';
import { moveChord } from './anchor.ts';

export function editDraft(text:string, pos:number, op:'split'|'join'|'left'|'right', repeat=false) {
  const song=parseSong(text), lines=text.split('\n');
  const before=text.slice(0,pos).split('\n');
  let row=before.length-1, col=before.at(-1)!.length;
  const pairs=new Set<number>();
  for (const section of song.sections) for (const line of section.lines) {
    if (line.kind==='pair') pairs.add(rowOf.get(line)!);
  }
  if (pairs.has(row-1)) row--;
  let count=0;
  if (op==='left'||op==='right') {
    const tokens=tokenize(lines[row]);
    const target=tokens.findIndex(t=>t.chord && t.col<=col && col<=t.col+t.text.length);
    if (!pairs.has(row) || target<0) throw new Error('Zet de cursor op het akkoord dat je wilt verplaatsen.');
    const original=lines[row], words=lines[row+1];
    const to=Math.max(0,tokens[target].col+(op==='left'?-1:1));
    const moved=moveChord(original,words,target,to);
    for (const n of pairs) if (n===row || (repeat && lines[n]===original && lines[n+1]===words)) {
      lines[n]=moved.chords; lines[n+1]=moved.lyric; count++;
    }
    col=moved.col;
  } else {
    const headers=lines.flatMap((l,i)=>/^\s*\[[^\]]{1,60}\]\s*$/.test(l)?[i]:[]);
    const index=headers.findLastIndex(i=>i<=row);
    if (index<0 || headers.length!==song.sections.length || song.warnings.some(w=>w.includes('Order')))
      throw new Error('Kies een regel in een sectie met een geldige speelvolgorde.');
    const name=song.sections[index].name, prev=song.sections[index-1]?.name;
    const order=song.order.map(s=>s.toLowerCase()), slot=order.indexOf(name.toLowerCase());
    const unique=(s:string)=>order.filter(n=>n===s.toLowerCase()).length===1;
    if (order.length && (!unique(name) || (op==='join' && (!prev || !unique(prev) || order[slot-1]!==prev.toLowerCase()))))
      throw new Error('Deze sectie wordt herhaald of in een andere volgorde gespeeld. Pas eerst de speelvolgorde aan.');
    if (op==='split') {
      if (!lines.slice(headers[index]+1,row).some(l=>l.trim()) || !lines[row].trim())
        throw new Error('Kies de eerste regel van het nieuwe deel, halverwege een sectie.');
      let n=2;
      while (song.sections.some(s=>s.name.toLowerCase()===(name+' '+n).toLowerCase())) n++;
      const next=name+' '+n;
      if (next.length>60) throw new Error('Kort de sectienaam eerst in.');
      lines.splice(row,0,'','['+next+']');
      song.order.splice(slot+1,0,next);
      row+=2;
    } else {
      if (!index) throw new Error('Kies een sectie na de eerste.');
      row=headers[index];
      lines[row]='';
      song.order.splice(slot,1);
    }
    if (order.length) {
      const field=lines.findIndex(l=>/^\s*(order|volgorde)\s*:/i.test(l));
      if (field<0) throw new Error('Controleer de speelvolgorde.');
      lines[field]='Order: '+song.order.join(', ');
    }
    col=0; count=1;
  }
  return {body:lines.join('\n'),caret:lines.slice(0,row).reduce((n,l)=>n+l.length+1,0)+col,count};
}
