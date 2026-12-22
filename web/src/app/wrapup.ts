import { t as uiText, tn } from './i18n.ts';
// Afronden is a quiet summary of what came out of an evening (C16, P0-24):
// takes, what was played, photos, the agenda points carried on, the costs.
// Nothing here is a chore to tick off; when nobody keeps it up, it simply
// says less. After a gig the only action is to settle (fee and costs).
// The date page and Vandaag share these lines, their order and their words.
export type WrapTask = 'takes' | 'opnames' | 'gespeeld' | 'media' | 'notities' | 'kosten';
export interface WrapRow {
  kind?: string; played: number; takes?: number; photos: number; videos: number;
  costs: number; costs_open: boolean; open?: string[]; judge?: number; rated?: number;
  agenda_open?: number; pot_costs?: number; fee?: boolean;
}
/** settle: the line whose action is settling the gig (fee and costs). */
export interface WrapLine { task: WrapTask; text: string; settle?: boolean }
/** ledger: may enter the fee; carried and nextDay: agenda points moved on to the next rehearsal. */
export interface WrapOptions { ledger?: boolean; carried?: number; nextDay?: string }

export function wrapSummary(r: WrapRow, o: WrapOptions = {}): WrapLine[] {
  const gig = r.kind === 'optreden', out: WrapLine[] = [];
  // Takes split from a recording, or the takes of this night in the member's judge queue.
  const takes = Math.max(r.takes ?? 0, r.judge ?? 0);
  if (takes) out.push({ task: 'takes', text: tn('wrap.takes', takes) });
  if (!gig && r.open?.includes('opnames')) out.push({ task: 'opnames', text: uiText('uiLiedjes.eenOpnameIsNogIn') });
  if (r.played) out.push({ task: 'gespeeld', text: tn('wrap.played', r.played) });
  const media = r.photos + r.videos;
  if (media) out.push({ task: 'media', text: tn('wrap.media', media) });
  if (!gig) {
    if (o.carried && o.nextDay) out.push({ task: 'notities', text: tn('wrap.carried', o.carried, { day: o.nextDay }) });
    else if (r.agenda_open) out.push({ task: 'notities', text: tn('wrap.agendaOpen', r.agenda_open) });
  }
  const balance = r.costs_open ? uiText('wrap.openBalance') : r.costs ? uiText('wrap.settled') : '';
  const pot = r.pot_costs ? tn('wrap.potCosts', r.pot_costs) : '';
  if (gig) {
    const fee = r.fee && o.ledger ? uiText('wrap.feeIn') : '';
    out.push({ task: 'kosten', settle: true,
      text: [uiText('wrap.gigCosts'), fee, balance || (!pot && !fee ? uiText('uiLiedjes.nietsIngevoerd') : ''), pot].filter(Boolean).join(' · ') });
  } else if (r.costs || r.pot_costs) {
    out.push({ task: 'kosten', text: [uiText('wrap.roomCosts'), balance, pot].filter(Boolean).join(' · ') });
  }
  return out;
}

/** Vandaag keeps the latest evening's summary for three days. */
export function wrapRecent(day: string, today: string, days = 3) {
  return (Date.parse(today + 'T12:00Z') - Date.parse(day + 'T12:00Z')) / 86400000 <= days;
}
