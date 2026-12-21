import {t as liveText} from './i18n.ts';
import {mountSceneLive} from './scenelive.ts';
// Authenticated Scene music. The release page, queue and save endpoint all
// check the audience again. A release id is never a recording id.
import { keepTravel, travelReady, travelList, travelSource } from './travel.ts';
import { api, esc, homeOnly, may, musician, onCtx, settings, setSetting } from './core.ts';
import { icon } from './icons.ts';
import { bindDemo, demoButton } from './demo.ts';
import { recommend, recButton, recLines } from './recommend.ts';
import { coverHtml, releaseKinds, saveButton, saveRelease, type Release } from './releases.ts';
import { reportButton } from './report.ts';
import { shareRelease, queueItem } from './releaseinfo.ts';
import { expand } from './nowplaying.ts';
import { clock, playQueue, queueItems } from './recplayer.ts';

export interface ListenItem extends Release { region?: string; genres?: string[] }
interface Page { offline?: boolean; items: ListenItem[]; before?: string; local?: boolean; public_discover?: boolean }
type Part = 'volg' | 'nieuw' | 'lijst' | 'eigen' | 'live';
const sections = {
  volg: ['Van wie je volgt', 'Volg een band of muzikant om hier nieuwe uitgaven te horen.'],
  nieuw: ['Nieuw op deze server', 'Geen uitgaven gevonden.'],
  lijst: ['Jouw lijst', 'Kies Bewaren bij een uitgave om die hier terug te vinden. Alleen jij ziet deze lijst.'],
  eigen: ['Van jou', 'Hier komen jouw uitgaven.'],
  live: ['', ''],
} as const;

const CSS = `
.scpage:has(#scListening){max-width:1380px;grid-template-columns:minmax(0,1fr)}
#scListening{display:grid;grid-template-columns:minmax(0,1fr);gap:22px;align-items:start}
#scListening>div{display:grid;gap:22px;min-width:0}
#scListening section{min-width:0}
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
#scListenOwn{display:grid;gap:8px}
@media(min-width:1060px){#scListening{grid-template-columns:minmax(0,1.65fr) minmax(320px,1fr);gap:26px}}
`;
function style() {
  if (!document.getElementById('listenStyle')) document.head.append(Object.assign(document.createElement('style'), { id: 'listenStyle', textContent: CSS }));
}

