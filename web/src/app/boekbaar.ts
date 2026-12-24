import { serverProblem } from './serverproblem.ts';
import { dateFormatter, t as uiText, tn, uiAttribute } from './i18n.ts';
// Boekbaar and the band's side of a mediated evening (store/mediation.go).
// Bandinstellingen → Boekbaar (lid, off by default): the kinds of evening,
// region, for fun or paid, minimum fee per musician, own sound, set length
// and a contact person. A mediator then asks the band only when it fits and is free; the calm
// request shows what, where (the town), when, the band's own fee range and
// why it was asked, never the organiser or the total budget. Interesse puts
// the date in the planner as a voorstel at once; silence is no. Once picked
// the band confirms its own line on the agreement card (afspraken.ts) and
// can still cancel late (Afzeggen).
import { api, esc, toast, mascot } from './core.ts';
import { icon } from './icons.ts';
import { loadRegions, regionName } from './regions.ts';
import { refreshProfileLinks } from './bandpage.ts';
import { afspraakPath } from './afspraakpure.ts';
import { cardHtml, CARD_CSS, KIND, PRESENT, labelled, euro, eveningDay, type EveningCard } from './afspraken.ts';
import { inOrder, rowName, shifted, type Programme } from './programmaplan.ts';

export interface BandAsk {
  request: number; kind: string; day: string; start: string; end: string; town: string; place?: string; indoor: boolean; guests: number; present: string[];
  for_fun: boolean; fee_low: number; fee_high: number; deadline: number; answer: string; note?: string; role?: string; again?: boolean; event?: number;
  state: 'open' | 'wacht' | 'gekozen' | 'reserve' | 'gesloten' | 'verwijderd' | 'verlopen'; card: boolean; wishes?: string[]; fee_state?: string;
  programme?: string; // a committee's programme (S39): its name
  /** Chosen, and the band's own line still waits for a lid's confirmation (Vandaag: Bevestig jullie regel). */
  confirm?: boolean;
}
interface Setting { use_profile?: boolean; on: boolean; kinds: string[]; region: string; wider: boolean; for_fun: boolean; min_fee: number; own_pa: number; set_length: string; contact: number; contact_phone: string }

const CSS = `
.bkreq{border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:6px;background:var(--card)}
.bkreq h4{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}
.bkreq .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bkreq input[type=text]{flex:1;min-width:160px;min-height:40px;font-size:15px}
.bkreq .state{font-weight:600;color:var(--accent-text)}
.bkreq .bkgig{justify-self:start}
.bkkinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:2px 10px}
.bkkinds label{display:flex;gap:6px;align-items:center;min-height:34px}
.bkprog{border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:8px;background:var(--card);margin-bottom:10px}
.bkprog h4{margin:0;font-size:15px}.bkprog ol{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.bkprog li{display:grid;grid-template-columns:6.5em 1fr;gap:8px}.bkprog li.mine{font-weight:700}.bkprog time{font-variant-numeric:tabular-nums}
.bkprog .was{display:block;font-size:12px;color:var(--mut);text-decoration:line-through;font-weight:400}
.bkprog .chips{display:flex;flex-wrap:wrap;gap:6px}.bkprog .chips label{display:inline-flex;gap:6px;align-items:center;min-height:40px;padding:0 10px;border:1px solid var(--line);border-radius:99px}
.bkprog .late{font-weight:700;color:var(--accent-text)}
.bkorg{border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:8px;background:var(--card);margin-top:10px}
.bkorg .check{display:flex;gap:8px;align-items:flex-start;min-height:44px}.bkorg .check input{margin-top:3px}
.bkorg .field{display:grid;gap:4px}.bkorg input[type=tel]{min-height:44px;font-size:16px;max-width:320px;width:100%;box-sizing:border-box}.bkorg button{min-height:44px}
${CARD_CSS}`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const short = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short' });

