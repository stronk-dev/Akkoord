import {setFollow,type Supporter} from './volgen.ts';
import {refreshTalk} from './overleg.ts';
import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
import {t as liveText} from './i18n.ts';
import {mountSceneLive} from './scenelive.ts';
// Authenticated Scene music. The release page, queue and save endpoint all
// check the audience again. A release id is never a recording id.
import { keepTravel, travelReady, travelList, travelSource } from './travel.ts';
import { api, esc, homeOnly, may, musician, onCtx, settings, setSetting } from './core.ts';
import { icon } from './icons.ts';
import { firstStep } from './firststep.ts';
import { recommend, recButton, recLines } from './recommend.ts';
import { releaseStatus } from './releasedone.ts';
import { listenUpcoming } from './releaseupcoming.ts';
import { manageReleasePath, coverHtml, releaseKinds, saveButton, saveRelease, type Release } from './releases.ts';
import { reportButton } from './report.ts';
import { shareRelease, queueItem } from './releaseinfo.ts';
import { expand } from './nowplaying.ts';
import { clock, playQueue, queueItems } from './recplayer.ts';

export interface ListenItem extends Release { region?: string; genres?: string[] }
interface Page { supporters?:Supporter[]; offline?: boolean; items: ListenItem[]; before?: string; local?: boolean; public_discover?: boolean }
type Part = 'volg' | 'nieuw' | 'lijst' | 'eigen' | 'live';
const sections = uiTable(() => ({
  volg: [uiText('uiScene.vanWieJeVolgt'), 'publish.emptyFollow'],
  nieuw: [uiText('uiScene.nieuwOpDezeServer'), 'publish.emptyLatest'],
  lijst: [uiText('uiScene.jouwLijst'), 'publish.emptySaved'],
  eigen: [uiText('uiBand.vanJou'), 'publish.emptyOwn'],
  live: ['', ''],
} as const));

const CSS = `
#scListening{display:grid;grid-template-columns:minmax(0,1fr);gap:22px;align-items:start}
#scListening>div{display:grid;gap:22px;min-width:0}
#scListening section{min-width:0}
#scListening [data-fresh-release]{display:flex;align-items:center;gap:12px;padding:12px;border:1px solid var(--line);border-radius:14px;background:color-mix(in srgb,var(--accent,#ff744e) 9%,var(--card))}
[data-fresh-release] a{min-width:0;flex:1;color:inherit;text-decoration:none;overflow-wrap:anywhere}
[data-fresh-release] b{display:block;color:var(--accent-text);font-size:13px}
[data-fresh-release] button{flex:none}
.lsrows [data-release-status]{grid-column:1/-1;margin-top:3px}
#scListening .lsfollow{padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--card);overflow-wrap:anywhere}
#scListening .lsfollow .row{margin-top:8px;flex-wrap:wrap}
#scListening h2{margin:0;font-size:19px}
#scListening header{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:10px}
#scListening header :is(button,a){margin-left:auto}
#scListening :is(select,input,button,.btn){min-height:44px;min-width:0;max-width:100%}
#scListenFilters{display:flex;gap:6px;flex-wrap:wrap;margin:0 0 10px}
#scListenFilters>*{flex:1 1 124px}
.lsrows{list-style:none;padding:0;margin:0 0 10px;border-radius:12px;background:var(--card);border:1px solid var(--line)}
.lsrows li{display:grid;grid-template-columns:minmax(0,1fr) auto auto;gap:4px;align-items:center;padding:9px}
.lsrows li+li{border-top:1px solid var(--line)}
.lslink{display:flex;gap:10px;align-items:center;text-decoration:none;min-width:0;color:inherit}
.lslink:hover b{text-decoration:underline}
.lslink>span:last-child{min-width:0}
.lslink :is(b,small){display:block;overflow-wrap:anywhere}
.lsrows button,#scListening .lsrows button{min-width:44px;min-height:44px}
.lsrows [data-play-release]{border-radius:50%;padding:0}
.lsrows [data-ls-options]{padding:0;font-weight:700;font-size:18px;border:0;background:transparent}
.lsoptions{grid-column:1/-1;display:flex;gap:6px;flex-wrap:wrap;padding-top:6px}
.lskeep{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px}
.lskeep small{flex:1 1 152px}
.lsoptions[hidden]{display:none}
#scListenOwn{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:6px;margin-bottom:12px}
#scListenOwn .btn{min-height:44px;white-space:normal;text-align:left;overflow-wrap:anywhere;line-height:1.3}
#scListenOwn .ic{flex-shrink:0}
#scListenOwn .btn{justify-content:space-between}
.lsmanage{display:flex;align-items:center;gap:6px;flex-wrap:wrap;grid-column:1/-1}
@media(min-width:1060px){#scListening{grid-template-columns:minmax(0,1.65fr) minmax(320px,1fr);gap:26px}}
`;
function style() {
  if (!document.getElementById('listenStyle')) document.head.append(Object.assign(document.createElement('style'), { id: 'listenStyle', textContent: CSS }));
}

