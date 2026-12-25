import { locale, t as uiText, uiAttribute } from './i18n.ts';
// Wie betaalde wat (DESIGN §10.7, UX §4p). Two places:
//   - the Kosten section of an event (planner event, scene event, open jam):
//     who paid what that night, for whom, by weight (0, ½, 1, 2, 3) or by
//     exact amounts, the euros per person live as you change them;
//   - Ik → Wie betaalde wat (/ik/wiebetaaldwat): my balance with each person
//     across events and bands, the red flag with the fewest payments, the
//     Betalingen (klopt / klopt niet) and the expenses I am in, and the same
//     Uitgave form (slot 0) for a cost at no event or at one of the band's
//     recent evenings, picked in the form. Its last line points to
//     Ik → Invalwerk (invalwerk.ts), a dep's own jobs with fee and paid.
// A ledger only: Akkoord moves no money and links no payment service. The
// server decides who may see and tick whom (internal/store/wbw.go).

import { payBoxHtml, noIbanHtml, askIbanHtml, PAY_CSS, type PayTo } from './ibanpure.ts';
import { payCopyClick, decimalMark } from './paycopy.ts';
import { afspraakPath } from './afspraakpure.ts';
import { onLive } from './live.ts';
import { esc, api, toast, arm, owner, tier, full } from './core.ts';
import { icon } from './icons.ts';
import { costNotice, warnCost } from './costnotice.ts';
import { euro, parseEuro, eventCosts, type EventCosts } from './potmoney.ts';
import { splitWeights, exactLeft, weightText, step } from './wbwmoney.ts';

interface Person { member: number; name: string; band: string }
interface Part extends Person { weight: number; amount: number }
interface Log { action: string; by: string; summary: string; at: number }
export interface Expense {
  id: number; event?: number; session?: boolean; event_label: string; day: string; description: string; amount: number; mode: 'weights' | 'exact';
  payer: Person; created_by: string; updated_by?: string; deleted_by?: string; rev: number; parts: Part[]; log?: Log[];
  mine: number; can_edit?: boolean; deleted?: boolean; in_band?: string;
}
import { t as venueText } from './i18n.ts';
import { mountGeldBands, geldCss } from './ikgeld.ts';
interface EventPage extends EventCosts { venue?:{rev:number;room:string;amount:number}; event: number; label: string; me: number; candidates: Person[]; expenses: Expense[]; pot_band?: string }
interface Evening { id: number; label: string; day: string }
interface Payment { id: number; from: Person; to: Person; amount: number; note?: string; state: 'open' | 'klopt' | 'klopt_niet'; created_by: string; from_me: boolean; mine?: boolean; can_confirm?: boolean }
interface Balance extends Person { balance: number; red?: boolean; pay_to?: PayTo; no_iban?: boolean }
interface Suggestion { other: Person; from_me: boolean; amount: number }
interface BandStand { name: string; slug: string; balance: number }
interface Overview { total: number; bands?: BandStand[]; threshold: number; red?: boolean; people: Balance[]; suggestions: Suggestion[]; payments: Payment[]; expenses: Expense[]; ask_iban?: boolean }

const who = (p: Person) => p.band ? `${esc(p.name)} <span class="small">· ${esc(p.band)}</span>` : esc(p.name);
const whoTxt = (p: Person) => [p.name,p.band].filter(Boolean).join(" · ");
const cents = (s: string) => parseEuro(s) ?? 0;
const plain = (c: number) => euro(c).replace('€ ', '');
const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });

