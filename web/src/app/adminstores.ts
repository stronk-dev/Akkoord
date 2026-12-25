// Beheer → Machines → Opslag van opnames, when the server has both a
// recordings machine and the S3 backend (M65): per band, and for the
// server, which of the two holds originals away from this server. The
// mode (only here, a copy, only there) stays where it was; this names the
// store. A changed choice moves a band's copies through this server.
import { t as uiText } from './i18n.ts';
import { api, esc, toast, type ApiRes } from './core.ts';
import { reauth } from './security.ts';

export interface StoresReport {
  both?:boolean; store_default?:string; store_bands?:Record<string,string>;
  s3_copies?:{id:number; remote:number; remote_bytes:number; remote_sets:number; remote_part_bytes:number; remote_media:number; remote_media_bytes:number}[];
  bands:{id:number; band:string}[];
}

async function adm<T=unknown>(method:string,path:string,body?:unknown):Promise<ApiRes<T>> {
  let r=await api<T>(method,path,body,true);
  if(r.status===403&&(r.j as {reauth?:boolean})?.reauth){
    if(!await reauth())return r;
    r=await api<T>(method,path,body,true);
  }
  return r;
}

/** The words for a choice; '' is the server without a saved choice. */
export function storeWord(choice:string, machine:string) {
  switch(choice){
  case 'machine':return uiText('stores.machine',{name:machine});
  case 's3':return uiText('stores.s3');
  case 'machine>s3':return uiText('stores.overflow',{name:machine});
  }
  return uiText('stores.unset',{name:machine});
}

const choices=['machine','s3','machine>s3'];

function select(current:string, machine:string, inherit:string|null) {
  const opts=inherit!==null?[`<option value="" ${current===''?'selected':''}>${esc(uiText('stores.likeServer',{choice:storeWord(inherit,machine)}))}</option>`]
    :current===''?[`<option value="" selected>${esc(storeWord('',machine))}</option>`]:[];
  for(const c of choices)opts.push(`<option value="${c}" ${current===c?'selected':''}>${esc(storeWord(c,machine))}</option>`);
  return `<select name="store">${opts.join('')}</select>`;
}

/** The block, or '' with one store. fixed: one band's page. */
export function storesBlock(data:StoresReport, machine:string, fixed=false, band=0) {
  if(!data.both)return '';
  const def=data.store_default||'';
  if(fixed){
    const own=data.store_bands?.[String(band)]||'';
    return `<p class="small" data-band-store>${uiText('stores.bandLine')} <b>${esc(storeWord(own||def,machine))}</b> · ${uiText(own?'beheer.ownChoice':'beheer.likeServer')}.</p>`;
  }
  const save=`<button class="sm" type="submit" hidden>${uiText('firstday.save')}</button>`;
  return `<div class="admstores" data-stores>
    <h4>${uiText('stores.title')}</h4>
    <p class="small">${esc(uiText('stores.intro',{name:machine}))}</p>
    <form class="admpl" data-store-form="0"><div><b>${uiText('uiBeheer.heleServer')}</b><span class="small">${uiText('uiBeheer.voorBandsZonderEigenKeuze')}</span></div>
      <label class="small"><span>${uiText('stores.where')}</span>${select(def,machine,null)}</label>${save}</form>
    ${data.bands.length?`<form class="admpl" data-store-form="band"><label class="small"><span>${uiText('rail.band')}</span><select name="band">${data.bands.map(b=>`<option value="${b.id}">${esc(b.band)}</option>`).join('')}</select></label>
      <label class="small"><span>${uiText('stores.whereBand')}</span><span data-store-slot></span></label>${save}</form>`:''}
    <p class="small">${uiText('stores.moves')}</p>
  </div>`;
}

/** Binds the two forms; redraw draws the storage box again. */
export function bindStores(box:HTMLElement, data:StoresReport, machine:string, session:string|undefined, redraw:()=>void) {
  const root=box.querySelector<HTMLElement>('[data-stores]');
  if(!root||!data.both)return;
  const def=data.store_default||'';
  const bind=(form:HTMLFormElement, band:()=>number, initial:()=>string)=>{
    const button=form.querySelector<HTMLButtonElement>('button[type=submit]')!;
    const field=()=>form.querySelector<HTMLSelectElement>('[name=store]')!;
    form.onchange=e=>{ if((e.target as HTMLElement).getAttribute('name')==='store')button.hidden=field().value===initial() };
    form.onsubmit=async e=>{
      e.preventDefault();
      if(button.hidden)return;
      button.hidden=true;
      const r=await adm('PUT','/api/admin/storage/store',{band:band(),store:field().value,session:session||''});
      if(!root.isConnected)return;
      if(r.ok){toast(uiText('stores.saved'));redraw()}
      else{button.hidden=false;toast(r.status===409?uiText('seal.stale'):uiText('stores.failed'))}
    };
  };
  const server=root.querySelector<HTMLFormElement>('[data-store-form="0"]');
  if(server)bind(server,()=>0,()=>def);
  const one=root.querySelector<HTMLFormElement>('[data-store-form="band"]');
  if(!one)return;
  const pick=one.querySelector<HTMLSelectElement>('[name=band]')!;
  const own=()=>data.store_bands?.[pick.value]||'';
  const show=()=>{
    one.querySelector('[data-store-slot]')!.innerHTML=select(own(),machine,def);
    one.querySelector<HTMLButtonElement>('button[type=submit]')!.hidden=true;
  };
  pick.addEventListener('change',show);
  bind(one,()=>Number(pick.value),own);
  show();
}

export const storesCSS=`.admstores{display:grid;gap:6px;margin:8px 0}.admstores h4{margin:4px 0 0}.admstores p{margin:0}`;