function travelLabel(id: number) {
  return travelSource(id) ? 'Van dit apparaat halen' : 'Bewaren voor onderweg';
}
function row(x: ListenItem, list = false, offline = false) {
  const sub = [x.band_name, !offline && x.premiere_until && x.premiere_until > Date.now() && 'Nu in première', list && travelSource(x.id) && 'Op dit apparaat', x.kind && releaseKinds[x.kind], x.duration && clock(x.duration)].filter(Boolean).join(' · ');
  const play = `<button data-play-release="${x.id}" aria-label="${esc(x.title)} afspelen">${icon('play')}</button>`;
  const keep = list ? `<button class="sm" data-travel-one>${travelLabel(x.id)}</button>` : '';
  if (offline) return `<li data-release="${x.id}"><span class="lslink"><span><b>${esc(x.title)}</b><small class="small">${esc(sub)}</small></span></span>${play}
    <button data-ls-options aria-expanded="false" aria-label="Meer voor ${esc(x.title)}">⋯</button><div class="lsoptions" hidden>${keep}</div></li>`;
  return `<li data-release="${x.id}"><a class="lslink" href="${esc(x.page)}">${coverHtml(x, 46)}
      <span><b>${esc(x.title)}</b><small class="small">${esc(sub)}</small></span></a>
    ${play}
    <button data-ls-options aria-expanded="false" aria-label="Meer voor ${esc(x.title)}">⋯</button>
    ${recLines(x)}
    ${x.mine ? '<button class="sm" style="grid-column:1/-1" data-ls-share>Delen</button>' : ''}
    <div class="lsoptions" hidden>${keep}${saveButton(x)}${recButton(x)}${x.mine ? '' : `<button class="sm" data-ls-share>${icon('link')} Delen</button>`}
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
    if (page.offline) return [{ label: 'Afspelen', icon: 'play', run: run('[data-play-release]') }, ...travel];
    const saved = li.querySelector('[data-save-release]')?.getAttribute('aria-pressed') === 'true';
    return [
      { label: 'Afspelen', icon: 'play', run: run('[data-play-release]') },
      ...travel,
      { label: 'Uitgave openen', run: run('.lslink') },
      { label: saved ? 'Uit Jouw lijst halen' : 'Bewaren', run: run('[data-save-release]') },
      ...(li.querySelector('[data-recommend]') ? [{ label: 'Aanraden', run: run('[data-recommend]') }] : []),
      { label: 'Delen', icon: 'link', run: run('[data-ls-share]') },
    ];
  }, 'Uitgave');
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
          status.textContent = `Bezig met bewaren… ${done} klaar.`;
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
      status.textContent = failed ? `${done} bewaard. Niet alles is gelukt. Controleer je verbinding en vrije ruimte of probeer het later opnieuw.` : `${done} bewaard op dit apparaat. Tot 30 dagen te beluisteren.`;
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
        ? (keep ? 'Tot 30 dagen op dit apparaat te beluisteren.' : 'Van dit apparaat gehaald.')
        : 'Bewaren is niet gelukt. Controleer je verbinding en vrije ruimte of probeer het later opnieuw.';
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
      return recommend(x, sent => { b.textContent = sent ? 'Aangeraden' : 'Aanraden' });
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
  play.textContent = `Onderweg afspelen (${count})`;
  if (page.offline) {
    page.items = travelList();
    if (!count) root.querySelector<HTMLElement>('[data-travel-status]')!.textContent = 'Geen muziek voor onderweg meer op dit apparaat.';
  }
  for (const li of root.querySelectorAll<HTMLElement>('[data-release]')) {
    const id = Number(li.dataset.release);
    const b = li.querySelector<HTMLButtonElement>('[data-travel-one]');
    if (b) b.textContent = travelLabel(id);
    const el = li.querySelector('small');
    if (el) {
      const sub = (el.textContent || '').replace(' · Op dit apparaat','');
      el.textContent = sub + (travelSource(id) ? ' · Op dit apparaat' : '');
    }
    if (page.offline && !travelSource(id)) li.remove();
  }
}

export function recentMusic(root: HTMLElement, items: ListenItem[]) {
  style();
  root.innerHTML = `<h2>Nieuw van wie je volgt</h2><ul class="lsrows">${items.map(x=>row(x)).join('')}</ul><a href="/scene/luisteren">Alles in Luisteren</a>`;
  bindList(root, { items }, 'part=volg');
}

export function showTravelOnly(main: HTMLElement) {
  style();
  document.title = 'Onderweg · Akkoord';
  const page = {items:travelList(),offline:true};
  main.innerHTML = `<section id="scListening" style="display:block;max-width:760px;margin:auto;padding:16px;overflow:auto;height:100%">
    <h1>Jouw lijst</h1><p role="status" data-travel-status>Je bent offline. Hier staan de nummers op dit apparaat.</p>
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
  document.title = 'Luisteren · Scene · Akkoord';
  const owner = musician() || homeOnly();
  const section = (part: Part) => `<section data-listen="${part}"${part === 'live' ? ' hidden' : ''}>
    <header><h2>${part==='live'?liveText('live.watch'):sections[part][0]}</h2>${part === 'nieuw' ? '<a data-discover hidden class="btn" href="/luisteren" target="_blank" rel="noopener">Openbare luisterpagina</a>' : ''}${part === 'volg' ? `<button class="pri" data-play-all hidden>${icon('play')} Alles afspelen</button>` : ''}</header>
    ${part === 'nieuw' ? `<div id="scListenFilters"><select name="region" aria-label="Regio"><option value="mijn">Mijn regio’s</option><option value="overal">Overal</option></select>
      <input type="search" name="genre" aria-label="Genre" placeholder="Alle genres" list="lsGenres" maxlength="60"><datalist id="lsGenres"></datalist>
      <select name="kind" aria-label="Soort"><option value="">Alle soorten</option>${Object.entries(releaseKinds).map(([v, label]) => `<option value="${v}">${label}</option>`).join('')}</select></div>` : ''}
    ${part === 'eigen' ? `<div id="scListenOwn">${demoButton('Iets uitbrengen')}<a href="/ik/muzikantkaart#mkChannel">Mijn uitgaven beheren</a>
      ${may('beheer') ? '<a href="/opnames">Een take van de band uitbrengen</a><a href="/band/bandpagina#uitgaven">Uitgaven en cijfers van de band</a>' : ''}</div>` : ''}
    ${part==='live'?'<div id="lsLive" hidden></div>':''}<div class="lsbody" aria-live="polite"></div></section>`;
  main.innerHTML = `<div id="scListening"><div>${section('live')}${section('volg')}${section('nieuw')}</div><div>${section('lijst')}${owner ? section('eigen') : ''}</div></div>`;
  mountSceneLive(main.querySelector<HTMLElement>('#lsLive')!,main.querySelector<HTMLElement>('[data-listen=live]')!);
  bindDemo(main);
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
        body.innerHTML = '<button>Opnieuw laden</button>';
        body.querySelector('button')!.onclick = () => load(part);
      } else {
        const next = body.querySelector<HTMLButtonElement>('[data-listen-more]')!;
        next.disabled = false;
        next.textContent = 'Opnieuw laden';
      }
      return;
    }
    const page: Page = offline ? {items:travelList(),offline:true} : res.j;
    if (prev) page.items = prev.items.concat(page.items);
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
      ${offline ? '' : '<button data-travel-all>Bewaren voor onderweg</button>'}
      <button data-travel-play hidden></button>
      <small class="small" role="status" data-travel-status>${offline ? 'Je bent offline. Hier staan de nummers op dit apparaat.' : 'Bewaar je hele lijst tot 30 dagen op dit apparaat. Eén nummer kan ook via het menu ernaast.'}</small></div>` : '';
    body.innerHTML = travel + (page.items.length ? `<ul class="lsrows">${page.items.map(x=>row(x,part==='lijst',offline)).join('')}</ul>${page.before ? '<button data-listen-more>Meer</button>' : ''}` : part==='live' ? '' : `<p class="small">${offline ? 'Nog geen muziek voor onderweg op dit apparaat.' : sections[part][1]}</p>`);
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
  addEventListener('online',refresh,{signal});
  addEventListener('offline',refresh,{signal});
  addEventListener('akkoord-travel',paint,{signal});
  for (const part of Object.keys(sections) as Part[]) void load(part);
}
