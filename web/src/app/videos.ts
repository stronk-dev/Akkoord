import { t as uiText } from './i18n.ts';
import { bindArchive } from './archiveclip.ts';
import { t as tx } from './i18n.ts';
// Standalone videos share the album uploader and playback policy. A personal
// video is visible on the musician's page only after an explicit selection.
import { api, app, esc, full, modal, onCtx, owner, settings, toast } from './core.ts';
import { videoPlayback } from './videoplay.ts';
import { addFiles, bindVideos, changed, loadNights, nightKey, nightLabel, srcOf, videoExpiry, type MItem } from './media.ts';
import { preferLowVideo, nightHref, type VideoConnection } from './mediapure.ts';
import { claimPlayback } from './playback.ts';
import { choose } from './choose.ts';
import { icon } from './icons.ts';
import { bytes } from './units.ts';

export interface ShownVideo { name: string; src: Record<string, string> }
type Scope = 'band' | 'card' | number;
interface Library { items: MItem[]; card?: number; on?: boolean; caps: { video: boolean }; used?: number; quota?: number }
interface Song { id: number; title: string; artist: string }

const css = `
.videos{container-type:inline-size;min-width:0;margin-block:14px}
.videos h3{margin:0;flex:1 1 11em}
.videos .vbar,.videos .vactions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.videos :is(button,.btn){white-space:normal;overflow-wrap:anywhere;max-width:100%;min-height:38px}
.videos .vgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,290px),1fr));gap:16px;margin-block:12px}
.videos .vitem{display:flex;flex-direction:column;gap:8px;min-width:0;overflow-wrap:anywhere;padding-bottom:12px;border-bottom:1px solid var(--line)}
.videos video{width:100%;aspect-ratio:16/9;object-fit:contain;max-height:46vh;border-radius:10px;background:#111}
.videos .vitem b{font-size:15px}
.videos .vadd{position:relative;overflow:hidden}
.videos .vadd:focus-within{outline:2px solid currentColor}
.videos .vadd input{position:absolute;inset:0;width:100%;height:100%;opacity:0;cursor:pointer}
.videos .vactions{margin-top:auto}
.videos [type=search]{max-width:100%;width:26em}
@container(max-width:500px){.videos :is(button,.btn){min-height:44px}}
`;

const player = (it:ShownVideo) => {
  const low = it.src.z && preferLowVideo(settings.lowVideo,(navigator as Navigator & {connection?:VideoConnection}).connection);
  return `<video aria-label="${esc(it.name || uiText('uiLiedjes.video'))}" controls playsinline preload="none" data-play-url="${esc(srcOf(it.src.play))}" src="${esc(srcOf(low ? it.src.z : it.src.s))}"${low ? ` data-fallback="${esc(srcOf(it.src.s))}"` : ''}${it.src.p ? ` poster="${esc(srcOf(it.src.p))}"` : ''}></video>`;
};
function players(root:HTMLElement) {
  for (const v of root.querySelectorAll('video')) {
    videoPlayback(v, v.dataset.playUrl ?? '');
    let release: (() => void) | undefined;
    v.onplay = () => { release = claimPlayback('video', () => v.pause()) };
    v.onpause = () => { release?.(); release = undefined };
    v.onerror = () => {
      const url = v.dataset.fallback;
      if (!url) { toast(tx('firstmovie.playFail'), 5000); return }
      delete v.dataset.fallback;
      const at = v.currentTime, resume = !v.paused;
      v.onloadedmetadata = () => { if (at) v.currentTime = at; if (resume) void v.play().catch(()=>{}) };
      v.src = url;
    };
  }
}

export function mountReleaseVideo(root: HTMLElement, it: ShownVideo) {
  root.innerHTML = player(it);
  players(root);
}

export function mountShown(root:HTMLElement,items:ShownVideo[]) {
  root.classList.add('videos');
  root.innerHTML = `<h3>${icon('video')} ${tx('firstmovie.videos')}</h3><div class="vgrid">${items.map(it=>`<div class="vitem">${player(it)}<b>${esc(it.name)}</b></div>`).join('')}</div>`;
  players(root);
}

