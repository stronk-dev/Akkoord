// Bemiddeling (/bemiddeling): the mediator's screen (store/mediation.go).
// Only accounts with the Bemiddelaar role reach it; everyone else gets a
// 404 from the server. The queue shows one row per request with what is
// still missing; a request opens beside it: the organiser's question with
// the phone number, the Gebeld check (nothing can be asked before someone
// spoke to a person), the bands that fit and are free that day part (never
// why others are not), Vragen, the Interesse answers, composing the
// proposal and, once sent, the agreement card (afspraken.ts).
import { $, api, esc, toast, mascot } from './core.ts';
import { t } from './i18n.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { cardHtml, CARD_CSS, KIND, PRESENT, euro, eveningDay, cardState, type EveningCard, type CardLine } from './afspraken.ts';

interface Req {
  id: number; state: string; kind: string; day: string; start: string; end: string; recurring: boolean; has_place: boolean; place: string; town: string; region: string;
  indoor: boolean; guests: number; present: string[]; style: string; bands: number; budget: number; for_fun: boolean; wishes: string; name: string; org: string; phone: string; email?: string;
  via: string; created: number; called?: number; call_note?: string; mediator?: string; answer?: string; answer_note?: string; missing: string[]; asked: number; interest: number;
  same_client: number; confirmed: number; lines: number; replace_needed?: boolean; cancelled_at?: number; deleted_at?: number; purged_at?: number;
}
interface Cand { band: number; name: string; region: string; kinds: string[]; for_fun: boolean; min_fee: number; own_pa: number; set_length: string; musicians: number; fee_low: number; fee_high: number; wider?: boolean }
interface Ask { availability?: { yes: number; total: number }; band: number; name: string; public_slug?: string; asked_at: number; deadline: number; answer: string; note?: string; role?: string; fee_low: number; fee_high: number; again?: boolean }
interface View { request: Req; call_organiser?: boolean; candidates: Cand[]; asks: Ask[]; card?: EveningCard; ask_max: number }

const CSS = `
#vMed{overflow:auto;width:100%}
.medwrap{display:grid;grid-template-columns:minmax(220px,280px) 1fr;gap:12px;padding:12px;align-items:start;min-width:0}
.medq,.medd>section,.medcol{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:8px;align-content:start;min-width:0}
.medq h2,.medd h2{margin:0;font-size:18px;display:flex;gap:8px;align-items:center}
.medq button.mq{all:unset;cursor:pointer;display:grid;gap:2px;padding:8px;border-radius:10px;border:1px solid transparent}
.medq button.mq:hover,.medq button.mq:focus-visible{border-color:var(--line)}
.medq button.mq.on{border-color:var(--accent-text);background:color-mix(in srgb,var(--accent-text) 6%,transparent)}
.medq .mqs{font-size:12px;color:var(--mut)}
.medd{display:grid;gap:12px;min-width:0}
.medcols{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}
.medchips{display:flex;flex-wrap:wrap;gap:6px}
.medchips span{font-size:12px;padding:2px 8px;border-radius:99px;border:1px solid var(--line)}
.medchips span.miss{border-color:var(--accent-text);color:var(--accent-text)}
.medband{display:grid;gap:2px;padding:8px;border:1px solid var(--line);border-radius:10px}
.medband label{display:flex;gap:8px;align-items:center;font-weight:600}
.medband .small{display:block}
.medband .int{color:var(--ok,#2e7d32);font-weight:600}
.medcompose{display:grid;gap:6px;padding:8px;border:1px dashed var(--line);border-radius:10px}
.medcompose .row{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.medcompose input{min-height:36px;font-size:15px}
.medcompose input.t{width:90px}.medcompose input.f{width:100px}.medcompose input.n{flex:1;min-width:120px}
.medslots{display:grid;gap:6px}.medslotsum{margin:0}
.medslots ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,160px),1fr));gap:8px}
.medslot{display:grid;gap:2px;align-content:start;padding:8px 10px;border:1px dashed var(--line);border-radius:10px;min-width:0}
.medslot b{overflow-wrap:anywhere;display:flex;gap:4px;align-items:center}.medslot b .ic{flex:none;width:15px;height:15px}
.medslot.fill{border-style:solid;background:var(--bg)}
.medslot.maybe{border-style:dashed;border-color:var(--mut)}
.medslotl{font-size:12px;color:var(--mut);text-transform:uppercase;letter-spacing:.04em}
.medslotopen{color:var(--mut);font-weight:600}
.medfacts{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;font-size:14px}
.medfacts dt{color:var(--mut)}.medfacts dd{margin:0;min-width:0;overflow-wrap:anywhere}
@media(max-width:900px){.medwrap{grid-template-columns:1fr;padding:8px}.medcols{grid-template-columns:1fr}}
${CARD_CSS}`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const STATE: Record<string, string> = { nieuw: 'Nieuw', gebeld: 'Gebeld', voorstel: 'Voorstel', afspraken: 'Afspraken', rond: 'Rond', afgezegd: 'Afgezegd', afgewezen: 'Afgewezen' };
let regions: Record<string, string> = {};
let current = 0, live = false;
const sel = new Set<number>();