function css() {
  if (!document.getElementById('wbwCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'wbwCss', textContent: CSS + geldCss }));
}

// ======================================================================
// The Kosten section of an event
// ======================================================================

interface FormState {
  venueRev?:number;
  id?: number; rev?: number; description: string; amount: string; payer: number; pot: boolean; mode: 'weights' | 'exact';
  on: Record<number, boolean>; w: Record<number, number>; exact: Record<number, string>;
  day?: string; // slot 0 at no event: when it was paid
}
// Slot 0 is Ik's: ev the evening picked in its form (0: none), events the band's recent ones.
interface Slot { busy?:boolean; page: EventPage | null; form: FormState | null; open?: number; ev?: number; events?: Evening[]; today?: string }
const slots = new Map<number, Slot>();
let slotsOwner = "";
const slotOwner=()=>owner()+':'+tier();
// A correction or removal in Pot also changes the reference on the gig.
// Leave an open receipt and its focus alone.
onLive(e=>{
  if(e.type!=='changed'||e.topic!=='pot'||slotOwner()!==slotsOwner)return;
  for(const el of document.querySelectorAll<HTMLElement>('.view.active [data-wbw]')){
    const id=Number(el.dataset.wbw),s=slots.get(id);
    if(id&&s&&!s.form&&!s.busy)void loadSlot(el,id);
  }
});

/** A Kosten slot for event id; fillCosts() fills every slot in root. */
export const costsSlot = (id: number, heading: 'h3' | 'h4' = 'h4') => `<section class="wbwcosts" data-wbw="${id}" data-h="${heading}" hidden></section>`;

/** Ik's Uitgave form: a cost at no event, or at one of the band's recent evenings. */
export const freeSlot = () => `<section class="wbwcosts wbwcard wbwwide" id="wbwAdd" data-wbw="0" hidden></section>`;
const slotURL = (id: number, st?: Slot) => `/api/wbw/events/${id || st?.ev}`;

/** Fill (and keep up to date) every Kosten slot under root. */
export function fillCosts(root: ParentNode) {
  if(slotsOwner!==slotOwner()){ slots.clear(); slotsOwner=slotOwner() }
  css();
  for (const el of root.querySelectorAll<HTMLElement>('[data-wbw]')) {
    const id = +el.dataset.wbw!;
    if (!el.dataset.bound) { el.dataset.bound = '1'; bindSlot(el, id) }
    const st = slots.get(id);
    if (st?.page) drawSlot(el, id); // drawn at once from what we had: no flicker on a redraw
    loadSlot(el, id);
  }
}

async function loadSlot(el: HTMLElement, id: number) {
  const who=slotOwner();
  const st0 = slots.get(id);
  const free = !id && !st0?.ev;
  // A cost at no event is for lids and invallers (wbw.go wbwFree): for anyone else the slot stays hidden, unasked.
  if (!id && !full()) { el.hidden = true; return }
  const r = await api<EventPage & { events?: Evening[]; today?: string }>('GET', free ? '/api/wbw/free' : slotURL(id, st0), undefined, true);
  if(who!==slotOwner()||!el.isConnected||(!id&&r.ok&&r.j.event!==(slots.get(id)?.ev??0)))return;
  const st = slots.get(id) ?? { page: null, form: null };
  slots.set(id, st);
  st.page = r.ok ? r.j : null;
  if (free && r.ok) { st.events = r.j.events ?? []; st.today = r.j.today }
  if (!id && !r.ok && st.ev) { st.ev = 0; return loadSlot(el, id) } // that evening is not open to you: back to none
  if (el.isConnected) drawSlot(el, id);
}

function drawSlot(el: HTMLElement, id: number) {
  const st = slots.get(id);
  const p = st?.page;
  el.hidden = !p; // not there (or not visible): no Kosten
  if (!p || !st) return;
  if (!id) { // Ik: only the form; the expenses are Ik's own list
    el.innerHTML = st.form ? `<h3>${icon('plus')} ${uiText('uiBand.uitgave')}</h3>${formHtml(p, st.form, st)}`
      : `<h3>${icon('euro')} ${uiText('uiBand.ietsVoorgeschoten')}</h3><p class="small">${uiText('uiBand.snarenEenTaxiDeZaal')}</p>
        <div class="row"><button class="sm pri" data-w="new">${icon('plus')} ${uiText('uiBand.uitgaveToevoegen')}</button></div>`;
    if (st.form) syncForm(el, p, st.form);
    return;
  }
  const h = el.dataset.h === 'h3' ? 'h3' : 'h4';
  const booked=(p.pot_costs??[]).map(cost=>`<li class="wbwx" data-booked="${cost.id}">
    <div class="wbwline"><b class="wbwdesc">${esc(cost.description||uiText('wbwView.bandCosts'))}</b>
      <span class="wbwamt">${euro(cost.amount)}</span></div>
    <div class="small">${uiText('uiBand.betaaldDoor2')} ${esc(cost.payer)} · <a href="/band/geld">${icon('check')} ${uiText('wbwView.inPot')}</a></div>
  </li>`);
  el.innerHTML = `<${h}>${icon('euro')} ${uiText('uiLiedjes.kosten')}</${h}>
    ${p.expenses.length||booked.length ? `<ul class="wbwlist">${p.expenses.map(x => expenseHtml(x, st.open === x.id)).join('')}${booked.join('')}</ul>` : `<p class="small wbwnone">${uiText('uiBand.nogGeenKostenIngevuld')}</p>`}
    ${p.venue && !st.form ? `<button class="sm" data-w="venue">${venueText('venue.cost')} · ${plain(p.venue.amount)}</button>` : ''}
    ${p.pot_band && !st.form ? `<p class="small">${uiText('uiBand.boekBandkostenInDePot')}</p>` : ''}
    ${st.form ? formHtml(p, st.form) : `<div class="row"><button class="sm" data-w="new">${icon('plus')} ${uiText('uiBand.uitgave')}</button><a class="btn sm" href="/ik/geld">${icon('euro')} ${uiText('uiBand.mijnSaldo')}</a></div>`}`;
  if (st.form) syncForm(el, p, st.form);
}

function partsLine(x: Expense) {
  return x.parts.map(q => `<span data-pm="${q.member}">${esc(q.name)} ${euro(q.amount)}${x.mode === 'weights' && q.weight !== 2 ? ` <span class="small">(${weightText(q.weight)})</span>` : ''}</span>`).join('');
}

export function expenseHtml(x: Expense, open = false, withEvent = false) {
  const mine = x.mine > 0 ? `${uiText('uiBand.jeKrijgt')} ${euro(x.mine)}` : x.mine < 0 ? `${uiText('uiBand.jouwDeel')} ${euro(-x.mine)}` : '';
  const meta = [withEvent ? (x.event ? `<a href="${x.session?`${afspraakPath(x.event, 'erna')}#afronden`:`/scene/${x.event}`}">${esc(x.event_label)}</a>` : esc(x.event_label)) : '', `${uiText('uiBand.betaaldDoor')} ${who(x.payer)}`, mine ? `<b>${mine}</b>` : ''].filter(Boolean);
  return `<li data-x="${x.id}" class="wbwx${x.deleted ? ' wbwdel' : ''}"><div class="wbwline"><b class="wbwdesc">${esc(x.description)}</b><span class="wbwamt">${euro(x.amount)}</span></div>
    <div class="small">${meta.join(' · ')}</div>
    <div class="wbwparts small">${partsLine(x)}</div>
    ${x.in_band && !x.deleted ? `<div class="small wbwnote" data-inband>${icon('euro')} ${uiText('settle.inBand', { band: esc(x.in_band) })}</div>` : ''}
    ${x.deleted ? `<div class="small wbwnote">${icon('x')} ${uiText('uiBand.weggehaaldDoor')} ${esc(x.deleted_by ?? '')}</div>` : x.updated_by ? `<div class="small wbwnote">${icon('pencil')} ${uiText('uiBand.aangepastDoor')} ${esc(x.updated_by)}</div>` : ''}
    ${!withEvent ? `<div class="row wbwact">${x.can_edit ? `<button class="sm" data-w="edit">${icon('pencil')} ${uiText('set.change')}</button><button class="sm" data-w="del">${uiText('firstbook.remove')}</button>` : ''}${x.log?.length ? `<button class="sm" data-w="log" aria-expanded="${open}">${icon('list')} ${uiText('uiLiedjes.geschiedenis')}</button>` : ''}</div>
    ${open && x.log ? `<ul class="wbwlog small">${x.log.map(l => `<li>${new Date(l.at).toLocaleString(locale(), { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}: ${esc(l.action)} door ${esc(l.by)} (${esc(l.summary)})</li>`).join('')}</ul>` : ''}` : ''}</li>`;
}

/** A band's own evening (I09): everyone who can share the cost plays in that band, so a cost is
 *  one balance, the band's Geld; no choice between the pot and Wie betaalde wat. With guests
 *  from elsewhere (a jam) the choice stays: their share is between people. */
const onlyBand = (p: EventPage) => !!p.pot_band && p.candidates.length > 0 && p.candidates.every(c => c.band === p.pot_band);

function newForm(p: EventPage, x?: Expense, keep?: FormState): FormState {
  const f: FormState = { description: x?.description ?? keep?.description ?? '', amount: x ? plain(x.amount) : keep?.amount ?? '', payer: x?.payer.member ?? p.me, pot: !!p.pot_band&&!x&&(onlyBand(p)||!!keep?.pot),
    mode: x?.mode ?? keep?.mode ?? 'weights', on: {}, w: {}, exact: {}, id: x?.id, rev: x?.rev, day: keep?.day };
  for (const c of people(p, x)) {
    const part = x?.parts.find(q => q.member === c.member);
    f.on[c.member] = x ? !!part : true;
    f.w[c.member] = part && x?.mode === 'weights' ? part.weight : 2;
    f.exact[c.member] = part && x?.mode === 'exact' ? plain(part.amount) : '';
  }
  return f;
}

/** Who can be ticked: the event's candidates, plus whoever is already in the expense. */
function people(p: EventPage, x?: Expense): Person[] {
  const out = [...p.candidates];
  for (const q of x?.parts ?? []) if (!out.some(c => c.member === q.member)) out.push(q);
  if (x && !out.some(c => c.member === x.payer.member)) out.push(x.payer);
  // Shown by band, then name; the sums always go by member id (as on the server).
  return out.sort((a, b) => a.band.localeCompare(b.band, 'nl') || a.name.localeCompare(b.name, 'nl') || a.member - b.member);
}

function formHtml(p: EventPage, f: FormState, st?: Slot) {
  const x = f.id ? p.expenses.find(e => e.id === f.id) : undefined;
  const ppl = people(p, x);
  // Ik's form: which evening, if any; at none, the day it was paid.
  const when = st ? `<label class="field">${uiText('uiBand.bijWelkeAvond')} <select name="ev"><option value="0">${uiText('firstscene.empty')}</option>${(st.events ?? []).map(e => `<option value="${e.id}"${e.id === st.ev ? ' selected' : ''}>${esc(e.label)}</option>`).join('')}</select></label>
      ${st.ev ? '' : `<label class="field">${uiText('setlist.date')} <input type="date" name="day" max="${esc(st.today ?? '')}" value="${esc(f.day || st.today || '')}"></label>`}` : '';
  return `<form class="wbwform" data-mode="${f.mode}"${f.pot ? ' data-pot="1"' : ''}>
    <div class="wbwgrid">${when}
      <label class="field">${uiText('uiAgenda.omschrijving')} <input name="description" maxlength="200" required value="${esc(f.description)}" placeholder="${uiAttribute('uiBand.pizzaNaDeJam')}"></label>
      <label class="field">${uiText('uiBand.bedrag')} <input name="amount" inputmode="decimal" required value="${esc(f.amount)}" placeholder="0,00"></label>
      <label class="field">${uiText('uiBand.betaaldDoor2')} <select name="payer">${ppl.map(c => `<option value="${c.member}"${c.member === f.payer ? ' selected' : ''}>${esc(whoTxt(c))}${c.member === p.me ? ` ${uiText('firstcard.me')}` : ''}</option>`).join('')}</select></label>
    </div>
    ${p.pot_band && !f.id && onlyBand(p) ? `<p class="small" data-pot-only>${uiText('uiBand.dePotVan')} ${esc(p.pot_band)} ${uiText('uiBand.betaaltDeVoorgeschotenKostenTerug')}</p>` : p.pot_band && !f.id ? `<fieldset class="wbwroute"><legend>${uiText('uiBand.waarHoortDezeUitgave')}</legend>
      <label><input type="radio" name="pot" value="0" ${!f.pot?'checked':''}><span>Voorschot · Wie betaalde wat
      <small>${uiText('uiBand.verdeelDeRekeningMetDe')}</small></span></label>
      <label><input type="radio" name="pot" value="1" ${f.pot?'checked':''}><span>Bandkosten · Pot
      <small>${uiText('uiBand.dePotVan')} ${esc(p.pot_band)} ${uiText('uiBand.betaaltDeVoorgeschotenKostenTerug')}</small></span></label>
    </fieldset>` : ''}
    ${!f.id&&p.event?costNotice:''}
    <div class="wbwsplit">
      <div class="seg" role="group" aria-label="${uiAttribute('uiBand.verdeling')}"><button type="button" data-w="mode" data-m="weights" class="${f.mode === 'weights' ? 'on' : ''}" aria-pressed="${f.mode === 'weights'}">${uiText('uiBand.naarGewicht')}</button><button type="button" data-w="mode" data-m="exact" class="${f.mode === 'exact' ? 'on' : ''}" aria-pressed="${f.mode === 'exact'}">${uiText('uiBand.preciezeBedragen')}</button></div>
      <p class="small wbwhint">${f.mode === 'weights' ? uiText('uiBand.iedereenTeltStandaard1Wie') : uiText('uiBand.vulPerPersoonInWat')}</p>
      <ul class="wbwppl">${ppl.map(c => `<li data-p="${c.member}">
        <label class="wbwwho"><input type="checkbox" name="part" value="${c.member}"${f.on[c.member] ? ' checked' : ''}> <span>${who(c)}${c.member === p.me ? ` <span class="small">${uiText('firstcard.me')}</span>` : ''}</span></label>
        <span class="wbwstep" role="group" aria-label="${uiAttribute('uiBand.gewicht')} ${esc(c.name)}"><button type="button" class="sm" data-w="dn" aria-label="${uiAttribute('setlist.less')}">−</button><output>${weightText(f.w[c.member] ?? 2)}</output><button type="button" class="sm" data-w="up" aria-label="${uiAttribute('firstday.more')}">+</button></span>
        <input class="wbwexact" data-ex="${c.member}" inputmode="decimal" placeholder="0,00" value="${esc(f.exact[c.member] ?? '')}" aria-label="${uiAttribute('uiBand.bedrag')} ${esc(c.name)}">
        <span class="wbwper" data-per="${c.member}"></span></li>`).join('')}</ul>
      <p class="wbwsum" id="wbwSum"></p>
    </div>
    <p class="small">${uiText('uiBand.eenNotitieGeenBankAkkoord')} <span data-privacy>${uiText('uiBand.alleenWieBetaaldeEnWie')}</span></p>
    <div class="row"><button class="pri">${f.id ? uiText('firstday.save') : uiText('firstbook.add')}</button><button type="button" data-w="cancel">${uiText('firstsub.cancel')}</button></div>
  </form>`;
}

/** The preview: per-person euros and the total line, from the form state. */
function preview(f: FormState, ids: number[]) {
  const total = cents(f.amount);
  const on = ids.filter(id => f.on[id]);
  const per: Record<number, number> = {};
  let ok = false, line = '';
  if (f.mode === 'weights') {
    const s = total > 0 ? splitWeights(total, on.map(id => f.w[id] ?? 2)) : null;
    s?.forEach((v, i) => per[on[i]] = v);
    ok = !!s;
    line = !total ? uiText('uiBand.vulEenBedragIn') : !s ? uiText('uiBand.kiesMinstensEenPersoonMet') : `${uiText('setlist.together')} ${euro(s.reduce((a, b) => a + b, 0))}${uiText('uiBand.verdeeldOver')} ${on.length} ${on.length === 1 ? 'persoon' : 'mensen'}.`;
  } else {
    for (const id of on) per[id] = cents(f.exact[id] ?? '');
    const left = exactLeft(total, on.map(id => per[id]));
    ok = total > 0 && on.length > 0 && left === 0;
    line = !total ? uiText('uiBand.vulEenBedragIn') : left === 0 ? `${uiText('setlist.together')} ${euro(total)}${uiText('uiBand.klopt')}` : left > 0 ? `${uiText('uiOpnames.nog')} ${euro(left)} te verdelen.` : `${euro(-left)} te veel.`;
  }
  return { per, ok, line };
}

function syncForm(el: HTMLElement, p: EventPage, f: FormState) {
  const form = el.querySelector<HTMLFormElement>('.wbwform');
  if (!form) return;
  const ids = [...form.querySelectorAll<HTMLElement>('[data-p]')].map(li => +li.dataset.p!).sort((a, b) => a - b);
  const pv = preview(f, ids);
  for (const li of form.querySelectorAll<HTMLElement>('[data-p]')) {
    const id = +li.dataset.p!;
    li.classList.toggle('off', !f.on[id]);
    li.querySelector('output')!.textContent = weightText(f.w[id] ?? 2);
    li.querySelector<HTMLElement>('.wbwper')!.textContent = f.on[id] && pv.per[id] !== undefined ? euro(pv.per[id]) : '';
  }
  const sum = form.querySelector<HTMLElement>('#wbwSum')!;
  sum.textContent = pv.line;
  sum.classList.toggle('bad', !pv.ok);
  form.dataset.mode = f.mode;
  form.toggleAttribute('data-pot',f.pot);
  form.querySelector('[data-privacy]')!.textContent=f.pot?uiText('uiBand.bandledenZienDezeRegelIn'):uiText('uiBand.alleenWieBetaaldeEnWie');
  if(!f.id&&p.event)warnCost(form,eventCosts(p));
}

function readInto(form: HTMLFormElement, f: FormState) {
  f.description = form.querySelector<HTMLInputElement>('[name=description]')!.value;
  f.amount = form.querySelector<HTMLInputElement>('[name=amount]')!.value;
  f.payer = +form.querySelector<HTMLSelectElement>('[name=payer]')!.value;
  f.pot = !!form.querySelector<HTMLInputElement>('[name=pot][value="1"]')?.checked;
  const day = form.querySelector<HTMLInputElement>('[name=day]');
  if (day) f.day = day.value;
  for (const c of form.querySelectorAll<HTMLInputElement>('input[name=part]')) f.on[+c.value] = c.checked;
  for (const i of form.querySelectorAll<HTMLInputElement>('[data-ex]')) f.exact[+i.dataset.ex!] = i.value;
}

function bindSlot(el: HTMLElement, id: number) {
  const st = () => slots.get(id);
  el.addEventListener('input', e => {
    const s = st(), form = (e.target as HTMLElement).closest<HTMLFormElement>('.wbwform');
    if (!s?.form || !s.page || !form) return;
    readInto(form, s.form);
    syncForm(el, s.page, s.form);
  });
  el.addEventListener('change', e => {
    const s = st(), form = (e.target as HTMLElement).closest<HTMLFormElement>('.wbwform');
    if (!s?.form || !s.page || !form) return;
    readInto(form, s.form);
    if ((e.target as HTMLElement).matches('[name=ev]')) { // another evening: other people to tick
      s.ev = +(e.target as HTMLSelectElement).value;
      const keep = s.form;
      void loadSlot(el, id).then(() => { const t = st(); if (t?.page) { t.form = newForm(t.page, undefined, keep); drawSlot(el, id) } });
      return;
    }
    syncForm(el, s.page, s.form);
  });
  el.addEventListener('submit', async e => {
    e.preventDefault(); e.stopPropagation();
    const s = st();
    if (!s?.form || !s.page || s.busy || (!id&&s.page.event!==(s.ev??0))) return;
    const form=e.target as HTMLFormElement;
    readInto(form, s.form);
    syncForm(el,s.page,s.form);
    if(!form.reportValidity())return;
    s.busy=true;
    const button=form.querySelector<HTMLButtonElement>('.pri')!;
    button.disabled=true;
    try{await save(el,id,s.page,s.form)}finally{s.busy=false;button.disabled=false}
  });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-w]');
    if (!b) return;
    e.stopPropagation();
    const s = st();
    if (!s?.page) return;
    const li = b.closest<HTMLElement>('[data-p]'), xi = b.closest<HTMLElement>('[data-x]');
    const x = xi ? s.page.expenses.find(q => q.id === +xi.dataset.x!) : undefined;
    switch (b.dataset.w) {
      case 'venue': {
        const v=s.page.venue;
        if(!v) break;
        s.form={...newForm(s.page),description:`Studio Demo · ${venueText('venue.room')} ${v.room}`,amount:plain(v.amount),venueRev:v.rev};
        drawSlot(el,id);
        el.querySelector<HTMLInputElement>('[name=amount]')?.focus();
        break;
      }
      case 'new': s.form = newForm(s.page); drawSlot(el, id); el.querySelector<HTMLInputElement>('[name=description]')?.focus(); break;
      case 'cancel': s.form = null; if (!id && s.ev) { s.ev = 0; void loadSlot(el, id) } else drawSlot(el, id); break;
      case 'mode': if (s.form) { readInto(b.closest('form')!, s.form); s.form.mode = b.dataset.m as FormState['mode']; drawSlot(el, id) } break;
      case 'up': case 'dn': if (s.form && li) {
        const m = +li.dataset.p!;
        s.form.w[m] = step(s.form.w[m] ?? 2, b.dataset.w === 'up' ? 1 : -1);
        s.form.on[m] = true;
        li.querySelector<HTMLInputElement>('input[name=part]')!.checked = true;
        syncForm(el, s.page, s.form);
      } break;
      case 'edit': if (x) { s.form = newForm(s.page, x); drawSlot(el, id); el.querySelector('.wbwform')?.scrollIntoView({ block: 'nearest' }) } break;
      case 'log': if (x) { s.open = s.open === x.id ? undefined : x.id; drawSlot(el, id) } break;
      case 'del': if (x) arm(b, uiText('uiBand.echtWeghalen'), async () => {
        const r = await api('DELETE', `/api/wbw/expenses/${x.id}`);
        if (r.ok) { toast(uiText('uiBand.weggehaaldHetTeltNietMeer'), 3000); await loadSlot(el, id); el.dispatchEvent(new Event('expensechange',{bubbles:true})) } else toast(uiText('uiBand.weghalenLukteNiet'), 4000, 'shake');
      }); break;
    }
  });
}

async function save(el: HTMLElement, id: number, p: EventPage, f: FormState) {
  const amount = cents(f.amount);
  if (!f.description.trim() || !amount) { toast(uiText('uiBand.vulEenOmschrijvingEnEen'), 4000, 'shake'); return }
  const body: Record<string, unknown> = { description: f.description, amount, payer: f.payer, mode: f.mode };
  if (f.venueRev) body.venue_rev=f.venueRev;
  if (f.pot) body.pot = true;
  else {
    const ids = Object.keys(f.on).map(Number).filter(m => f.on[m]).sort((a, b) => a - b);
    const pv = preview(f, ids);
    if (!pv.ok) { toast(pv.line, 4000, 'shake'); return }
    body.parts = ids.map(m => f.mode === 'weights' ? { member: m, weight: f.w[m] ?? 2 } : { member: m, amount: cents(f.exact[m] ?? '') });
  }
  if (f.id) body.rev = f.rev;
  const st = slots.get(id), free = !id && !st?.ev;
  if (free && f.day) body.day = f.day;
  const who=slotOwner();
  const r = await api(f.id ? 'PUT' : 'POST', f.id ? `/api/wbw/expenses/${f.id}` : free ? '/api/wbw/expenses' : `${slotURL(id, st)}/expenses`, body);
  if(who!==slotOwner())return;
  if (r.status === 409) { toast(uiText('uiBand.iemandAndersWijzigdeDitNet'), 6000, 'shake'); slots.get(id)!.form = null; await loadSlot(el, id); return }
  if (!r.ok) {
    toast(r.j?.person ? uiText('uiBand.iemandInDezeLijstKan') : r.j?.split ? uiText('uiBand.deVerdelingKloptNiet') : f.pot ? uiText('uiBand.naarDePotLukteNiet') : uiText('firstday.failedSave'), 5000, 'shake');
    return;
  }
  slots.get(id)!.form = null;
  toast(f.pot ? `${uiText('uiBand.inDePotVan')} ${p.pot_band} gezet.` : f.id ? uiText('livepub.saved') : uiText('uiBand.toegevoegdWieMeedeeltKrijgtEen'), 4000, 'nod');
  if (!id) { slots.get(id)!.ev = 0; if (ikEl) await showWbw(ikEl); return } // Ik: the balances and the list change
  await loadSlot(el, id);
  el.dispatchEvent(new Event('expensechange',{bubbles:true}));
}

// ======================================================================
// Ik → Wie betaalde wat
// ======================================================================

let ikEl: HTMLElement | null = null;
let ov: (Overview & { band: string; lid: boolean }) | null = null;
let payFill: { other: number; i_pay: boolean; amount: number } | null = null;

const balText = (c: number) => c > 0 ? `${uiText('uiBand.jijKrijgtNog')} ${euro(c)}` : `${uiText('uiBand.jijGeeftNog')} ${euro(-c)}`;
const totalText = (c: number) => c === 0 ? uiText('uiBand.samenKomJeOpNul') : c > 0 ? `${uiText('uiBand.jeKrijgtInTotaalNog')} ${euro(c)}.` : `${uiText('uiBand.jeGeeftInTotaalNog')} ${euro(-c)}.`;

/** One person's row: who, which way the money goes in words, and a bar
 *  from the middle (left: you give, right: you get), scaled to the largest. */
function balRow(b: Balance, max: number) {
  const pct = Math.max(4, Math.round(Math.abs(b.balance) / Math.max(max, 1) * 100));
  const dir = b.balance > 0 ? 'gets' : 'gives';
  return `<li data-m="${b.member}" class="${dir}${b.red ? ' red' : ''}"><span class="wbwwho2">${who(b)}</span>
    <span class="wbwbar" aria-hidden="true"><span class="wbwbarl">${b.balance < 0 ? `<i style="width:${pct}%"></i>` : ''}</span><span class="wbwbarr">${b.balance > 0 ? `<i style="width:${pct}%"></i>` : ''}</span></span>
    <span class="wbwsay">${balText(b.balance)}</span>
    ${b.red ? `<span class="wbwflag">${icon('flag')} ${uiText('uiBand.verInHetRoodBij')}</span>` : ''}
    <button class="sm" data-w="fill" data-other="${b.member}" data-ipay="${b.balance < 0 ? 1 : 0}" data-amount="${Math.abs(b.balance)}">${uiText('uiBand.betalingInvullen')}</button>
    ${b.balance < 0 && b.pay_to ? payBoxHtml(b.pay_to, b.name, -b.balance, uiText('iban.descWbw'), decimalMark()) : b.balance < 0 && b.no_iban ? noIbanHtml(b.name) : ''}</li>`;
}

/** Draw Ik → Wie betaalde wat into el. */
export async function showWbw(el: HTMLElement) {
  css();
  ikEl = el;
  if (!el.dataset.bound) { el.dataset.bound = '1'; bindIk(el) }
  const who=owner();
  const r = await api<{ overview: Overview; band: string; lid: boolean }>('GET', '/api/wbw');
  if(owner()!==who||el!==ikEl)return;
  if (!r.ok) { el.innerHTML = `<h2>${uiText('ik.tabMoney')}</h2><p class="small">${uiText('firstday.load')}</p>`; return }
  ov = { ...r.j.overview, band: r.j.band, lid: r.j.lid };
  drawIk();
  const id = Number(new URLSearchParams(location.search).get('uitgave'));
  if (id > 0) {
    const row = el.querySelector<HTMLElement>('#wbwList [data-x="'+id+'"]');
    if (row) { row.tabIndex = -1; row.focus({preventScroll:true}); row.scrollIntoView({block:'center'}) }
  }
}

function drawIk() {
  const el = ikEl, o = ov;
  if (!el || !o) return;
  const mineSug = o.suggestions.filter(s => s.from_me), theirSug = o.suggestions.filter(s => !s.from_me);
  const sugBtn = (s: Suggestion) => `<button class="sm" data-w="fill" data-other="${s.other.member}" data-ipay="${s.from_me ? 1 : 0}" data-amount="${s.amount}">${icon('check')} ${uiText('uiBand.betalingInvullen')}</button>`;
  const pending = o.payments.filter(p => p.can_confirm && p.state === 'open');
  const bands = o.bands ?? [];
  const quits = o.total === 0 && !o.people.length && !bands.length;
  const max = Math.max(0, ...o.people.map(b => Math.abs(b.balance)));
  el.innerHTML = `<h2>${uiText('ik.tabMoney')}</h2>
    <p class="small">${uiText('uiBand.watJeVoorAnderenVoorschoot')} <b>${uiText('uiLiedjes.kosten')}</b> ${uiText('uiBand.sessiesOfSceneEenNotitie')}</p>
    ${quits ? `<p class="wbwquits wbwwide" id="wbwTotal">${icon('check')} <b>${uiText('uiBand.allesVerrekend')}</b> <span class="small">${uiText('uiBand.metNiemandIetsOpen')}</span></p>`
    : `<section class="wbwcard wbwwide" id="wbwTotal"><h3>${icon('euro')} ${uiText('uiBand.jouwStand')}</h3><p class="wbwtot">${totalText(o.total)}</p>
      ${o.red ? `<div class="wbwred" id="wbwRed">${icon('warn')} <div><b>${uiText('uiBand.jeStaatFlinkInHet')}</b> ${uiText('uiBand.deRodeVlagVan')} ${esc(o.band)} staat op ${euro(o.threshold).replace(' ', '&nbsp;')}). Met zo min mogelijk betalingen:
        <ul class="wbwsug">${mineSug.map(s => `<li><span>${uiText('uiBand.jijBetaalt')} <b>${euro(s.amount)}</b> ${uiText('uiOverleg.aan')} ${esc(whoTxt(s.other))}</span> ${sugBtn(s)}</li>`).join('')}</ul></div></div>` : ''}
      ${o.people.length ? `<div class="wbwaxis small" aria-hidden="true"><span>${uiText('uiBand.jijGeeft')}</span><span>${uiText('uiBand.jijKrijgt')}</span></div><ul class="wbwbal" id="wbwPeople">${o.people.map(b => balRow(b, max)).join('')}</ul>` : ''}
      ${theirSug.length ? `<p class="small">${uiText('uiBand.wieBijJouVerIn')}</p>` : ''}
      ${o.ask_iban ? askIbanHtml() : ''}
    </section>`}
    ${freeSlot()}
    ${pending.length ? `<section class="wbwcard" id="wbwConfirm"><h3>${icon('bell')} ${uiText('uiBand.kloptDit')}</h3><ul class="wbwpays">${pending.map(payHtml).join('')}</ul></section>` : ''}
    ${o.people.length || payFill || o.payments.some(p => !(p.can_confirm && p.state === 'open')) ? `<section class="wbwcard" id="wbwPay"><h3>${icon('check')} ${uiText('uiBand.betaling')}</h3>
      ${o.people.length || payFill ? payForm(o) : ''}
      ${o.payments.length ? `<ul class="wbwpays">${o.payments.filter(p => !(p.can_confirm && p.state === 'open')).map(payHtml).join('')}</ul>` : ''}
    </section>` : ''}
    <section class="wbwcard wbwwide" id="wbwList"><h3>${icon('list')} ${uiText('uiBand.uitgaven')}</h3>
      ${o.expenses.length ? `<ul class="wbwlist">${o.expenses.map(x => expenseHtml(x, false, true)).join('')}</ul>` : `<p class="small">${uiText('uiBand.nogGeenUitgavenMetJou')}</p>`}</section>
    ${o.lid ? `<details class="wbwcard wbwwide" id="wbwRedSet"><summary>${uiText('uiBand.rodeVlagVoor')} ${esc(o.band)}: vanaf ${euro(o.threshold)}</summary>
      <form id="wbwRedForm" class="row"><label class="small">${uiText('uiBand.vanaf')} <input name="cents" inputmode="decimal" value="${plain(o.threshold)}" size="8"></label><button class="sm">${uiText('firstday.save')}</button>
      <span class="small">${uiText('uiBand.ledenVan')} ${esc(o.band)} ${uiText('uiBand.zienEenRodeVlagAls')}</span></form></details>` : ''}
    <p class="small wbwwide" id="wbwDeps">${icon('card')} ${uiText('dep.fromWbw')} <a href="/ik/invalwerk">${uiText('dep.title')} ›</a></p>`;
  mountGeldBands(el);
  fillCosts(el);
}

function payForm(o: Overview) {
  const f = payFill;
  const ppl = o.people.slice();
  if (f && !ppl.some(p => p.member === f.other)) return '';
  return `<form id="wbwPayForm" class="wbwgrid">
    <fieldset class="field wbwdir"><legend>${uiText('uiBand.wieBetaalde')}</legend><div><label class="check"><input type="radio" name="dir" value="1"${!f || f.i_pay ? ' checked' : ''}> <span>${uiText('uiBand.ikBetaalde')}</span></label><label class="check"><input type="radio" name="dir" value="0"${f && !f.i_pay ? ' checked' : ''}> <span>${uiText('uiBand.ikKreegGeld')}</span></label></div></fieldset>
    <label class="field">${f && !f.i_pay ? uiText('venue.from') : uiText('common.on')} <select name="other">${ppl.map(p => `<option value="${p.member}"${f?.other === p.member ? ' selected' : ''}>${esc(whoTxt(p))}</option>`).join('')}</select></label>
    <label class="field">${uiText('uiBand.bedrag')} <input name="amount" inputmode="decimal" required placeholder="0,00" value="${f ? plain(f.amount) : ''}"></label>
    <label class="field">${uiText('firstday.note')} <input name="note" maxlength="200" placeholder="contant, per bank…"></label>
    <div class="row"><button class="pri">${uiText('uiBand.betalingNoteren')}</button><span class="small">${uiText('uiBand.deAnderZietHetEn')}</span></div>
  </form>`;
}

function payHtml(p: Payment) {
  const line = p.from_me ? `${uiText('uiBand.jijBetaalde')} <b>${euro(p.amount)}</b> ${uiText('uiOverleg.aan')} ${who(p.to)}` : `${who(p.from)} betaalde <b>${euro(p.amount)}</b> ${uiText('uiBand.aanJou')}`;
  const st = p.state === 'klopt' ? `<span class="wbwst ok">${icon('check')} ${uiText('uiBand.klopt2')}</span>` : p.state === 'klopt_niet' ? `<span class="wbwst bad">${icon('x')} ${uiText('uiBand.kloptNietTeltNietMee')}</span>` : `<span class="wbwst">${uiText('uiBand.wachtOpDeAnder')}</span>`;
  return `<li data-pay="${p.id}"><span>${line}${p.note ? ` <span class="small">(${esc(p.note)})</span>` : ''}</span>
    ${p.can_confirm && p.state === 'open' ? `<span class="row"><button class="sm pri" data-w="klopt">${icon('check')} ${uiText('uiBand.klopt3')}</button><button class="sm" data-w="kloptniet">${icon('x')} ${uiText('uiBand.kloptNiet')}</button></span>` : st}
    ${p.mine ? `<button class="sm" data-w="unpay">${uiText('firstbook.remove')}</button>` : ''}</li>`;
}

function bindIk(el: HTMLElement) {
  el.addEventListener('click', e => { void payCopyClick(e) });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-w]');
    if (!b) return;
    const pay = b.closest<HTMLElement>('[data-pay]')?.dataset.pay;
    switch (b.dataset.w) {
      case 'fill':
        payFill = { other: +b.dataset.other!, i_pay: b.dataset.ipay === '1', amount: +b.dataset.amount! };
        drawIk();
        el.querySelector('#wbwPayForm')?.scrollIntoView({ block: 'nearest' });
        el.querySelector<HTMLInputElement>('#wbwPayForm [name=amount]')?.focus();
        break;
      case 'klopt': case 'kloptniet': {
        const r = await api('POST', `/api/wbw/payments/${pay}`, { ok: b.dataset.w === 'klopt' });
        if (r.ok) { toast(b.dataset.w === 'klopt' ? uiText('agenda.confirmDone') : uiText('uiBand.genoteerdHetTeltNietMee'), 4000); await showWbw(el) } else toast(uiText('firstsub.failed'), 4000, 'shake');
        break;
      }
      case 'unpay': arm(b, uiText('uiBand.echtWeghalen'), async () => { const r = await api('DELETE', `/api/wbw/payments/${pay}`); if (r.ok) await showWbw(el) }); break;
    }
  });
  el.addEventListener('change', e => {
    const t = e.target as HTMLInputElement;
    if (t.name === 'dir') { const l = el.querySelector('#wbwPayForm [name=other]')?.parentElement; if (l?.firstChild) l.firstChild.textContent = t.value === '1' ? `${uiText('common.on')} ` : `${uiText('venue.from')} ` }
  });
  el.addEventListener('submit', async e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, fd = new FormData(f);
    if (f.id === 'wbwRedForm') {
      const c = parseEuro(String(fd.get('cents') ?? '')) ?? (String(fd.get('cents')).trim() === '0' ? 0 : null);
      if (c === null) { toast(uiText('uiBand.vulEenBedragInBijvoorbeeld2'), 4000, 'shake'); return }
      const r = await api('PUT', '/api/wbw/threshold', { cents: c });
      if (r.ok) { toast(uiText('livepub.saved'), 3000, 'nod'); await showWbw(el) } else toast(uiText('firstday.failedSave'), 4000, 'shake');
      return;
    }
    if (f.id !== 'wbwPayForm') return;
    const amount = parseEuro(String(fd.get('amount') ?? ''));
    if (!amount) { toast(uiText('uiBand.vulEenBedragIn'), 4000, 'shake'); return }
    const r = await api('POST', '/api/wbw/payments', { other: +String(fd.get('other')), i_pay: fd.get('dir') === '1', amount, note: String(fd.get('note') ?? '') });
    if (!r.ok) { toast(uiText('uiBand.noterenLukteNiet'), 4000, 'shake'); return }
    payFill = null;
    toast(uiText('uiBand.betalingGenoteerdDeAnderZiet'), 5000, 'nod');
    await showWbw(el);
  });
}

