import { api, app, esc, formDialog, may, nav, owner, toast } from './core.ts';
import { t, locale } from './i18n.ts';
import { icon } from './icons.ts';
import { chooseReleaseTake } from './bandpage.ts';
import { manageReleasePath, releaseDialog, releaseVideo, type Release, type TakeRef } from './releases.ts';
import { cleanReleaseTitle } from '../music/releasetitle.ts';
import type { MItem } from './media.ts';

export interface Draft {
  id: number; updated_at: number; created_by?: string;
  source_kind: 'file'|'take'|'video'|'recording'; source_id: number; upload_id?: number;
  fields: {
    title: string; song_id?: number; new_song?: boolean; source_name?: string; work?: string; makers?: string;
    day: string; kind: Release['kind']; audience: string; release_at?: number; premiere?: boolean;
    note?: string; replies?: string; download?: boolean; announce?: boolean; cover?: Release['cover'];
    credits?: {card?:number;member?:number;name?:string;role:string}[]; links?: string[];
  };
}
export function localDraftKey(person:boolean) { return 'releaseDraft.'+owner()+'.'+(app.me?.account ?? '')+'.'+Number(person) }
export const localDateTime = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);

export function bindReleaseDrop(root: HTMLElement, button: HTMLButtonElement, person: boolean, song?: number) {
  const valid = (e:DragEvent) => [...(e.dataTransfer?.items ?? [])].some(i => i.kind==='file' && i.type.startsWith('audio/'));
  const stop = new AbortController();
  root.addEventListener('dragover', e => { if (!button.isConnected) stop.abort(); else if (valid(e)) e.preventDefault() }, {signal:stop.signal});
  root.addEventListener('drop', e => {
    if (!button.isConnected) return stop.abort();
    if (e.defaultPrevented || !valid(e)) return;
    e.preventDefault();
    void startRelease(button,person,song,e.dataTransfer!.files[0]);
  }, {signal:stop.signal});
}

