// Podiumplan (Band → Podiumplan, /band/podiumplan; the old /band/podium lands there): the band's stage plot (positions on a grid:
// instruments, mics, monitors, DI, power) and input list (channel, source,
// mic/DI, stand, notes). Printable, and shareable with the sound engineer by
// a read-only token link (/podiumplan/<token>: the plot only, no lyrics, no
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

export const KINDS: [string, string][] = [['zang', 'Zang'], ['gitaar', 'Gitaar'], ['bas', 'Bas'], ['drums', 'Drums'], ['toetsen', 'Toetsen'], ['blazers', 'Blazers'],
  ['mic', 'Microfoon'], ['monitor', 'Monitor'], ['di', 'DI'], ['versterker', 'Versterker'], ['stroom', 'Stroom'], ['overig', 'Overig']];
const NAME = Object.fromEntries(KINDS);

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
  box.innerHTML='<p>Podiumplan laden…</p>';
  document.title = t('bandtab.podium') + ' · Akkoord';
  if (!app.me || !full()) { box.innerHTML = '<h2>Podiumplan</h2><p>Het podiumplan is van de band. Meld je aan als bandlid.</p>'; return }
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
  if (!r.ok) { host.innerHTML='<p>Het podiumplan kon niet geladen worden.</p>'; return }
  apply(r.j);
}

function spot(it:Item) {
  const roles=it.roles??[], numbers=channelsFor(body.inputs,it.anchor??0,roles);
  return `<b>${esc(it.l)}</b> <span class="pproles">${esc(roles.join(' · '))}</span>${numbers?' <span>'+numbers+'</span>':''}`;
}
function itemHtml(it: Item, i: number) {
  const label=it.k==='persoon'?spot(it):it.l?`<b>${esc(NAME[it.k])}</b>${esc(it.l)}`:esc(NAME[it.k]);
  return `<div class="ppit k-${esc(it.k)}${it.out?' ppout':''}${i === sel ? ' sel' : ''}" data-it="${i}"${editable() ? ` tabindex="0" role="button" aria-label="${esc([NAME[it.k],it.l,...it.roles??[]].filter(Boolean).join(' '))}, verslepen of pijltjes"` : ''} style="left:${it.x}%;top:${it.y}%">${label}</div>`;
}

function peopleHtml() {
  const people=body.items.filter(i=>i.k==='persoon');
  return people.length ? `<section class="pppeople"><h3>Per persoon</h3>${people.map(it=>`<div>${it.out?`<del>${spot(it)}</del> · niet deze avond`:spot(it)}${it.for?' · voor '+esc(it.for):''}${it.omitted?.length?` · <del>${esc(it.omitted.join(' · '))}</del> niet deze avond`:''}${it.monitor?' · Monitor '+esc(it.monitor):''}</div>`).join('')}</section>`:'';
}
function gridHtml() { return `<div class="${body.auto?'ppcanvas':''}">${peopleHtml()}<div class="ppgrid" id="ppGrid" aria-label="Podium, publiek onderaan">${body.items.map(itemHtml).join('')}</div><div class="ppfront">PUBLIEK</div></div>` }

function inputsHtml(edit: boolean) {
  const fields = [['ch','Kanaal'],['src','Bron'],['who','Wie'],['mic','Mic / DI'],['stand','Statief'],['note','Opmerking']] as const;
  const drums=body.inputs.some(l=>l.src_ref && roleKind(l.src_ref.role)==='drums');
  const house=edit && drums?`<label class="small"><input type="checkbox" id="ppHouse" ${body.house?'checked':''}> De zaal verzorgt de drummicrofoons</label>`:body.house?'<p>De zaal verzorgt de drummicrofoons.</p>':'';
  return `${house}<table class="pptab"${edit?' id="ppIn"':''}><thead><tr>${fields.map(([,label])=>`<th>${label}</th>`).join('')}${edit?'<th></th>':''}</tr></thead><tbody>${body.inputs.map((x,i)=>`<tr data-in="${i}" class="${x.out?'ppout':''}">${fields.map(([f,label])=>{
    const value=esc(String(x[f]||''));
    const attr=f==='ch'?'type="number" min="0" max="256"':`maxlength="${f==='note'?120:f==='stand'||f==='who'?40:60}"`;
    return `<td class="${f}">${edit && !(f==='who' && x.src_ref)?`<input ${attr} data-f="${f}" value="${value}" placeholder="${label}" aria-label="${label}">`:value}</td>`;
  }).join('')}${edit?`<td><button class="sm" data-p="rmin" aria-label="Kanaal ${x.ch||i+1} weghalen">${icon('x')}</button></td>`:''}</tr>`).join('')}</tbody></table>
  ${edit?`<button class="sm" data-p="addin">${icon('plus')} Kanaal</button>`:''}`;
}

