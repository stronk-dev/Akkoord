import { t as uiText } from './i18n.ts';
// The date page and Vandaag share these rows, their order and the count.
// A personal practice decision is independent of the band's played log.
export type WrapTask = 'takes' | 'werklijst' | 'gespeeld' | 'opnames' | 'notities' | 'gage' | 'kosten' | 'media';
export interface WrapRow {
  kind?: string; played: number; photos: number; videos: number;
  costs: number; costs_open: boolean; open?: string[]; judge?: number; rated?: number;
  agenda_open?: number; pot_costs?: number; fee?: boolean;
}
export interface WrapItem { task: WrapTask; done: boolean; optional?: boolean; text: string }
export interface WrapPrefs { reviewed?: boolean; ledger?: boolean }
const n = (v: number, one: string, many: string) => `${v} ${v === 1 ? one : many}`;

export function wrapItems(r: WrapRow, prefs: WrapPrefs = {}): WrapItem[] {
  const open = new Set(r.open ?? []), items: WrapItem[] = [];
  const gig = r.kind === 'optreden', rehearsal = r.kind === 'repetitie';
  if (!gig) {
    if (r.judge) items.push({ task: 'takes', done: !open.has('takes'), text: `Takes beoordeeld · ${r.rated ?? 0} ${uiText('uiAgenda.van')} ${r.judge}` });
    if (open.has('opnames')) items.push({ task: 'opnames', done: false, text: uiText('uiLiedjes.eenOpnameIsNogIn') });
  }
  if (rehearsal) {
    items.push({ task: 'werklijst', done: !!prefs.reviewed, text: prefs.reviewed ? uiText('uiLiedjes.mijnWerklijstBekeken') : uiText('uiLiedjes.mijnWerklijstBijwerken') });
  } else {
    items.push(open.has('gespeeld') ? { task: 'gespeeld', done: false, text: uiText('uiLiedjes.gespeeldNogNietIngevuld') }
      : { task: 'gespeeld', done: true, text: r.played ? `Gespeeld · ${n(r.played, 'liedje', 'liedjes')}` : 'Gespeeld ingevuld' });
  }
  if (!gig && open.has('notities')) items.push({ task: 'notities', done: false,
    text: r.agenda_open ? `${uiText('uiLiedjes.agenda')} ${n(r.agenda_open,'open punt','open punten')}` : uiText('uiLiedjes.openAgendapuntenNaarDeVolgende') });
  if (gig && prefs.ledger) items.push({ task: 'gage', done: !!r.fee, optional: true, text: r.fee ? uiText('uiLiedjes.gageInDePot') : uiText('uiLiedjes.gageAlsDieErIs') });
  const label = rehearsal ? 'Zaal en kosten' : uiText('uiLiedjes.kosten');
  const balance = r.costs_open ? 'open saldo' : r.costs ? 'verrekend' : '';
  const ledger = r.pot_costs ? n(r.pot_costs, 'post in de pot', 'posten in de pot') : '';
  items.push({ task: 'kosten', done: !r.costs_open, text: [label, balance || (!ledger ? uiText('uiLiedjes.nietsIngevoerd') : ''), ledger].filter(Boolean).join(' · ') });
  if (gig) {
    const media = r.photos + r.videos;
    items.push({ task:'media', done:!!media, optional:true, text:media ? `${uiText('uiLiedjes.fotoSEnVideoS')} ${media}` : uiText('uiLiedjes.fotoSOfVideoS') });
  }
  return items;
}

export const pending = (i: WrapItem) => !i.done && !i.optional;
export const wrapOpen = (r: WrapRow, prefs?: WrapPrefs) => wrapItems(r,prefs).filter(pending);
