import { dateFormatter, t as uiText, uiTable } from './i18n.ts';
// "Afspraken van de avond": the agreement card of a mediated evening
// (store/mediation.go). One line per party; each party confirms only its
// own line, a change clears only that line's confirmation and shows old →
// new. The organiser and the mediator see every line in full; a band sees
// every line's party, times and confirmation but money only on its own line
// (the server blanks the rest: store EveningCard.ForBand, fee_hidden). No
// money moves: the amounts are an agreed record and the payment status is a
// text slot.
// Shared by the organiser page (avond.ts), the mediator (bemiddeling.ts)
// and the band (boekbaar.ts); each caller binds the buttons it allows.
import { t as tr } from './i18n.ts';
import { esc } from './core.ts';
import { icon } from './icons.ts';

export interface CardLine {
  id: number; party: 'band' | 'organisator' | 'productie' | 'bemiddeling'; band?: number; label: string;
  set_start: string; set_end: string; fee: number; fee_note: string; vat: string; included: string; fee_form: string; pay_status: string;
  confirmed_at?: number; confirmed_by?: string; changed?: string; cancelled_at?: number; cancel_reason?: string; public_slug?: string;
  /** Not this band's money: the server sent no amount (a band sees only its own fee). */
  fee_hidden?: boolean;
  /** A committee's programme (S39): what the band brings, its stage plot on the draaiboek, its aanspreekpunt. */
  brings?: string[]; plot?: boolean; contact?: string;
}
export interface EveningCard {
  wishes?: string;
  band_name?: string;
  request: number; kind: string; day: string; start: string; end: string; town: string; place: string; state: string; rev: number; answer: string;
  buma: string; cancel_terms: string; mediator: string; lines: CardLine[]; waiting: number; total: number; rond_at?: number; cancelled_at?: number;
  replace_needed?: boolean; cancel_cost?: string[];
  /** When the card last changed (unix s). */
  changed_at?: number;
  /** A band's view: total and cancel_cost are the band's own. */
  own_only?: boolean;
}

export const KIND: Record<string, string> = uiTable(() => ({ cafe: uiText('avond.kindCafe'), feest: uiText('avond.kindFeest'), buurtfeest: uiText('avond.kindBuurtfeest'), studentenfeest: uiText('avond.kindStudentenfeest'), bruiloft: uiText('avond.kindBruiloft'), anders: uiText('uiAgenda.anders') }));
export const PRESENT: Record<string, string> = uiTable(() => ({ pa: uiText('uiAgenda.geluidPA'), technicus: uiText('uiAgenda.iemandVoorHetGeluid'), podium: uiText('songs.stage'), licht: uiText('chart.light'), stroom: uiText('uiAgenda.stroomVoorEenBand'), backline: uiText('avond.backline') }));
/** A server list of [key, Dutch label] in the reader's language: the label from table, the server's only for a key the app does not know yet. */
export const labelled = (list: [string, string][], table: Record<string, string>): [string, string][] => list.map(([k, l]) => [k, table[k] ?? l]);

