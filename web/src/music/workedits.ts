import { splitWork, type WorkItem } from './practice.ts';

type Source = Pick<WorkItem,'song'|'sheet'|'section'|'part'|'part_label'|'instrument'|'change'|'shapes'|'take'|'start'|'end'>;
export interface WorkEdit {
  action:'add'|'order'|'tick'|'note'|'remove';
  token:string;
  source?:Source;
  id?:number;
  before_note?:string;
  before_done?:boolean;
  before_ids?:number[];
  ids?:number[];
  done?:boolean;
  note?:string;
}
export interface PendingWork { edit:WorkEdit; created:number; local:number; collection?:string }
export function sameSource(a:WorkItem,b:Source){
  return !a.done && a.song===b.song && a.sheet===b.sheet && a.section===b.section &&
    (a.part||'')===(b.part||'') && (a.shapes||'')===(b.shapes||'') &&
    (!!a.shapes||(a.change||'')===(b.change||'')) && (a.take||0)===(b.take||0) && (a.take ? (a.start||0)===(b.start||0) : true);
}
export function localOverlay(initial:WorkItem[], queue:PendingWork[]) {
  let list=initial.map(w=>({...w}));
  for(const {edit:e,created,local,collection} of queue) {
    const next=()=>Math.max(0,...list.filter(w=>!w.done).map(w=>w.pos))+1;
    if(e.action==='add'){
      if(!list.some(w=>sameSource(w,e.source!)))list.push({...e.source!,id:local,created,collection,note:e.note||'',pos:next()});
    } else if(e.action==='order'){
      e.ids!.forEach((id,i)=>{const w=list.find(w=>w.id===id);if(w&&!w.done&&!w.learn)w.pos=i+1});
    } else if(e.action==='remove') list=list.filter(w=>w.id!==e.id);
    else {
      const w=list.find(w=>w.id===e.id);
      if(!w)continue;
      if(e.action==='note')w.note=e.note||'';
      if(e.action==='tick'){
        if(!e.done&&w.done&&!w.learn)w.pos=next(); // a Leerlijst song keeps the band's order
        w.done=e.done?created:undefined;
      }
    }
  }
  return list;
}
/** After an offline add, later actions (including ordering) use its server ID. */
export function replaceLocal(queue:PendingWork[],local:number,id:number) {
  const fix=(n:number)=>n===local?id:n;
  for(const {edit:e} of queue) {
    if(e.id===local)e.id=id;
    if(e.ids)e.ids=e.ids.map(fix);
    if(e.before_ids)e.before_ids=e.before_ids.map(fix);
  }
}
export function changeFor(items:WorkItem[],method:string,path:string,body:any,token:string):WorkEdit|null {
  if(method==='POST'){
    const {note,...source}=body;
    const existing=items.find(w=>sameSource(w,source));
    if(existing&&note)return {token,action:'note',id:existing.id,note,before_note:existing.note};
    return {token,action:'add',source,note};
  }
  if(method==='PUT')return {token,action:'order',ids:body.ids,before_ids:splitWork(items).open.filter(w=>!w.learn).map(w=>w.id)};
  const id=Number(path.slice(1)),item=items.find(w=>w.id===id);
  if(!item)return null;
  if(method==='DELETE')return {token,action:'remove',id,before_note:item.note,before_done:!!item.done};
  return body.done===undefined ? {token,action:'note',id,before_note:item.note,note:body.note} :
    {token,action:'tick',id,before_done:!!item.done,done:body.done};
}

/** Queue and cursor storage follow membership, not the currently selected band.
 * Switching bands keeps pending edits. A new member in the same band must never
 * inherit a previous member's queue. No owners means logout or leaving a band. */
type Membership = { slug:string; id:number; member:number; tier?:string };
export function workOwners(bands:Membership[], current?:string) {
  const allowed=new Set(bands.filter(b=>b.tier==='lid'||b.tier==='invaller')
    .map(b=>b.slug+'.'+b.id+'.'+b.member));
  if(current)allowed.add(current);
  return allowed;
}
export function staleWorkKeys(keys:string[], area:'work'|'practise', owners?:Set<string>, slug?:string) {
  const prefix='akkoord.'+area+'.';
  const scope=prefix+(slug?slug+'.':'');
  return keys.filter(k=>k.startsWith(scope)&&!owners?.has(k.slice(prefix.length)));
}

export type SyncReply = { ok:boolean; status:number; j?:any };
/** How a replay ended: done (queue empty), retry (offline or a server error),
 * conflict (the first edit needs the member), forget (no longer a member here:
 * drop the whole queue), full (local storage refused the shorter queue), abort
 * (the member or band changed meanwhile). */
export interface Replay { stop:'done'|'retry'|'conflict'|'forget'|'full'|'abort'; last:WorkItem|true|null; gone:{token:string;kind:'song'|'sheet'}[] }

/** Drop the first edit and every later edit that only makes sense after it:
 * edits on the item an offline add would have created, and its place in an order. */
export function dropFirst(queue:PendingWork[]) {
  const [first]=queue.splice(0,1);
  if(first?.edit.action!=='add')return first;
  const local=first.local;
  for(let i=queue.length-1;i>=0;i--) {
    const e=queue[i].edit;
    if(e.id===local)queue.splice(i,1);
    else {
      if(e.ids)e.ids=e.ids.filter(n=>n!==local);
      if(e.before_ids)e.before_ids=e.before_ids.filter(n=>n!==local);
    }
  }
  return first;
}

/** Replay the queue in order. A plain 404 means the song or sheet is no longer
 * in the band (deleted, or the edit came from another band's page): that edit can
 * never succeed, so it is dropped with its dependants and the rest goes on. */
export async function replayWork(queue:PendingWork[], send:(e:WorkEdit)=>Promise<SyncReply>,
  alive:()=>boolean, persist:(q:PendingWork[])=>boolean):Promise<Replay> {
  const out:Replay={stop:'done',last:null,gone:[]};
  while(queue.length){
    if(!alive())return {...out,stop:'abort'};
    const op=queue[0];
    const r=await send(op.edit);
    if(!alive())return {...out,stop:'abort'};
    if(r.ok){
      queue.shift();
      out.last=r.j?.item??true;
      if(op.edit.action==='add'&&r.j?.item)replaceLocal(queue,op.local,r.j.item.id);
    } else if(r.status===404&&r.j?.band!==false){
      dropFirst(queue);
      out.gone.push({token:op.edit.token,kind:op.edit.source?.sheet?'sheet':'song'});
    } else {
      if(r.status===0||r.status>=500)return {...out,stop:'retry'};
      if(r.status===401||r.status===403||r.status===404)return {...out,stop:'forget'};
      return {...out,stop:'conflict'};
    }
    if(!persist(queue))return {...out,stop:'full'};
  }
  return out;
}