const videoName = (it:MItem) => it.name || uiText('uiLiedjes.video');
const action = (id:string,label:string,pri=false) => `<button type="button" class="sm${pri?' pri':''}" data-video-action="${id}">${label}</button>`;
function tile(it:MItem,lib:Library) {
  const own = !!it.card_video, ready = it.state==='ready' && !it.warn;
  const state = it.warn ? tx('firstmovie.warn')
    : it.state==='failed' ? tx('firstmovie.error') : !ready ? tx('firstmovie.working')
    : own ? it.shown ? lib.on ? tx('firstmovie.card') : tx('firstmovie.off') : tx('firstmovie.private')
    : it.shared ? `${uiText('uiOpnames.gedeeldDoor2')} ${esc(it.uploaded_by || uiText('uiOpnames.oudLidKlein'))}` : uiText('uiOpnames.mijnUploadsAlleenJij');
  const actions:string[] = [];
  if (it.source_stream && it.src.o) actions.push(`<a class="btn sm" download href="${esc(srcOf(it.src.o) + (it.src.o.includes('?') ? '&' : '?') + 'dl=1')}">${esc(tx('archiveClip.download'))}</a>`);
  if (ready && own && lib.card) actions.push(action('show',it.shown ? tx('firstmovie.unshow') : tx('firstmovie.show'),!it.shown));
  if (ready && own && !lib.card) actions.push(`<a class="small" href="/ik/muzikantkaart">${tx('firstmovie.saveCard')}</a>`);
  if (ready && !own && !it.shared) actions.push(action('share',uiText('uiOpnames.delenMetBand'),true));
  if (ready && !own && (it.mine || !it.song)) actions.push(action('song', it.song ? uiText('uiOpnames.liedjeWijzigen') : uiText('uiOpnames.koppelenAanEenLiedje')));
  if (ready && it.mine && full()) actions.push(action('move',tx('firstmovie.move')));
  if (it.can_delete) actions.push(action('delete',tx('firstmovie.delete')));
  return `<article class="vitem" data-video-id="${it.id}">
    ${it.src.s ? player(it) : ''}<b>${esc(videoName(it))}</b><span class="small">${state} · ${bytes(it.size)}</span>${videoExpiry(it)}
    ${it.song ? `<a class="small" href="/liedjes/${it.song}">${uiText('uiOpnames.naarHetLiedje3')}</a>` : ''}
    ${it.night.day ? `<a class="small" href="${nightHref(nightKey(it.night.day,it.night.part,it.night.event))}">${esc(nightLabel(nightKey(it.night.day,it.night.part,it.night.event)))}</a>` : ''}
    <div class="vactions">${actions.join('')}</div></article>`;
}

// Mirror only actions already offered to this viewer. onCtx preserves the
// native player and text selection. Keep the song and session links native.
function videoMenu(list:HTMLElement) {
  const target = (t:HTMLElement) => t.closest('a[href]') ? null : t.closest<HTMLElement>('.vitem[data-video-id]');
  const visible = (b:HTMLButtonElement) => b.isConnected && !b.disabled && !!b.getClientRects().length && getComputedStyle(b).visibility==='visible';
  onCtx(list, t => {
    const row=target(t);
    if (!row) return null;
    return [...row.querySelectorAll<HTMLButtonElement>('.vactions button[data-video-action]')].filter(visible).map(b=>({
      action:'video-'+b.dataset.videoAction,
      label:b.textContent!.trim(),
      danger:b.dataset.videoAction==='delete',
      run:()=>{if (visible(b)) b.click(); else toast(uiText('uiOpnames.deVideoIsVeranderdOpen'))},
    }));
  }, uiText('uiLiedjes.video'), {sheet:true,pressWhen:t=>!!target(t)});
}

const mounts = new Map<HTMLElement,()=>void>();
function refresh() {
  for (const [el,load] of mounts) {
    if (!el.isConnected) mounts.delete(el);
    else if (el.getClientRects().length) load();
  }
}