const money = new Intl.NumberFormat('nl-NL', { style: 'currency', currency: 'EUR', trailingZeroDisplay: 'stripIfInteger' });
export const euro = (cents: number) => money.format(cents / 100);
const dayFmt = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
export const eveningDay = (d: string) => dayFmt.format(new Date(d + 'T12:00'));
const changedFmt = dateFormatter({ day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** "Gewijzigd op 12 dec. 14:05" for the card's head ('' before any change). */
export const changedOn = (at?: number) => at ? `${uiText('uiAgenda.gewijzigdOp')} ${changedFmt.format(new Date(at * 1000))}` : '';

const PARTY: Record<CardLine['party'], string> = uiTable(() => ({ band: uiText('rail.band'), organisator: uiText('booking.organiser'), productie: 'Productie', bemiddeling: uiText('rail.bemiddeling') }));
const BUMA: Record<string, string> = uiTable(() => ({ organisator: uiText('uiAgenda.organisatorVraagtAan'), horeca: uiText('uiAgenda.valtOnderHorecalicentie'), vrijgesteld: uiText('uiAgenda.vrijgesteldBeslotenFamiliefeest') }));
const TERMS: Record<string, string> = uiTable(() => ({ standaard: uiText('uiAgenda.tot30DagenVoorafGratis') }));

export function cardState(c: EveningCard): string {
  if (c.cancelled_at) return 'Afgezegd';
  if (c.replace_needed) return uiText('uiScene.vervangingNodig');
  if (c.state === 'rond') return 'Rond';
  if (c.answer !== 'goed') return c.answer === 'anders' ? uiText('uiAgenda.organisatorWilIetsAnders') : uiText('uiAgenda.voorstelWachtOpDeOrganisator');
  const open = c.lines.filter(l => !l.cancelled_at).length;
  if (c.rond_at && c.waiting) return `${uiText('uiAgenda.gewijzigdNaRondWachtOp')} ${c.waiting} ${uiText('uiAgenda.van')} ${open}`;
  return c.waiting ? `${uiText('uiAgenda.wachtOp')} ${c.waiting} ${uiText('uiAgenda.van')} ${open}` : uiText('uiAgenda.wachtOpDeOrganisator');
}

export const CARD_CSS = `
.afcard{border:1px solid var(--line);border-radius:14px;background:var(--card);display:grid;gap:0;overflow:hidden}
.afcard>header{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:baseline;justify-content:space-between;padding:12px 14px;border-bottom:1px solid var(--line)}
.afcard>header h3{margin:0;font-size:16px}
.afstate{font-weight:700;color:var(--accent-text)}
.afstate[data-s=rond]{color:var(--ok,#2e7d32)}
.afline{display:grid;grid-template-columns:minmax(140px,1.3fr) minmax(90px,.8fr) minmax(120px,1.4fr) minmax(110px,auto);gap:6px 12px;padding:10px 14px;border-bottom:1px solid var(--line);align-items:start}
.afline:last-of-type{border-bottom:0}
.afline.mine{background:color-mix(in srgb,var(--accent-text) 6%,transparent)}
.afline.gone>*:not(.afst){text-decoration:line-through;opacity:.6}
.afline b{display:block}
.afcard.direct{overflow-wrap:anywhere;grid-template-columns:minmax(0,1fr)}
.afcard.direct button{min-height:44px}
@media(max-width:700px){.afcard.direct .afline{display:flex;flex-direction:column}}
.afline .small{display:block}
.afst{display:grid;gap:6px;justify-items:start}
.afst .ok{color:var(--ok,#2e7d32);font-weight:600;display:flex;gap:4px;align-items:center}
.afst .wait{color:var(--mut);font-weight:600}
.afhid{color:var(--mut)}
.afreopen{margin:0;padding:8px 12px;font-size:14px;background:var(--bg2,rgba(0,0,0,.04));display:flex;gap:6px;align-items:flex-start}
.afchg{grid-column:1/-1;font-size:13px;color:var(--accent-text)}
.affoot{padding:10px 14px;border-top:1px solid var(--line);display:grid;gap:4px;font-size:13px}
.afactions{display:flex;flex-wrap:wrap;gap:8px;padding:10px 14px;border-top:1px solid var(--line)}
@media(max-width:700px){.afline{grid-template-columns:1fr auto}.afline>.afinc,.afline>.affee{grid-column:1/-1}.afline>.afst{grid-row:1;grid-column:2}}
`;

export interface CardOpts {
  mine?: (l: CardLine) => boolean;         // the viewer's own line (highlighted, confirm button)
  canConfirm?: (l: CardLine) => boolean;
  editable?: boolean;                       // the mediator: Wijzigen per line
  cancellable?: (l: CardLine) => boolean;   // the band: Afzeggen on its own line
  links?: boolean;                          // public band pages as links
}

/** Rond once, then changed: the gigs stay bevestigd, only changed lines wait. */
const reopened = (c: EveningCard) => !!c.rond_at && c.state !== 'rond' && !c.cancelled_at && c.waiting > 0;

/** The card as HTML. Buttons carry data-confirm / data-edit / data-cancel with the line id. */
export function cardHtml(c: EveningCard, o: CardOpts = {}): string {
  const direct = c.kind === 'direct', st = cardState(c);
  // Who sees a hidden amount: the organiser, and the mediator only when the evening has one (a committee's programme often has none).
  const mediated = !!c.mediator || c.lines.some(l => l.party === 'bemiddeling');
  const hiddenFee = uiText(mediated ? 'uiAgenda.bedragAlleenVoorOrganisatorEn' : 'uiAgenda.bedragAlleenVoorOrganisator');
  const lines = c.lines.map(l => {
    const mine = o.mine?.(l) ?? false, gone = !!l.cancelled_at;
    const name = l.party === 'band' && o.links && l.public_slug ? `<a href="/p/${esc(l.public_slug)}" target="_blank" rel="noopener">${esc(l.label)}</a>` : esc(l.label);
    const times = [l.set_start, l.set_end].filter(Boolean).join('–');
    const fee = l.fee_hidden ? `<span class="small afhid">${hiddenFee}</span>`
      : l.party === 'bemiddeling' ? `${euro(0)}<span class="small">${esc(l.fee_note || uiText('uiAgenda.nuGratis'))}</span>`
      : `${l.fee ? euro(l.fee) : l.fee_note ? '' : '–'}${l.fee_note ? `<span class="small">${esc(l.fee_note)}</span>` : ''}${l.vat ? `<span class="small">${direct ? tr('booking.vat') : uiText('booking.vat')}: ${esc(l.vat)}</span>` : ''}`;
    const status = gone ? `<span class="wait">${uiText('uiAgenda.afgezegd')}</span>` : l.confirmed_at ? `<span class="ok">${icon('check')} ${direct ? tr('firstday.firm') : uiText('venue.confirmed')}</span>` : `<span class="wait">${direct ? tr('booking.wait') : uiText('uiAgenda.wacht')}</span>`;
    const btns = gone ? '' : [
      !l.confirmed_at && o.canConfirm?.(l) ? `<button class="pri sm" data-confirm="${l.id}">${icon('check')} ${direct ? tr('agenda.confirm') : mine ? uiText('uiAgenda.mijnRegelBevestigen') : uiText('agenda.confirm')}</button>` : '',
      o.editable && l.party !== 'organisator' ? `<button class="sm" data-edit="${l.id}">${icon('pencil')} ${uiText('set.change')}</button>` : '',
      o.cancellable?.(l) ? `<button class="sm" data-cancel="${l.id}">${uiText('uiAgenda.afzeggen')}</button>` : '',
    ].join('');
    return `<div class="afline${mine ? ' mine' : ''}${gone ? ' gone' : ''}" data-line="${l.id}" data-party="${l.party}">
      <div><b>${name}</b><span class="small">${esc(direct ? tr('booking.organiser') : PARTY[l.party])}${times ? ' · ' + esc(times) : ''}</span></div>
      <div class="affee">${fee}</div>
      <div class="afinc small">${esc([l.included, l.fee_form && (direct ? tr('booking.form') : uiText('booking.form')) + ': ' + l.fee_form, l.pay_status && (direct ? tr('booking.status') : uiText('booking.status')) + ': ' + l.pay_status].filter(Boolean).join(' · ') || '–')}</div>
      <div class="afst">${status}${btns}</div>
      ${l.changed && !l.confirmed_at && !gone ? `<div class="afchg">${uiText('uiAgenda.gewijzigd')} ${esc(l.changed)} ${uiText('uiAgenda.bevestigingOpnieuwGevraagd')}</div>` : ''}
    </div>`;
  }).join('');
  if (direct) return `<section class="afcard direct" data-rev="${c.rev}">
    <header><h3>${esc([c.band_name, c.place, c.day && eveningDay(c.day), c.start].filter(Boolean).join(' · '))}</h3></header>
    ${lines}
    <div class="affoot">${c.cancel_terms ? `<span>${tr('booking.cancel')}: ${esc(c.cancel_terms)}</span>` : ''}
      <span class="small">${tr('booking.record')}</span>
    </div>
  </section>`;
  return `<section class="afcard" data-card="${c.request}" data-rev="${c.rev}">
    <header><h3>${uiText('uiAgenda.afsprakenVanDeAvond')} ${esc(KIND[c.kind] ?? c.kind)} · ${esc(eveningDay(c.day))} · ${esc(c.town)}</h3>
      <span class="afstate" data-s="${c.cancelled_at ? 'afgezegd' : c.state}">${esc(st)}${c.changed_at ? ` · <span class="afchanged">${esc(changedOn(c.changed_at))}</span>` : ''}</span></header>
    ${reopened(c) ? `<p class="afreopen" data-reopened>${icon('check')} ${uiText('uiAgenda.wasRondDeOptredensBlijven')} ${c.waiting === 1 ? 'de gewijzigde regel vraagt' : 'de gewijzigde regels vragen'} ${uiText('uiAgenda.eenNieuweBevestiging')}</p>` : ''}
    ${lines}
    <div class="affoot">
      <span>${c.own_only ? `${uiText('uiAgenda.jullieGage')} <b id="afOwnFee">${euro(c.total)}</b>` : `${uiText('uiAgenda.totaal')} <b>${euro(c.total)}</b>`} · ${uiText('uiAgenda.heleAvond')} ${esc(c.start)}–${esc(c.end)}${c.place ? ' · ' + esc(c.place) : ''}</span>
      ${c.wishes ? `<span>${uiText('uiAgenda.wensenVanDeOrganisator')} ${esc(c.wishes)}</span>` : ''}
      ${c.own_only ? `<span class="small" id="afOwnOnly">${uiText(mediated ? 'uiAgenda.jeZietAlleenJullieEigen' : 'uiAgenda.jeZietAlleenJullieEigenOrg')}</span>` : ''}
      <span>${uiText('uiAgenda.bumaSena')} ${esc(BUMA[c.buma] ?? c.buma)}</span>
      <span>${uiText('uiAgenda.annuleren')} ${esc(TERMS[c.cancel_terms] ?? c.cancel_terms)}</span>
      ${(c.cancel_cost ?? []).map(x => `<span>${esc(x)} ${uiText('uiAgenda.afrekenenBuitenAkkoord')}</span>`).join('')}
      <span class="small">${uiText('uiAgenda.akkoordBetaaltEnIntNiets')}</span>
    </div>
  </section>`;
}
