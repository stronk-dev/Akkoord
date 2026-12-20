// Podiumplan (Band → Podium, /band/podium; the old /band/podiumplan lands there): the band's stage plot (positions on a grid:
// instruments, mics, monitors, DI, power) and input list (channel, source,
// mic/DI, stand, notes). Printable, and shareable with the sound engineer by
// a read-only token link (/podiumplan/<token>: the plot only, no lyrics, no
// member contacts; revocable). One plot per band, saved with a rev.

import { esc, api, app, toast, copy, full, tier, arm, on } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { lineupFill, type FillItem } from './stagefill.ts';

interface Item { k: string; l?: string; x: number; y: number }
interface Input { ch: number; src?: string; mic?: string; stand?: string; note?: string }
interface Body { items: Item[]; inputs: Input[]; note?: string }
interface Link { ref: string; by: string; created_at: number }

export const KINDS: [string, string][] = [['zang', 'Zang'], ['gitaar', 'Gitaar'], ['bas', 'Bas'], ['drums', 'Drums'], ['toetsen', 'Toetsen'], ['blazers', 'Blazers'],
  ['mic', 'Microfoon'], ['monitor', 'Monitor'], ['di', 'DI'], ['versterker', 'Versterker'], ['stroom', 'Stroom'], ['overig', 'Overig']];
const NAME = Object.fromEntries(KINDS);

let body: Body = { items: [], inputs: [] }, rev = 0, links: Link[] = [], sel = -1, host: HTMLElement | null = null;
let saveT = 0, saving: Promise<void> | null = null, dirty = false, fresh = '';
let lineup: FillItem[] | null = null; // the members' fixed roles as positions, for an empty plan

const CSS_ID = 'bPlot';
/** Editing and sharing the plan is a lid's (the band's setup); an invaller reads and prints it. */
const editable = () => tier() === 'lid';

export async function showPlot(el: HTMLElement) {
  let box = el.querySelector<HTMLElement>('#' + CSS_ID);
  if (!box) { box = Object.assign(document.createElement('div'), { id: CSS_ID, className: 'ppwrap' }); el.append(box); bind(box) }
  if (!document.getElementById('ppCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'ppCss', textContent:
    '.ppstart{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.ppstart button{min-height:44px}' }));
  for (const c of el.children) (c as HTMLElement).hidden = c !== box;
  host = box;
  document.title = 'Podiumplan · Akkoord';
  if (!app.me || !full()) { box.innerHTML = '<h2>Podiumplan</h2><p>Het podiumplan is van de band. Meld je aan als bandlid.</p>'; return }
  await load();
}
export function hidePlot(el: HTMLElement) {
  const b = el.querySelector<HTMLElement>('#' + CSS_ID);
  if (b) b.hidden = true;
  host = null;
}

async function load() {
  const r = await api<{ body: Body; rev: number; links: Link[] }>('GET', '/api/stageplot');
  if (!r.ok) { if (host) host.innerHTML = '<p>Het podiumplan kon niet geladen worden.</p>'; return }
  body = { items: r.j.body.items ?? [], inputs: r.j.body.inputs ?? [], note: r.j.body.note ?? '' }; rev = r.j.rev; links = r.j.links ?? []; sel = -1; dirty = false;
  lineup = null;
  draw();
  if (!body.items.length && editable()) {
    const m = await api<Parameters<typeof lineupFill>[0]>('GET', '/api/members', undefined, true);
    if (m.ok && !body.items.length) { lineup = lineupFill(m.j); draw() }
  }
}

function itemHtml(it: Item, i: number) {
  return `<div class="ppit k-${esc(it.k)}${i === sel ? ' sel' : ''}" data-it="${i}"${editable() ? ` tabindex="0" role="button" aria-label="${esc(NAME[it.k] + (it.l ? ': ' + it.l : ''))}, verslepen of pijltjes"` : ''} style="left:${it.x}%;top:${it.y}%">${it.l ? `<b>${esc(NAME[it.k])}</b>${esc(it.l)}` : esc(NAME[it.k])}</div>`;
}

function gridHtml() { return `<div class="ppgrid" id="ppGrid" aria-label="Podium, publiek onderaan">${body.items.map(itemHtml).join('')}</div><div class="ppfront">PUBLIEK</div>` }

