import { locale, t as uiText, tn, uiAttribute, uiTable } from './i18n.ts';
// Pot (/band/pot): the band's money as a ledger (DESIGN §10.6). Income per
// gig split among who played (minus that gig's costs first), costs (room,
// gear, studio, driving), balances per member and "verrekend" (a settlement
// done outside the app), a CSV per year and a year summary. Shared costs
// with other bands arrive as proposals a lid accepts; shared rehearsal rooms
// (rent by agreed shares) live in potrooms.ts.
// A ledger only: no payments, payment links or bank numbers. A lid sees and
// edits everything; an invaller sees only the lines they are in.

import { t as titleText } from './i18n.ts';
import { esc, api, app, toast, arm, bp, may, owner } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { costNotice, warnCost } from './costnotice.ts';
import { euro, parseEuro, balanceText, eventCosts, type EventCosts, type EventCost } from './potmoney.ts';
import { drawRooms } from './potrooms.ts';
import { balanceBars, moneyByMonth, monthName } from './minibars.ts';
import { nightKey, nightHref } from './mediapure.ts';
import { mixLayout, faderSvg, vuSvg } from './potmix.ts';
import { installStaffCss, motion } from './staff.ts';
import { settleHtml, SETTLE_CSS, type Money } from './potsettle.ts';
import { payCopyClick, decimalMark } from './paycopy.ts';

interface Share { member: number; weight?: number; fee?: number; amount: number }
interface Entry {
  id: number; kind: 'inkomst' | 'kosten' | 'verrekend'; category: string; day: string; event?: number; event_name?: string;
  description: string; amount: number; holder: number; to: number; split: string; km?: number; rate?: number; seats?: number;
  shared_cost?: number; created_by: string; rev: number; shares: Share[]; covered_by?: number; net?: number; mine: number;
}
interface Bal { member: number; name: string; balance: number; wbw?: number; paid?: number }
export interface SharedBand { band: number; name: string; players: number; share?: number; amount: number; status: string; decided_by?: string; mine?: boolean }
export interface SharedCost { id: number; origin: number; origin_name: string; event?: number; room?: number; room_name?: string; month?: string; day: string;
  description: string; amount: number; split: string; created_by: string; bands: SharedBand[];
  bill?: number; revenue?: boolean; with?: string }
interface Summary { year: string; income: number; costs: number; by_category: Record<string, number>; result: number; km: number; gigs: number; settled: number; per_member: Bal[] }
interface Pot { invaller_fees?: {event:number;member:number;fee:number}[]; year: string; years: string[]; members?: { id: number; name: string }[]; names: Record<string, string>; entries: Entry[]; balances: Bal[];
  kas: number; proposals: SharedCost[]; summary?: Summary; limited?: boolean; money?: Money }
interface Ev { id: number; day: string; part: string; kind: string; place: string; state: string }
interface Avail { member: number; day: string; part: string; answer: string }

const CAT: Record<string, string> = uiTable(() => ({ gage: 'Gage', inkomst: 'Overige inkomst', oefenruimte: uiText('uiBand.oefenruimte'), gear: 'Gear', studio: 'Studio', rijden: 'Rijden', gedeeld: 'Gedeelde kosten', overig: 'Overig' }));
const SPLIT: Record<string, string> = uiTable(() => ({ equal: uiText('uiBand.gelijkVerdeeld'), fixed: uiText('uiBand.vasteBedragenEerstDeRest'), custom: uiText('uiBand.naarVerhouding') }));
const TAX_URL = 'https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/inkomstenbelasting/wanneer_bent_u_ondernemer_voor_de_inkomstenbelasting/bron-van-inkomen';
const DEFAULT_RATE = 23; // cents per km: a suggestion, the band sets its own

let host: HTMLElement | null = null;
let pot: Pot | null = null;
let year = String(new Date().getFullYear());
let events: Ev[] = [];
let avail: Avail[] = [];
let form: { kind: string; entry?: Entry } | null = null;
let accepting = 0;
let feeTarget = 0;
/** The faders recall their positions once when the Pot opens, not on every redraw. */
let recall = true;
/** The member whose lines Regels shows alone (a tap on their channel), 0 for everyone. */
let who = 0;
/** Verrekenen: the lid opened the suggestion (cleared when it is sent or left to run on). */
let settling = false;

const lid = () => may('beheer');
const name = (id: number) => id === 0 ? uiText('uiBand.dePot') : pot?.names[String(id)] ?? (id < 0 ? uiText('uiLiedjes.iemandAnders') : 'oud lid');
const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { day: 'numeric', month: 'short', year: 'numeric' });
const evName = (e: Ev) => `${fmtDay(e.day)} · ${e.kind === 'optreden' ? uiText('firstsub.gig') : e.kind === 'studio' ? uiText('agenda.studio') : uiText('uiBand.repetitie')}${e.place ? ' ' + e.place : ''}`;