function travelLabel(id: number) {
  return travelSource(id) ? uiText('uiScene.vanDitApparaatHalen') : uiText('uiScene.bewarenVoorOnderweg');
}
function row(x: ListenItem, list = false, offline = false, ownList = false) {
  const sub = [x.band_name, !offline && x.premiere_until && x.premiere_until > Date.now() && uiText('uiScene.nuInPremiere'), list && travelSource(x.id) && uiText('songs.onDevice'), x.kind && releaseKinds[x.kind], x.duration && clock(x.duration)].filter(Boolean).join(' · ');
  const play = `<button data-play-release="${x.id}" aria-label="${esc(x.title)} ${uiAttribute('uiOverleg.afspelen')}">${icon('play')}</button>`;
  const keep = list ? `<button class="sm" data-travel-one>${travelLabel(x.id)}</button>` : '';
  if (offline) return `<li data-release="${x.id}"><span class="lslink"><span><b>${esc(x.title)}</b><small class="small">${esc(sub)}</small></span></span>${play}
    <button data-ls-options aria-expanded="false" aria-label="${uiAttribute('uiScene.meerVoor')} ${esc(x.title)}">⋯</button><div class="lsoptions" hidden>${keep}</div></li>`;
  const manage = x.mine ? `<a class="btn sm" href="${esc(manageReleasePath(x))}" data-manage-release>${uiText('setlist.manage')}</a>` : '';
  const share = `<button class="sm" data-ls-share>${icon('link')} ${uiText('setlist.share')}</button>`;
  const inline = x.mine && ownList;
  return `<li data-release="${x.id}"><a class="lslink" href="${esc(x.page)}">${coverHtml(x, 46)}
      <span><b>${esc(x.title)}</b><small class="small">${esc(sub)}</small></span></a>
    ${play}
    <button data-ls-options aria-expanded="false" aria-label="${uiAttribute('uiScene.meerVoor')} ${esc(x.title)}">⋯</button>
    ${recLines(x)}
    ${inline ? `${releaseStatus(x, false)}<div class="lsmanage">${manage}${share}</div>` : ''}
    <div class="lsoptions" hidden>${keep}${saveButton(x)}${recButton(x)}${inline ? '' : manage + share}
      ${x.mine ? '' : reportButton('release', x.id).replace('class="ctxi"', 'class="sm"')}</div></li>`;
}

const fetchPage = (query: string, before = '') => api<Page>('GET', '/api/scene/luisteren?' + query + '&before=' + encodeURIComponent(before), undefined, true);
// Start in the tap itself so mobile autoplay gating never costs another tap.
// Extend the active queue independently of paging through the visible list.
async function play(page: Page, query: string, id: number) {
  const items = page.items.filter(x => !!x.audio);
  const queue = items.map(queueItem);
  playQueue(queue, items.findIndex(x => x.id === id));
  expand();
  let before = page.before;
  while (before && queueItems() === queue) {
    const next = await fetchPage(query, before);
    if (!next.ok || queueItems() !== queue) return;
    queue.push(...next.j.items.filter(x => !!x.audio).map(queueItem));
    before = next.j.before;
  }
}

