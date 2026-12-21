// Align a run of changed lines side by side. A missing line is distinct
// from a blank one. Selecting either complete column round-trips that text.
import { lcs } from '../song/diff.ts';
export interface MergeLine { mine?:string; theirs?:string; same?:boolean }
export function mergeRows(mine:string,theirs:string):MergeLine[]{
  const a=mine.split('\n'),b=theirs.split('\n'), out:MergeLine[]=[];
  const removed:string[]=[], added:string[]=[];
  function flush(){
    for(let i=0;i<Math.max(removed.length,added.length);i++)out.push({mine:removed[i],theirs:added[i]});
    added.length=removed.length=0;
  }
  for(const step of lcs(a,b)){
    if(step.op==='-')removed.push(a[step.i]);
    else if(step.op==='+')added.push(b[step.j]);
    else {flush();out.push({mine:a[step.i],theirs:b[step.j],same:true})}
  }
  flush();
  return out;
}

export function mergeText(rows:MergeLine[], choices:ReadonlyMap<number,'mine'|'theirs'>):string|null{
  const result:string[]=[];
  for(const [i,row] of rows.entries()){
    const pick=row.same?'mine':choices.get(i);
    if(!pick)return null;
    if(row[pick]!==undefined)result.push(row[pick]);
  }
  return result.join('\n');
}