function inputsHtml(edit: boolean) {
  if (!edit) return `<table class="pptab"><thead><tr><th>Kanaal</th><th>Bron</th><th>Mic / DI</th><th>Statief</th><th>Opmerking</th></tr></thead><tbody>${body.inputs.map(x => `<tr><td>${x.ch || ''}</td><td>${esc(x.src)}</td><td>${esc(x.mic)}</td><td>${esc(x.stand)}</td><td>${esc(x.note)}</td></tr>`).join('')}</tbody></table>`;
  return `<table class="pptab" id="ppIn"><thead><tr><th>Kanaal</th><th>Bron</th><th>Mic / DI</th><th>Statief</th><th>Opmerking</th><th></th></tr></thead><tbody>${body.inputs.map((x, i) => `<tr data-in="${i}">
    <td class="ch"><input type="number" min="0" max="256" data-f="ch" value="${x.ch || ''}" aria-label="Kanaal"></td>
    <td><input data-f="src" maxlength="60" value="${esc(x.src)}" placeholder="Kick, zang Anna…" aria-label="Bron"></td>
    <td><input data-f="mic" maxlength="60" value="${esc(x.mic)}" placeholder="SM58, DI…" aria-label="Mic of DI"></td>
    <td><input data-f="stand" maxlength="40" value="${esc(x.stand)}" placeholder="hoog, kort, clip" aria-label="Statief"></td>
    <td><input data-f="note" maxlength="120" value="${esc(x.note)}" aria-label="Opmerking"></td>
    <td><button class="sm" data-p="rmin" aria-label="Kanaal ${x.ch || i + 1} weghalen">${icon('x')}</button></td></tr>`).join('')}</tbody></table>
    <button class="sm" data-p="addin">${icon('plus')} Kanaal</button>`;
}