// What the evening still needs, as places to fill: one per band asked for,
// then a place, sound, someone for the sound and a stage. A place is filled
// by the organiser (already there), a band (a card line, chosen, or
// Interesse while nothing is chosen) or a production line on the card.
interface Slot { key: string; label: string; by?: string; who?: 'band' | 'organisator' | 'productie'; tentative?: boolean; note?: string }
const PROD: [string, string, RegExp][] = [
  ['techniek', 'Techniek', /techn|geluidsman|geluidsvrouw|mixer|licht/i],
  ['geluid', 'Geluid', /\bpa\b|geluid|speaker|versterk/i],
  ['podium', 'Podium', /podium|stage/i],
];
function slotsOf(q: Req, asks: Ask[], card?: EveningCard): Slot[] {
  const bands: Slot[] = [];
  const lines = (card?.lines ?? []).filter(l => !l.cancelled_at);
  const onCard = lines.filter(l => l.party === 'band');
  for (const l of onCard) bands.push({ key: 'band', label: 'Band', by: l.label, who: 'band', note: l.confirmed_at ? 'bevestigd' : 'wacht op bevestiging' });
  for (const a of asks.filter(a => a.role === 'gekozen' && !onCard.some(l => l.band === a.band))) bands.push({ key: 'band', label: 'Band', by: a.name, who: 'band', note: 'in het voorstel' });
  const keen = asks.filter(a => a.answer === 'interesse' && a.role !== 'gekozen' && a.role !== 'reserve' && !onCard.some(l => l.band === a.band));
  const waiting = asks.filter(a => !a.answer && !a.role).length;
  const want = Math.max(q.bands, 1);
  while (bands.length < want) {
    const k = keen.shift();
    bands.push(k ? { key: 'band', label: 'Band', by: k.name, who: 'band', tentative: true, note: 'heeft interesse' }
      : { key: 'band', label: 'Band', note: waiting ? `${waiting} gevraagd` : undefined });
  }
  bands.forEach((b, i) => { if (want > 1) b.label = `Band ${i + 1}` });
  const prod = lines.filter(l => l.party === 'productie');
  const used = new Set<number>();
  const fromProd = (key: string) => {
    const re = PROD.find(p => p[0] === key)![2];
    const l = prod.find(x => !used.has(x.id) && re.test(x.label));
    if (l) used.add(l.id);
    return l;
  };
  const other = (key: string, label: string, present: string, org: string): Slot => {
    if (q.present.includes(present)) return { key, label, by: org, who: 'organisator' };
    const l = fromProd(key);
    return l ? { key, label, by: l.label, who: 'productie', note: l.confirmed_at ? 'bevestigd' : 'wacht op bevestiging' } : { key, label };
  };
  // Techniek first: "Geluidsman" is a person for the sound, not the PA.
  const tech = other('techniek', 'Techniek', 'technicus', 'Organisator regelt het');
  return [...bands,
    q.has_place ? { key: 'plek', label: 'Plek', by: q.place || 'Eigen plek van de organisator', who: 'organisator' } : { key: 'plek', label: 'Plek' },
    other('geluid', 'Geluid', 'pa', 'Organisator heeft een PA'), tech, other('podium', 'Podium', 'podium', 'Organisator heeft een podium')];
}