function bindList(root: HTMLElement, page: Page, query: string, onSave?: (x: ListenItem) => void) {
  const list = root.querySelector<HTMLElement>('.lsrows');
  if (list) onCtx(list, t => {
    const li = t.closest<HTMLElement>('li[data-release]');
    if (!li) return null;
    const run = (selector: string) => () => li.querySelector<HTMLElement>(selector)?.click();
    const keep = li.querySelector('[data-travel-one]');
    const travel = keep ? [{label:keep.textContent!, run:run('[data-travel-one]')}] : [];
    if (page.offline) return [{ label: uiText('context.play'), icon: 'play', run: run('[data-play-release]') }, ...travel];
    const saved = li.querySelector('[data-save-release]')?.getAttribute('aria-pressed') === 'true';
    return [
      { label: uiText('context.play'), icon: 'play', run: run('[data-play-release]') },
      ...travel,
      { label: liveText('publish.open'), run: run('.lslink') },
      ...(li.querySelector('[data-manage-release]') ? [{ label: uiText('setlist.manage'), run: run('[data-manage-release]') }] : []),
      { label: saved ? uiText('uiScene.uitJouwLijstHalen') : uiText('firstcard.save'), run: run('[data-save-release]') },
      ...(li.querySelector('[data-recommend]') ? [{ label: uiText('copy.recommend'), run: run('[data-recommend]') }] : []),
      { label: uiText('setlist.share'), icon: 'link', run: run('[data-ls-share]') },
    ];
  }, liveText('publish.release'));
  root.onclick = async e => {
    const b = (e.target as Element).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-travel-play')) return play({items:travelList()}, query, 0);
    if (b.hasAttribute('data-travel-all')) {
      const status = root.querySelector<HTMLElement>('[data-travel-status]')!;
      b.disabled = true;
      let done = 0, failed = 0, cursor = page.before;
      let items = page.items;
      do {
        for (const x of items) {
          if (!root.isConnected) return;
          status.textContent = `${uiText('uiScene.bezigMetBewaren')} ${done} klaar.`;
          if (!x.audio || !await keepTravel(x,true)) failed++;
          else done++;
        }
        if (!cursor) break;
        const next = await fetchPage(query,cursor);
        if (!next.ok) { failed++; break }
        items = next.j.items;
        cursor = next.j.before;
      } while (items.length);
      b.disabled = false;
      status.textContent = failed ? `${done} ${uiText('uiScene.bewaardNietAllesIsGelukt')}` : `${done} ${uiText('uiScene.bewaardOpDitApparaatTot')}`;
      updateTravel(root,page);
      return;
    }
    if (b.hasAttribute('data-play-all')) return play(page, query, 0);
    const li = b.closest<HTMLElement>('li[data-release]');
    if (!li) return;
    const x = page.items.find(x => x.id === Number(li.dataset.release));
    if (!x) return;
    if (b.hasAttribute('data-travel-one')) {
      b.disabled = true;
      const keep = !travelSource(x.id);
      const ok = await keepTravel(x,keep);
      b.disabled = false;
      root.querySelector<HTMLElement>('[data-travel-status]')!.textContent = ok
        ? (keep ? uiText('uiScene.tot30DagenOpDit') : uiText('uiScene.vanDitApparaatGehaald'))
        : uiText('uiScene.bewarenIsNietGeluktControleer');
      updateTravel(root,page);
      return;
    }
    if (b.hasAttribute('data-play-release')) return play(page, query, x.id);
    if (b.hasAttribute('data-ls-options')) {
      const options = li.querySelector<HTMLElement>('.lsoptions')!;
      options.hidden = !options.hidden;
      b.setAttribute('aria-expanded', String(!options.hidden));
    }
    if (b.hasAttribute('data-recommend')) {
      return recommend(x, sent => { b.textContent = sent ? uiText('publish.recommended') : uiText('copy.recommend') });
    }
    if (b.hasAttribute('data-ls-share')) {
      shareRelease(x);
    }
    if (b.hasAttribute('data-save-release')) {
      b.disabled = true;
      if (await saveRelease(x)) {
        b.outerHTML = saveButton(x);
        onSave?.(x);
      } else b.disabled = false;
    }
  };
}

function updateTravel(root: HTMLElement, page: Page) {
  const count = travelList().length;
  const play = root.querySelector<HTMLButtonElement>('[data-travel-play]')!;
  play.hidden = count===0;
  play.textContent = `${uiText('uiScene.onderwegAfspelen')}${count})`;
  if (page.offline) {
    page.items = travelList();
    if (!count) root.querySelector<HTMLElement>('[data-travel-status]')!.textContent = uiText('uiScene.geenMuziekVoorOnderwegMeer');
  }
  for (const li of root.querySelectorAll<HTMLElement>('[data-release]')) {
    const id = Number(li.dataset.release);
    const b = li.querySelector<HTMLButtonElement>('[data-travel-one]');
    if (b) b.textContent = travelLabel(id);
    const el = li.querySelector('small');
    if (el) {
      const sub = (el.textContent || '').replace(` ${uiText('uiScene.opDitApparaat')}`,'');
      el.textContent = sub + (travelSource(id) ? ` ${uiText('uiScene.opDitApparaat')}` : '');
    }
    if (page.offline && !travelSource(id)) li.remove();
  }
}

