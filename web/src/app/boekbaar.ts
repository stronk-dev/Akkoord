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
import { cardHtml, CARD_CSS, KIND, PRESENT, euro, eveningDay, type EveningCard } from './afspraken.ts';

export interface BandAsk {
  request: number; kind: string; day: string; start: string; end: string; town: string; place?: string; indoor: boolean; guests: number; present: string[];
  for_fun: boolean; fee_low: number; fee_high: number; deadline: number; answer: string; note?: string; role?: string; again?: boolean; event?: number;
  state: 'open' | 'wacht' | 'gekozen' | 'reserve' | 'gesloten' | 'verwijderd' | 'verlopen'; card: boolean; wishes?: string[]; fee_state?: string;
}
interface Setting { use_profile?: boolean; on: boolean; kinds: string[]; region: string; wider: boolean; for_fun: boolean; min_fee: number; own_pa: number; set_length: string; contact: number; contact_phone: string }

const CSS = `
.bkreq{border:1px solid var(--line);border-radius:14px;padding:12px;display:grid;gap:6px;background:var(--card)}
.bkreq h4{margin:0;font-size:15px;display:flex;gap:6px;align-items:center}
.bkreq .row{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.bkreq input[type=text]{flex:1;min-width:160px;min-height:40px;font-size:15px}
.bkreq .state{font-weight:600;color:var(--accent-text)}
.bkkinds{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:2px 10px}
.bkkinds label{display:flex;gap:6px;align-items:center;min-height:34px}
${CARD_CSS}`;
let styled = false;
function style() { if (styled) return; styled = true; const s = document.createElement('style'); s.textContent = CSS; document.head.append(s) }