/** Draw the pot into el (the Band view's Pot tab). */
export async function showPot(el: HTMLElement) {
  if (!document.getElementById('potCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'potCss', textContent: CSS }));
  installStaffCss();
  host = el;
  const query = new URLSearchParams(location.search);
  feeTarget = lid() ? Number(query.get('gage')) : 0;
  if (feeTarget && /^\d{4}$/.test(query.get('jaar') ?? '')) year = query.get('jaar')!;
  recall = true;
  who = 0;
  settling = false;
  if (!el.dataset.bound) { el.dataset.bound = '1'; bind(el) }
  await load();
}

// One load at a time: a call while one is in flight asks for one more after
// it (two identical requests at once can stall each other in the browser).
let inflight = false, again = false;
async function load() {
  if (!host || !app.me) return;
  if (inflight) { again = true; return }
  inflight = true;
  try {
    const [p, pl] = await Promise.all([
      api<Pot>('GET', `/api/pot?year=${year}`),
      lid() ? api<{ events: Ev[]; availability: Avail[] }>('GET', `/api/planner?from=${year}-01-01&to=${year}-12-31`) : Promise.resolve(null),
    ]);
    if (!p.ok) { if (!again && host?.isConnected) host.innerHTML = `<p class="small">${uiText('uiBand.dePotLadenLukteNiet')}</p>`; return }
    pot = p.j;
    events = (pl?.ok ? pl.j.events : []).filter(e => e.state !== 'geschrapt');
    avail = pl?.ok ? pl.j.availability : [];
    if (!again) draw();
  } finally {
    inflight = false;
    if (again) { again = false; load() }
  }
}

function draw() {
  const box = host, p = pot;
  if (!box || !p) return;
  const keep = form ? readForm() : null;
  // The shared costs and rooms load on their own: keep what they show until they are back (no blank flash).
  const old = { shared: box.querySelector('#potShared'), rooms: box.querySelector('#potRooms') };
  box.innerHTML = `<div class="potwrap">
    <div class="row pothead"><h3>${esc(titleText('bandtab.pot'))}</h3>
      <label class="small">${uiText('uiBand.jaar')} <select id="potYear">${p.years.map(y => `<option${y === year ? ' selected' : ''}>${y}</option>`).join('')}</select></label>
      ${lid() ? `<span class="potadd">
        <button class="sm" data-p="new" data-kind="inkomst" data-tour="pot-nieuw">${icon('plus')} ${uiText('uiBand.gageOfInkomst')}</button>
        <button class="sm" data-p="new" data-kind="kosten" data-tour="pot-nieuw">${icon('plus')} ${uiText('uiLiedjes.kosten')}</button>
        <button class="sm" data-p="new" data-kind="rijden">${icon('plus')} ${uiText('uiBand.rijden')}</button>
        <button class="sm" data-p="new" data-kind="verrekend">${icon('check')} ${uiText('uiBand.verrekend')}</button>
        <a class="btn sm" href="/band/geld#potRooms">${uiText('uiBand.oefenruimtes')}</a>
        <a class="btn sm" id="potCsv" href="${bp('/api/pot/export?year=' + year)}" download data-tip="${uiAttribute('uiBand.alleRegelsVan')} ${year} ${uiAttribute('uiBand.voorEenSpreadsheet')}">${icon('download')} CSV ${year}</a></span>` : ''}
    </div>
    <p class="small">${uiText('uiBand.eenKasboekGeenBankAkkoord')} <a href="/ik/geld">${uiText('uiBand.ikWieBetaaldeWat')}</a>${uiText('uiBand.watJullieContantOfPer')} <b>${uiText('uiBand.verrekend')}</b>.${p.limited ? ` ${uiText('uiBand.jeZietAlleenDeRegels')}` : ''}</p>
    ${form ? `<div id="potFormBox">${formHtml(form.kind, form.entry)}</div>` : ''}
    ${p.proposals.length ? `<section class="potcard" id="potProps"><h4>${uiText('uiBand.voorstellenVanGedeeldeKosten')}</h4>${p.proposals.map(proposalHtml).join('')}</section>` : ''}
    ${lid() ? '<section class="potcard potwide" id="potGage" hidden></section>' : ''}
    <section class="potcard" id="potBal"><h4>${p.limited ? uiText('uiBand.jouwSaldo') : uiText('uiBand.wieKrijgtWat')}</h4>${balHtml(p)}</section>
    ${settleCard(p)}
    ${p.limited ? '' : monthsHtml(p)}
    <section class="potcard potwide" id="potRegels"><h4>${uiText('uiBand.regels')} ${year}</h4>${whoHtml(p)}${listHtml(p)}</section>
    ${p.summary ? summaryHtml(p.summary) : ''}
    ${lid() ? '<section class="potcard potwide" id="potShared"></section>' : ''}${lid() ? '<section class="potcard potwide" id="potRooms"></section>' : ''}
  </div>`;
  if (keep) fillForm(keep);
  const income = box.querySelector<HTMLFormElement>('#potForm[data-kind=inkomst]');
  if (income) feeOptions(income, false);
  const added=box.querySelector<HTMLFormElement>('#potForm:has([data-cost-note])');
  if(added)watchEvent(added);
  for (const [k, sel] of [['shared', '#potShared'], ['rooms', '#potRooms']] as const) { const n = box.querySelector(sel), o = old[k]; if (n && o) n.replaceWith(o) }
  if (lid()) drawRooms(box.querySelector('#potRooms')!, () => load());
  if (!lid()) return;
  drawShared(box.querySelector('#potShared')!);
  void drawGage(box.querySelector<HTMLElement>('#potGage')!);
}

// A mediated evening that is rond (store/mediation.go): its gage waits here
// as a proposal. A lid accepts it as a normal Gage line (into the pot, on
// the gig) or declines it (no line). Nothing is paid or collected.
interface GageProposal { request: number; kind: string; day: string; town: string; amount: number; event?: number }
async function drawGage(el: HTMLElement) {
  const r = await api<GageProposal[]>('GET', '/api/pot/gage', undefined, true);
  if (!el.isConnected) return;
  const list = r.ok ? r.j : [];
  el.hidden = !list.length;
  if (feeTarget && host && r.ok && lid() && host.closest('.view.active')) {
    const id = feeTarget;
    feeTarget = 0;
    const proposal = list.find(g => g.event===id);
    const booked = pot?.entries.find(e => e.event===id && e.category==='gage');
    const gig = events.find(e => e.id===id && e.kind==='optreden');
    // Prefer a booked fee or the mediator's proposal over a second entry.
    if (booked) host.querySelector(`[data-e="${booked.id}"]`)?.scrollIntoView({block:'center'});
    else if (proposal) requestAnimationFrame(()=>el.querySelector(`[data-gage="${proposal.request}"]`)?.scrollIntoView({block:'center'}));
    else if (gig && !form) {
      host.querySelector<HTMLButtonElement>('[data-p=new][data-kind=inkomst]')?.click();
      const f=host.querySelector<HTMLFormElement>('#potForm[data-kind=inkomst]');
      const select=f?.querySelector<HTMLSelectElement>('[name=event]');
      if(select){
        select.value=String(id);
        select.dispatchEvent(new Event('change',{bubbles:true}));
        f?.querySelector<HTMLInputElement>('[name=amount]')?.focus();
      }
      return;
    } else if (form) toast(uiText('uiBand.maakRegelEerstAf'));
  }
  if (!list.length) return;
  el.innerHTML = `<h4>${uiText('uiBand.gageViaBemiddeling')}</h4>${list.map(g => `<div class="row" data-gage="${g.request}" style="flex-wrap:wrap;gap:8px;align-items:center">
      <span class="grow"><b>${euro(g.amount)}</b> · ${esc(fmtDay(g.day))} · ${esc(g.town)}<span class="small"> ${uiText('uiBand.afgesprokenOpDeKaartVan')}</span></span>
      <button class="pri sm" data-gacc="1">${icon('check')} ${uiText('request.accept')}</button><button class="sm" data-gacc="0">${uiText('uiScene.afwijzen')}</button></div>`).join('')}`;
  el.querySelectorAll<HTMLButtonElement>('[data-gacc]').forEach(b => b.onclick = async () => {
    const id = b.closest<HTMLElement>('[data-gage]')!.dataset.gage;
    b.disabled = true;
    const x = await api('POST', '/api/pot/gage/' + id, { accept: b.dataset.gacc === '1' }, true);
    if (!x.ok) { b.disabled = false; toast(uiText('firstsub.failed'), 5000, 'shake'); return }
    toast(b.dataset.gacc === '1' ? uiText('uiBand.deGageStaatInDe') : uiText('uiBand.afgewezenErKomtGeenRegel'));
    load();
  });
}

/** Per month of the year: income up, costs down, the month's result as a line. The band's totals only. */
function monthsHtml(p: Pot) {
  const rows = moneyByMonth(year, p.entries);
  const inc = rows.reduce((a, r) => a + r.income, 0), out = rows.reduce((a, r) => a + r.costs, 0);
  if (!inc && !out) return '';
  const best = rows.reduce((a, r) => r.income - r.costs > a.income - a.costs ? r : a, rows[0]);
  return `<section class="potcard" id="potMonths"><h4>${uiText('uiBand.perMaand')}</h4>
    <p class="potmsum"><span><i class="potkey in"></i> In <b>${euro(inc)}</b></span><span><i class="potkey out"></i> ${uiText('firstday.off')} <b>${euro(out)}</b></span><span><i class="potkey net"></i> ${uiText('uiBand.saldo')} <b>${euro(inc - out)}</b></span></p>
    <div class="potchart">${balanceBars(rows, euro)}<div class="potmonths" aria-hidden="true">${rows.map(r => `<span>${monthName(r.month).slice(0, 1)}</span>`).join('')}</div></div>
    ${best.income - best.costs > 0 ? `<p class="small">${uiText('uiBand.besteMaand')} ${esc(monthName(best.month))}, ${euro(best.income - best.costs)} ${uiText('copy.surplus')}</p>` : ''}</section>`;
}

/** An entry's gig or rehearsal as a link to its evening (lids load the year's planner). */
function eventLink(e: Entry) {
  const ev = e.event ? events.find(x => x.id === e.event) : undefined;
  return ev ? `<a href="${nightHref(nightKey(ev.day, ev.part, ev.id))}" data-pot-event="${ev.id}">${icon(ev.kind === 'optreden' ? 'mic' : 'calendar')} ${esc(e.event_name ?? evName(ev))}</a>` : esc(e.event_name ?? '');
}

/**
 * Wie krijgt wat as a mixing desk (J53-6, potmix.ts): one channel per member
 * with its amount in words above a centre-zero fader, and for a lid the
 * master channel De pot with the kas as a VU meter. Only the balances the
 * Pot returns are drawn (an invaller: their own channel, no master).
 */
function balHtml(p: Pot) {
  const mix = mixLayout(p.balances, p.kas, p.summary?.income ?? 0, !!p.limited, year);
  const amt = (c: number) => balanceText(c).replace(euro(Math.abs(c)), `<b>${euro(Math.abs(c))}</b>`);
  const out = mix.channels.map(c => `<li data-m="${c.member}" class="pmch"><button type="button" class="pmbtn" data-p="who" data-who="${c.member}" aria-pressed="${who === c.member}" aria-label="${esc(c.words)}${uiText('uiBand.toonAlleenDeRegelsVan')} ${esc(c.name)}"><span class="pmtxt ${c.balance >= 0 ? 'potpos' : 'potneg'}">${amt(c.balance)}</span>${faderSvg(c)}<span class="pmname">${esc(c.name)}</span></button></li>`);
  if (mix.master) {
    const pb = p.balances.find(b => b.member === 0)?.balance ?? 0, m = mix.master;
    out.push(`<li data-m="0" class="pmch pmmaster"><span class="pmtxt">${uiText('uiBand.inKas')} <b>${euro(p.kas)}</b>${m.income > 0 ? ` <span class="small">${uiText('uiBand.van')} <b>${euro(m.income)}</b> ${uiText('uiBand.binnen')}</span>` : ''}${pb ? ' · ' + balanceText(pb, true) : ''}</span>${vuSvg(m)}<span class="pmname">${uiText('uiBand.dePot')}</span></li>`);
  }
  if (!out.length) return `<p class="small">${uiText('uiBand.iedereenStaatQuitte')}</p>`;
  const mo = recall ? motion() : 'off';
  recall = false;
  return `<ul class="potbal potmix" data-motion="${mo}" aria-label="${esc(mix.words)}">${out.join('')}</ul>
    <p class="small pmkey">${uiText('uiBand.bovenDe0KrijgtNog')}</p>`;
}

/** Verrekenen (potsettle.ts): the fewest transfers, sent ones waiting for Betaald, and earlier ones. */
function settleCard(p: Pot) {
  const m = p.money;
  if (!m) return '';
  const inner = settleHtml(m, { lid: lid(), me: app.me?.id ?? -1, name, showing: settling, fmtDate: ms => fmtDay(new Date(ms).toISOString().slice(0, 10)), band: app.me?.workspace.name, decimal: decimalMark() });
  return inner ? `<section class="potcard" id="potSettle"><h4>${uiText('settle.title')}</h4>${inner}</section>` : '';
}

/** An entry is someone's when they received or paid it, settled it, or carry a share of it. */
const touches = (e: Entry, m: number) => e.holder === m || e.to === m && e.kind === 'verrekend' || e.shares.some(s => s.member === m && s.amount !== 0);

/** Regels, all of them or only the tapped member's (newest first). */
function listHtml(p: Pot) {
  const list = (who ? p.entries.filter(e => touches(e, who)) : p.entries).slice().reverse();
  if (!list.length) return `<p class="small" id="potList">${who ? `${uiText('uiBand.geenRegelsMet')} ` + esc(name(who)) + ' in ' + year + '.' : `${uiText('uiBand.nogNietsIn')} ` + year + '.'}</p>`;
  return `<ul id="potList">${list.map(entryHtml).join('')}</ul>`;
}

/**
 * The tapped channel's chip above Regels: "Alleen Jan" with an x, and for a
 * lid, when Jan still owes or is owed, Verrekend with the amount ready
 * (owes: from Jan to De pot; is owed: from De pot to Jan).
 */
function whoHtml(p: Pot) {
  if (!who) return '';
  const bal = p.balances.find(b => b.member === who)?.balance ?? 0;
  const settle = lid() && bal !== 0
    ? `<button class="sm" data-p="new" data-kind="verrekend" data-holder="${bal < 0 ? who : 0}" data-to="${bal < 0 ? 0 : who}" data-amount="${Math.abs(bal)}">${icon('check')} ${esc(uiText('potView.settledWith', { name: name(who) }))}</button>` : '';
  const part = p.balances.find(b => b.member === who)?.wbw ?? 0;
  const wbw = part ? `<a class="small" href="/ik/wiebetaaldwat">${uiText('settle.wbwPart', { amount: euro(Math.abs(part)) })}</a>` : '';
  return `<div class="row potwho"><span class="potwhochip">${uiText('uiBand.alleen')} ${esc(name(who))}<button type="button" class="potwhox" data-p="whoclear" aria-label="${uiAttribute('uiBand.alleRegelsTonen')}">${icon('x')}</button></span>${settle}${wbw}</div>`;
}

function entryHtml(e: Entry) {
  const sign = e.kind === 'inkomst' ? '+' : e.kind === 'kosten' ? '−' : '';
  const what = e.kind === 'verrekend' ? `${esc(name(e.holder))} → ${esc(name(e.to))}` : esc(e.description || CAT[e.category] || e.category);
  const meta = [fmtDay(e.day), e.kind === 'verrekend' ? 'Verrekend' : CAT[e.category] ?? e.category];
  if (e.event_name) meta.push(eventLink(e));
  if (e.km) meta.push(`${e.km} km × ${euro(e.rate ?? 0)}${e.seats ? `, ${e.seats} mee` : ''}`);
  if (e.kind !== 'verrekend' && e.holder >= 0) meta.push((e.kind === 'inkomst' ? `${uiText('uiBand.ontvangenDoor')} ` : `${uiText('uiBand.betaaldDoor')} `) + esc(name(e.holder)));
  if (e.covered_by) meta.push(uiText('uiBand.gaatEerstVanDeGage'));
  else if (e.kind !== 'verrekend' && !pot?.limited) meta.push(SPLIT[e.split] ?? e.split);
  if (e.kind === 'inkomst' && e.net !== undefined && e.net !== e.amount && !pot?.limited) meta.push(uiText('potView.netAfterCosts', { amount: euro(e.net) }));
  const parts = e.shares.filter(s => s.amount !== 0).map(s => `<span data-sm="${s.member}">${esc(name(s.member))} ${euro(s.amount)}</span>`).join('');
  return `<li data-e="${e.id}"><div class="potline"><span class="potwhat">${what}</span>
      <span class="potamt">${pot?.limited ? (e.mine ? `${uiText('uiBand.jouwDeel')} ${euro(e.mine)}` : e.amount ? sign + euro(e.amount) : '') : sign + euro(e.amount)}</span></div>
    <div class="small">${meta.join(' · ')}</div>
    ${parts && !pot?.limited ? `<div class="potparts small">${parts}</div>` : ''}
    ${lid() ? `<div class="row potrowact"><button class="sm" data-p="edit">${icon('pencil')} ${uiText('set.change')}</button><button class="sm" data-p="del">${uiText('firstbook.remove')}</button></div>` : ''}</li>`;
}

function summaryHtml(s: Summary) {
  const cats = Object.entries(s.by_category).sort((a, b) => b[1] - a[1]);
  return `<section class="potcard potwide" id="potSum"><h4>${uiText('uiBand.jaaroverzicht')} ${esc(s.year)}</h4>
    <table class="pottab"><tbody>
      <tr><th>${uiText('uiBand.inkomsten')}</th><td>${euro(s.income)}</td><td class="small">${tn('potView.gigsWithFee', s.gigs)}</td></tr>
      ${cats.map(([c, v]) => `<tr><th>${esc(CAT[c] ?? c)}</th><td>−${euro(v)}</td><td></td></tr>`).join('')}
      <tr class="pottot"><th>${uiText('uiBand.resultaat')}</th><td>${euro(s.result)}</td><td class="small">${s.km ? uiText('potView.kmDriven', { km: s.km }) : ''}</td></tr>
    </tbody></table>
    ${s.per_member.length ? `<h4>${uiText('uiBand.perPersoonDeelVanHet')}</h4><ul class="potbal">${s.per_member.map(b => `<li><b>${esc(b.member === 0 ? uiText('uiBand.dePot') : b.name)}</b> ${euro(b.balance)}</li>`).join('')}</ul>` : ''}
    <p class="small">${uiText('uiBand.geenBelastingadviesOfMuziekinkomstenHobby')} <a href="${TAX_URL}" target="_blank" rel="noopener">${uiText('uiBand.bronVanInkomen')}</a>.</p>
    <div class="row"><button class="sm" data-p="print">${icon('file')} ${uiText('songs.print')}</button></div></section>`;
}

function proposalHtml(c: SharedCost) {
  const mine = c.bands.find(b => b.mine);
  const members = pot?.members ?? [];
  // One evening, two bands (E80): the share comes from the shared card, with the other band named.
  const from = c.bill ? uiText('bill.potWith', { day: fmtDay(c.day), band: c.with ?? '' }) : `${uiText('uiBand.vanAfzender')} ${esc(c.origin_name)} · ${fmtDay(c.day)}`;
  return `<div class="potprop" data-sc="${c.id}"${c.bill ? ` data-bill="${c.bill}"` : ''}><b>${esc(c.description)}</b>${c.revenue ? ` <span class="small">${uiText('bill.revenue')}</span>` : ''} <span class="small">${c.bill ? esc(from) : from} · totaal ${euro(c.amount)}</span>
    ${splitTable(c)}
    <p>${uiText(c.revenue ? 'bill.potIncome' : 'uiBand.jullieDeel')} <b>${euro(mine?.amount ?? 0)}</b></p>
    ${accepting === c.id ? `<form class="potacc" data-sc="${c.id}">
      <label>${uiText('uiBand.betaaldDoor2')} <select name="holder"><option value="0">${uiText('uiBand.dePot')}</option>${members.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join('')}</select></label>
      <fieldset><legend class="small">${uiText('uiBand.gedeeldDoorLeden')}</legend>${members.map(m => `<label><input type="checkbox" name="share" value="${m.id}" checked> ${esc(m.name)}</label>`).join('')}
        <label><input type="checkbox" name="share" value="0"> ${uiText('uiBand.dePot')}</label></fieldset>
      <div class="row"><button class="pri">${uiText('request.accept')}</button><button type="button" data-p="noaccept">${uiText('firstsub.cancel')}</button></div></form>`
      : `<div class="row"><button class="sm pri" data-p="accept">${icon('check')} ${uiText('request.accept')}</button><button class="sm" data-p="decline">${uiText('uiScene.afwijzen')}</button></div>`}</div>`;
}

export function splitTable(c: SharedCost) {
  const how = c.split === 'players' ? 'per speler' : c.split === 'shares' ? uiText('uiBand.naarAfgesprokenDeel') : 'gelijk per band';
  const st: Record<string, string> = { voorstel: 'voorstel', geaccepteerd: 'geaccepteerd', afgewezen: 'afgewezen' };
  return `<table class="pottab small"><caption>${uiText('uiBand.verdeling')} ${how}</caption><tbody>${c.bands.map(b => `<tr data-b="${b.band}"${b.mine ? ' class="potmine"' : ''}><th>${esc(b.name)}</th>
    <td>${c.split === 'players' ? `${b.players} ${b.players === 1 ? 'speler' : 'spelers'}` : c.split === 'shares' ? `deel ${b.share ?? 0}` : ''}</td><td>${euro(b.amount)}</td>
    <td class="potst st-${b.status}">${st[b.status] ?? b.status}${b.decided_by ? ' (' + esc(b.decided_by) + ')' : ''}</td></tr>`).join('')}</tbody></table>`;
}

// ---------- the entry form ----------

function partsFor(evId: number): number[] {
  const ms = pot?.members ?? [];
  const e = events.find(x => x.id === evId);
  if (!e) return ms.map(m => m.id);
  const kan = avail.filter(a => a.day === e.day && a.part === e.part && a.answer === 'kan').map(a => a.member).filter(id => ms.some(m => m.id === id));
  return kan.length ? kan : ms.map(m => m.id);
}

function formHtml(kind: string, e?: Entry) {
  const ms = pot?.members ?? [];
  const rijden = kind === 'rijden' || e?.category === 'rijden';
  const k = rijden ? 'kosten' : kind;
  const today = new Date().toISOString().slice(0, 10);
  const day = e?.day ?? (year === today.slice(0, 4) ? today : year + '-01-01');
  const who = (nm: string, label: string, v: number) => `<label>${label} <select name="${nm}"><option value="0"${v === 0 ? ' selected' : ''}>${uiText('uiBand.dePot')}</option>${ms.map(m => `<option value="${m.id}"${m.id === v ? ' selected' : ''}>${esc(m.name)}</option>`).join('')}</select></label>`;
  const title = e ? uiText('uiBand.regelWijzigen') : kind === 'inkomst' ? uiText('uiBand.gageOfInkomst') : kind === 'rijden' ? uiText('uiBand.rijdenKmVergoeding') : kind === 'verrekend' ? 'Verrekend' : uiText('uiLiedjes.kosten');
  const evOpts = `<option value="0">${uiText('uiAgenda.geen')}</option>${events.filter(x => k !== 'inkomst' || x.kind === 'optreden').map(x => `<option value="${x.id}"${x.id === e?.event ? ' selected' : ''}>${esc(evName(x))}</option>`).join('')}`;
  const sel = new Set(e ? e.shares.map(s => s.member) : partsFor(0));
  const share = (id: number) => e?.shares.find(s => s.member === id);
  const former = [...new Set([...(e?.shares.map(s=>s.member) ?? []), ...(k==='inkomst' ? (pot?.invaller_fees??[]).map(x=>x.member) : [])])]
    .filter(id=>id>0 && !ms.some(m=>m.id===id));
  const partRow = (id: number, label: string) => `<li${former.includes(id)?' data-former':''}><label><input type="checkbox" name="part" value="${id}"${sel.has(id) ? ' checked' : ''}> ${esc(label)}</label>
    <input class="potfee" data-fee="${id}" inputmode="decimal" placeholder="vast €" value="${share(id)?.fee != null ? euro(share(id)!.fee!).replace('€ ', '') : ''}" aria-label="${uiAttribute('uiBand.vastBedrag')} ${esc(label)}">
    <input class="potw" data-w="${id}" type="number" min="0" max="1000" value="${share(id)?.weight ?? 1}" aria-label="${uiAttribute('uiBand.deel')} ${esc(label)}"></li>`;
  return `<form id="potForm" class="potcard potwide" data-kind="${k}" data-rijden="${rijden ? 1 : 0}" data-split="${e?.split ?? 'equal'}"${e ? ` data-id="${e.id}" data-rev="${e.rev}"` : ''}>
    <h4>${title}</h4>
    <div class="potgrid">
      <label>${uiText('setlist.date')} <input type="date" name="day" value="${day}" required></label>
      ${k !== 'verrekend' ? `<label>${k === 'inkomst' ? uiText('firstsub.gig') : uiText('uiBand.bij')} <select name="event">${evOpts}</select></label>` : ''}
      ${k === 'kosten' && !rijden ? `<label>${uiText('firstday.type')} <select name="category">${['oefenruimte', 'gear', 'studio', 'overig'].map(c => `<option value="${c}"${e?.category === c ? ' selected' : ''}>${CAT[c]}</option>`).join('')}</select></label>` : ''}
      ${k === 'inkomst' ? `<label>${uiText('firstday.type')} <select name="category">${['gage', 'inkomst'].map(c => `<option value="${c}"${e?.category === c ? ' selected' : ''}>${CAT[c]}</option>`).join('')}</select></label>` : ''}
      ${k !== 'verrekend' ? `<label class="potwide">${uiText('uiAgenda.omschrijving')} <input name="description" maxlength="200" value="${esc(e?.description ?? (rijden ? 'Rijden' : ''))}" placeholder="${uiAttribute(k === 'inkomst' ? 'potView.incomeExample' : 'potView.costExample')}"></label>` : ''}
      ${rijden ? `<label>Km <input name="km" type="number" min="1" max="100000" value="${e?.km ?? ''}" required></label>
        <label>${uiText('uiBand.perKm')} <input name="rate" inputmode="decimal" value="${euro(e?.rate ?? DEFAULT_RATE).replace('€ ', '')}" required></label>
        <label>${uiText('uiBand.meeInDeAuto')} <input name="seats" type="number" min="0" max="9" value="${e?.seats ?? 0}"></label>`
        : `<label>${uiText('uiBand.bedrag')} <input name="amount" inputmode="decimal" placeholder="0,00" value="${e ? euro(e.amount).replace('€ ', '') : ''}" required></label>`}
      ${k === 'verrekend' ? who('holder', uiText('venue.from'), e?.holder ?? ms[0]?.id ?? 0) + who('to', uiText('uiBand.potNaar'), e?.to ?? 0)
        : who('holder', k === 'inkomst' ? uiText('uiBand.ontvangenDoor2') : rijden ? 'Bestuurder' : uiText('uiBand.betaaldDoor2'), e?.holder ?? 0)}
    </div>
    ${!e&&k==='kosten'&&!rijden?costNotice:''}
    ${k !== 'verrekend' ? `<div class="potsplit"><label>${uiText('uiBand.verdeling')} <select name="split">${Object.entries(SPLIT).map(([v, l]) => `<option value="${v}"${(e?.split ?? 'equal') === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <p class="small potsplithint">${k === 'inkomst' ? uiText('uiBand.wieSpeeldeMeeIngevuldUit') : uiText('uiBand.wieDraagtDezeKostenBij')}</p>
      ${k==='inkomst'?`<button type="button" class="sm" hidden data-use-fee>${titleText('gigsub.use')}</button>`:''}
      <ul class="potparts">${ms.map(m => partRow(m.id, m.name)).join('')}${former.map(id=>partRow(id,name(id))).join('')}${partRow(0, uiText('uiBand.dePot'))}</ul></div>` : ''}
    <div class="row"><button class="pri">${e ? uiText('firstday.save') : uiText('firstbook.add')}</button><button type="button" data-p="cancel">${uiText('firstsub.cancel')}</button></div>
  </form>`;
}

interface FormVals { [k: string]: string | string[] }
function readForm(): FormVals | null {
  const f = host?.querySelector<HTMLFormElement>('#potForm');
  if (!f) return null;
  const v: FormVals = {};
  if (f.dataset.suggested) v.suggested = f.dataset.suggested;
  for (const el of f.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')) {
    if(el.hasAttribute('data-cost-confirm'))continue;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') { if (el.checked) ((v['part'] as string[]) ??= []).push(el.value); continue }
    const key = el.name || (el.dataset.fee !== undefined ? 'fee' + el.dataset.fee : el.dataset.w !== undefined ? 'w' + el.dataset.w : '');
    if (key) v[key] = el.value;
  }
  v.part ??= [];
  return v;
}
function fillForm(v: FormVals) {
  const f = host?.querySelector<HTMLFormElement>('#potForm');
  if (!f) return;
  for (const el of f.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input,select')) {
    if(el.hasAttribute('data-cost-confirm'))continue;
    if (el instanceof HTMLInputElement && el.type === 'checkbox') { el.checked = (v.part as string[]).includes(el.value); continue }
    const key = el.name || (el.dataset.fee !== undefined ? 'fee' + el.dataset.fee : el.dataset.w !== undefined ? 'w' + el.dataset.w : '');
    if (key && typeof v[key] === 'string') el.value = v[key] as string;
  }
  if (typeof v.suggested === 'string') f.dataset.suggested = v.suggested;
  syncSplit(f);
}
// Offers belong to one performance, even if the player has since left.
// Prefill a new gage only. For an existing line (including a mediated
// payment), let the treasurer opt into the proposal before saving.
function feeOptions(f: HTMLFormElement, changed: boolean) {
  const use = f.querySelector<HTMLButtonElement>('[data-use-fee]');
  if (!use) return;
  const event = Number(f.querySelector<HTMLSelectElement>('[name=event]')!.value);
  const gig = f.querySelector<HTMLSelectElement>('[name=category]')!.value==='gage';
  const fees = gig ? pot?.invaller_fees?.filter(x=>x.event===event) ?? [] : [];
  const split = f.querySelector<HTMLSelectElement>('[name=split]')!;
  const entry = pot?.entries.find(x=>x.id===Number(f.dataset.id));
  const booked = pot?.entries.some(x=>x.category==='gage' && x.event===event);
  const apply = () => {
    for (const x of fees) {
      f.querySelector<HTMLInputElement>(`[name=part][value="${x.member}"]`)!.checked=true;
      f.querySelector<HTMLInputElement>(`[data-fee="${x.member}"]`)!.value=euro(x.fee).replace('€ ','');
    }
    split.value='fixed';
    syncSplit(f);
    use.hidden=true;
  };
  if (!entry && changed) {
    if (f.dataset.suggested) {
      for (const input of f.querySelectorAll<HTMLInputElement>('[data-fee]')) input.value='';
      if (split.value==='fixed') split.value='equal';
      delete f.dataset.suggested;
      syncSplit(f);
    }
    if (fees.length && !booked) { apply(); f.dataset.suggested=String(event) }
  }
  for (const row of f.querySelectorAll<HTMLElement>('[data-former]')) {
    const part = row.querySelector<HTMLInputElement>('[name=part]')!;
    row.hidden=!part.checked && !fees.some(x=>x.member===+part.value);
  }
  use.hidden=!entry || entry.event!==event || !fees.some(x=>!entry.shares.some(s=>s.member===x.member && s.fee===x.fee));
  use.onclick=apply;
}

function syncSplit(f: HTMLFormElement) {
  const split = f.querySelector<HTMLSelectElement>('[name=split]')?.value ?? 'equal';
  f.dataset.split = split;
}

// Show the known ledger rows immediately, then add only the advances
// visible to this musician. Older events may not have an accessible page.
function watchEvent(f:HTMLFormElement){
  const event=f.querySelector<HTMLSelectElement>('[name=event]')!;
  let rows:EventCost[]=[], request=0;
  const draw=()=>warnCost(f,rows,true);
  const refresh=async()=>{
    const id=Number(event.value), generation=++request, who=owner();
    rows=id?(pot?.entries??[]).filter(e=>e.kind==='kosten'&&e.event===id).map(e=>({...e,ledger:'pot'})):[];
    draw();
    if(!id)return;
    const r=await api<EventCosts>('GET','/api/wbw/events/'+id,undefined,true);
    if(!r.ok||!f.isConnected||generation!==request||who!==owner()||!lid())return;
    rows=eventCosts(r.j);
    draw();
  };
  event.onchange=refresh;
  f.addEventListener('ledgerchange',refresh);
  f.addEventListener('input',e=>{
    if((e.target as HTMLElement).matches('[name=amount],[name=description]'))draw();
  });
  void refresh();
}

async function submit(f: HTMLFormElement) {
  const v = readForm()!;
  const kind = f.dataset.kind!, rijden = f.dataset.rijden === '1';
  const body: Record<string, unknown> = { kind, day: v.day, description: v.description ?? '', holder: +(v.holder ?? 0), event: +(v.event ?? 0), category: rijden ? 'rijden' : v.category ?? '' };
  if (rijden) {
    const rate = parseEuro(String(v.rate));
    if (rate === null || !+v.km) { toast(uiText('uiBand.vulDeKilometersEnHet'), 4000, 'shake'); return }
    Object.assign(body, { km: +v.km, rate, seats: +(v.seats ?? 0), amount: 1 });
  } else {
    const a = parseEuro(String(v.amount));
    if (!a) { toast(uiText('uiBand.vulEenBedragInBijvoorbeeld'), 4000, 'shake'); return }
    body.amount = a;
  }
  if (kind === 'verrekend') body.to = +(v.to ?? 0);
  else {
    const split = String(v.split ?? 'equal');
    body.split = split;
    const parts = (v.part as string[]).map(Number);
    if (!parts.length) { toast(uiText('uiBand.kiesWieMeedeelt'), 4000, 'shake'); return }
    body.shares = parts.map(id => {
      const s: Record<string, number> = { member: id };
      if (split === 'custom') s.weight = +(v['w' + id] || 0);
      if (split === 'fixed' && String(v['fee' + id] ?? '').trim()) { const fee = parseEuro(String(v['fee' + id])); if (fee !== null) s.fee = fee }
      return s;
    });
  }
  const id = f.dataset.id;
  if (id) body.rev = +f.dataset.rev!;
  const r = await api(id ? 'PUT' : 'POST', id ? `/api/pot/entries/${id}` : '/api/pot/entries', body);
  if (r.status === 409) { toast(uiText('uiBand.iemandAndersWijzigdeDezeRegel'), 6000, 'shake'); form = null; await load(); return }
  if (!r.ok) { toast(r.j?.error?.includes('split') ? uiText('uiBand.dezeVerdelingKloptNietKies') : uiText('firstday.failedSave'), 5000, 'shake'); return }
  form = null;
  toast(id ? uiText('livepub.saved') : kind === 'verrekend' ? uiText('uiBand.verrekendGenoteerd') : uiText('uiBand.toegevoegdAanDePot'), 3000, 'nod');
  if (body.day && String(body.day).slice(0, 4) !== year) year = String(body.day).slice(0, 4);
  await load();
}

// ---------- shared costs (lid): the band's items and "Kosten delen" ----------

// The newest drawShared call: draw() keeps the same #potShared element
// through a redraw, so an older read that answers late must not draw over
// the newer one (it left an accepted share a proposal on screen).
let sharedSeq = 0;
async function drawShared(el: HTMLElement) {
  const my = ++sharedSeq;
  const [cs, cands] = await Promise.all([api<SharedCost[]>('GET', '/api/shared-costs'), api<{ id: number; name: string }[]>('GET', '/api/shared-costs/candidates')]);
  if (!el.isConnected || my !== sharedSeq) return;
  const list = cs.ok ? cs.j : [], bands = cands.ok ? cands.j : [];
  const myId = app.me?.workspace.id ?? 0;
  el.innerHTML = `<h4>${uiText('uiBand.gedeeldeKostenMetAndereBanden')}</h4>
    <p class="small">${uiText('uiBand.eenKostenpostBijEenAvond')}</p>
    ${list.length ? `<ul class="potshared">${list.map(c => `<li data-sc="${c.id}"><b>${esc(c.description)}</b> <span class="small">${fmtDay(c.day)} · ${euro(c.amount)}${c.origin !== myId ? ` ${uiText('uiBand.van2')} ` + esc(c.origin_name) : ''}</span>${splitTable(c)}
      ${c.origin === myId && !c.bands.some(b => !b.mine && b.status === 'geaccepteerd') ? `<button class="sm" data-p="scdel">${uiText('firstchannel.withdraw')}</button>` : ''}</li>`).join('')}</ul>` : ''}
    ${bands.length ? `<details id="scBox"><summary>${icon('plus')} ${uiText('uiBand.kostenDelenMetEenAndere')}</summary>
      <form id="scForm" class="potgrid">
        <label>${uiText('uiBand.bij')} <select name="event">${events.map(x => `<option value="${x.id}">${esc(evName(x))}</option>`).join('')}<option value="0">${uiText('uiBand.geenAvondAlleenEenDatum')}</option></select></label>
        <label>${uiText('uiBand.datumZonderAvond')} <input type="date" name="day" value="${new Date().toISOString().slice(0, 10)}"></label>
        <label class="potwide">${uiText('uiAgenda.omschrijving')} <input name="description" maxlength="200" placeholder="${uiAttribute('uiBand.zaalhuurJam')}" required></label>
        <label>${uiText('uiBand.bedrag')} <input name="amount" inputmode="decimal" placeholder="0,00" required></label>
        <label>${uiText('uiBand.verdeling')} <select name="split"><option value="band">${uiText('uiBand.gelijkPerBand')}</option><option value="players">${uiText('uiBand.perSpeler')}</option></select></label>
        <ul class="potparts potwide"><li><label><input type="checkbox" checked disabled> ${esc(uiText('potView.ourBand', { band: app.me?.workspace.name ?? '' }))}</label> <input type="number" min="0" max="100" value="${pot?.members?.length ?? 1}" data-pl="${myId}" aria-label="${uiAttribute('uiBand.spelers')}"></li>
          ${bands.map(b => `<li><label><input type="checkbox" name="band" value="${b.id}"> ${esc(b.name)}</label> <input type="number" min="0" max="100" value="1" data-pl="${b.id}" aria-label="${uiAttribute('uiBand.spelers')} ${esc(b.name)}"></li>`).join('')}</ul>
        <div class="row potwide"><button class="pri">${uiText('uiOverleg.voorstellen')}</button></div>
      </form></details>` : `<p class="small">${uiText('uiBand.kostenDelenKanMetBanden')}</p>`}`;
}

async function proposeShared(f: HTMLFormElement) {
  const fd = new FormData(f), myId = app.me?.workspace.id ?? 0;
  const amount = parseEuro(String(fd.get('amount') ?? ''));
  const picked = fd.getAll('band').map(Number);
  if (!amount || !picked.length) { toast(uiText('uiBand.vulEenBedragInEn'), 4000, 'shake'); return }
  const pl = (id: number) => +(f.querySelector<HTMLInputElement>(`[data-pl="${id}"]`)?.value ?? 1);
  const r = await api('POST', '/api/shared-costs', { event: +String(fd.get('event')), day: String(fd.get('day')), description: String(fd.get('description')), amount,
    split: String(fd.get('split')), bands: [myId, ...picked].map(b => ({ band: b, players: pl(b) })) });
  if (!r.ok) { toast(uiText('uiAgenda.voorstellenLukteNiet'), 4000, 'shake'); return }
  toast(uiText('uiBand.voorgesteldElkeBandZietZijn'), 5000, 'nod');
  await load();
}

// ---------- events ----------

function bind(el: HTMLElement) {
  el.addEventListener('change', e => {
    const t = e.target as HTMLElement;
    if (t.id === 'potYear') { year = (t as HTMLSelectElement).value; form = null; load(); return }
    const f = t.closest<HTMLFormElement>('#potForm');
    if (!f) return;
    if (t.matches('[name=split]')) syncSplit(f);
    if (t.matches('[name=event],[name=category]')) {
      // The day follows the event; a gage also takes who played (the planner's "kan").
      const ev = events.find(x => x.id === +f.querySelector<HTMLSelectElement>('[name=event]')!.value);
      if (ev && t.matches('[name=event]')) f.querySelector<HTMLInputElement>('[name=day]')!.value = ev.day;
      if (f.dataset.kind === 'inkomst' && !f.dataset.id && (t.matches('[name=event]') || f.dataset.suggested)) {
        const want = new Set(partsFor(ev?.id ?? 0));
        for (const c of f.querySelectorAll<HTMLInputElement>('input[name=part]')) c.checked = want.has(+c.value);
        const d = f.querySelector<HTMLInputElement>('[name=description]')!;
        if (ev && !d.value) d.value = 'Gage' + (ev.place ? ' ' + ev.place : '');
      }
      feeOptions(f, true);
    }
  });
  el.addEventListener('submit', async e => {
    const f = e.target as HTMLFormElement;
    if (f.id === 'potForm') {
      e.preventDefault();
      const button=f.querySelector<HTMLButtonElement>('.pri')!;
      if(button.disabled)return;
      button.disabled=true;
      try{await submit(f)}finally{button.disabled=false}
    }
    else if (f.id === 'scForm') { e.preventDefault(); await proposeShared(f) }
    else if (f.classList.contains('potacc')) {
      e.preventDefault();
      const fd = new FormData(f), shares = fd.getAll('share').map(Number);
      if (!shares.length) { toast(uiText('uiBand.kiesWieHetDeelDraagt'), 4000, 'shake'); return }
      const r = await api('POST', `/api/shared-costs/${f.dataset.sc}/accept`, { holder: +String(fd.get('holder')), shares });
      if (!r.ok) { toast(uiText('uiBand.accepterenLukteNiet'), 4000, 'shake'); return }
      accepting = 0;
      toast(uiText('uiBand.geaccepteerdHetDeelStaatNu'), 4000, 'nod');
      await load();
    }
  });
  el.addEventListener('click', e => { void payCopyClick(e) });
  el.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-p]');
    if (!b) return;
    const li = b.closest<HTMLElement>('[data-e]'), sc = b.closest<HTMLElement>('[data-sc]');
    switch (b.dataset.p) {
      case 'new': {
        form = { kind: b.dataset.kind! }; draw();
        const f = host?.querySelector<HTMLFormElement>('#potForm');
        // Verrekend from a channel's chip: who, to whom and the open amount are filled in.
        if (f && b.dataset.amount) {
          f.querySelector<HTMLSelectElement>('[name=holder]')!.value = b.dataset.holder!;
          f.querySelector<HTMLSelectElement>('[name=to]')!.value = b.dataset.to!;
          f.querySelector<HTMLInputElement>('[name=amount]')!.value = euro(+b.dataset.amount).replace('€ ', '');
        }
        f?.scrollIntoView({ block: 'nearest' });
        f?.querySelector<HTMLElement>('input[name=day]')?.focus();
        break;
      }
      case 'who': { const m = +b.dataset.who!; who = who === m ? 0 : m; draw(); if (who) host?.querySelector('#potRegels')?.scrollIntoView({ block: 'nearest' }); break }
      case 'whoclear': who = 0; draw(); break;
      case 'cancel': form = null; draw(); break;
      case 'edit': { const en = pot?.entries.find(x => x.id === +li!.dataset.e!); if (en) { form = { kind: en.kind, entry: en }; draw(); host?.querySelector('#potForm')?.scrollIntoView({ block: 'nearest' }) } break }
      case 'del': arm(b, uiText('uiBand.echtWeghalen'), async () => { const r = await api('DELETE', `/api/pot/entries/${li!.dataset.e}`); if (r.ok) { toast(uiText('firstsub.freeRemoved'), 3000); await load() } else toast(uiText('uiBand.weghalenLukteNiet')) }); break;
      case 'accept': accepting = +sc!.dataset.sc!; draw(); break;
      case 'noaccept': accepting = 0; draw(); break;
      case 'decline': arm(b, uiText('uiBand.echtAfwijzen'), async () => { const r = await api('POST', `/api/shared-costs/${sc!.dataset.sc}/decline`); if (r.ok) { toast(uiText('adminMsg.decline'), 3000); await load() } }); break;
      case 'scdel': arm(b, uiText('uiBand.echtIntrekken'), async () => { const r = await api('DELETE', `/api/shared-costs/${sc!.dataset.sc}`); if (r.ok) await load(); else toast(uiText('uiBand.intrekkenLukteNiet')) }); break;
      case 'print': window.print(); break;
      case 'stgo': settling = true; draw(); host?.querySelector('#potSettle')?.scrollIntoView({ block: 'nearest' }); break;
      case 'strun': settling = false; draw(); if (!pot?.money?.open.length) toast(uiText('settle.ranOn'), 4000); break;
      case 'stsend': {
        const transfers = pot?.money?.suggestion ?? [];
        (b as HTMLButtonElement).disabled = true;
        const r = await api('POST', '/api/pot/verrekenen', { transfers }, true);
        (b as HTMLButtonElement).disabled = false;
        if (r.status === 409) { toast(uiText('settle.changed'), 5000, 'shake'); settling = true; await load(); break }
        if (!r.ok) { toast(uiText('firstsub.failed'), 5000, 'shake'); break }
        settling = false;
        toast(uiText('settle.sent'), 4000, 'nod');
        await load();
        break;
      }
      case 'stpaid': {
        const id = b.closest<HTMLElement>('[data-st]')?.dataset.st;
        (b as HTMLButtonElement).disabled = true;
        const r = await api('POST', `/api/pot/settlements/${id}/paid`, undefined, true);
        if (!r.ok) { (b as HTMLButtonElement).disabled = false; toast(uiText('firstsub.failed'), 5000, 'shake'); await load(); break }
        toast(uiText('settle.paidDone'), 4000, 'nod');
        await load();
        break;
      }
      case 'stdel': arm(b, uiText('settle.sure'), async () => { const r = await api('DELETE', `/api/pot/settlements/${b.closest<HTMLElement>('[data-st]')?.dataset.st}`, undefined, true); if (r.ok) { toast(uiText('settle.withdrawn'), 3000); await load() } else toast(uiText('firstsub.failed'), 4000, 'shake') }); break;
    }
  });
}

onLive(e => {
  // The band's own Wie betaalde wat counts in the running balance too.
  if (e.type !== 'changed' || (e.topic !== 'pot' && e.topic !== 'rooms' && e.topic !== 'wbw') || !host?.isConnected || host.hidden) return;
  if (form || accepting) {
    if(e.topic==='pot')host.querySelector('#potForm')?.dispatchEvent(new Event('ledgerchange'));
    return; // Refresh warnings without replacing the open form.
  }
  load();
});

const CSS = `
.potwrap{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(340px,100%),1fr));gap:14px;max-width:1100px;align-content:start}
.potwrap>p,.pothead{grid-column:1/-1;margin:0}.pothead{gap:10px;flex-wrap:wrap;align-items:center}.pothead h3{margin:0}
.potadd{display:inline-flex;flex-wrap:wrap;gap:6px}
.potcard{background:var(--card);border-radius:16px;padding:14px 16px;display:grid;gap:8px;align-content:start}
.potcard h4{margin:0}.potwide{grid-column:1/-1}
#potList,.potbal,.potshared{list-style:none;margin:0;padding:0;display:grid;gap:8px}
#potList>li{border-bottom:1px solid var(--line);padding-bottom:8px}
.potline{display:flex;justify-content:space-between;gap:12px}.potamt{font-variant-numeric:tabular-nums;white-space:nowrap}
.potparts{display:flex;flex-wrap:wrap;gap:4px 12px;margin:0;padding:0;list-style:none}
.potpos{color:var(--ok,#2f7d4f)}.potneg{color:var(--warn,#b3541e)}
.potrowact{gap:6px}
#potList a[data-pot-event]{display:inline-flex;align-items:center;gap:3px}#potList a[data-pot-event] .ic{width:14px;height:14px}
.potmsum{display:flex;flex-wrap:wrap;gap:4px 16px;margin:0;font-variant-numeric:tabular-nums}.potmsum span{display:inline-flex;align-items:center;gap:6px}
.potkey{display:inline-block;width:10px;height:10px;border-radius:2px}.potkey.in,.potbars .in{background:var(--ok,#2f7d4f);fill:var(--ok,#2f7d4f)}
.potkey.out,.potbars .out{background:color-mix(in srgb,var(--warn,#b3541e) 70%,var(--card));fill:color-mix(in srgb,var(--warn,#b3541e) 70%,var(--card))}
.potkey.net{height:3px;background:var(--ink)}.potbars .net{fill:var(--ink)}
.potchart{display:grid;gap:2px}.potbars{width:100%;height:110px;display:block}.potbars .mid{stroke:var(--line);stroke-width:1}
.potmonths{display:grid;grid-template-columns:repeat(12,1fr);text-align:center;font-size:11px;color:var(--mut)}.potbal li{display:flex;justify-content:space-between;gap:10px}
.potgrid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px 12px}
.potgrid label,.potsplit>label{display:grid;gap:2px;font-size:13px}
#potForm .potparts{display:grid;gap:4px}#potForm .potparts li{display:flex;gap:8px;align-items:center}
.potfee,.potw{width:80px}
#potForm .potfee,#potForm .potw{display:none}#potForm[data-split=fixed] .potfee,#potForm[data-split=custom] .potw{display:inline-block}
.pottab{border-collapse:collapse;width:100%}.pottab th{text-align:left;font-weight:500}.pottab td,.pottab th{padding:3px 6px;border-bottom:1px solid var(--line)}
.pottab caption{text-align:left;color:var(--mut)}.pottab td{font-variant-numeric:tabular-nums}.pottot th,.pottot td{font-weight:700}
.potmine th{font-weight:700}.potst.st-afgewezen{color:var(--mut);text-decoration:line-through}.potst.st-geaccepteerd{color:var(--ok,#2f7d4f)}
.potprop{border-top:1px solid var(--line);padding-top:8px;display:grid;gap:6px}
.potacc fieldset{border:0;padding:0;margin:0;display:flex;flex-wrap:wrap;gap:4px 12px}
.potrooms{list-style:none;margin:0;padding:0;display:grid;gap:12px}.potroom{border-top:1px solid var(--line);padding-top:10px;display:grid;gap:8px}
.potbook{list-style:none;margin:0;padding:0;display:grid;gap:4px}.potbook li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.potbook li.potclash{color:var(--warn,#b3541e)}.potcode{font-family:var(--mono,monospace);font-size:18px;letter-spacing:2px}
.potmix{grid-template-columns:repeat(auto-fit,minmax(56px,1fr));gap:10px 5px;align-items:end}
.potbal li.pmch{display:grid;grid-template-rows:auto 128px auto;justify-items:center;align-items:end;gap:4px;text-align:center;min-width:0}
.pmtxt{font-size:12px;line-height:1.25;font-variant-numeric:tabular-nums;align-self:end}.pmtxt b{white-space:nowrap;font-size:12.5px}
.pmtxt .small{display:block;font-size:11px}.pmtxt .small b{font-size:11px;font-weight:400}
.pmch svg{width:32px;height:120px;overflow:visible}
.pmname{background:var(--ink);color:var(--bg);border-radius:6px;padding:3px 6px;font-size:12px;font-weight:700;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-sizing:border-box;width:100%}
.pmbtn{all:unset;box-sizing:border-box;display:grid;grid-template-rows:subgrid;grid-row:1/-1;justify-items:center;align-items:end;gap:4px;width:100%;cursor:pointer;border-radius:8px;padding:2px 0}
.pmbtn:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}.pmbtn:focus-visible{outline:2px solid var(--acc);outline-offset:2px}
.pmbtn[aria-pressed=true]{background:color-mix(in srgb,var(--acc) 12%,transparent)}.pmbtn[aria-pressed=true] .pmname{background:var(--action);color:#fff}
.potwho{gap:8px;flex-wrap:wrap;align-items:center}.potwhochip{display:inline-flex;align-items:center;gap:4px;border:1px solid var(--acc);color:var(--accent-text);border-radius:999px;padding:3px 6px 3px 10px;font-size:13px;font-weight:600}.potwhox{all:unset;cursor:pointer;display:inline-flex;padding:2px}.potwhox .ic{width:14px;height:14px}
.pmmaster{border-left:1px solid var(--line);padding-left:4px}
.pmtick{stroke:var(--st-mut);stroke-opacity:.45;stroke-width:1}.pmtick.z{stroke-opacity:.9;stroke-width:1.6}
.pmtrack{stroke:var(--st-ink);stroke-opacity:.6;stroke-width:3;stroke-linecap:round}
.pmbar{stroke-width:3;stroke-linecap:round;transform-box:view-box;transform-origin:16px 60px}
.pmknob rect{fill:var(--card);stroke-width:2}.pmknob line{stroke-width:2}
.pmfader.pos .pmbar,.pmfader.pos .pmknob *{stroke:var(--ok,#2f7d4f)}.pmfader.neg .pmbar,.pmfader.neg .pmknob *{stroke:var(--warn,#b3541e)}.pmfader.zero .pmknob *{stroke:var(--st-mut)}
.pmseg{fill:var(--line)}.pmseg.on{fill:var(--st-kl)}
.pmkey{margin:0}
[data-motion=on] .pmknob{animation:pmrecall .9s cubic-bezier(.2,.8,.2,1) both}
[data-motion=on] .pmbar{animation:pmbar .9s cubic-bezier(.2,.8,.2,1) both}
[data-motion=on] .pmseg.on{animation:pmseg .25s ease-out both;animation-delay:calc(var(--i) * 45ms)}
@keyframes pmrecall{from{transform:translateY(var(--d))}to{transform:none}}
@keyframes pmbar{from{transform:scaleY(0)}to{transform:none}}
@keyframes pmseg{from{fill:var(--line)}}
@media (prefers-reduced-motion:reduce){[data-motion] .pmknob,[data-motion] .pmbar,[data-motion] .pmseg{animation:none}}
${SETTLE_CSS}
@media print{body *{visibility:hidden}#potSum,#potSum *{visibility:visible}#potSum{position:absolute;inset:0}#potSum .row{display:none}}
`;