/** The calm request as a card (Vandaag → Te doen, and Boekbaar). */
export function askHtml(a: BandAsk, may: boolean): string {
  const fee = a.for_fun ? uiText('uiAgenda.voorDeLolEtenEn') : uiText('socialMsg.fee', {low: euro(a.fee_low), high: euro(a.fee_high)});
  const pa = a.present.includes('pa') ? uiText('uiScene.geluidIsEr') : uiText('uiScene.geluidNogNietGeregeld');
  const state = a.state === 'wacht' ? `<span class="state">${uiText('uiScene.interesseGegevenDeBemiddelaarStelt')}</span>`
    : a.state === 'gekozen' ? `<span class="state">${uiText('uiScene.gekozenDeDatumStaatAls')}</span>`
    : a.state === 'reserve' && !a.again ? `<span class="state">${uiText('uiScene.nietGekozenJeStaatOp')}</span>`
    : a.state === 'gesloten' ? `<span class="state">${uiText('uiScene.dezeAvondGaatNietDoor')}</span>`
    : a.state === 'verwijderd' ? `<span class="state" data-deleted>${uiText('uiScene.verwijderdDoorDeOrganisatorDeze')}</span>`
    : a.state === 'verlopen' ? `<span class="state" data-purged>${uiText('firstday.expired')}</span>` : '';
  const ask = a.state === 'open' || a.again;
  return `<article class="bkreq" data-ask="${a.request}">
    <h4>${icon('calendar')} ${a.programme ? `${uiText('prog.word')} · ${esc(a.programme)}` : `${uiText('uiScene.bemiddeling')} ${a.again ? uiText('uiScene.nogSteedsVrij') : uiText('uiScene.eenAvond')}`}</h4>
    <span><b>${esc(KIND[a.kind] ?? a.kind)} · ${esc(eveningDay(a.day))} · ${esc(a.start)}–${esc(a.end)}</b></span>
    <span>${esc(a.town)}${a.place ? ' · ' + esc(a.place) : ''} · ${uiText(a.indoor ? 'mediation.indoor' : 'mediation.outdoor')} · ${tn('mediation.guests', a.guests)}</span>
    <span>${esc(fee)}</span><span>${esc(pa)}${a.present.length ? ' · ' + esc(uiText('mediation.present', { list: a.present.map(p => PRESENT[p] ?? p).join(', ') })) : ''}</span>
    ${a.wishes?.length ? `<span class="small">${uiText('uiScene.wensenVanDeOrganisator')} ${esc(a.wishes.join(' · '))}</span>` : ''}
    ${ask ? `<span class="small">${uiText('uiScene.waaromJullieHetPastBij')} ${esc(short.format(new Date(a.deadline * 1000)))}.</span>` : ''}
    ${state}
    ${a.event && ['wacht', 'gekozen', 'reserve'].includes(a.state) ? `<a class="btn sm bkgig" href="${afspraakPath(a.event)}" data-ask-gig="${a.event}">${icon('calendar')} ${uiText('mediation.toGig')}</a>` : ''}
    ${ask && may ? `<div class="row"><input type="text" maxlength="200" data-note placeholder="${uiAttribute('uiScene.opmerkingMagLeeg')}" aria-label="${uiAttribute('uiScene.opmerkingBijJeAntwoord')}"></div>
      <div class="row"><button class="pri" data-answer="interesse">${icon('check')} ${uiText('uiScene.interesse')}</button><button data-answer="nietnu">${uiText('common.notNow')}</button></div>
      <span class="small">${uiText('uiScene.nietAntwoordenNietGevraagdInteresse')}</span>`
      : ask ? `<span class="small">${uiText('uiScene.eenLidVanDeBand')}</span>` : ''}
  </article>`;
}

/** Bind the answer buttons of askHtml cards inside box. */
export function bindAsks(box: HTMLElement, after: () => void) {
  style();
  box.querySelectorAll<HTMLButtonElement>('[data-answer]').forEach(b => b.onclick = async () => {
    const card = b.closest<HTMLElement>('[data-ask]')!, id = card.dataset.ask!;
    b.disabled = true;
    const r = await api('POST', '/api/band/bemiddeling/' + id, { answer: b.dataset.answer, note: card.querySelector<HTMLInputElement>('[data-note]')?.value ?? '' }, true);
    b.disabled = false;
    if (!r.ok) { toast(serverProblem(r.j, 'booking') ?? uiText('firstday.answerFail'), 6000, 'shake'); return }
    mascot('nod');
    toast(b.dataset.answer === 'interesse' ? uiText('uiScene.interesseGegevenDeDatumStaat') : uiText('uiScene.genoteerdNietNu'));
    after();
  });
}

