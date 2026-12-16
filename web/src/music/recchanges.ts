// Compare in original audio time. Every inverse applies to a fresh copy of the
// reviewed head only. The caller must send that head's revision on save.
import type { TChapter, Span, Mark } from './timeline.ts';

export interface Chapter extends TChapter { version?: number; omit?: boolean; keep?: boolean }
export interface Edit { duration: number; chapters: Chapter[]; skips: Span[]; gain?: number; norm?: boolean }
export interface Snapshot { rev: number; author: number; name: string; at: number; edit: Edit }
export type Kind = 'added'|'removed'|'split'|'merged'|'edge'|'rename'|'link'|'skip'|'gain'|'norm'|'marks'|'omit'|'keep';
export interface Change extends Span {
  kind: Kind; key: string; from: string; to: string; delta?: number;
  restore: () => Edit;
}
export interface Review extends Change { by: Snapshot }
const ms = (s: number) => Math.round(s * 1000);
const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.end,b.end)-Math.max(a.start,b.start));
const order = (a: Span, b: Span) => a.start-b.start || a.end-b.end;
const marks = (cs: Chapter[]) => cs.flatMap(c => c.marks ?? []);
const link = (c: Chapter) => [c.song || 0,c.version || 0,c.item ?? -1].join('/');
const auto = (c: Chapter, i: number) => !c.song && c.title === 'Nummer '+(i+1);
const sameMark = (a: Mark, b: Mark) => a.t === b.t && a.label === b.label;

// Restore the skipped state only inside this interval, keeping adjoining edits.
function skipRange(skips: Span[], range: Span, on: boolean): Span[] {
  const all: Span[] = on ? [range] : [];
  for (const s of skips) {
    if (!overlap(s,range)) { all.push(s); continue }
    if (s.start < range.start) all.push({start:s.start,end:range.start});
    if (s.end > range.end) all.push({start:range.end,end:s.end});
  }
  const out: Span[] = [];
  for (const s of all.sort(order)) {
    const last = out.at(-1);
    if (last && last.end >= s.start) last.end = Math.max(last.end,s.end);
    else out.push({...s});
  }
  return out;
}