function slotsHtml(slots: Slot[]): string {
  const open = slots.filter(s => !s.by || s.tentative).length;
  const by: Record<string, string> = { band: 'band', organisator: 'organisator', productie: 'productie' };
  return `<div class="medslots" id="medSlots" aria-label="Plekken van de avond">
    <p class="small medslotsum">${open ? `Nog ${open} van ${slots.length} plekken open` : `Alle ${slots.length} plekken gevuld`}</p>
    <ul>${slots.map(s => `<li class="medslot${s.by && !s.tentative ? ' fill' : s.tentative ? ' maybe' : ''}" data-slot-key="${s.key}">
      <span class="medslotl">${esc(s.label)}</span>
      ${s.by ? `<b>${s.tentative ? '' : icon('check') + ' '}${esc(s.by)}</b>` : '<b class="medslotopen">Nog open</b>'}
      <span class="small">${[s.who ? by[s.who] : '', s.note ?? ''].filter(Boolean).map(esc).join(' · ')}</span></li>`).join('')}</ul></div>`;
}

const stateOf = (r: Req) => r.purged_at ? 'Verlopen; gegevens gewist' : r.deleted_at ? 'Verwijderd door de organisator' : r.cancelled_at ? 'Afgezegd' : r.replace_needed ? 'Vervanging nodig' : r.state === 'gebeld' && r.asked ? 'Vragen uit' : r.state === 'afspraken' ? `Afspraken ${r.confirmed}/${r.lines}` : STATE[r.state] ?? r.state;

export async function showBemiddeling() {
  style();
  document.title = 'Bemiddeling · Akkoord';
  if (!live) { live = true; onLive(e => { if (e.type === 'changed' && e.topic === 'bemiddeling' && $('vMed').classList.contains('active')) void refresh() }) }
  const q = new URLSearchParams(location.search).get('aanvraag');
  if (q) current = +q;
  await refresh();
}

async function refresh() {
  const root = $('medWrap');
  const r = await api<{ requests: Req[]; regions: { id: string; name: string }[] }>('GET', '/api/bemiddeling', undefined, true);
  if (!r.ok) { root.innerHTML = `<section class="medq"><p>${r.status === 404 ? 'Bemiddeling is er alleen voor bemiddelaars.' : 'Niet bereikbaar. Probeer het zo opnieuw.'}</p></section>`; return }
  regions = Object.fromEntries(r.j.regions.map(x => [x.id, x.name]));
  const reqs = r.j.requests;
  if (!current && reqs.length && innerWidth > 900) current = reqs[0].id;
  const open = reqs.filter(x => !['rond', 'afgezegd', 'afgewezen'].includes(x.state)), closed = reqs.filter(x => !open.includes(x));
  const row = (x: Req) => `<button class="mq${x.id === current ? ' on' : ''}" data-req="${x.id}"${x.id === current ? ' aria-current="true"' : ''}>
      <b>${esc(eveningDay(x.day))} · ${esc(x.town)}</b><span>${esc(KIND[x.kind] ?? x.kind)} · ${esc(stateOf(x))}</span>
      <span class="mqs">${x.missing.length && x.state !== 'rond' ? 'Ontbreekt: ' + esc(x.missing.join(', ')) : ''}</span></button>`;
  const nieuw = open.filter(x => x.state === 'nieuw').length;
  root.innerHTML = `<aside class="medq" aria-label="Aanvragen"><h2>${icon('calendar')} Aanvragen</h2>
      <p class="small">${nieuw ? `${nieuw} nieuw` : 'Niets nieuws'} · <a href="/avond" target="_blank" rel="noopener">Het formulier</a></p>
      ${open.map(row).join('') || '<p class="small">Geen open aanvragen.</p>'}
      ${closed.length ? `<details><summary class="small">Afgesloten (${closed.length})</summary>${closed.map(row).join('')}</details>` : ''}</aside>
    <div class="medd" id="medDetail"></div>`;
  root.querySelectorAll<HTMLButtonElement>('[data-req]').forEach(b => b.onclick = () => {
    current = +b.dataset.req!; sel.clear();
    history.replaceState(null, '', location.pathname + '?aanvraag=' + current);
    void refresh();
    requestAnimationFrame(() => $('medDetail')?.scrollIntoView({ block: 'start' }));
  });
  if (current) await detail();
}

