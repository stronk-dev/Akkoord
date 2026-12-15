import type { Change } from './estimate.ts';

export interface Progression {
  name:string;
  chords:string[];
  starts:number[]; // indices in changes, not timestamps
}

// Look for recurring progressions, never assign musical roles from harmony
// alone. Compare relative intervals so the same passage may change tempo.
export function progressions(changes:Change[]):Progression[] {
  const candidates:Omit<Progression,'name'>[]=[];
  for (let size=3;size<=8 && 2*size<=changes.length;size++) {
    const groups=new Map<string,number[]>();
    for (let i=0;i+size<=changes.length;i++) {
      const chords=changes.slice(i,i+size).map(c=>c.chord);
      if (new Set(chords).size<3) continue;
      // Do not call two copies of a shorter loop a new progression.
      if (chords.some((_,j)=>j>=3 && size%j===0 && chords.every((ch,k)=>ch===chords[k%j]))) continue;
      const key=chords.join(' ');
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key)!.push(i);
    }
    const span=(i:number)=>changes[i+size-1].at-changes[i].at;
    for (const [key,indices] of groups) {
      if (indices.length<2) continue;
      // A few representative rhythms per symbol sequence bound work even
      // for recordings that repeat the same loop for many minutes.
      const variants:number[][]=[];
      for (const i of indices) {
        const duration=span(i);
        if (duration<1.5) continue;
        const hits=variants.find(list=>{
          const j=list[0], scale=duration/span(j);
          if (scale<.6 || scale>1.67) return false;
          for (let k=1;k<size-1;k++) {
            const expected=(changes[j+k].at-changes[j].at)*scale;
            if (Math.abs(changes[i+k].at-changes[i].at-expected)>Math.max(.4,duration*.08)) return false;
          }
          return true;
        });
        if (hits) {
          if (i>=hits.at(-1)!+size) hits.push(i);
        } else if (variants.length<6) variants.push([i]);
      }
      for (const starts of variants) if (starts.length>1) candidates.push({chords:key.split(' '),starts});
    }
  }

  // A three-chord prefix often recurs more frequently than the full
  // phrase. Prefer a repeated longer progression when available.
  const score=(c:typeof candidates[number])=>c.chords.length*(c.starts.length-1)*(c.chords.length===3 ? .5 : 1);
  candidates.sort((a,b)=>score(b)-score(a) || a.starts[0]-b.starts[0]);
  const used=new Set<number>(), found:Progression[]=[];
  for (const c of candidates) {
    const starts=c.starts.filter(i=>c.chords.every((_,j)=>!used.has(i+j)));
    if (starts.length<2) continue;
    for (const i of starts) c.chords.forEach((_,j)=>used.add(i+j));
    found.push({name:'',chords:c.chords,starts});
    if (found.length===8) break;
  }
  return found.sort((a,b)=>a.starts[0]-b.starts[0])
    .map((group,i)=>({...group,name:'Schema '+String.fromCharCode(65+i)}));
}