export function recentMusic(root: HTMLElement, items: ListenItem[]) {
  style();
  root.innerHTML = `<h2>${uiText('uiScene.nieuwVanWieJeVolgt')}</h2><ul class="lsrows">${items.map(x=>row(x)).join('')}</ul><a href="/scene/luisteren">${uiText('uiScene.allesInLuisteren')}</a>`;
  bindList(root, { items }, 'part=volg');
}

export function showTravelOnly(main: HTMLElement) {
  style();
  document.title = 'Onderweg · Akkoord';
  const page = {items:travelList(),offline:true};
  main.innerHTML = `<section id="scListening" style="display:block;max-width:760px;margin:auto;padding:16px;overflow:auto;height:100%">
    <h1>${uiText('uiScene.jouwLijst')}</h1><p role="status" data-travel-status>${uiText('uiScene.jeBentOfflineHierStaan')}</p>
    <button class="pri" data-travel-play></button><ul class="lsrows">${page.items.map(x=>row(x,true,true)).join('')}</ul></section>`;
  const panel = main.querySelector<HTMLElement>('#scListening')!;
  const paint = () => updateTravel(panel,page);
  paint();
  addEventListener('akkoord-travel',paint);
  bindList(panel,page,'part=lijst');
}

let listeningEvents: AbortController | undefined;
export function showListening(main: HTMLElement) {
  style();
  document.title = uiText('uiScene.luisterenSceneAkkoord');
  const owner = musician() || homeOnly();
  const section = (part: Part) => `<section data-listen="${part}"${part === 'live' ? ' hidden' : ''}>
    <header><h2>${part==='live'?liveText('live.watch'):sections[part][0]}</h2>${part === 'nieuw' ? `<a data-discover hidden class="btn" href="/luisteren" target="_blank" rel="noopener">${uiText('uiScene.openbareLuisterpagina')}</a>` : ''}${part === 'volg' ? `<button class="pri" data-play-all hidden>${icon('play')} ${uiText('firstchannel.play')}</button>` : ''}</header>
    ${part === 'nieuw' ? `<div id="scListenFilters"><select name="region" aria-label="${uiAttribute('firstsub.region')}"><option value="mijn">${uiText('uiScene.mijnRegioS')}</option><option value="overal">${uiText('firstguide.anywhere')}</option></select>
      <input type="search" name="genre" aria-label="${uiAttribute('uiScene.genre')}" placeholder="${uiAttribute('uiScene.alleGenres')}" list="lsGenres" maxlength="60"><datalist id="lsGenres"></datalist>
      <select name="kind" aria-label="${uiAttribute('firstday.type')}"><option value="">${uiText('uiScene.alleSoorten')}</option>${Object.entries(releaseKinds).map(([v, label]) => `<option value="${v}">${label}</option>`).join('')}</select></div>` : ''}
    ${part === 'eigen' ? `<div id="scListenOwn">
      ${may('beheer') ? `<a class="btn sm" href="/band/bandpagina#uitgaven">${liveText('publish.bandReleases')} ${icon('right')}</a>` : ''}
      <a class="btn sm" href="/ik/opnames#releases">${liveText('personalMusic.title')} ${icon('right')}</a></div>` : ''}
    ${part==='live'?'<div id="lsLive" hidden></div>':''}<div class="lsbody" aria-live="polite"></div></section>`;
  main.innerHTML = `<div id="scListening"><div><section id="lsFresh" hidden></section><div data-follow-news hidden></div>${section('live')}<section id="lsUpcoming" hidden></section>${section('volg')}${section('nieuw')}</div><div>${section('lijst')}${owner ? section('eigen') : ''}</div></div>`;
  const upcoming = main.querySelector<HTMLElement>('#lsUpcoming')!;
  void listenUpcoming(upcoming);
  mountSceneLive(main.querySelector<HTMLElement>('#lsLive')!,main.querySelector<HTMLElement>('[data-listen=live]')!);
  const field = (name: string) => main.querySelector<HTMLInputElement | HTMLSelectElement>(`#scListenFilters [name="${name}"]`)!;
  const remembered = settings.listeningFilter ?? {};
  const filters = { region: remembered.region === 'overal' ? 'overal' : 'mijn', genre: remembered.genre || '', kind: remembered.kind || '' };
  const genres = new Set<string>();
  for (const key of Object.keys(filters) as (keyof typeof filters)[]) {
    const input = field(key);
    input.value = filters[key];
    input.onchange = () => {
      filters[key] = input.value.trim();
      setSetting('listeningFilter', { ...filters });
      void load('nieuw');
    };
  }
  const news=main.querySelector<HTMLElement>('[data-follow-news]')!;
  const stopped=new Set<number>();
  let updating=false;
  function notices(supporters:Supporter[]){
    news.replaceChildren();
    for(const s of supporters){
      const off=stopped.has(s.band)&&!s.following;
      if(!s.notice&&!off)continue;
      const row=document.createElement('div');
      row.className='lsfollow';
      row.innerHTML=off?`${esc(liveText('publish.stopped',{name:s.name}))} ${liveText('follow.access')}
        <div class="row"><button data-auto-again>${liveText('follow.again')}</button></div>`:
        `<strong>${esc(liveText('follow.now',{band:s.name}))}</strong> ${liveText('follow.hear')}
         <div class="row"><button data-stop-auto>${liveText('publish.stop')}</button><button class="ghost" data-auto-ok>${liveText('follow.ok')}</button></div>`;
      row.onclick=async e=>{
        const b=(e.target as HTMLElement).closest('button');
        if(!b||b.disabled||updating)return;
        b.disabled=true;updating=true;
        if(b.hasAttribute('data-auto-ok')){
          const seen=await api('POST','/api/notices/seen',{ids:[s.notice]});
          if(seen.ok){row.remove();news.hidden=!news.childElementCount;void refreshTalk()}
        }else if(await setFollow('band',s.band,off,s.name)){
          if(off)stopped.delete(s.band);else stopped.add(s.band);
          void refreshTalk();
          await load('volg');
          news.querySelector<HTMLButtonElement>('[data-auto-again]')?.focus({preventScroll:true});
        }
        b.disabled=false;updating=false;
      };
      news.append(row);
    }
    news.hidden=!news.childElementCount;
  }
  const pages = new Map<Part, Page>();
  const revisions = new Map<Part, number>();
  const changed = (x: ListenItem) => {
    for (const p of pages.values()) for (const y of p.items) if (x.id === y.id) y.saved = x.saved;
    for (const b of main.querySelectorAll(`[data-save-release="${x.id}"]`)) b.outerHTML = saveButton(x);
    void load('lijst');
  };
  async function load(part: Part, more = false) {
    const root = main.querySelector<HTMLElement>(`[data-listen="${part}"]`);
    if (!root) return;
    const body = root.querySelector<HTMLElement>('.lsbody')!;
    const rev = (revisions.get(part) || 0) + 1;
    revisions.set(part, rev);
    const prev = more ? pages.get(part) : undefined;
    const query = new URLSearchParams(part === 'nieuw' ? { part, ...filters } : { part }).toString();
    const res = await fetchPage(query, prev?.before);
    if (part === 'lijst') await travelReady();
    if (!root.isConnected || rev !== revisions.get(part)) return;
    const offline = part === 'lijst' && !res.ok && !res.status;
    if (!res.ok && !offline) {
      if (part === 'live') return;
      if (!more) {
        body.innerHTML = `<button>${uiText('uiScene.opnieuwLaden')}</button>`;
        body.querySelector('button')!.onclick = () => load(part);
      } else {
        const next = body.querySelector<HTMLButtonElement>('[data-listen-more]')!;
        next.disabled = false;
        next.textContent = uiText('uiScene.opnieuwLaden');
      }
      return;
    }
    const page: Page = offline ? {items:travelList(),offline:true} : res.j;
    if (prev) page.items = prev.items.concat(page.items);
    if(part==='volg'&&!prev)notices(page.supporters||[]);
    if (part === 'eigen' && !more) {
      const strip = main.querySelector<HTMLElement>('#lsFresh')!;
      const fresh = page.items.find(x => x.mine && x.released_at && x.released_at > Date.now() - 7*86400000);
      strip.hidden = !fresh;
      if (fresh) {
        strip.dataset.freshRelease = String(fresh.id);
        strip.innerHTML = `${coverHtml(fresh,46)}<a href="${esc(fresh.page)}"><b>${liveText('released.fresh')}</b>${esc(fresh.title)}</a>
          <button data-ls-share>${icon('share')} ${uiText('setlist.share')}</button>`;
        strip.querySelector('button')!.onclick = () => shareRelease(fresh);
      }
    }
    pages.set(part, page);
    if (part === 'live') root.hidden = !page.items.length && root.querySelector<HTMLElement>('#lsLive')!.hidden;
    if (part === 'volg') root.querySelector<HTMLElement>('[data-play-all]')!.hidden = !page.items.length;
    if (part === 'nieuw') {
      root.querySelector<HTMLAnchorElement>('[data-discover]')!.hidden = !page.public_discover;
      field('region').disabled = !page.local;
      if (!page.local) field('region').value = 'overal';
      for (const x of page.items) for (const g of x.genres || []) genres.add(g);
      main.querySelector('#lsGenres')!.innerHTML = [...genres].sort().map(g => `<option value="${esc(g)}"></option>`).join('');
    }
    const travel = part === 'lijst' && page.items.length ? `<div class="lskeep">
      ${offline ? '' : `<button data-travel-all>${uiText('uiScene.bewarenVoorOnderweg')}</button>`}
      <button data-travel-play hidden></button>
      <small class="small" role="status" data-travel-status>${offline ? uiText('uiScene.jeBentOfflineHierStaan') : uiText('uiScene.bewaarJeHeleLijstTot')}</small></div>` : '';
    const fan=part==='volg'?page.supporters?.find(s=>s.following):undefined;
    // Nothing new without a genre or kind filter: the first day (P0-44). Whoever may
    // release gets *Breng iets uit*: the Scene header's own *Iets uitbrengen* (one door).
    const first = part === 'nieuw' && !offline && !page.items.length && !filters.genre && !filters.kind;
    const maker = !!document.querySelector('#vScene .rsSceneHead [data-release-start]');
    body.innerHTML = travel + (page.items.length ? `<ul class="lsrows">${page.items.map(x=>row(x,part==='lijst',offline,part==='eigen')).join('')}</ul>${page.before ? `<button data-listen-more>${uiText('firstday.more')}</button>` : ''}` : part==='live' ? '' : first
      ? firstStep('lsFirst', field('region').value === 'overal' ? uiText('firstStep.releasesTitle') : liveText(sections.nieuw[1]), maker ? uiText('firstStep.releasesText') : '', maker ? [{ data: 'release', label: uiText('firstStep.release'), icon: 'send', primary: true }] : [])
      : `<p class="small">${offline ? uiText('uiScene.nogGeenMuziekVoorOnderweg') : fan ? esc(liveText('follow.empty',{band:fan.name})) : liveText(sections[part][1])}</p>`);
    body.querySelector<HTMLElement>('[data-first=release]')?.addEventListener('click', () => document.querySelector<HTMLElement>('#vScene .rsSceneHead [data-release-start]')?.click());
    if (travel) updateTravel(root,page);
    const next = body.querySelector<HTMLButtonElement>('[data-listen-more]');
    if (next) next.onclick = () => { next.disabled = true; void load(part, true) };
    bindList(root, page, query, changed);
  }
  const refresh = () => {
    if (!panel.isConnected) return;
    void load('lijst');
  };
  const panel = main.querySelector<HTMLElement>('[data-listen=lijst]')!;
  function paint() {
    if (!panel.isConnected) return;
    const p = pages.get('lijst');
    if (p && panel.querySelector('[data-travel-play]')) updateTravel(panel,p);
  }
  listeningEvents?.abort();
  listeningEvents = new AbortController();
  const { signal } = listeningEvents;
  document.addEventListener('ak-follow',()=>{
    if(panel.isConnected&&!updating){void load('volg');void listenUpcoming(upcoming)}
  },{signal});
  addEventListener('online',refresh,{signal});
  addEventListener('offline',refresh,{signal});
  addEventListener('akkoord-travel',paint,{signal});
  for (const part of Object.keys(sections) as Part[]) void load(part);
}