async function act(path: string, body: object = {}, method = 'POST') {
  const r = await api<View>(method, `/api/bemiddeling/${current}${path}`, body, true);
  if (r.ok) { mascot('nod'); await refresh(); return true }
  toast(r.j?.message ?? (r.status === 409 ? 'Er is intussen iets veranderd. Opnieuw geladen.' : 'Dat lukte niet.'), 6000, 'shake');
  if (r.status === 409) await refresh();
  return false;
}

function reason(c: Cand, r: Req) {
  const fee = r.for_fun ? 'voor de lol ✓' : `${euro(c.fee_low)}–${euro(c.fee_high)} p.p. ✓`;
  return [KIND[r.kind] ?? r.kind, regions[c.region] ?? c.region, fee, c.own_pa ? `eigen PA tot ${c.own_pa}` : '', c.set_length, c.wider ? 'speelt ook buiten de regio' : ''].filter(Boolean).join(' · ');
}

async function detail() {
  const box = $('medDetail');
  const r = await api<View>('GET', '/api/bemiddeling/' + current, undefined, true);
  if (!r.ok) { box.innerHTML = '<section><p>Deze aanvraag is niet (meer) te openen.</p></section>'; return }
  const v = r.j, q = v.request, c = v.card;
  const closed = !!q.cancelled_at || q.state === 'afgewezen';
  const facts: [string, string][] = [
    ['Wanneer', `${eveningDay(q.day)} · ${q.start}–${q.end}${q.recurring ? ' · terugkerend' : ''}`],
    ['Waar', `${q.has_place ? q.place || 'eigen plek' : 'nog geen plek'} · ${q.town} (${regions[q.region] ?? q.region}) · ${q.indoor ? 'binnen' : 'buiten'} · ${q.guests} gasten`],
    ['Is er al', q.present.map(p => PRESENT[p] ?? p).join(', ') || 'niets'],
    ['Avond', `${KIND[q.kind] ?? q.kind}${q.style ? ' · ' + q.style : ''} · ${q.bands} band${q.bands > 1 ? 's' : ''}`],
    ['Budget', q.for_fun ? 'Voor de lol: eten en drinken' : euro(q.budget) + ' voor alle muziek'],
    ['Wensen', q.wishes ? q.wishes.split('\n').join(' · ') : '–'],
    ['Organisator', q.purged_at ? 'Verlopen: naam, telefoon en wensen zijn gewist.' : q.deleted_at ? 'Verwijderd door de organisator: naam, telefoon en wensen zijn weg.' : `${q.name}${q.org ? ' (' + q.org + ')' : ''} · ${q.phone}${q.email ? ` · ${q.email}` : ''}${q.via ? ' · via ' + q.via : ''}${q.same_client > 1 ? ` · ${q.same_client} aanvragen van dit netwerk in 30 dagen` : ''}`],
  ];
  if (!q.deleted_at && v.call_organiser && ['voorstel','afspraken','rond','afgewezen'].includes(q.state)) {
    facts.push(['Nieuws doorgeven', 'Bel de organisator om het nieuws door te geven.']);
  }
  const asks = v.asks, interest = asks.filter(a => a.answer === 'interesse');
  const askedLeft = v.ask_max - q.asked;
  const cands = closed ? '' : v.candidates.map(x => `<div class="medband"><label><input type="checkbox" data-pick="${x.band}"${sel.has(x.band) ? ' checked' : ''}${q.state === 'nieuw' ? ' disabled' : ''}> ${esc(x.name)}</label>
      <span class="small">${esc(reason(x, q))}</span></div>`).join('') || `<p class="small">Geen boekbare band in ${esc(regions[q.region] ?? q.region)} is vrij op ${esc(eveningDay(q.day))}. Bel de organisator: ruimere regio, een andere datum of voor de lol?</p>`;
  const askRows = asks.map(a => `<div class="medband" data-ask="${a.band}"><b>${esc(a.name)}</b>
      <span class="small">${a.answer === 'interesse' ? `<span class="int">Interesse</span>${a.availability ? ` · <span class="medFree">${t('mediation.free', { count: a.availability.yes, total: a.availability.total })}</span>` : ''}${a.note ? ' · “' + esc(a.note) + '”' : ''}` : 'Gevraagd · wacht tot ' + esc(new Date(a.deadline * 1000).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }))}
      ${a.role === 'gekozen' ? ' · in het voorstel' : a.role === 'reserve' ? (a.again ? ' · reservelijst: nog steeds vrij? gevraagd' : ' · reservelijst') : ''} · ${euro(a.fee_low)}–${euro(a.fee_high)} p.p.</span></div>`).join('');
  const compose = !c && interest.length && !closed ? `<section class="medcol" id="medCompose"><h2>${icon('list')} Voorstel</h2>
      <p class="small">Kies bands die Interesse hebben, zet tijden en gage per regel. Niet gekozen bands komen op de reservelijst.</p>
      ${interest.map(a => `<div class="medcompose" data-comp="${a.band}"><label><input type="checkbox" data-use="${a.band}"> <b>${esc(a.name)}</b></label>
        <div class="row"><input class="t" data-k="set_start" type="time" aria-label="Begin set" value="${esc(q.start)}"><input class="t" data-k="set_end" type="time" aria-label="Einde set">
        <input class="f" data-k="fee" type="number" min="0" step="1" inputmode="numeric" aria-label="Gage in euro" placeholder="€"><input class="n" data-k="fee_note" aria-label="Gage-afspraak" placeholder="Bijv. 4 × €100 of voor de lol"></div>
        <input class="n" data-k="included" aria-label="Inbegrepen" placeholder="Inbegrepen: geluid, eten…"></div>`).join('')}
      <h3 class="small">Productie (vrije tekst en bedrag)</h3>
      <div id="medProd"></div><button class="sm" id="medProdAdd">${icon('plus')} Regel toevoegen</button>
      <button class="pri" id="medSend">${icon('send')} Voorstel sturen</button></section>` : '';
  const cardBox = c ? `<section class="medcol" style="padding:0;border:0;background:none">${cardHtml(c, { editable: !c.cancelled_at, canConfirm: l => l.party === 'productie', links: true })}
      ${c.cancelled_at ? '' : `<div class="avrow" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
        ${q.replace_needed ? `<button class="pri" id="medReserve">Reservelijst vragen</button>` : ''}
        ${interest.filter(a => a.role !== 'gekozen').map(a => `<button class="sm" data-addband="${a.band}">${icon('plus')} ${esc(a.name)} toevoegen</button>`).join('')}
        <button class="sm" id="medCancel">Avond afzeggen (na overleg)</button></div>`}
      ${q.answer === 'anders' && q.answer_note ? `<p><b>De organisator wil iets anders:</b> “${esc(q.answer_note)}”</p>` : ''}</section>` : '';
  // Gebeld and its note: before the call nothing else can happen (bands are asked only after it), so a request that
  // still waits for its call shows them first, under its state (J40); once called they follow the facts.
  const callBlock = closed ? '' : `<div style="display:grid;gap:6px"><label style="display:flex;gap:8px;align-items:center"><input type="checkbox" id="medCalled"${q.called ? ' checked disabled' : ''}> <b>Gebeld</b> ${q.called ? `<span class="small">door ${esc(q.mediator ?? '')}, ${esc(new Date(q.called * 1000).toLocaleDateString('nl-NL'))}</span>` : '<span class="small">Pas na een gesprek kun je bands vragen.</span>'}</label>
        <input id="medCallNote" maxlength="600" placeholder="Notitie bij het gesprek (alleen voor bemiddelaars)" value="${esc(q.call_note ?? '')}" style="min-height:40px">
        ${q.state === 'nieuw' || q.state === 'gebeld' && !q.asked ? `<details><summary class="small">Afwijzen</summary><input id="medRejectNote" maxlength="600" placeholder="Reden (de organisator ziet die)"><button class="sm" id="medReject">Afwijzen</button></details>` : ''}</div>`;
  box.innerHTML = `<section><h2>${esc(KIND[q.kind] ?? q.kind)} · ${esc(eveningDay(q.day))} · ${esc(q.town)}</h2>
      <div class="medchips"><span>${esc(stateOf(q))}</span>${c ? `<span>${esc(cardState(c))}</span>` : ''}</div>
      ${q.called ? '' : callBlock}
      ${closed ? '' : slotsHtml(slotsOf(q, asks, c))}
      <dl class="medfacts">${facts.map(([k, x]) => `<dt>${esc(k)}</dt><dd>${esc(x)}</dd>`).join('')}</dl>
      ${q.called ? callBlock : ''}</section>
    <div class="medcols">
      <section class="medcol" id="medBands"><h2>${icon('users')} Bands · vrij · passend</h2>
        ${closed || c ? '' : cands}
        ${!closed && !c ? `<button class="pri" id="medAsk" disabled>Vragen</button><p class="small">Nog ${askedLeft} van ${v.ask_max} vragen voor deze aanvraag; een band hooguit 3 keer per week. Niet antwoorden telt als nee.</p>` : ''}
        ${askRows ? `<h3 class="small">Gevraagd</h3>${askRows}` : ''}</section>
      ${compose}${cardBox}
    </div>`;
  const ask = document.getElementById('medAsk') as HTMLButtonElement | null;
  const syncAsk = () => { if (ask) { ask.disabled = !sel.size || q.state === 'nieuw'; ask.textContent = sel.size ? `Vragen (${sel.size} geselecteerd)` : 'Vragen' } };
  syncAsk();
  box.querySelectorAll<HTMLInputElement>('[data-pick]').forEach(b => b.onchange = () => { if (b.checked) sel.add(+b.dataset.pick!); else sel.delete(+b.dataset.pick!); syncAsk() });
  if (ask) ask.onclick = async () => { if (await act('/vragen', { bands: [...sel] })) { sel.clear(); toast('Gevraagd. Interesse komt hier binnen.') } };
  const called = document.getElementById('medCalled') as HTMLInputElement | null;
  if (called && !q.called) called.onchange = () => { if (called.checked) void act('/gebeld', { note: $<HTMLInputElement>('medCallNote').value }) };
  document.getElementById('medReject')?.addEventListener('click', () => act('/afwijzen', { note: $<HTMLInputElement>('medRejectNote').value }));
  const prod = document.getElementById('medProd');
  document.getElementById('medProdAdd')?.addEventListener('click', () => {
    const d = document.createElement('div'); d.className = 'medcompose';
    d.innerHTML = `<div class="row"><input class="n" data-p="label" placeholder="Bijv. Geluidsman" aria-label="Wat"><input class="f" data-p="fee" type="number" min="0" step="1" inputmode="numeric" placeholder="€" aria-label="Bedrag in euro"></div><input class="n" data-p="included" placeholder="Toelichting" aria-label="Toelichting">`;
    prod!.append(d); d.querySelector('input')!.focus();
  });
  document.getElementById('medSend')?.addEventListener('click', () => {
    const bands = [...box.querySelectorAll<HTMLElement>('[data-comp]')].filter(el => el.querySelector<HTMLInputElement>('[data-use]')!.checked).map(el => {
      const g = (k: string) => el.querySelector<HTMLInputElement>(`[data-k=${k}]`)!.value.trim();
      return { band: +el.dataset.comp!, set_start: g('set_start'), set_end: g('set_end'), fee: Math.round((+g('fee') || 0) * 100), fee_note: g('fee_note'), included: g('included') };
    });
    if (!bands.length) { toast('Kies minstens één band met Interesse.'); return }
    const production = [...(prod?.children ?? [])].map(el => {
      const g = (k: string) => el.querySelector<HTMLInputElement>(`[data-p=${k}]`)!.value.trim();
      return { label: g('label'), fee: Math.round((+g('fee') || 0) * 100), included: g('included') };
    }).filter(x => x.label);
    void act('/voorstel', { bands, production });
  });
  if (c) bindCard(box, c, q);
}

