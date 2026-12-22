import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// Podiumplan (Band → Podiumplan, /band/podiumplan; the old /band/podium lands there): the band's stage plot (positions on a grid:
// instruments, mics, monitors, DI, power) and input list (channel, source,
// mic/DI, stand, notes). Printable, and shareable with the sound engineer by
// a read-only token link (/optreden/<token>, the one gig link; old /podiumplan/<token> links redirect there: the plot only, no lyrics, no
// member contacts; revocable). A gig follows the band plan until edited.

import { t } from './i18n.ts';
import { esc, api, app, toast, copy, full, arm, on, may } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { lineupFill, nudge, roleKind, type Item } from './stagefill.ts';
import { stageInputs, channelsFor, type Input, type Ref } from './stageinputs.ts';

interface Body { items: Item[]; inputs: Input[]; note?: string; auto?:boolean; removed?:Ref[]; house?:boolean }
interface Plan { body:Body; rev:number; band_rev:number; own:boolean; day:string; links?:Link[]; fill:Body }
interface Link { ref: string; by: string; created_at: number }

export const KINDS: [string, string][] = uiTable(() => ([['zang', uiText('family.vocals')], ['gitaar', uiText('instrument.guitar')], ['bas', uiText('landing.whoBas')], ['drums', uiText('instrument.drums')], ['toetsen', uiText('family.keys')], ['blazers', uiText('family.wind')],
  ['mic', uiText('live.mic')], ['monitor', 'Monitor'], ['di', 'DI'], ['versterker', uiText('plot.amp')], ['stroom', uiText('plot.power')], ['overig', uiText('plot.other')]]));
// Older plots may still have hand-positioned instruments. Keep their labels
// and positions, but add players through the band's line-up only.
const nameOf=(k:string)=>KINDS.find(([kind])=>k===kind)?.[1]??k;
const gear=new Set(['mic','monitor','di','versterker','stroom','overig']);
const gigDate=()=>day?new Date(day+'T12:00').toLocaleDateString(locale(),{dateStyle:'long'}):'';

let body: Body = { items: [], inputs: [] }, rev = 0, links: Link[] = [], sel = -1, host: HTMLElement | null = null;
let saveT = 0, saving: Promise<void> | null = null, dirty = false, fresh = '';
let lineup:Body={items:[],inputs:[]}, event='', day='', own=false, bandRev=0, preview=false;
const endpoint=()=>'/api/stageplot'+(event?'?event='+encodeURIComponent(event):'');

const CSS_ID = 'bPlot';
/** Editing and sharing the plan is a lid's (the band's setup); an invaller reads and prints it. */
const editable = () => may('beheer');

export async function showPlot(el: HTMLElement) {
  let box = el.querySelector<HTMLElement>('#' + CSS_ID);
  if (!box) { box = Object.assign(document.createElement('div'), { id: CSS_ID, className: 'ppwrap' }); el.append(box); bind(box) }
  if (!document.getElementById('ppCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'ppCss', textContent:
    '.ppstart{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.ppstart button{min-height:44px}' }));
  for (const c of el.children) (c as HTMLElement).hidden = c !== box;
  if (saving) await saving;
  if (dirty) await save();
  event = new URLSearchParams(location.search).get('event') ?? '';
  fresh=''; preview=false; host = box;
  box.innerHTML=`<p>${uiText('uiOpnames.podiumplanLaden')}</p>`;
  document.title = t('bandtab.podium') + ' · Akkoord';
  if (!app.me || !full()) { box.innerHTML = `<h2>${uiText('bandtab.podium')}</h2><p>${uiText('uiOpnames.hetPodiumplanIsVanDe')}</p>`; return }
  await load();
}
export function hidePlot(el: HTMLElement) {
  const b = el.querySelector<HTMLElement>('#' + CSS_ID);
  if (b) b.hidden = true;
  host = null;
}