/** An invaller's view: the plan as it is, to read and print. */
function readHtml() {
  return `<div class="row"><h2>${icon('layout')} Podiumplan</h2><span class="sp"></span><button data-p="print">${icon('page')} Afdrukken</button></div>
    <p class="small">Zo staan we op het podium. Aanpassen en delen met de geluidsman doet een lid.</p>
    ${body.items.length ? gridHtml() : '<p class="small">Nog geen posities.</p>'}
    <h3>Inputlijst</h3>${body.inputs.length ? inputsHtml(false) : '<p class="small">Nog geen kanalen.</p>'}
    ${body.note ? `<h3>Voor de techniek</h3><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}`;
}

function draw() {
  if (!host) return;
  if (!editable()) { host.innerHTML = readHtml(); return }
  const it = body.items[sel];
  host.innerHTML = `<div class="row"><h2>${icon('layout')} Podiumplan</h2><span class="sp"></span><span class="small" id="ppState">${rev ? 'Opgeslagen.' : 'Nog leeg.'}</span><button data-p="print">${icon('page')} Afdrukken</button></div>
    <p class="small">Sleep de posities op het podium (publiek onderaan). Voor de geluidsman: een link die alleen dit plan en de inputlijst toont, zonder liedteksten of telefoonnummers. Intrekken kan altijd.</p>
    ${!body.items.length && lineup ? `<div class="ppstart" id="ppStart">${lineup.length
      ? `<span><b>Begin met jullie bezetting</b><span class="small"> · ${lineup.length} ${lineup.length === 1 ? 'positie' : 'posities'} uit de vaste rollen van de leden, met hun naam. Daarna sleep je ze waar jullie staan.</span></span><button class="pri sm" data-p="fill">${icon('people')} Bezetting neerzetten</button>`
      : '<span class="small">Nog geen vaste rollen in de band. Zodra leden hun rollen kiezen (Ik → Profiel), zet je hier in één keer de bezetting neer.</span>'}</div>` : ''}
    <div class="pppal" role="group" aria-label="Toevoegen">${KINDS.map(([k, l]) => `<button class="sm" data-add="${k}">${icon('plus')} ${l}</button>`).join('')}</div>
    ${gridHtml()}
    <div class="row" id="ppSel">${it ? `<b>${esc(NAME[it.k])}</b><label class="small">Label <input id="ppLabel" maxlength="40" value="${esc(it.l ?? '')}" placeholder="Anna, mon 1…"></label><button class="sm" data-p="rm">${icon('x')} Weghalen</button>` : '<span class="small">Tik een positie aan om een label te geven of hem weg te halen. Pijltjes schuiven hem.</span>'}</div>
    <h3>Inputlijst</h3>${inputsHtml(true)}
    <label class="small">Voor de techniek<textarea id="ppNote" rows="3" maxlength="1000" placeholder="Monitormixen, backline, aankomsttijd…">${esc(body.note ?? '')}</textarea></label>
    <h3>Delen met de geluidsman</h3>
    <ul class="pplinks">${links.map(l => `<li><span>${icon('link')} Link van ${esc(l.by || 'onbekend')}, ${new Date(l.created_at * 1000).toLocaleDateString('nl-NL')}</span><button class="sm" data-p="revoke" data-ref="${esc(l.ref)}">Intrekken</button></li>`).join('') || '<li class="small">Nog geen links.</li>'}</ul>
    ${fresh ? `<p class="row"><input id="ppUrl" readonly value="${esc(fresh)}" aria-label="Nieuwe link"><button class="sm" data-p="copy">${icon('copy')} Kopiëren</button></p><p class="small">Deze link zie je maar één keer: kopieer hem nu.</p>` : ''}
    <button data-p="link">${icon('link')} Nieuwe link voor de techniek</button>`;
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
    const r = await api<any>('PUT', '/api/stageplot', { body, rev });
    if (r.ok) { rev = r.j.rev; links = r.j.links ?? links; const st = host?.querySelector('#ppState'); if (st) st.textContent = 'Opgeslagen.' }
    else if (r.status === 409) { toast('Iemand anders paste het podiumplan net aan; je ziet nu hun versie.', 5000, 'shake'); const c = r.j.current; body = c.body; rev = c.rev; links = c.links ?? links; sel = -1; draw() }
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
      case 'fill': if (!body.items.length && lineup?.length) { body.items = lineup.map(x => ({ ...x })); lineup = null; sel = -1; draw(); queueSave(); toast('De bezetting staat op het podium. Sleep de posities waar jullie staan.', 5000, 'nod') } break;
      case 'rm': if (sel >= 0) { body.items.splice(sel, 1); sel = -1; draw(); queueSave() } break;
      case 'addin': body.inputs.push({ ch: Math.max(0, ...body.inputs.map(x => x.ch)) + 1 }); draw(); queueSave(); box.querySelector<HTMLInputElement>('#ppIn tbody tr:last-child [data-f=src]')?.focus(); break;
      case 'rmin': { const i = +t.closest<HTMLElement>('[data-in]')!.dataset.in!; body.inputs.splice(i, 1); draw(); queueSave() } break;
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
    if (t.id === 'ppNote') { body.note = t.value; queueSave() }
    const row = t.closest<HTMLElement>('[data-in]');
    if (row && t.dataset.f) { const x = body.inputs[+row.dataset.in!] as any; x[t.dataset.f] = t.dataset.f === 'ch' ? Math.max(0, Math.min(256, +t.value || 0)) : t.value; queueSave() }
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
  const end = () => { if (drag >= 0 && moved) { sel = drag; queueSave(); draw() } drag = -1; setTimeout(() => { moved = false }) };
  box.addEventListener('pointerup', end); box.addEventListener('pointercancel', end);
  box.addEventListener('keydown', e => {
    const it = (e.target as HTMLElement).closest<HTMLElement>('[data-it]');
    if (!it || !editable()) return;
    const i = +it.dataset.it!, d = e.shiftKey ? 5 : 1, m = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] }[e.key];
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); sel = i; draw(); box.querySelector<HTMLElement>(`[data-it="${i}"]`)?.focus(); return }
    if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); body.items.splice(i, 1); sel = -1; draw(); queueSave(); return }
    if (!m) return;
    e.preventDefault();
    body.items[i].x = clamp(body.items[i].x + m[0]); body.items[i].y = clamp(body.items[i].y + m[1]);
    it.style.left = body.items[i].x + '%'; it.style.top = body.items[i].y + '%';
    queueSave();
  });
  onLive(e => { if (e.type === 'changed' && e.topic === 'stageplot' && host && !dirty) void load() });
  on('me', () => { if (host) void showPlot(host.parentElement!) });
}

function printPlot() {
  const band = app.me?.workspace.name ?? '';
  document.getElementById('print')!.innerHTML = `<div class="ppprint"><h1>Podiumplan · ${esc(band)}</h1>${gridHtml().replace(' id="ppGrid"', '')}<h2>Inputlijst</h2>${inputsHtml(false)}${body.note ? `<h2>Voor de techniek</h2><p style="white-space:pre-wrap">${esc(body.note)}</p>` : ''}</div>`;
  print();
}