export function mountVideos(root:HTMLElement,scope:Scope) {
  const account=scope==='card', song=typeof scope==='number' ? scope : 0;
  const who=owner(), url=account ? '/api/me/videos' : '/api/videos'+(song ? '?song='+song : '');
  const title=account ? (root.id==='mkVideos' ? tx('firstmovie.own') : tx('firstmovie.myVideos')) : song ? uiText('uiOpnames.videoBijDitNummer') : uiText('firstmovie.videos');
  let query='', page=1, seq=0;
  let requested=root.id==='ownVideos'?Number(/^#video-(\d+)$/.exec(location.hash)?.[1]):0;
  root.classList.add('videos');
  root.innerHTML='';
  const load=async()=>{
    const n=++seq, r=await api<Library>('GET',url,undefined,true);
    if (!root.isConnected || mounts.get(root)!==load || n!==seq || owner()!==who) return;
    if (!r.ok) {
      root.innerHTML = r.status===503 || r.status===403 ? '' : `<p class="small">${tx('firstmovie.load')}</p>`;
      return;
    }
    const lib = r.j;
    if (account && root.id==='ownVideos' && lib.quota) {
      const use=document.getElementById('ownUse');
      if (use) use.textContent=`Uploads · ${bytes(lib.used??0)} ${uiText('uiAgenda.van')} ${bytes(lib.quota)}`;
    }
    const label=scope==='band' ? uiText('firstbook.add') : tx('firstmovie.add');
    const note=account ? tx('firstmovie.intro')
      : !lib.caps.video ? uiText('uiOpnames.videoUploadenStaatUitVoor2')
      : song ? uiText('uiOpnames.voegEenUitlegOfVoorbeeld') : uiText('uiOpnames.voorUitlegCoversEnDemo');
    root.innerHTML=`<div class="vbar"><h3>${icon('video')} ${title}</h3>
      ${lib.caps.video?`<label class="btn sm pri vadd">${icon('plus')} ${label}<input type="file" accept="video/*,.mov,.mp4" multiple aria-label="${label}"></label>`:''}
      ${song ? action('link',uiText('uiOpnames.bestaandeVideoKiezen')) : ''}</div>
      <p class="small">${note}</p>${lib.items.length>12||query ? `<input type="search" aria-label="${esc(tx('firstmovie.search'))}" placeholder="${esc(tx('firstmovie.find'))}" value="${esc(query)}">` : ''}
      <div class="vlist"></div>`;
    const input=root.querySelector<HTMLInputElement>('[type=file]');
    if (input) input.onchange=()=>{
      if (input.files?.length) addFiles([...input.files],account?'video:card':`video:${song}`);
      input.value='';
    };
    const list=root.querySelector<HTMLElement>('.vlist')!;
    let wire=()=>{};
    videoMenu(list);
    const draw=()=>{
      const rows=lib.items.filter(x=>(x.name+' '+x.uploaded_by).toLocaleLowerCase().includes(query.toLocaleLowerCase().trim()));
      const max=Math.max(1,Math.ceil(rows.length/12));
      page=Math.min(max,page);
      list.innerHTML=`<div class="vgrid">${rows.slice((page-1)*12,page*12).map(it=>tile(it,lib)).join('')}</div>
        ${max>1 ? `<div class="vbar">${page>1?action('prev',tx('firstmovie.prev')):''}<span role="status">${tx('firstmovie.page', { page, max })}</span>${page<max?action('next',tx('firstmovie.next')):''}</div>` : query&&!rows.length ? `<p role="status">${tx('firstmovie.none')}</p>` : ''}`;
      players(list);
      for (const el of list.querySelectorAll<HTMLElement>('.vitem[data-video-id]')) {
        const it=rows.find(x=>x.id===Number(el.dataset.videoId));
        if (it) bindArchive(el.querySelector<HTMLElement>('.vactions')!,it,srcOf(it.src.s),refresh);
      }
      wire();
    };
    const index=requested?lib.items.findIndex(it=>it.id===requested):-1;
    if(index>=0)page=Math.floor(index/12)+1;
    draw();
    if(index>=0){
      const row=list.querySelector<HTMLElement>(`[data-video-id="${requested}"]`);
      if(row){row.tabIndex=-1;row.focus();row.scrollIntoView({block:'center'})}
      requested=0;
    }
    const search=root.querySelector<HTMLInputElement>('[type=search]');
    if(search) search.oninput=()=>{query=search.value;page=1;draw()};
    const click=async(e:MouseEvent)=>{
      const b=(e.target as HTMLElement).closest<HTMLElement>('[data-video-action]');
      if(!b || who!==owner()) return;
      const a=b.dataset.videoAction!;
      if(a==='prev'||a==='next'){page+=a==='next'?1:-1;draw();root.scrollIntoView({block:'start'});return}
      if(a==='link'){await existing(song);return}
      const it=lib.items.find(x=>x.id===Number(b.closest<HTMLElement>('[data-video-id]')?.dataset.videoId));
      if(it) await act(it,a,lib.card);
    };
    // Delegated only while there is something to act on: an empty list is text, not a control (W27, affordance).
    wire=()=>{root.onclick=root.querySelector('[data-video-action]')?click:null};
    wire();
    if (lib.items.some(x=>x.state==='processing')) setTimeout(()=>{
      if(n===seq && mounts.get(root)===load && root.isConnected && root.getClientRects().length) void load();
    },2500);
  };
  mounts.set(root,load);
  void load();
}

async function existing(song:number) {
  const r=await api<Library>('GET','/api/videos?all=1');
  if(!r.ok)return;
  const candidates=r.j.items.filter(x=>x.state==='ready'&&!x.warn&&!x.song);
  if(!candidates.length){toast(uiText('uiOpnames.erZijnGeenVideoS'));return}
  const picked=await choose(uiText('uiOpnames.bestaandeVideoKiezen'),candidates.map(x=>({id:x.id,name:videoName(x),detail:x.shared ? x.uploaded_by : tx('firstmovie.private')})));
  if(picked) await link(picked.id,song,0);
}
async function link(id:number,song:number,previous:number) {
  const r=await api('PUT',`/api/media/${id}/song`,{song,previous},true);
  toast(r.ok ? song ? uiText('uiOpnames.videoGekoppeld') : uiText('uiOpnames.liedjeLosgekoppeld') : uiText('uiOpnames.koppelenLukteNietOpenDe'));
  changed();
}

async function pickNight(it:MItem) {
  const nights=(await loadNights(true)).filter(n=>n.key!==nightKey(it.night.day,it.night.part,it.night.event));
  const pick=await choose(uiText('uiOpnames.bijWelkeAvond'), [{id:0,name:uiText('uiOpnames.datumKiezen')},...nights.map((n,i)=>({id:i+1,name:nightLabel(n.key,true)}))]);
  if(!pick)return '';
  if(pick.id) return nights[pick.id-1].key;
  const day=await modal({title: uiText('copy.datum'),field:{label:uiText('setlist.date'),type:'date',value:new Date(it.taken_at||Date.now()).toISOString().slice(0,10)},ok:uiText('uiAgenda.verder')});
  if(typeof day!=='string')return '';
  const r=await api<{events:{id:number;part:string;kind:string;place:string}[]}>('GET',`/api/planner?from=${day}&to=${day}`);
  if(!r.ok)return '';
  const at=await choose(uiText('uiOpnames.afspraakOfDagdeel'),[
    ...r.j.events.map(ev=>({id:ev.id,name:[ev.kind,ev.part,ev.place].filter(Boolean).join(' · ')})),
    {id:-1,name:uiText('uiOpnames.middagZonderAfspraak')},{id:-2,name:uiText('uiOpnames.avondZonderAfspraak')},{id:-3,name:uiText('uiOpnames.heleDagZonderAfspraak')}]);
  if(!at)return '';
  return nightKey(day,at.id>0?r.j.events.find(x=>x.id===at.id)?.part:at.id===-1?'middag':at.id===-2?'avond':'',Math.max(0,at.id));
}

async function move(it:MItem) {
  const who=owner(), band=app.me?.workspace.name||uiText('firstday.theBand');
  const choices=[{id:1,name:uiText('uiOpnames.bijEenAvond'),detail:band}];
  if(it.card_video||it.night.day)choices.unshift({id:2,name:uiText('uiOpnames.videoSVanDeBand'),detail:band});
  if(!it.card_video&&!it.shared)choices.push({id:3,name:uiText('firstcard.recordings'),detail:uiText('uiOpnames.priveBuitenDeBand')});
  const pick=await choose(tx('firstmovie.move'),choices);
  if(!pick)return;
  const to=pick.id===1?'night':pick.id===2?'band':'card', night=to==='night'?await pickNight(it):'';
  if(to==='night'&&!night)return;
  let guests=false;
  if(night && it.shared){
    const r=await api<{night:{aanhang:boolean}}>('GET',`/api/media?night=${night}`);
    if(!r.ok)return;
    guests=!!r.j.night.aanhang;
  }
  const audience=guests ? uiText('uiOpnames.ookDeAanhangKanDe') : it.shared ? uiText('uiOpnames.deVideoBlijftGedeeldMet') : uiText('uiOpnames.deVideoBlijftPriveTot');
  const destination=night ? nightLabel(night,true) : pick.name;
  if(!await modal({title:uiText('uiOpnames.videoVerplaatsen'),icon:'video',ok:uiText('setlist.move'),note:`${esc(videoName(it))} ${uiText('uiLiedjes.naar2')} ${esc(destination)}${to!=='card'?' · '+esc(band):''}. ${audience}${it.shown?` ${uiText('uiOpnames.hijVerdwijntVanJeMuzikantkaart')}`:''}${to==='card'&&it.song?` ${uiText('uiOpnames.deKoppelingMetHetLiedje')}`:''}`})||who!==owner())return;
  const r=await api('PUT',`/api/media/${it.id}/move`,{to,night,guests,from_card:!!it.card_video},true);
  toast(r.ok?`${uiText('uiOpnames.videoVerplaatstNaar')} ${destination}.`:r.j?.error==='busy'?uiText('uiOpnames.deVideoWordtNogVerwerkt'):r.status===507?uiText('uiOpnames.teWeinigOpslagruimteOpDe'):uiText('uiOpnames.verplaatsenLukteNietControleerDe'),5000);
  changed();
}
async function act(it:MItem,a:string,card?:number) {
  const who=owner(), name=esc(videoName(it));
  if(a==='move'){await move(it);return}
  if(a==='song'){
    const r=await api<Song[]>('GET','/api/songs');
    if(!r.ok)return;
    const songs=r.j.filter(x=>x.id!==it.song).map(x=>({id:x.id,name:x.title,detail:x.artist}));
    if(it.song)songs.unshift({id:0,name:uiText('uiOpnames.liedjeLoskoppelen'),detail:''});
    const pick=await choose(uiText('uiOpnames.koppelenAanEenLiedje'),songs);
    if(pick&&who===owner())await link(it.id,pick.id,it.song||0);
    return;
  }
  if(a==='share'){
    const r=await api('POST','/api/media/share',{ids:[it.id]},true);
    toast(r.ok&&r.j.shared?.includes(it.id)?uiText('uiOpnames.videoGedeeldMetDeBand'):uiText('uiLiedjes.delenLukteNiet'));
  } else if(a==='show'){
    if(!it.shown&&!await modal({title:tx('firstmovie.confirmShow'),ok:tx('firstmovie.confirm'),note:tx('firstmovie.audience', { name })}))return;
    if(who!==owner())return;
    const r=await api('PUT',`/api/me/videos/${it.id}/show`,{card:it.shown?0:card},true);
    toast(r.ok?it.shown?tx('firstmovie.removed'):tx('firstmovie.chosen'):tx('firstmovie.retry'));
  } else if(a==='delete'){
    if(!await modal({title:tx('firstmovie.deleteAsk'),ok:tx('firstmovie.deleteNow'),icon:'warn',note:tx(it.shown?'firstmovie.deleteShown':it.shared?'firstmovie.deleteShared':'firstmovie.deletePrivate', { name })})||who!==owner())return;
    const r=await api('DELETE',`${it.card_video?'/api/me/media':'/api/media'}/${it.id}`,undefined,true);
    toast(r.ok?tx('firstmovie.deleted'):tx('firstmovie.deleteError'));
  }
  refresh();
}
export function initVideos(){
  document.head.append(Object.assign(document.createElement('style'),{textContent:css}));
  bindVideos(refresh,(it,a)=>void act(it,a));
}
