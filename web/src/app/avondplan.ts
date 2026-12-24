// Derive the organiser schedule from the agreement only. An overnight
// evening continues beyond midnight. No private band planner data here:
// a band row carries only what the band itself put there for the organiser
// (its public page, a ticked stage plot, an aanspreekpunt with a phone; W34).
import type { EveningCard } from './afspraken.ts';
import { t } from './i18n.ts';

export function schedule(c: EveningCard) {
  function order(time: string) {
    if (!time) return Infinity;
    const [h,m] = time.split(':').map(Number);
    return h*60+m+(c.end < c.start && time <= c.end ? 1440 : 0);
  }
  return c.lines.filter(l => !l.cancelled_at && (l.party === 'band' || l.party === 'productie'))
    .map(l => {
      const band = l.party === 'band';
      return { line:l.id, label:l.label, time:[l.set_start,l.set_end].filter(Boolean).join('–') || t('avond.timeFollows'), start:l.set_start, included:l.included, confirmed:!!l.confirmed_at,
        slug: band ? l.public_slug ?? '' : '', plot: band && !!l.plot, contact: band ? l.contact ?? '' : '' };
    })
    .sort((a,b) => order(a.start)-order(b.start));
}

export function bandWish(search: string) {
  return (new URLSearchParams(search).get('band') ?? '').replace(/\s+/g,' ').trim().slice(0,90);
}

/** The last request under a code, as the server sends it for Nieuwe aanvraag. */
export interface Prefill { kind: string; start: string; end: string; has_place: boolean; place: string; town: string; region: string; indoor: boolean; guests: number;
  present: string[]; style: string; bands: number; for_fun: boolean; budget: number; name: string; org: string; phone: string }

/** Form field → value for Nieuwe aanvraag (W34): everything the next evening
 *  likely shares; never the date or the wishes, which are this evening's own.
 *  A boolean is a checkbox, a list the checked values, a string a field or radio. */
export function prefillFields(p: Prefill): [string, string | boolean | string[]][] {
  return [['kind', p.kind], ['start', p.start], ['end', p.end], ['has_place', p.has_place ? '1' : '0'], ['place', p.place], ['town', p.town], ['region', p.region],
    ['indoor', p.indoor], ['guests', String(p.guests || '')], ['present', p.present ?? []], ['style', p.style], ['bands', String(Math.min(3, Math.max(1, p.bands || 1)))],
    ['for_fun', p.for_fun ? '1' : '0'], ['budget', p.for_fun || !p.budget ? '' : String(Math.round(p.budget / 100))], ['name', p.name], ['org', p.org], ['phone', p.phone]];
}