let loadId=0;
function apply(p:Plan) {
  body={...p.body,items:p.body.items??[],inputs:p.body.inputs??[]};
  rev=p.rev; links=p.links??[]; day=p.day; own=p.own; bandRev=p.band_rev;
  lineup={items:p.fill.items??[],inputs:p.fill.inputs??[]};
  sel=-1; dirty=false; preview=false;
  draw();
}
async function load() {
  const id=++loadId;
  const r=await api<Plan>('GET',endpoint());
  if (id!==loadId || dirty || saving || !host) return;
  if (!r.ok) { host.innerHTML=`<p>${uiText('uiOpnames.hetPodiumplanKonNietGeladen')}</p>`; return }
  apply(r.j);
}

function spot(it:Item) {
  const roles=it.roles??[], numbers=channelsFor(body.inputs,it.anchor??0,roles);
  return `<b>${esc(it.l)}</b> <span class="pproles">${esc(roles.join(' · '))}</span>${numbers?' <span>'+esc(uiText(numbers.includes(',')?'plot.channels':'plot.channel',{numbers}))+'</span>':''}`;
}
function itemHtml(it: Item, i: number) {
  const label=it.k==='persoon'?spot(it):it.l?`<b>${esc(nameOf(it.k))}</b>${esc(it.l)}`:esc(nameOf(it.k));
  return `<div class="ppit k-${esc(it.k)}${it.out?' ppout':''}${i === sel ? ' sel' : ''}" data-it="${i}"${editable() ? ` tabindex="0" role="button" aria-label="${esc([nameOf(it.k),it.l,...it.roles??[]].filter(Boolean).join(' '))}, ${uiAttribute('plot.drag')}"` : ''} style="left:${it.x}%;top:${it.y}%">${label}</div>`;
}

function peopleHtml() {
  const people=body.items.filter(i=>i.k==='persoon');
  return people.length ? `<section class="pppeople"><h3>${uiText('uiOpnames.perPersoon')}</h3>${people.map(it=>`<div>${it.out?`<del>${spot(it)}</del> ${uiText('uiOpnames.nietDezeAvond')}`:spot(it)}${it.for?` ${uiText('uiOpnames.voor')} `+esc(it.for):''}${it.omitted?.length?` · <del>${esc(it.omitted.join(' · '))}</del> ${uiText('uiOpnames.nietDezeAvond2')}`:''}${it.monitor?' · Monitor '+esc(it.monitor):''}</div>`).join('')}</section>`:'';
}
function gridHtml() { return `<div class="${body.auto?'ppcanvas':''}">${peopleHtml()}<div class="ppgrid" id="ppGrid" aria-label="${uiAttribute('uiOpnames.podiumPubliekOnderaan')}">${body.items.map(itemHtml).join('')}</div><div class="ppfront">${uiText('copy.audience')}</div></div>` }

function inputsHtml(edit: boolean) {
  const fields = [['ch',uiText('uiOpnames.kanaal')],['src',uiText('uiLiedjes.bron')],['who',uiText('plot.who')],['mic',uiText('plot.mic')],['stand',uiText('plot.stand')],['note',uiText('uiOpnames.opmerking')]] as const;
  const drums=body.inputs.some(l=>l.src_ref && roleKind(l.src_ref.role)==='drums');
  const house=edit && drums?`<label class="small"><input type="checkbox" id="ppHouse" ${body.house?'checked':''}> ${uiText('copy.drumMics')}</label>`:body.house?`<p>${uiText('copy.drumMics')}.</p>`:'';
  return `${house}<table class="pptab"${edit?' id="ppIn"':''}><thead><tr>${fields.map(([,label])=>`<th>${label}</th>`).join('')}${edit?'<th></th>':''}</tr></thead><tbody>${body.inputs.map((x,i)=>`<tr data-in="${i}" class="${x.out?'ppout':''}">${fields.map(([f,label])=>{
    const value=esc(String(x[f]||''));
    const attr=f==='ch'?'type="number" min="0" max="256"':`maxlength="${f==='note'?120:f==='stand'||f==='who'?40:60}"`;
    return `<td class="${f}"><span class="ppfield" aria-hidden="true">${esc(label)}</span>${edit && !(f==='who' && x.src_ref)?`<input ${attr} data-f="${f}" value="${value}" placeholder="${label}" aria-label="${label}">`:value}</td>`;
  }).join('')}${edit?`<td><button class="sm" data-p="rmin" aria-label="${esc(uiText('plot.remove',{number:x.ch||i+1}))}">${icon('x')}</button></td>`:''}</tr>`).join('')}</tbody></table>
  ${edit?`<button class="sm" data-p="addin">${icon('plus')} ${uiText('uiOpnames.kanaal')}</button>`:''}`;
}