/** The agreement card as a band sees it: all lines, its own to confirm. */
export async function bandCard(slot: HTMLElement, id: number, after: () => void) {
  style();
  const r = await api<{ card: EveningCard; may: boolean; band: number; programme?: Programme; brings_list?: string[] }>('GET', `/api/band/bemiddeling/${id}/card`, undefined, true);
  if (!slot.isConnected) return;
  if (!r.ok) { slot.innerHTML = `<p class="small">${uiText('uiScene.deAfsprakenZijnNietMeer')}</p>`; return }
  const { card: c, may, band, programme: p } = r.j;
  if (Number(slot.querySelector<HTMLElement>('.afcard')?.dataset.rev ?? 0) > c.rev) return;
  const mine = (l: { party: string; band?: number }) => l.party === 'band' && l.band === band;
  slot.innerHTML = (p ? programmeBlock(p, c, band, may, r.j.brings_list ?? []) : '') + cardHtml(c, { mine, canConfirm: l => may && mine(l) && !c.cancelled_at, cancellable: l => may && mine(l) && !c.cancelled_at, links: true })
    + (p ? '' : organiserBlock(c, band, may));
  const of = slot.querySelector<HTMLFormElement>('#bkOrg');
  if (of) of.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(of), btn = of.querySelector('button')!;
    btn.disabled = true;
    const x = await api('POST', `/api/band/bemiddeling/${id}/organisator`, { plot: !!fd.get('plot'), phone: String(fd.get('phone') ?? '') }, true);
    btn.disabled = false;
    if (!x.ok) { toast(x.status === 400 ? uiText('orgline.phoneBad') : uiText('firstsub.failed'), 5000, 'shake'); return }
    toast(uiText('orgline.saved'));
    if (slot.isConnected) void bandCard(slot, id, after);
  };
  const bf = slot.querySelector<HTMLFormElement>('#bkBrings');
  if (bf) bf.onchange = async () => {
    const fd = new FormData(bf);
    const x = await api('POST', `/api/band/bemiddeling/${id}/brings`, { brings: fd.getAll('brings').map(String), plot: !!fd.get('plot') }, true);
    if (!x.ok) toast(uiText('firstsub.failed'), 5000, 'shake'); else toast(uiText('firstsub.saved'));
    if (slot.isConnected) void bandCard(slot, id, after); // the card's revision moved with the line
  };
  const post = async (path: string, body: object) => {
    const x = await api('POST', `/api/band/bemiddeling/${id}/${path}`, body, true);
    if (!x.ok) toast(x.status === 409 ? uiText('uiScene.deAfsprakenZijnIntussenGewijzigd') : uiText('firstsub.failed'), 6000, 'shake');
    else mascot('nod');
    if (!slot.isConnected) return;
    if (!x.ok) void bandCard(slot, id, after);
    after();
  };
  slot.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.onclick = () => { b.disabled = true; void post('confirm', { line: +b.dataset.confirm!, rev: c.rev }) });
  slot.querySelectorAll<HTMLButtonElement>('[data-cancel]').forEach(b => b.onclick = () => {
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.textContent = 'Zeker afzeggen?';
      const why = document.createElement('input'); why.type = 'text'; why.maxLength = 600; why.placeholder = uiText('uiScene.redenAlleenDeBemiddelaarZiet'); why.setAttribute('aria-label', uiText('uiScene.reden')); why.dataset.why = '1';
      b.before(why); why.focus(); return;
    }
    void post('afzeggen', { reason: slot.querySelector<HTMLInputElement>('[data-why]')?.value ?? '' });
  });
}

/** A mediated evening (W34): what the band puts on the organiser's run sheet,
 *  its stage plot and input list, and an aanspreekpunt for the day (the lid
 *  who saves it, only with a phone). A lid of a band with a live line only. */
function organiserBlock(c: EveningCard, band: number, may: boolean): string {
  const line = c.lines.find(l => l.party === 'band' && l.band === band && !l.cancelled_at);
  if (!line || !may || c.cancelled_at) return '';
  const phone = (line.contact ?? '').split(' · ')[1] ?? '';
  return `<form id="bkOrg" class="bkorg"><b>${uiText('orgline.h')}</b>
    <label class="check"><input type="checkbox" name="plot"${line.plot ? ' checked' : ''}> <span>${uiText('orgline.plot')}</span></label>
    <label class="field"><span>${uiText('orgline.phone')}</span><input name="phone" type="tel" maxlength="30" autocomplete="tel" value="${esc(phone)}"></label>
    <p class="small">${uiText('orgline.hint')}</p>
    <div class="row"><button class="pri sm" type="submit">${uiText('orgline.save')}</button></div></form>`;
}