export function diff(old: Edit, head: Edit): Change[] {
  const out: Change[] = [];
  type Inverse = (copy: Edit) => void;
  function add(kind: Kind, id: string, span: Span, from: string, to: string, inverse: Inverse, delta?: number) {
    out.push({kind, key:kind+':'+id, start:span.start, end:span.end, from, to, delta, restore:() => {
      const copy = structuredClone(head);
      inverse(copy);
      copy.chapters.sort(order);
      return copy;
    }});
  }
  const a = old.chapters, b = head.chapters;
  const before = new Map<number, number>(), after = new Set<number>();
  const byID = new Map(b.map((c,i) => [c.id,i]));
  for (const [i,c] of a.entries()) {
    const j = c.id ? byID.get(c.id) : undefined;
    if (j != null) { before.set(i,j); after.add(j) }
  }
  // Old clients sometimes replaced ids. Match those chapters by time, never
  // by index (inserting a chapter must not renumber the rest of the diff).
  for (const [i,c] of a.entries()) if (!before.has(i)) {
    let best = -1, score = 0;
    for (const [j,d] of b.entries()) if (!after.has(j)) {
      const v = overlap(c,d);
      if (v>score) { best=j; score=v }
    }
    if (best>=0) { before.set(i,best); after.add(best) }
  }
  const takenA = new Set(before.keys()), takenB = new Set(after);
  const extraA = a.filter((_,k)=>!before.has(k)), extraB = b.filter((_,k)=>!after.has(k));
  const edges = new Map<string,{key:string; from:number; to:number; undo:Inverse[]}>();
  function edge(key:string, from:number, to:number, undo:Inverse) {
    if (ms(from) === ms(to)) return;
    const k=ms(from)+'/'+ms(to);
    if (!edges.has(k)) edges.set(k,{key,from,to,undo:[]});
    edges.get(k)!.undo.push(undo);
  }
  for (const [i,j] of before) {
    const x = a[i], y = b[j], id = y.id || String(y.start);
    const pieces = extraB.filter(r=>overlap(x,r)>0);
    const joined = extraA.filter(r=>overlap(y,r)>0);
    const src = [x,...joined].sort(order), dst = [y,...pieces].sort(order);
    const span = {start:Math.min(src[0].start,dst[0].start),end:Math.max(src.at(-1)!.end,dst.at(-1)!.end)};
    if (pieces.length || joined.length) {
      const ids = new Set(dst.map(c=>b.indexOf(c)));
      for(const k of ids) takenB.add(k);
      for(const c of src) takenA.add(a.indexOf(c));
      add(pieces.length?'split':'merged',id,span,src.map(c=>c.title).join(' · '),dst.map(c=>c.title).join(' · '),copy=>{
        const anchor = copy.chapters[j];
        copy.chapters = copy.chapters.filter((_,k)=>!ids.has(k));
        for (const c of src) copy.chapters.push(c===x ? {...anchor,start:x.start,end:x.end,marks:structuredClone(x.marks)} : structuredClone(c));
      });
    } else {
      for (const k of ['start','end'] as const) edge(id+k,x[k],y[k],copy=>{ copy.chapters[j][k]=x[k] });
      if (JSON.stringify(x.marks??[])!==JSON.stringify(y.marks??[])) {
        const oldMarks = marks([x]).filter(m=>!(y.marks??[]).some(z=>sameMark(z,m)));
        const newMarks = marks([y]).filter(m=>!(x.marks??[]).some(z=>sameMark(z,m)));
        for(const m of oldMarks) {
          const n=newMarks.find(z=>z.t===m.t || z.label===m.label);
          if(n) newMarks.splice(newMarks.indexOf(n),1);
          marker(m,n);
        }
        for(const m of newMarks) marker(undefined,m);
        function marker(prev?:Mark,next?:Mark) {
          const first=prev??next!, last=next??prev!;
          add('marks',id+':'+last.t,{start:Math.min(first.t,last.t),end:Math.max(first.t,last.t)},prev?.label??'',next?.label??'',copy=>{
            const c=copy.chapters[j];
            c.marks=(c.marks??[]).filter(z=>!next || !sameMark(z,next));
            if(prev)c.marks.push({...prev});
            c.marks.sort((a,b)=>a.t-b.t);
          });
        }
      }
    }
    if (x.title!==y.title && !(auto(x,i)&&auto(y,j))) add('rename',id,y,x.title,y.title,d=>{d.chapters[j].title=x.title});
    if (link(x)!==link(y)) add('link',id,y,link(x),link(y),d=>{
      Object.assign(d.chapters[j],{song:x.song,version:x.version,item:x.item});
    });
    if ((x.gain??0)!==(y.gain??0)) add('gain',id,y,String(x.gain??0),String(y.gain??0),d=>{d.chapters[j].gain=x.gain});
    for(const k of ['omit','keep'] as const) if(!!x[k]!==!!y[k]) add(k,id,y,String(!!x[k]),String(!!y[k]),d=>{d.chapters[j][k]=x[k]});
  }
  for(const [i,c] of a.entries()) if(!takenA.has(i)) add('removed',c.id||String(c.start),c,c.title,'',d=>d.chapters.push(structuredClone(c)));
  for(const [i,c] of b.entries()) if(!takenB.has(i)) add('added',c.id||String(c.start),c,'',c.title,d=>d.chapters.splice(i,1));
  // Symmetric difference of skip intervals. An inserted cut creates one
  // change regardless of the number of segments it intersects.
  const points=[...new Set([...old.skips,...head.skips].flatMap(s=>[s.start,s.end]))].sort((a,b)=>a-b);
  const spans: {start:number;end:number;on:boolean}[]=[];
  let i=0,j=0;
  for(let k=1;k<points.length;k++) {
    const start=points[k-1],end=points[k];
    while(old.skips[i]?.end<=start)i++;
    while(head.skips[j]?.end<=start)j++;
    const was=old.skips[i]?.start<=start, on=head.skips[j]?.start<=start;
    if(was===on)continue;
    const last=spans.at(-1);
    if(last && last.end===start && last.on===on)last.end=end;
    else spans.push({start,end,on});
  }
  for(const {start,end,on} of spans) {
    const undo=(d:Edit)=>{ d.skips=skipRange(d.skips,{start,end},!on) };
    const moved=edges.get(ms(start)+'/'+ms(end))??edges.get(ms(end)+'/'+ms(start));
    if(moved)moved.undo.push(undo);
    else add('skip',String(start),{start,end},String(!on),String(on),undo);
  }
  for(const {key,from,to,undo} of edges.values()) {
    add('edge',key,{start:Math.min(from,to),end:Math.max(from,to)},String(from),String(to),d=>undo.forEach(f=>f(d)),(ms(to)-ms(from))/1000);
  }
  const whole={start:0,end:head.duration};
  if((old.gain??0)!==(head.gain??0))add('gain','all',whole,String(old.gain??0),String(head.gain??0),d=>{d.gain=old.gain});
  if((old.norm!==false)!==(head.norm!==false))add('norm','all',whole,String(old.norm!==false),String(head.norm!==false),d=>{d.norm=old.norm});
  return out.sort(order);
}

// Attribute each net change to the last save that touched it.
export function review(history: Snapshot[]): Review[] {
  if(history.length<2)return [];
  const by=new Map<string, Snapshot>();
  for(let i=1;i<history.length;i++)for(const c of diff(history[i-1].edit,history[i].edit))by.set(c.key,history[i]);
  return diff(history[0].edit,history.at(-1)!.edit).map(c=>({...c,by:by.get(c.key)??history.at(-1)!}));
}

export function previewSpan(c:Span & {kind?: Kind},duration:number):Span {
  // Always hear both sides of a cut. Whole-song metadata only needs an excerpt.
  const end=c.kind==='skip'||c.kind==='edge' ? c.end+3 : Math.min(c.end+3,c.start+9);
  return {start:Math.max(0,c.start-3),end:Math.min(duration,end)};
}
export function audibleSpans({start,end}:Span,skips:Span[]):Span[] {
  const result: Span[]=[];
  for(const k of skips) {
    if(k.end<=start)continue;
    if(k.start>=end)break;
    if(k.start>start)result.push({start,end:k.start});
    start=Math.max(start,k.end);
  }
  if(start<end)result.push({start,end});
  return result;
}