function gigHtml() {
  if (!event) return '';
  return `<div class="ppstart"><span><b>${uiText('uiOpnames.optreden')} ${esc(gigDate())}</b> · ${own?uiText('uiOpnames.alleenVoorDitOptreden'):editable()?uiText('uiOpnames.wijzigingenGeldenAlleenVoorDit'):uiText('uiOpnames.volgtHetBandplan')}</span>
    <a href="/afspraak/${encodeURIComponent(event)}">${uiText('uiOpnames.naarDeAfspraak')}</a>
    ${editable() && own?`<button class="sm" data-p="reset">${uiText('uiOpnames.terugNaarHetBandplan')}</button>`:''}</div>`;
}

/** An invaller's view: the plan as it is, to read and print. */
function readHtml() {
  return `<div class="row"><h2>${icon('layout')} ${t('bandtab.podium')}</h2><span class="sp"></span><button data-p="print">${icon('page')} ${uiText('songs.print')}</button></div>
    ${gigHtml()}<p class="small">${uiText('uiOpnames.zoStaanWeOpHet')}</p>
    ${body.items.length ? gridHtml() : `<p class="small">${uiText('uiOpnames.nogGeenPosities')}</p>`}
    <h3>${uiText('uiOpnames.inputlijst')}</h3>${body.inputs.length ? inputsHtml(false) : `<p class="small">${uiText('uiOpnames.nogGeenKanalen')}</p>`}
    ${body.note ? `<h3>${uiText('uiOpnames.voorDeTechniek')}</h3><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}`;
}

function draw() {
  if (!host) return;
  if (!editable()) { host.innerHTML = readHtml(); return }
  const it = body.items[sel];
  const converting = body.items.some(i=>i.l && !['monitor','mic','stroom','versterker','di'].includes(i.k));
  const offer = !body.auto && lineup.items.length && editable();
  host.innerHTML = `<div class="row"><h2>${icon('layout')} ${t('bandtab.podium')}</h2><span class="sp"></span><span class="small" id="ppState">${rev ? uiText('livepub.saved') : bandRev ? uiText('plot.base') : uiText('firstday.emptySet')}</span><button data-p="print">${icon('page')} ${uiText('songs.print')}</button></div>
    <div id="ppGig">${gigHtml()}</div>
    ${offer?`<div class="ppstart" id="ppStart"><span><b>${uiText('uiOpnames.beginMetJullieBezetting')}</b> · ${uiText('plot.count',{people:lineup.items.length,channels:lineup.inputs.length})}</span>
    ${converting && !preview?`<button class="sm" data-p="preview">${uiText('uiOpnames.omzettenNaarPersonen')}</button>`:`${preview?`<p>${uiText('uiAgenda.voorbeeld')} ${lineupFill(lineup.items,body.items).map(i=>esc([i.l||nameOf(i.k),...i.roles??[]].join(' · '))).join(' / ')}${uiText('uiOpnames.handmatigeKanalenBlijvenStaan')}</p><button class="sm" data-p="cancel">${uiText('firstsub.cancel')}</button>`:''}
      <button class="pri sm" data-p="fill">${icon('people')} ${uiText('uiOpnames.bezettingNeerzetten')}</button>`}</div>`:!body.items.length?`<p class="small">${uiText('uiOpnames.kiesEerstRollenInBand')}</p>`:''}
    <p class="small">${uiText('uiOpnames.sleepEenPositieOfVerplaats')}</p>
    <div class="pppal" role="group" aria-label="${uiAttribute('firstbook.add')}">${KINDS.filter(([k])=>gear.has(k)).map(([k, l]) => `<button class="sm" data-add="${k}">${icon('plus')} ${l}</button>`).join('')}</div>
    ${gridHtml()}
    <div class="row" id="ppSel">${it?.k==='persoon'?`<b>${esc(it.l)}</b><label>${uiText('uiOpnames.monitor')} <input id="ppMonitor" maxlength="100" value="${esc(it.monitor)}" placeholder="${uiAttribute('uiOpnames.mix1MeerZang')}"></label>`:it ? `<b>${esc(nameOf(it.k))}</b><label class="small">${uiText('uiOpnames.label')} <input id="ppLabel" maxlength="40" value="${esc(it.l ?? '')}" placeholder="${uiAttribute('uiOpnames.annaMon1')}"></label><button class="sm" data-p="rm">${icon('x')} ${uiText('firstbook.remove')}</button>` : `<span class="small">${uiText('uiOpnames.tikEenPositieAanOm')}</span>`}</div>
    <h3>${uiText('uiOpnames.inputlijst')}</h3>${inputsHtml(true)}
    <label class="small">${uiText('uiOpnames.voorDeTechniek')}<textarea id="ppNote" rows="3" maxlength="1000" placeholder="${uiAttribute('uiOpnames.monitormixenBacklineAankomsttijd')}">${esc(body.note ?? '')}</textarea></label>
    ${event ? `<p>${uiText('uiOpnames.deelDitPlanViaDe')} <a href="/afspraak/${encodeURIComponent(event)}">${uiText('uiOpnames.briefingVanDitOptreden')}</a>.</p>` : `<h3>${uiText('uiOpnames.delenMetDeGeluidsman')}</h3><p class="small">${uiText('uiOpnames.opDeLinkStaanVoornamen')}</p>
    <ul class="pplinks">${links.map(l => `<li><span>${icon('link')} ${uiText('uiAgenda.linkVan')} ${esc(l.by || 'onbekend')}, ${new Date(l.created_at * 1000).toLocaleDateString(locale())}</span><button class="sm" data-p="revoke" data-ref="${esc(l.ref)}">${uiText('firstchannel.withdraw')}</button></li>`).join('') || `<li class="small">${uiText('uiAgenda.nogGeenLinks')}</li>`}</ul>
    ${fresh ? `<p class="row"><input id="ppUrl" readonly value="${esc(fresh)}" aria-label="${uiAttribute('uiAgenda.nieuweLink')}"><button class="sm" data-p="copy">${icon('copy')} ${uiText('gigsub.copy')}</button></p><p class="small">${uiText('uiAgenda.dezeLinkZieJeMaar')}</p>` : ''}
    <button data-p="link" data-tour="techniek-link">${icon('link')} ${uiText('uiOpnames.nieuweLinkVoorDeTechniek')}</button>`}`;
}

function queueSave() {
  dirty = true;
  const st = host?.querySelector('#ppState'); if (st) st.textContent = uiText('setlist.pending');
  clearTimeout(saveT); saveT = window.setTimeout(() => { void save() }, 500);
}
async function save() {
  if (saving) { await saving; if (!dirty) return }
  dirty = false;
  saving = (async () => {
    const r = await api<any>('PUT', endpoint(), { body, rev, band_rev:bandRev });
    if (r.ok) { rev = r.j.rev; bandRev=r.j.band_rev; own=r.j.own;
      const gig=host?.querySelector('#ppGig'); if (gig) gig.innerHTML=gigHtml(); links = r.j.links ?? links; const st = host?.querySelector('#ppState'); if (st) st.textContent = uiText('livepub.saved') }
    else if (r.status === 409) { toast(uiText('uiOpnames.iemandAndersPasteHetPodiumplan'), 5000, 'shake'); apply(r.j.current) }
    else { dirty = true; toast(uiText('firstday.failedSave'), 4000, 'shake') }
  })();
  await saving; saving = null;
}

const clamp = (v: number) => Math.max(2, Math.min(98, Math.round(v * 2) / 2));

function bind(box: HTMLElement) {
  box.addEventListener('click', async e => {
    const t = e.target as HTMLElement;
    if (!editable()) { if (t.closest('[data-p="print"]')) printPlot(); return }
    const add = t.closest<HTMLElement>('[data-add]')?.dataset.add;
    if (add) {
      // New positions fan out a little so they don't stack.
      const n = body.items.length;
      body.items.push({ k: add, x: clamp(50 + ((n % 5) - 2) * 8), y: clamp(50 + (Math.floor(n / 5) % 3 - 1) * 12) });
      sel = body.items.length - 1; draw(); queueSave(); return;
    }
    const it = t.closest<HTMLElement>('[data-it]');
    if (it && !moved) { sel = +it.dataset.it!; draw(); box.querySelector<HTMLElement>(`[data-it="${sel}"]`)?.focus(); return }
    const p = t.closest<HTMLElement>('[data-p]')?.dataset.p;
    switch (p) {
      case 'preview': preview=true; draw(); break;
      case 'cancel': preview=false; draw(); break;
      case 'fill': if (!body.auto && lineup.items.length) {
        body.items=lineupFill(lineup.items,body.items); body.inputs=stageInputs(lineup.inputs,body.inputs);
        body.auto=true; preview=false; sel=-1; draw(); queueSave();
      } break;
      case 'reset': {
        arm(t.closest<HTMLButtonElement>('[data-p]')!, uiText('uiOpnames.eigenPlanVerwijderen'), async ()=>{
          if (saving) await saving;
          if (!own || dirty) return;
          const r=await api<any>('PUT',endpoint(),{reset:true,rev});
          if (r.ok) apply(r.j);
          else { if (r.status===409) apply(r.j.current); toast(uiText('uiOpnames.hetPlanKonNietWorden')) }
        }); break;
      }
      case 'rm': if (sel >= 0) { body.items.splice(sel, 1); sel = -1; draw(); queueSave() } break;
      case 'addin': body.inputs.push({ ch: Math.max(0, ...body.inputs.map(x => x.ch)) + 1 }); draw(); queueSave(); box.querySelector<HTMLInputElement>('#ppIn tbody tr:last-child [data-f=src]')?.focus(); break;
      case 'rmin': { const i = +t.closest<HTMLElement>('[data-in]')!.dataset.in!; const ref=body.inputs[i].src_ref; if (ref) (body.removed??=[]).push(ref); body.inputs.splice(i, 1); draw(); queueSave() } break;
      case 'print': printPlot(); break;
      case 'link': {
        const r = await api<{ url: string; ref: string }>('POST', '/api/stageplot/links');
        if (!r.ok) { toast(uiText('firstday.noLink')); return }
        fresh = r.j.url; links.push({ ref: r.j.ref, by: app.me?.name ?? '', created_at: Date.now() / 1000 }); draw();
        copy?.(fresh); break;
      }
      case 'copy': copy?.(fresh); break;
      case 'revoke': {
        const b = t.closest<HTMLButtonElement>('[data-p]')!, ref = b.dataset.ref!;
        arm(b, uiText('uiAgenda.echtIntrekken'), async () => {
          const r = await api('DELETE', `/api/stageplot/links/${encodeURIComponent(ref)}`);
          if (r.ok || r.status === 404) { links = links.filter(l => l.ref !== ref); fresh = ''; draw(); toast(uiText('uiAgenda.linkIngetrokkenHijWerktNiet'), 4000, 'nod') }
          else toast(uiText('uiAgenda.intrekkenLukteNiet'));
        });
        break;
      }
    }
  });
  box.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'ppLabel' && body.items[sel]) { body.items[sel].l = t.value; const el = box.querySelector<HTMLElement>(`[data-it="${sel}"]`); if (el) el.outerHTML = itemHtml(body.items[sel], sel); queueSave() }
    if (t.dataset.f==='ch' || t.id==='ppMonitor') {
      queueMicrotask(()=>{
        const people=box.querySelector('.pppeople');
        if (people) people.outerHTML=peopleHtml();
        box.querySelectorAll<HTMLElement>('.k-persoon[data-it]').forEach(el=>{
          const i=+el.dataset.it!;
          el.outerHTML=itemHtml(body.items[i],i);
        });
      });
    }
    if (t.id==='ppMonitor' && body.items[sel]) { body.items[sel].monitor=t.value; queueSave() }
    if (t.id==='ppHouse') { body.house=t.checked; queueSave() }
    if (t.id === 'ppNote') { body.note = t.value; queueSave() }
    const row = t.closest<HTMLElement>('[data-in]');
    if (row && t.dataset.f) { const x = body.inputs[+row.dataset.in!] as any; x.edited=true; x[t.dataset.f] = t.dataset.f === 'ch' ? Math.max(0, Math.min(256, +t.value || 0)) : t.value; queueSave() }
  });
  // Drag a position (finger, pen or mouse); arrows nudge the selected one.
  let drag = -1, moved = false, x0 = 0, y0 = 0;
  box.addEventListener('pointerdown', e => {
    const it = (e.target as HTMLElement).closest<HTMLElement>('[data-it]');
    if (!it || e.button > 0 || !editable()) return;
    drag = +it.dataset.it!; moved = false; x0 = e.clientX; y0 = e.clientY;
    it.setPointerCapture(e.pointerId);
  });
  box.addEventListener('pointermove', e => {
    if (drag < 0) return;
    if (!moved && Math.hypot(e.clientX - x0, e.clientY - y0) < 4) return;
    moved = true;
    const g = box.querySelector<HTMLElement>('#ppGrid')!.getBoundingClientRect(), it = body.items[drag];
    it.x = clamp(((e.clientX - g.left) / g.width) * 100); it.y = clamp(((e.clientY - g.top) / g.height) * 100);
    const el = box.querySelector<HTMLElement>(`[data-it="${drag}"]`);
    if (el) { el.style.left = it.x + '%'; el.style.top = it.y + '%' }
  });
  const end = () => { if (drag >= 0 && moved) { if (body.items[drag].k==='persoon') nudge(body.items[drag],body.items); sel = drag; queueSave(); draw() } drag = -1; setTimeout(() => { moved = false }) };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('keydown', e => {
    const it = (e.target as HTMLElement).closest<HTMLElement>('[data-it]');
    if (!it || !editable()) return;
    const i = +it.dataset.it!, d = e.shiftKey ? 5 : 1, m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sel = i; draw(); box.querySelector<HTMLElement>(`[data-it="${i}"]`)?.focus(); return }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); if (body.items[i].k==='persoon') return; body.items.splice(i, 1); sel = -1; draw(); queueSave(); return }
    if (!m) return;
    e.preventDefault();
    body.items[i].x = clamp(body.items[i].x + m[0]); body.items[i].y = clamp(body.items[i].y + m[1]);
    it.style.left = body.items[i].x + '%'; it.style.top = body.items[i].y + '%';
    queueSave();
  });
  onLive(e => { if (e.type === 'changed' && e.topic === 'stageplot' && host && !dirty && !saving) void load() });
  on('me', () => { if (host) void showPlot(host.parentElement!) });
}

function printPlot() {
  const band = app.me?.workspace.name ?? '';
  document.getElementById('print')!.innerHTML = `<div class="ppprint"><h1>${t('bandtab.podium')} · ${esc(band)} ${esc(gigDate())}</h1>${gridHtml().replace(' id="ppGrid"', '')}<h2>${uiText('uiOpnames.inputlijst')}</h2>${inputsHtml(false)}${body.note ? `<h2>${uiText('uiOpnames.voorDeTechniek')}</h2><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}</div>`;
  print();
}
