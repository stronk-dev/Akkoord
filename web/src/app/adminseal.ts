// Beheer → Machines → Opslag van opnames: encryption of each store that
// holds originals away from this server (the recordings machine's store,
// the S3 bucket, or both at once, each with its own keys). On by default;
// the admin may switch it off and on per store. The switch changes only
// new files; the count says what the store holds now.
import { t as uiText, tn } from './i18n.ts';
import { api, arm, esc, toast, type ApiRes } from './core.ts';
import { reauth } from './security.ts';
import { icon } from './icons.ts';

export interface SealReport {
  store:'machine'|'s3'; on:boolean; counted:boolean; running:boolean;
  sealed:number; plain:number; failed:number; unavailable?:boolean;
}

async function adm<T=unknown>(method:string,path:string,body?:unknown):Promise<ApiRes<T>> {
  let r=await api<T>(method,path,body,true);
  if(r.status===403&&(r.j as {reauth?:boolean})?.reauth){
    if(!await reauth())return r;
    r=await api<T>(method,path,body,true);
  }
  return r;
}

function countLine(e:SealReport) {
  if(e.running&&!e.counted)return uiText('seal.counting');
  if(!e.counted)return e.unavailable?uiText('seal.unavailable'):'';
  const parts=[tn('seal.sealed',e.sealed),tn('seal.plain',e.plain)];
  if(e.failed)parts.push(tn('seal.failed',e.failed));
  return `${uiText('seal.nowHolds')} ${parts.join(' · ')}${e.running?` · ${uiText('seal.counting')}`:''}`;
}

/** The block, or '' when no store holds originals away from this server.
 *  named: both stores are open, so the title names this one. */
export function sealBlock(e:SealReport|undefined, where:string, named=false) {
  if(!e)return '';
  const state=e.on
    ?(e.store==='s3'?uiText('seal.onS3'):uiText('seal.onMachine',{where}))
    :(e.store==='s3'?uiText('seal.offS3'):uiText('seal.offMachine',{where}));
  const left=e.on&&e.counted&&e.plain?` ${tn('seal.plainStay',e.plain)}`:'';
  const title=named?uiText('seal.titleOf',{where:e.store==='s3'?'S3':where}):uiText('seal.title');
  return `<div class="admseal" data-seal="${e.store}" data-on="${e.on?1:0}">
    <div class="admrow"><b class="grow">${icon(e.on?'lock':'warn')} ${esc(title)}</b>
      <span class="admpill${e.on?'':' warn'}" data-seal-state>${e.on?uiText('seal.pillOn'):uiText('seal.pillOff')}</span>
      <button type="button" class="sm" data-seal-switch>${e.on?uiText('seal.switchOff'):uiText('seal.switchOn')}</button></div>
    <p class="small" data-seal-line>${esc(state)}</p>
    <p class="small">${uiText('seal.onlyNew')}${esc(left)}</p>
    <div class="small admsealcount"><span data-seal-count aria-live="polite">${esc(countLine(e))}</span><button type="button" class="sm" data-seal-recount${e.running?' hidden':''}>${e.counted?uiText('seal.recount'):uiText('seal.count')}</button></div>
  </div>`;
}

/** Binds the switch and the recount; redraw draws the storage box again. */
export function bindSeal(box:HTMLElement, e:SealReport|undefined, session:string|undefined, redraw:()=>void) {
  if(!e)return;
  const root=box.querySelector<HTMLElement>(`[data-seal="${e.store}"]`);
  if(!root)return;
  const sw=root.querySelector<HTMLButtonElement>('[data-seal-switch]')!;
  const send=async()=>{
    sw.disabled=true;
    const r=await adm('PUT','/api/admin/storage/encryption',{on:!e.on,session:session||'',store:e.store});
    if(!root.isConnected)return;
    sw.disabled=false;
    if(r.ok){toast(e.on?uiText('seal.savedOff'):uiText('seal.savedOn'));redraw()}
    else toast(r.status===409?uiText('seal.stale'):uiText('seal.failedSave'));
  };
  // Off is the step that lowers protection: tap twice.
  sw.onclick=()=>e.on?arm(sw,uiText('seal.confirmOff'),()=>void send()):void send();
  const again=root.querySelector<HTMLButtonElement>('[data-seal-recount]');
  if(again)again.onclick=async()=>{
    again.hidden=true;
    await adm('POST','/api/admin/storage/encryption/count',{store:e.store});
    if(!root.isConnected)return;
    root.querySelector('[data-seal-count]')!.textContent=uiText('seal.counting');
    poll(root,e.store,redraw);
  };
  if(e.running)poll(root,e.store,redraw);
}

// While a count runs, look again every two seconds and redraw when done.
function poll(root:HTMLElement, store:string, redraw:()=>void) {
  const tick=async()=>{
    if(!root.isConnected)return;
    const r=await adm<{encryption?:SealReport;encryption_s3?:SealReport}>('GET','/api/admin/storage');
    if(!root.isConnected)return;
    const e=r.ok?[r.j.encryption,r.j.encryption_s3].find(x=>x?.store===store):undefined;
    if(e&&!e.running){redraw();return}
    setTimeout(tick,2000);
  };
  setTimeout(tick,2000);
}

export const sealCSS=`.admseal{border:1px solid var(--line);border-radius:10px;padding:10px 12px;margin:8px 0;display:grid;gap:4px}
.admseal p{margin:0}.admsealcount{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px}.admseal .admrow{gap:8px;align-items:center;flex-wrap:wrap}`;