const short = new Intl.DateTimeFormat('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });

/** The calm request as a card (Vandaag → Te doen, and Boekbaar). */
export function askHtml(a: BandAsk, may: boolean): string {
  const fee = a.for_fun ? 'Voor de lol: eten en drinken' : `Gage: ${euro(a.fee_low)}–${euro(a.fee_high)} per muzikant`;
  const pa = a.present.includes('pa') ? 'Geluid: is er' : 'Geluid: nog niet geregeld';
  const state = a.state === 'wacht' ? '<span class="state">Interesse gegeven: de bemiddelaar stelt de avond samen.</span>'
    : a.state === 'gekozen' ? '<span class="state">Gekozen! De datum staat als optie in de agenda.</span>'
    : a.state === 'reserve' && !a.again ? '<span class="state">Niet gekozen, je staat op de reservelijst.</span>'
    : a.state === 'gesloten' ? '<span class="state">Deze avond gaat niet door.</span>'
    : a.state === 'verwijderd' ? '<span class="state" data-deleted>Verwijderd door de organisator. Deze avond gaat niet door.</span>'
    : a.state === 'verlopen' ? '<span class="state" data-purged>Verlopen; gegevens gewist</span>' : '';
  const ask = a.state === 'open' || a.again;
  return `<article class="bkreq" data-ask="${a.request}">
    <h4>${icon('calendar')} Bemiddeling · ${a.again ? 'Nog steeds vrij?' : 'een avond'}</h4>
    <span><b>${esc(KIND[a.kind] ?? a.kind)} · ${esc(eveningDay(a.day))} · ${esc(a.start)}–${esc(a.end)}</b></span>
    <span>${esc(a.town)}${a.place ? ' · ' + esc(a.place) : ''} · ${a.indoor ? 'binnen' : 'buiten'} · ${a.guests} gasten</span>
    <span>${esc(fee)}</span><span>${esc(pa)}${a.present.length ? ' · er is: ' + esc(a.present.map(p => PRESENT[p] ?? p).join(', ')) : ''}</span>
    ${a.wishes?.length ? `<span class="small">Wensen van de organisator: ${esc(a.wishes.join(' · '))}</span>` : ''}
    ${ask ? `<span class="small">Waarom jullie: het past bij jullie Boekbaar en jullie zijn vrij. Antwoord vóór ${esc(short.format(new Date(a.deadline * 1000)))}.</span>` : ''}
    ${state}
    ${ask && may ? `<div class="row"><input type="text" maxlength="200" data-note placeholder="Opmerking (mag leeg)" aria-label="Opmerking bij je antwoord"></div>
      <div class="row"><button class="pri" data-answer="interesse">${icon('check')} Interesse</button><button data-answer="nietnu">Niet nu</button></div>
      <span class="small">Niet antwoorden = niet gevraagd. Interesse zet de datum als voorstel in de agenda: wie kan?</span>`
      : ask ? '<span class="small">Een lid van de band antwoordt.</span>' : ''}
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
    if (!r.ok) { toast(r.j?.message ?? 'Antwoorden lukte niet.', 6000, 'shake'); return }
    mascot('nod');
    toast(b.dataset.answer === 'interesse' ? 'Interesse gegeven. De datum staat als voorstel in de agenda.' : 'Genoteerd: niet nu.');
    after();
  });
}

/** The agreement card as a band sees it: all lines, its own to confirm. */
export async function bandCard(slot: HTMLElement, id: number, after: () => void) {
  style();
  const r = await api<{ card: EveningCard; may: boolean; band: number }>('GET', `/api/band/bemiddeling/${id}/card`, undefined, true);
  if (!slot.isConnected) return;
  if (!r.ok) { slot.innerHTML = '<p class="small">De afspraken zijn niet (meer) te openen.</p>'; return }
  const { card: c, may, band } = r.j;
  if (Number(slot.querySelector<HTMLElement>('.afcard')?.dataset.rev ?? 0) > c.rev) return;
  const mine = (l: { party: string; band?: number }) => l.party === 'band' && l.band === band;
  slot.innerHTML = cardHtml(c, { mine, canConfirm: l => may && mine(l) && !c.cancelled_at, cancellable: l => may && mine(l) && !c.cancelled_at, links: true });
  const post = async (path: string, body: object) => {
    const x = await api('POST', `/api/band/bemiddeling/${id}/${path}`, body, true);
    if (!x.ok) toast(x.status === 409 ? 'De afspraken zijn intussen gewijzigd. Bekijk ze opnieuw.' : 'Dat lukte niet.', 6000, 'shake');
    else mascot('nod');
    if (!slot.isConnected) return;
    if (!x.ok) void bandCard(slot, id, after);
    after();
  };
  slot.querySelectorAll<HTMLButtonElement>('[data-confirm]').forEach(b => b.onclick = () => { b.disabled = true; void post('confirm', { line: +b.dataset.confirm!, rev: c.rev }) });
  slot.querySelectorAll<HTMLButtonElement>('[data-cancel]').forEach(b => b.onclick = () => {
    if (b.dataset.armed !== '1') {
      b.dataset.armed = '1'; b.textContent = 'Zeker afzeggen?';
      const why = document.createElement('input'); why.type = 'text'; why.maxLength = 600; why.placeholder = 'Reden (alleen de bemiddelaar ziet die)'; why.setAttribute('aria-label', 'Reden'); why.dataset.why = '1';
      b.before(why); why.focus(); return;
    }
    void post('afzeggen', { reason: slot.querySelector<HTMLInputElement>('[data-why]')?.value ?? '' });
  });
}

/** Boekbaar is a setting. Requests appear on Vandaag, agreements on their gig. */
export async function boekbaarSettings(el: HTMLElement) {
  style();
  const [r] = await Promise.all([api<{ boekbaar: Setting; kinds: [string, string][]; contacts: { id: number; name: string }[]; may: boolean }>('GET', '/api/band/boekbaar', undefined, true), loadRegions()]);
  if (!r.ok) { el.hidden = true; return }
  el.hidden = false;
  const { boekbaar: b, kinds, contacts, may } = r.j;
  const dis = !may ? ' disabled' : '';
  el.innerHTML = `<h3 id="boekbaar">${icon('calendar')} Boekbaar</h3>
    <p class="small">Een bemiddelaar kan jullie vragen voor een avond als jullie vrij zijn. Je ziet altijd eerst wat, waar en de gage. Standaard staat dit uit.</p>
    <form class="form" id="bkForm" data-on="${b.on}">
      <label class="check"><input type="checkbox" name="on"${b.on ? ' checked' : ''}${dis}><span>Boekbaar via bemiddeling</span></label>
      <fieldset style="border:0;padding:0;margin:0"><legend class="small">Soorten avonden</legend><div class="bkkinds">${kinds.map(([k, l]) => `<label><input type="checkbox" name="kinds" value="${esc(k)}"${b.kinds.includes(k) ? ' checked' : ''}${dis}> ${esc(l)}</label>`).join('')}</div></fieldset>
      <div class="field-pair"><div><b>Regio uit het bandprofiel</b><p data-profile-facts></p>
        ${b.on && !b.use_profile ? `<p class="small" data-old-region>Nu nog ${esc(regionName(b.region))}. Na bewaren volgt Boekbaar de profielregio.</p>` : ''}
        ${may ? '<button type="button" class="sm" data-edit-profile>Bandprofiel bewerken</button>' : ''}</div>
        <label class="check"><input type="checkbox" name="wider"${b.wider ? ' checked' : ''}${dis}><span>Ook buiten de regio</span></label></div>
      <div class="field-pair"><label class="field"><span>Minimale gage per muzikant (€, leeg = bespreekbaar)</span><input name="min_fee" type="number" min="0" step="5" inputmode="numeric" value="${b.min_fee ? b.min_fee / 100 : ''}"${dis}></label>
        <label class="check"><input type="checkbox" name="for_fun"${b.for_fun ? ' checked' : ''}${dis}><span>Ook voor de lol (eten en drinken)</span></label></div>
      <div class="field-pair"><label class="field"><span>Eigen geluid tot ongeveer … gasten (leeg = geen)</span><input name="own_pa" type="number" min="0" step="10" inputmode="numeric" value="${b.own_pa || ''}"${dis}></label>
        <label class="field"><span>Speelduur</span><input name="set_length" maxlength="40" placeholder="Bijv. 2×45" value="${esc(b.set_length)}"${dis}></label></div>
      <div class="field-pair"><label class="field"><span>Contactpersoon voor bemiddeling</span><select name="contact"${dis}><option value="0">Kies…</option>${contacts.map(c => `<option value="${c.id}"${c.id === b.contact ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        <label class="field"><span>Telefoon van de contactpersoon (mag leeg)</span><input name="contact_phone" type="tel" maxlength="30" value="${esc(b.contact_phone)}"${dis}></label></div>
      ${may ? '<div class="actions"><button class="pri">Bewaren</button></div>' : '<p class="small">Een lid van de band past dit aan.</p>'}
    </form>`;
  const f = el.querySelector<HTMLFormElement>('#bkForm')!;
  refreshProfileLinks();
  f.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(f);
    if (fd.get('on') && !f.dataset.region) {
      f.querySelector<HTMLButtonElement>('[data-edit-profile]')?.click();
      toast('Kies eerst de regio in jullie bandprofiel.');
      return;
    }
    const body = { on: !!fd.get('on'), kinds: fd.getAll('kinds').map(String), region: f.dataset.region || '', use_profile: true, wider: !!fd.get('wider'), for_fun: !!fd.get('for_fun'),
      min_fee: Math.round((+String(fd.get('min_fee') ?? '') || 0) * 100), own_pa: +String(fd.get('own_pa') ?? '') || 0, set_length: String(fd.get('set_length') ?? ''),
      contact: +String(fd.get('contact') ?? 0), contact_phone: String(fd.get('contact_phone') ?? '') };
    const x = await api('PUT', '/api/band/boekbaar', body, true);
    if (!x.ok) { toast(x.j?.message ?? 'Bewaren lukte niet.', 6000, 'shake'); return }
    mascot('nod');
    f.querySelector('[data-old-region]')?.remove();
    f.dataset.on = String(body.on);
    refreshProfileLinks();
    toast(body.on ? 'Jullie zijn boekbaar via bemiddeling.' : 'Bewaard. Boekbaar staat uit.');
  };
}
