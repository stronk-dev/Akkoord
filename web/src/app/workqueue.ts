import { t as uiText } from './i18n.ts';
import { api, band, full, load, owner, removeStored, store, toast } from './core.ts';
import { changeFor, localOverlay, replaceLocal, sameSource, type PendingWork } from '../music/workedits.ts';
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

async function flush(current:string, q:PendingWork[]) {
  let last:WorkItem|true|null=null;
  while(q.length&&permitted()&&current===queueKey()){
    const op=q[0];
    const r=await api<{item:WorkItem|null;band?:boolean}>('POST','/api/practice/work/sync',op.edit,true);
    if(!permitted()||current!==queueKey())return null;
    if(!r.ok){
      if(r.status===0||r.status>=500)break;
      if(r.status===401||r.status===403||r.status===404&&r.j?.band===false) {
        removeStored(current);
        return null;
      }
      blocked=op.edit.token;
      break;
    }
    blocked='';
    q.shift();
    last=r.j.item??true;
    if(op.edit.action==='add'&&r.j.item)replaceLocal(q,op.local,r.j.item.id);
    if(!persist(q)){toast(uiText('uiLiedjes.opslagVolProbeerHetOpnieuw'));return null}
  }
  return q.length?null:last;
}

export const syncWork=(discard=false)=>locked(async()=>{
  const q=pending();
  if(discard&&q.length&&q[0].edit.token===blocked) {
    q.shift();blocked='';
    if(!persist(q))return null;
  }
  const result=await flush(queueKey(),q);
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
    const result=await flush(key,q);
    if(!permitted()||queueKey()!==key)return null;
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