function bindCard(box: HTMLElement, c: EveningCard, q: Req) {
  box.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.onclick = () => act(`/lines/${b.dataset.confirm}/confirm`, { rev: c.rev }));
  box.querySelectorAll<HTMLButtonElement>('[data-edit]').forEach(b => b.onclick = () => editLine(c, c.lines.find(l => l.id === +b.dataset.edit!)!));
  document.getElementById('medReserve')?.addEventListener('click', () => act('/reserve'));
  box.querySelectorAll<HTMLButtonElement>('[data-addband]').forEach(b => b.onclick = () => act('/bands', { band: +b.dataset.addband!, set_start: q.start }));
  document.getElementById('medCancel')?.addEventListener('click', e => {
    const b = e.currentTarget as HTMLButtonElement;
    if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Zeker? Alle bands worden geschrapt'; return }
    void act('/afzeggen');
  });
}

function editLine(c: EveningCard, l: CardLine) {
  const row = document.querySelector<HTMLElement>(`.afline[data-line="${l.id}"]`);
  if (!row || row.querySelector('form')) return;
  const f = document.createElement('form');
  f.className = 'medcompose'; f.style.gridColumn = '1/-1';
  const fields: [keyof CardLine, string, string][] = [['set_start', 'Begin', 'time'], ['set_end', 'Einde', 'time'], ['fee', 'Gage (€)', 'number'], ['fee_note', 'Gage-afspraak', 'text'],
    ['vat', 'Btw', 'text'], ['included', 'Inbegrepen', 'text'], ['fee_form', 'Gageverklaring', 'text'], ['pay_status', 'Betaalstatus', 'text']];
  const shown = l.party === 'bemiddeling' ? fields.filter(x => x[0] === 'pay_status') : fields;
  f.innerHTML = shown.map(([k, label, t]) => `<label class="small">${esc(label)} <input name="${k}" type="${t}" ${t === 'number' ? 'min="0" step="1"' : ''} value="${esc(k === 'fee' ? (l.fee / 100 || '') : l[k] ?? '')}"></label>`).join('') +
    `<div class="row"><button class="pri sm">Opslaan</button><button type="button" class="sm" data-x>Annuleren</button></div><p class="small">Wijzigen vraagt deze partij opnieuw te bevestigen (de betaalstatus niet).</p>`;
  row.append(f);
  f.querySelector<HTMLButtonElement>('[data-x]')!.onclick = () => f.remove();
  f.onsubmit = e => {
    e.preventDefault();
    const fd = new FormData(f), body: Record<string, unknown> = { rev: c.rev };
    for (const [k] of shown) body[k] = k === 'fee' ? Math.round((+String(fd.get(k)) || 0) * 100) : String(fd.get(k) ?? '');
    void act(`/lines/${l.id}`, body, 'PUT');
  };
  f.querySelector('input')?.focus();
}