const BRING: Record<string, string> = { drumstel: 'bill.bringDrums', basversterker: 'bill.bringBassAmp', gitaarversterker: 'bill.bringGuitarAmp', pa: 'bill.bringPa', toetsen: 'bill.bringKeys', monitors: 'bill.bringMonitors', licht: 'bill.bringLight' };

/** A committee's programme on the band's afspraak (S39): every row and
 *  time, other bands' names once they said yes, never their money (the
 *  server cuts it, ForBand), the uitloop on the day, and the band's own
 *  Neemt mee chips and the stage-plot tick. */
function programmeBlock(p: Programme, c: EveningCard, band: number, may: boolean, brings: string[]): string {
  const now = new Date(), today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const clock = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  const tr = (k: string, x?: Record<string, string | number>) => uiText(k, x);
  const rows = inOrder(p.slots, p.start);
  const own = p.slots.find(s => s.mine);
  const line = c.lines.find(l => l.party === 'band' && l.band === band);
  const ownShift = own ? shifted(own, p, today, clock) : null;
  const li = (r: Programme['slots'][number]) => {
    const sh = shifted(r, p, today, clock);
    const span = sh.start && sh.end ? `${sh.start}–${sh.end}` : sh.start || tr('prog.timeFollows');
    return `<li class="${r.mine || (r.kind === 'soundcheck' && p.slots.find(x => x.id === r.for_slot)?.mine) ? 'mine' : ''}"><time>${esc(span)}${sh.moved ? `<span class="was">${esc([r.start, r.end].filter(Boolean).join('–'))}</span>` : ''}</time>
      <span>${esc(rowName(r, p.slots, tr))}${r.kind === 'optreden' && r.state === 'bevestigd' ? ` · ${icon('check')}` : ''}${r.brings?.length && !r.mine ? `<span class="small"> · ${tr('prog.brings')}: ${esc(r.brings.map(b => tr(BRING[b] ?? b)).join(', '))}</span>` : ''}</span></li>`;
  };
  const mineBrings = line?.brings ?? own?.brings ?? [];
  return `<section class="bkprog" id="bkProgramme"><h4>${icon('calendar')} ${tr('prog.bandH')} · ${esc(p.title)}</h4>
    <p class="small">${esc(eveningDay(p.day))} · ${esc(p.start)}–${esc(p.end)} · ${esc([p.place, p.town].filter(Boolean).join(', '))}</p>
    ${p.uitloop && ownShift?.moved ? `<p class="late" id="bkLate">${tr('prog.lateYou', { n: p.uitloop, time: ownShift.start })}</p>` : p.uitloop ? `<p class="late">${tr('prog.late', { n: p.uitloop })}</p>` : ''}
    ${p.address ? `<p>${tr('prog.address')}: ${esc(p.address)}</p>` : ''}${p.name && p.phone ? `<p>${tr('prog.ask', { name: p.name, phone: p.phone })}</p>` : ''}
    <ol>${rows.map(li).join('')}</ol>
    ${line && may ? `<form id="bkBrings"><b>${tr('prog.brings')}</b><div class="chips">${brings.map(k => `<label><input type="checkbox" name="brings" value="${k}"${mineBrings.includes(k) ? ' checked' : ''}> ${tr(BRING[k] ?? k)}</label>`).join('')}</div>
      <label class="check"><input type="checkbox" name="plot"${line.plot ? ' checked' : ''}> <span>${tr('prog.plotTick')}</span></label></form>`
      : line && mineBrings.length ? `<p class="small">${tr('prog.brings')}: ${esc(mineBrings.map(b => tr(BRING[b] ?? b)).join(', '))}</p>` : ''}
  </section>`;
}