function gigHtml() {
  if (!event) return '';
  return `<div class="ppstart"><span><b>Optreden · ${esc(day)}</b> · ${own?'Alleen voor dit optreden':editable()?'Wijzigingen gelden alleen voor dit optreden.':'Volgt het bandplan.'}</span>
    <a href="/afspraak/${encodeURIComponent(event)}">Naar de afspraak</a>
    ${editable() && own?'<button class="sm" data-p="reset">Terug naar het bandplan</button>':''}</div>`;
}

/** An invaller's view: the plan as it is, to read and print. */
function readHtml() {
  return `<div class="row"><h2>${icon('layout')} ${t('bandtab.podium')}</h2><span class="sp"></span><button data-p="print">${icon('page')} Afdrukken</button></div>
    ${gigHtml()}<p class="small">Zo staan we op het podium. Aanpassen en delen met de geluidsman doet een lid.</p>
    ${body.items.length ? gridHtml() : '<p class="small">Nog geen posities.</p>'}
    <h3>Inputlijst</h3>${body.inputs.length ? inputsHtml(false) : '<p class="small">Nog geen kanalen.</p>'}
    ${body.note ? `<h3>Voor de techniek</h3><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}`;
}

function draw() {
  if (!host) return;
  if (!editable()) { host.innerHTML = readHtml(); return }
  const it = body.items[sel];
  const converting = body.items.some(i=>i.l && !['monitor','mic','stroom','versterker','di'].includes(i.k));
  const offer = !body.auto && lineup.items.length && editable();
  host.innerHTML = `<div class="row"><h2>${icon('layout')} ${t('bandtab.podium')}</h2><span class="sp"></span><span class="small" id="ppState">${rev ? 'Opgeslagen.' : bandRev ? 'Bandplan' : 'Nog leeg.'}</span><button data-p="print">${icon('page')} Afdrukken</button></div>
    <div id="ppGig">${gigHtml()}</div>
    ${offer?`<div class="ppstart" id="ppStart"><span><b>Begin met jullie bezetting</b> · ${lineup.items.length} posities en ${lineup.inputs.length} kanalen.</span>
    ${converting && !preview?'<button class="sm" data-p="preview">Omzetten naar personen</button>':`${preview?`<p>Voorbeeld · ${lineupFill(lineup.items,body.items).map(i=>esc([i.l||NAME[i.k],...i.roles??[]].join(' · '))).join(' / ')}. Handmatige kanalen blijven staan.</p><button class="sm" data-p="cancel">Annuleren</button>`:''}
      <button class="pri sm" data-p="fill">${icon('people')} Bezetting neerzetten</button>`}</div>`:!body.items.length?'<p class="small">Kies eerst rollen in Band → Leden of voeg losse posities toe.</p>':''}
    <p class="small">Sleep een positie of verplaats die met de pijltjestoetsen. Tik op een muzikant voor de monitormix.</p>
    <div class="pppal" role="group" aria-label="Toevoegen">${KINDS.map(([k, l]) => `<button class="sm" data-add="${k}">${icon('plus')} ${l}</button>`).join('')}</div>
    ${gridHtml()}
    <div class="row" id="ppSel">${it?.k==='persoon'?`<b>${esc(it.l)}</b><label>Monitor <input id="ppMonitor" maxlength="100" value="${esc(it.monitor)}" placeholder="Mix 1, meer zang…"></label>`:it ? `<b>${esc(NAME[it.k])}</b><label class="small">Label <input id="ppLabel" maxlength="40" value="${esc(it.l ?? '')}" placeholder="Anna, mon 1…"></label><button class="sm" data-p="rm">${icon('x')} Weghalen</button>` : '<span class="small">Tik een positie aan om een label te geven of hem weg te halen. Pijltjes schuiven hem.</span>'}</div>
    <h3>Inputlijst</h3>${inputsHtml(true)}
    <label class="small">Voor de techniek<textarea id="ppNote" rows="3" maxlength="1000" placeholder="Monitormixen, backline, aankomsttijd…">${esc(body.note ?? '')}</textarea></label>
    ${event ? `<p>Deel dit plan via de <a href="/afspraak/${encodeURIComponent(event)}">briefing van dit optreden</a>.</p>` : `<h3>Delen met de geluidsman</h3><p class="small">Op de link staan voornamen, rollen, kanalen en je aanwijzingen voor de techniek.</p>
    <ul class="pplinks">${links.map(l => `<li><span>${icon('link')} Link van ${esc(l.by || 'onbekend')}, ${new Date(l.created_at * 1000).toLocaleDateString('nl-NL')}</span><button class="sm" data-p="revoke" data-ref="${esc(l.ref)}">Intrekken</button></li>`).join('') || '<li class="small">Nog geen links.</li>'}</ul>
    ${fresh ? `<p class="row"><input id="ppUrl" readonly value="${esc(fresh)}" aria-label="Nieuwe link"><button class="sm" data-p="copy">${icon('copy')} Kopiëren</button></p><p class="small">Deze link zie je maar één keer: kopieer hem nu.</p>` : ''}
    <button data-p="link">${icon('link')} Nieuwe link voor de techniek</button>`}`;
}

function queueSave() {
  dirty = true;
  const st = host?.querySelector('#ppState'); if (st) st.textContent = 'Niet opgeslagen…';
  clearTimeout(saveT); saveT = window.setTimeout(() => { void save() }, 500);
}
async function save() {
  if (saving) { await saving; if (!dirty) return }
  dirty = false;
  saving = (async () => {
    const r = await api<any>('PUT', endpoint(), { body, rev, band_rev:bandRev });
    if (r.ok) { rev = r.j.rev; bandRev=r.j.band_rev; own=r.j.own;
      const gig=host?.querySelector('#ppGig'); if (gig) gig.innerHTML=gigHtml(); links = r.j.links ?? links; const st = host?.querySelector('#ppState'); if (st) st.textContent = 'Opgeslagen.' }
    else if (r.status === 409) { toast('Iemand anders paste het podiumplan net aan; je ziet nu hun versie.', 5000, 'shake'); apply(r.j.current) }
    else { dirty = true; toast('Opslaan lukte niet.', 4000, 'shake') }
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
        arm(t.closest<HTMLButtonElement>('[data-p]')!, 'Eigen plan verwijderen?', async ()=>{
          if (saving) await saving;
          if (!own || dirty) return;
          const r=await api<any>('PUT',endpoint(),{reset:true,rev});
          if (r.ok) apply(r.j);
          else { if (r.status===409) apply(r.j.current); toast('Het plan kon niet worden teruggezet.') }
        }); break;
      }
      case 'rm': if (sel >= 0) { body.items.splice(sel, 1); sel = -1; draw(); queueSave() } break;
      case 'addin': body.inputs.push({ ch: Math.max(0, ...body.inputs.map(x => x.ch)) + 1 }); draw(); queueSave(); box.querySelector<HTMLInputElement>('#ppIn tbody tr:last-child [data-f=src]')?.focus(); break;
      case 'rmin': { const i = +t.closest<HTMLElement>('[data-in]')!.dataset.in!; const ref=body.inputs[i].src_ref; if (ref) (body.removed??=[]).push(ref); body.inputs.splice(i, 1); draw(); queueSave() } break;
      case 'print': printPlot(); break;
      case 'link': {
        const r = await api<{ url: string; ref: string }>('POST', '/api/stageplot/links');
        if (!r.ok) { toast('Link maken lukte niet.'); return }
        fresh = r.j.url; links.push({ ref: r.j.ref, by: app.me?.name ?? '', created_at: Date.now() / 1000 }); draw();
        copy?.(fresh); break;
      }
      case 'copy': copy?.(fresh); break;
      case 'revoke': {
        const b = t.closest<HTMLButtonElement>('[data-p]')!, ref = b.dataset.ref!;
        arm(b, 'Echt intrekken?', async () => {
          const r = await api('DELETE', `/api/stageplot/links/${encodeURIComponent(ref)}`);
          if (r.ok || r.status === 404) { links = links.filter(l => l.ref !== ref); fresh = ''; draw(); toast('Link ingetrokken: hij werkt niet meer.', 4000, 'nod') }
          else toast('Intrekken lukte niet.');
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
  document.getElementById('print')!.innerHTML = `<div class="ppprint"><h1>${t('bandtab.podium')} · ${esc(band)} ${esc(day)}</h1>${gridHtml().replace(' id="ppGrid"', '')}<h2>Inputlijst</h2>${inputsHtml(false)}${body.note ? `<h2>Voor de techniek</h2><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}</div>`;
  print();
}
