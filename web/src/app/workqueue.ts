import { t as uiText } from './i18n.ts';
import { api, band, full, load, owner, removeStored, store, toast } from './core.ts';
import { changeFor, dropFirst, localOverlay, replayWork, sameSource, type PendingWork } from '../music/workedits.ts';
import type { WorkItem } from '../music/practice.ts';

const queueKey=()=> 'akkoord.work.'+band()+'.'+owner();
const pending=()=>load<PendingWork[]>(queueKey(),[]);
const permitted=()=>!!owner()&&full();
export const overlay=(items:WorkItem[])=>permitted()?localOverlay(items,pending()):[];
let blocked='';
export function workState() {
  const q=pending();
  return {count:q.length,conflict:q.length>0&&blocked===q[0].edit.token,draft:q[0]?.edit.note};
}
function locked<T>(f:()=>Promise<T>) {
  const current=queueKey();
  const guarded=()=>permitted()&&queueKey()===current?f():Promise.resolve(null);
  return navigator.locks?navigator.locks.request(current,guarded):guarded();
}
function persist(q:PendingWork[]) {
  if(!q.length){removeStored(queueKey());return true}
  return store(queueKey(),q);
}

/** Replay the queue. A song or sheet that left the band drops its edits and
 * tells the member once; the rest of the queue still goes. Returns the last
 * item back (or true) when the queue emptied, otherwise null, and the tokens
 * of the dropped edits. */
async function flush(current:string, q:PendingWork[]) {
  const alive=()=>permitted()&&current===queueKey();
  const r=await replayWork(q,e=>api<{item:WorkItem|null;band?:boolean}>('POST','/api/practice/work/sync',e,true),alive,persist);
  if(r.gone.length&&alive())toast(uiText(r.gone.some(g=>g.kind==='song')?'uiLiedjes.werklijstLiedjeWeg':'uiLiedjes.werklijstGrepenWeg'));
  const gone=new Set(r.gone.map(g=>g.token));
  if(r.stop==='forget'){removeStored(current);return {result:null,gone}}
  if(r.stop==='full')toast(uiText('uiLiedjes.opslagVolProbeerHetOpnieuw'));
  if(r.stop==='conflict')blocked=q[0].edit.token;
  else if(r.stop==='done')blocked='';
  return {result:r.stop==='done'?r.last:null,gone};
}

export const syncWork=(discard=false)=>locked(async()=>{
  const q=pending();
  if(discard&&q.length&&q[0].edit.token===blocked) {
    dropFirst(q);blocked=''; // with the edits that only made sense after it
    if(!persist(q))return null;
  }
  const {result}=await flush(queueKey(),q);
  if(result||discard)await api('GET','/api/practice',undefined,true);
  return result;
});

export function changeWork(items:WorkItem[],method:string,path:string,body?:unknown,collection?:string) {
  return locked(async()=>{
    const key=queueKey(), q=pending(),created=Math.floor(Date.now()/1000);
    const bytes=crypto.getRandomValues(new Uint32Array(4));
    const token=[...bytes].map(n=>n.toString(16).padStart(8,'0')).join('');
    const edit=changeFor(items,method,path,body,token);
    if(!edit)return null;
    const op={edit,created,local:-(Date.now()*1024+(bytes[0]%1024)),collection};
    q.push(op);
    if(!persist(q)){toast(uiText('uiLiedjes.opslagVolDeWijzigingIs'));return null}
    const {result,gone}=await flush(key,q);
    if(!permitted()||queueKey()!==key)return null;
    if(gone.has(token))return false; // told in flush: the song or sheet left the band
    if(result){
      // Refresh the member-scoped offline copy after a successful write.
      void api('GET','/api/practice',undefined,true);
      return result;
    }
    if(!workState().count)return null;
    if(workState().conflict){toast(uiText('uiLiedjes.controleerDeWijzigingOpJe'));return null}
    toast(uiText('uiLiedjes.bewaardOpDitApparaatJe'));
    if(edit.action==='order'||edit.action==='remove')return true;
    const list=localOverlay(items,[op]);
    return list.find(w=>edit.action==='add'?sameSource(w,edit.source!):w.id===edit.id)??null;
  });
}