export async function startRelease(button: HTMLButtonElement, person=false, song?:number, dropped?:File) {
  if (button.disabled || !person && !may('beheer') || document.getElementById('releaseStart')) return;
  const who=owner(), url=location.href, path=person?'/api/me/releases':'/api/band/releases';
  const current=()=>who===owner() && location.href===url;
  button.disabled=true;
  const [page, saved, profile] = await Promise.all([
    api<{releases:Release[];covers?:boolean;covers_on?:boolean;public_url?:string;public_page?:string}>('GET',path),
    api<Draft[]>('GET',path+'/drafts',undefined,true),
    person ? api<{card:{on:boolean;name:string;id?:number}}>('GET','/api/me/muzikantkaart') : null
  ]);
  button.disabled=false;
  if (!current()) return;
  if (!page.ok || profile && !profile.ok) { toast(t('firstmovie.load')); return }
  const card=profile?.j.card;
  if (card?.id && !card.on) { toast(t('relfilm.card')); return }
  const existing=new Map(page.j.releases.filter(x=>x.recording && x.state!=='withdrawn' && !x.media_id && !x.video_locked).map(x=>[x.recording!,x]));
  const {dialog:d,show}=formDialog('ask');
  d.id='releaseStart'; d.className='dlg'; d.setAttribute('aria-labelledby','rsStartTitle');
  d.innerHTML=`<form><header><h2 id="rsStartTitle">${t('rs.what')}</h2><button type="button" class="ovClose" data-close>${t('firstcard.close')}</button></header>
    <div id="rsDrafts"></div><div class="rsSources">
    ${[['file','upload',t('rs.file'),t('rs.fileHint')],['take','music',person?t('rs.ownRec'):t('rs.take'),person?t('ov.own'):t('rs.takeHint')],['video','video',t('uiLiedjes.video'),t('rs.videoHint')]].map(([key,i,title,hint])=>`<button type="button" data-source="${key}">${icon(i)}<span><b>${title}</b><small>${hint}</small></span></button>`).join('')}</div>
    <input type="file" accept=".wav,.flac,.mp3,.m4a" hidden><div id="rsChoices"></div><div role="status"></div></form>`;
  document.body.append(d);
  const input=d.querySelector('input')!, status=d.querySelector<HTMLElement>('[role=status]')!, choices=d.querySelector<HTMLElement>('#rsChoices')!;
  const close=()=>{ if (d.open) d.close(); d.remove() };
  d.onclose=()=>d.remove();
  const open=(take:TakeRef)=>{
    close();
    if (!current()) return;
    const rel=!take.video && existing.get(take.id);
    if (rel && !person) { nav(manageReleasePath(rel)); return }
    void releaseDialog({...take, song:take.song??song, newCard:card && !card.on?card.name:undefined},rel||undefined,person?page.j.covers_on:page.j.covers,person?page.j.public_url:page.j.public_page,person);
  };
  let resume:Draft|undefined;
  const pick=(file?:File)=>{
    if (!file) return;
    if (!file.size || !/\.(mp3|wav|flac|m4a)$/i.test(file.name)) { status.textContent=t('rs.badFile'); input.value=''; return }
    if (resume?.fields.source_name && resume.fields.source_name!==file.name) { status.textContent=t('rs.sameFile',{name:resume.fields.source_name}); input.value=''; return }
    open({id:0, file, draft:resume, kind:person?'demo':'studio', name:cleanReleaseTitle(file.name), day:localDateTime(Date.now()).slice(0,10)});
  };
  input.onchange=()=>pick(input.files?.[0]);
  d.ondragover=e=>e.preventDefault();
  d.ondrop=e=>{e.preventDefault();e.stopPropagation();pick(e.dataTransfer?.files[0])};
  const key=localDraftKey(person), drafts=saved.ok?saved.j:[];
  let local:Draft|undefined;
  try {
    local=JSON.parse(localStorage.getItem(key) || 'null');
    if (local && Date.now()-local.updated_at < 30*86400000) drafts.unshift(local);
    else localStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
  const draw=()=>{
    d.querySelector('#rsDrafts')!.innerHTML=drafts.map((x,i)=>`<div class="rsDraft"><button type="button" data-resume="${i}">${esc(t('rs.resume',{title:x.fields.title||x.fields.source_name||t('rs.file')}))}<small>${esc([x.created_by,new Date(x.updated_at).toLocaleDateString(locale(),{day:'numeric',month:'short'})].filter(Boolean).join(' · '))}</small></button><button type="button" data-discard="${i}">${t('rs.discard')}</button></div>`).join('');
  };
  draw();
  const library=async(video:boolean)=>{
    choices.textContent=t('firstguide.loading');
    const r=await api<{items:MItem[];recordings:(TakeRef & {state:string;upload:boolean;shareable:boolean})[]}>('GET',video?person?'/api/me/videos':'/api/videos?all=1':'/api/me/recordings?library=1');
    if (!d.open || !current()) return;
    if (!r.ok) { choices.textContent=t('firstmovie.load');return }
    const rows=video?r.j.items.filter(x=>x.state==='ready' && !x.warn):r.j.recordings.filter(x=>x.upload && x.shareable && x.state!=='uploading');
    choices.innerHTML=rows.length?rows.map((x,i)=>`<button type="button" data-row="${i}">${esc(x.name||t('firstcard.recording'))}</button>`).join(''):`<p>${t(video?'rs.emptyVideo':'rs.emptyOwn')}</p><button type="button" data-source="file">${t('rs.file')}</button>`;
    choices.querySelectorAll<HTMLButtonElement>('[data-row]').forEach((el,i)=>el.onclick=()=>{
      if (!current()) return close();
      if (video) { close(); void releaseVideo(rows[i] as MItem) } else open(rows[i] as TakeRef);
    });
  };
  d.onclick=async e=>{
    const b=(e.target as HTMLElement).closest('button');
    if (!b || !current()) return;
    if (b.hasAttribute('data-close')) return close();
    if (b.dataset.discard) {
      const i=Number(b.dataset.discard), x=drafts[i];
      b.disabled=true;
      if (x===local) localStorage.removeItem(key);
      else if (!(await api('DELETE',path+'/drafts/'+x.id+'?updated_at='+x.updated_at)).ok) { b.disabled=false; status.textContent=t('rs.stale'); return }
      drafts.splice(i,1); draw(); return;
    }
    if (b.dataset.resume) {
      const x=drafts[Number(b.dataset.resume)];
      if (!x.source_id) { resume=x; input.click();return }
      open({id:x.source_id,video:x.source_kind==='video',name:x.fields.source_name||x.fields.title,day:x.fields.day,kind:x.fields.kind,draft:x});return;
    }
    if (b.dataset.source==='file') { resume=undefined;input.click();return }
    if (b.dataset.source==='video') return library(true);
    if (b.dataset.source!=='take') return;
    if (person) return library(false);
    const take=await chooseReleaseTake(new Set(existing.keys()),song,()=>input.click());
    if (take) open({...take,kind:take.live?'live':take.studio?'studio':'demo'});
  };
  show({head:d.querySelector('header')!,dirty:()=>false});
  if (dropped) pick(dropped);
}