/** Boekbaar is a setting. Requests appear on Vandaag, agreements on their gig. */
export async function boekbaarSettings(el: HTMLElement) {
  style();
  const [r] = await Promise.all([api<{ boekbaar: Setting; kinds: [string, string][]; contacts: { id: number; name: string }[]; may: boolean }>('GET', '/api/band/boekbaar', undefined, true), loadRegions()]);
  if (!r.ok) { el.hidden = true; return }
  el.hidden = false;
  const { boekbaar: b, kinds, contacts, may } = r.j;
  const dis = !may ? ' disabled' : '';
  el.innerHTML = `<h3 id="boekbaar">${icon('calendar')} ${uiText('bandset.available')}</h3>
    <p class="small">${uiText('uiScene.eenBemiddelaarKanJullieVragen')}</p>
    <form class="form" id="bkForm" data-on="${b.on}">
      <label class="check"><input type="checkbox" name="on"${b.on ? ' checked' : ''}${dis}><span>${uiText('uiScene.boekbaarViaBemiddeling')}</span></label>
      <fieldset style="border:0;padding:0;margin:0"><legend class="small">${uiText('uiScene.soortenAvonden')}</legend><div class="bkkinds">${labelled(kinds, KIND).map(([k, l]) => `<label><input type="checkbox" name="kinds" value="${esc(k)}"${b.kinds.includes(k) ? ' checked' : ''}${dis}> ${esc(l)}</label>`).join('')}</div></fieldset>
      <div class="field-pair"><div><b>${uiText('uiScene.regioUitHetBandprofiel')}</b><p data-profile-facts></p>
        ${b.on && !b.use_profile ? `<p class="small" data-old-region>${uiText('uiScene.nuNog')} ${esc(regionName(b.region))}${uiText('uiScene.naBewarenVolgtBoekbaarDe')}</p>` : ''}
        ${may ? `<button type="button" class="sm" data-edit-profile>${uiText('uiScene.bandprofielBewerken')}</button>` : ''}</div>
        <label class="check"><input type="checkbox" name="wider"${b.wider ? ' checked' : ''}${dis}><span>${uiText('uiScene.ookBuitenDeRegio')}</span></label></div>
      <div class="field-pair"><label class="field"><span>${uiText('uiScene.minimaleGagePerMuzikantLeeg')}</span><input name="min_fee" type="number" min="0" step="5" inputmode="numeric" value="${b.min_fee ? b.min_fee / 100 : ''}"${dis}></label>
        <label class="check"><input type="checkbox" name="for_fun"${b.for_fun ? ' checked' : ''}${dis}><span>${uiText('uiScene.ookVoorDeLolEten')}</span></label></div>
      <div class="field-pair"><label class="field"><span>${uiText('uiScene.eigenGeluidTotOngeveerGasten')}</span><input name="own_pa" type="number" min="0" step="10" inputmode="numeric" value="${b.own_pa || ''}"${dis}></label>
        <label class="field"><span>${uiText('uiScene.speelduur')}</span><input name="set_length" maxlength="40" placeholder="${uiAttribute('uiScene.bijv245')}" value="${esc(b.set_length)}"${dis}></label></div>
      <div class="field-pair"><label class="field"><span>${uiText('uiScene.contactpersoonVoorBemiddeling')}</span><select name="contact"${dis}><option value="0">${uiText('uiAgenda.kies')}</option>${contacts.map(c => `<option value="${c.id}"${c.id === b.contact ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field"><span>${uiText('uiScene.telefoonVanDeContactpersoonMag')}</span><input name="contact_phone" type="tel" maxlength="30" value="${esc(b.contact_phone)}"${dis}></label></div>
      ${may ? `<div class="actions"><button class="pri">${uiText('firstcard.save')}</button></div>` : `<p class="small">${uiText('uiScene.eenLidVanDeBand2')}</p>`}
    </form>`;
  const f = el.querySelector<HTMLFormElement>('#bkForm')!;
  refreshProfileLinks();
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f);
    if (fd.get('on') && !f.dataset.region) {
      f.querySelector<HTMLButtonElement>('[data-edit-profile]')?.click();
      toast(uiText('uiScene.kiesEerstDeRegioIn'));
      return;
    }
    const body = { on: !!fd.get('on'), kinds: fd.getAll('kinds').map(String), region: f.dataset.region || '', use_profile: true, wider: !!fd.get('wider'), for_fun: !!fd.get('for_fun'),
      min_fee: Math.round((+String(fd.get('min_fee') ?? '') || 0) * 100), own_pa: +String(fd.get('own_pa') ?? '') || 0, set_length: String(fd.get('set_length') ?? ''),
      contact: +String(fd.get('contact') ?? 0), contact_phone: String(fd.get('contact_phone') ?? '') };
    const x = await api('PUT', '/api/band/boekbaar', body, true);
    if (!x.ok) { toast(serverProblem(x.j, 'booking') ?? (x.status === 409 ? uiText('uiError.booking_region') : uiText('firstchannel.saveError')), 6000, 'shake'); return }
    mascot('nod');
    f.querySelector('[data-old-region]')?.remove();
    f.dataset.on = String(body.on);
    refreshProfileLinks();
    toast(body.on ? uiText('uiScene.jullieZijnBoekbaarViaBemiddeling') : uiText('uiScene.bewaardBoekbaarStaatUit'));
  };
}
