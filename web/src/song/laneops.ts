// Merge only identifiable changes to notation blocks. A failed match always
// leaves the source in the normal whole-song conflict workflow.
import { headRow, parseSong } from './parse.ts';
import { normWord } from '../music/instruments.ts';

interface Block { row:number; end:number; value:string; gap:boolean; before:number; order:number }
interface Piece { name:string; row:number; end:number; blocks:Map<string,Block>; sharedRows:number[]; counts:Map<string,number> }
interface Shape { shared:string; lines:string[]; sections:Piece[] }
function shape(source:string, names:readonly string[]): Shape|null {
  const song=parseSong(source,names), lines=source.split('\n'), notation=new Set<number>();
  const sections:Piece[]=[];
  for(const [i,s] of song.sections.entries()){
    const blocks=new Map<string,Block>();
    const row=headRow.get(s)??-1, end=headRow.get(song.sections[i+1])??lines.length;
    const counts=new Map<string,number>();
    let removed=0;
    for(const lane of s.lanes??[]){
      const name=normWord(lane.part), key=name+'\n'+lane.n;
      counts.set(name,lane.n+1);
      const gap=lines[lane.row-1]==='';
      const before=lane.row-row-1-removed-Number(gap);
      blocks.set(key,{row:lane.row,end:lane.end,value:lines.slice(lane.row,lane.end).join('\n'),gap,before,order:blocks.size});
      removed+=lane.end-lane.row+Number(gap);
      // Ignore the separator inserted directly before a part. All other
      // blank lines, including trailing ones, belong to the shared text.
      if(lines[lane.row-1]==='')notation.add(lane.row-1);
      for(let j=lane.row;j<lane.end;j++)notation.add(j);
    }
    const sharedRows:number[]=[];
    for(let n=row+1;n<end;n++)if(!notation.has(n))sharedRows.push(n);
    sections.push({name:s.name,row,end,blocks,sharedRows,counts});
  }
  const shared=lines.filter((_,i)=>!notation.has(i)).join('\n');
  return {shared,lines,sections};
}

export interface LaneMerge { mine:string; theirs:string; conflicts:string[]; labels:string[] }
export function mergeLanes(base:string, mine:string, theirs:string, names:readonly string[]=[]): LaneMerge|null {
  const b=shape(base,names), m=shape(mine,names), t=base===theirs?b:shape(theirs,names);
  if(!b||!m||!t || b.sections.length!==m.sections.length || b.sections.length!==t.sections.length)return null;
  if(m.shared!==b.shared && t.shared!==b.shared && m.shared!==t.shared)return null;
  const target=m.shared!==b.shared?m:t;
  const changes:{from:number;to:number;order:number;mine:string[];theirs:string[]}[]=[];
  const conflicts:string[]=[], labels:string[]=[];
  // Section name plus occurrence survives a reorder. Only use position for
  // a rename if neither name occurs elsewhere and adjacent sections align.
  function find(doc:Shape,i:number) {
    const name=b!.sections[i].name;
    const matches=doc.sections.filter(s=>s.name===name), same=b!.sections.filter(s=>s.name===name);
    if(matches.length===same.length)return matches[same.indexOf(b!.sections[i])];
    if(matches.length || same.length>1 || b!.sections.some(s=>s.name===doc.sections[i].name))return;
    if(doc.sections.some((s,j)=>j!==i&&s.name!==b!.sections[j].name))return;
    return doc.sections[i];
  }
  for(const [i,old] of b.sections.entries()){
    const a=find(m,i), z=find(t,i);
    if(!a||!z)return null;
    const here=target===m?a:z;
    // Inserting or removing a repeated part can shift its ordinals. If the
    // other editor touched that family as well, do not guess which survived.
    for(const name of new Set([...old.counts.keys(),...a.counts.keys(),...z.counts.keys()])){
      const n=old.counts.get(name)??0, x=a.counts.get(name)??0, y=z.counts.get(name)??0;
      if(Math.max(n,x,y)<2 || n===x&&n===y)continue;
      const values=(s:Piece)=>JSON.stringify([...s.blocks].filter(([key])=>key.startsWith(name+'\n')).map(([,b])=>b.value));
      if(values(a)!==values(z)&&((x!==n&&values(z)!==values(old))||(y!==n&&values(a)!==values(old))))return null;
    }
    for(const part of new Set([...old.blocks.keys(), ...a.blocks.keys(), ...z.blocks.keys()])){
      const v=old.blocks.get(part)?.value, x=a.blocks.get(part)?.value, y=z.blocks.get(part)?.value;
      if(x===v && y===v)continue;
      const label=(x??y??v)!.split(':')[0].trim()+' · '+(here.name||'Liedje');
      const clash=x!==v && y!==v && x!==y;
      if(clash)conflicts.push(label);
      labels.push(label);
      const block=here.blocks.get(part);
      const origin=block??a.blocks.get(part)??z.blocks.get(part)!;
      // Count shared rows only. A changed lyric on the same row is safe,
      // but inserting/deleting lines can make that anchor ambiguous.
      const source=block?here:a.blocks.has(part)?a:z;
      if(!block&&source.sharedRows.length!==here.sharedRows.length)return null;
      const from=block?.row??here.sharedRows[origin.before]??here.end;
      const put=(value?:string)=>value===undefined?[]:[...(!block&&origin.gap?['']:[]),...value.split('\n')];
      const single=x===v?y:x;
      changes.push({from,to:block?.end??from,order:origin.order,mine:put(clash?x:single),theirs:put(clash?y:single)});
    }
  }
  if(!changes.length)return null;
  changes.sort((a,b)=>b.from-a.from||b.to-a.to||b.order-a.order);
  const apply=(side:'mine'|'theirs')=>{
    const lines=target.lines.slice();
    for(const c of changes)lines.splice(c.from,c.to-c.from,...c[side]);
    return lines.join('\n');
  };
  return {mine:apply('mine'),theirs:apply('theirs'),conflicts,labels};
}