const CSS = `
${PAY_CSS}
.wbwbal li .paybox,.wbwbal li .paynone{grid-column:1/-1}.wbwbal .paybox span,.wbwbal .paynone{white-space:normal}
#wbwBands h4{margin:8px 0 4px}.wbwbands{list-style:none;margin:0;padding:0;display:grid;gap:8px}.wbwbands li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;justify-content:space-between}
.wbwcosts{display:grid;gap:8px;align-content:start}
.wbwcosts>h3,.wbwcosts>h4{margin:0;display:flex;gap:6px;align-items:center}.wbwcosts>h4{font-size:14px}
.wbwcosts h3 .small,.wbwcosts h4 .small{font-weight:400}
.plev .wbwcosts{border-top:1px solid var(--line);padding-top:8px;margin-top:6px}
.wbwlist,.wbwppl,.wbwbal,.wbwpays,.wbwsug,.wbwlog{list-style:none;margin:0;padding:0;display:grid;gap:8px}
.wbwx{border-bottom:1px solid var(--line);padding-bottom:8px;display:grid;gap:3px}.wbwx:last-child{border-bottom:0}
.wbwline{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.wbwamt,.wbwper,.wbwbal span,.wbwtot{font-variant-numeric:tabular-nums;white-space:nowrap}
.wbwparts{display:flex;flex-wrap:wrap;gap:2px 12px}
.wbwdel .wbwdesc,.wbwdel .wbwamt,.wbwdel .wbwparts{text-decoration:line-through;color:var(--mut)}
.wbwnote{color:var(--mut);display:flex;gap:4px;align-items:center}
.wbwact{gap:6px}.wbwact:empty{display:none}
.wbwform{display:grid;gap:10px;border:1px solid var(--line);border-radius:12px;padding:10px 12px;background:var(--bg)}
.wbwgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr));gap:8px 12px}
.wbwgrid .field{margin:0}
.wbwsplit{display:grid;gap:6px}.wbwsplit>.seg{justify-self:start}.wbwhint{margin:0}
.wbwppl{gap:4px}
.wbwppl li{display:grid;grid-template-columns:minmax(0,1fr) auto 84px;gap:8px;align-items:center;min-height:36px}
.wbwppl li.off .wbwwho span{color:var(--mut)}.wbwppl li.off .wbwstep{opacity:.45}
.wbwwho{display:flex;gap:8px;align-items:center;min-width:0}.wbwwho span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbwstep{display:inline-flex;align-items:center;gap:2px}.wbwstep button{min-width:32px;padding:0 6px;font-size:16px;line-height:1}
.wbwstep output{min-width:28px;text-align:center;font-weight:600;font-variant-numeric:tabular-nums}
.wbwper{text-align:right}
.wbwexact{display:none;width:84px}
.wbwform[data-mode=exact] .wbwstep{display:none}.wbwform[data-mode=exact] .wbwexact{display:inline-block}
.wbwform[data-mode=exact] .wbwppl li{grid-template-columns:minmax(0,1fr) 84px 84px}
.wbwform[data-pot] .wbwsplit{display:none}
.wbwroute{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(215px,100%),1fr));gap:8px;min-width:0;margin:0;padding:0;border:0}
.wbwroute legend{padding:0 0 6px;font-weight:600}
.wbwroute label{display:flex;align-items:flex-start;gap:8px;padding:10px;border:1px solid var(--line);border-radius:10px;overflow-wrap:anywhere;cursor:pointer}
.wbwroute label:has(:checked){border-color:var(--acc);background:var(--card)}
.wbwroute label:focus-within{outline:2px solid var(--acc)}
.wbwroute small{display:block;color:var(--mut);margin-top:4px}
.wbwroute input{flex:none;margin-top:3px}
.wbwsum{margin:0;font-weight:600}.wbwsum.bad{color:var(--warn,#b3541e)}
#ikWbw{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:14px;max-width:1100px;align-content:start}
#ikWbw>h2,#ikWbw>p,.wbwwide{grid-column:1/-1}#ikWbw>h2,#ikWbw>p{margin:0}
.wbwcard{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:14px 16px;display:grid;gap:8px;align-content:start}
.wbwcard h3{margin:0;font-size:16px;display:flex;gap:6px;align-items:center}
.wbwtot{margin:0;font-size:18px}.pos{color:var(--ok,#2f7d4f)}.neg{color:var(--warn,#b3541e)}
.wbwred{display:flex;gap:8px;align-items:flex-start;border:1px solid var(--warn,#b3541e);border-radius:10px;padding:8px 10px;background:color-mix(in srgb,var(--warn,#b3541e) 8%,transparent)}
.wbwsug li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:6px}.wbwred>div{display:grid;gap:2px}
.wbwbal li{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(120px,1fr) minmax(0,1fr) auto;gap:4px 12px;align-items:center;border-top:1px solid var(--line);padding-top:8px}
.wbwwho2{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.wbwsay{font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}
.wbwbar{display:grid;grid-template-columns:1fr 1fr;height:10px;position:relative}
.wbwbar::after{content:"";position:absolute;left:50%;top:-3px;bottom:-3px;width:1px;background:var(--mut)}
.wbwbarl{display:flex;justify-content:flex-end}.wbwbarr{display:flex}
.wbwbar i{display:block;height:100%;border-radius:3px;background:color-mix(in srgb,var(--ink) 30%,transparent)}
.wbwbal li.gives .wbwbar i{background:color-mix(in srgb,var(--warn,#b3541e) 55%,transparent)}
.wbwaxis{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(120px,1fr) minmax(0,1fr) auto;gap:12px;color:var(--mut);margin-bottom:-4px}
.wbwaxis span{grid-column:2;grid-row:1}.wbwaxis span:last-child{justify-self:end}
.wbwquits{margin:0;display:flex;gap:8px;align-items:center;flex-wrap:wrap;padding:12px 16px;border:1px solid var(--line);border-radius:16px;background:var(--card);font-size:17px}
@media(max-width:560px){.wbwbal li{grid-template-columns:minmax(0,1fr) auto}.wbwbal li .wbwbar{grid-column:1/-1;grid-row:2}.wbwbal li button{grid-column:2;grid-row:1}.wbwbal li .wbwsay{grid-column:1/-1;grid-row:3}.wbwaxis{grid-template-columns:1fr}.wbwaxis span{grid-column:1}}
.wbwflag{color:var(--warn,#b3541e);font-size:13px;display:flex;gap:4px;align-items:center}
.wbwbal li .wbwflag{grid-column:1/-1}.wbwlist a{color:inherit}
.wbwpays li{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;justify-content:space-between}
.wbwst{font-size:13px;color:var(--mut);display:inline-flex;gap:4px;align-items:center}.wbwst.ok{color:var(--ok,#2f7d4f)}.wbwst.bad{color:var(--warn,#b3541e)}
#wbwPayForm .wbwdir{grid-column:1/-1}.wbwdir>div{display:flex;flex-wrap:wrap;gap:6px 18px}#wbwPayForm>.row{grid-column:1/-1;gap:10px;align-items:center}
#wbwRedSet summary{cursor:pointer}#wbwRedForm{gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px}
`;
