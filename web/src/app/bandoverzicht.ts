import { t as uiText, uiTable } from './i18n.ts';
import { t as pubText, tn } from './i18n.ts';
// Band → Overzicht (/band, UX §4ad): the band as a whole in tiles. *Klaar
// voor {dag}?* (readiness's one home, U99b: the next gig's readiness from the set's song statuses, the
// players' answers and open crew tasks), *Leden*, *Dit jaar*, and for lids
// *Releases* and *Plan en opslag*; the Kroniek follows below (lineup.ts).
// The figures come from GET /api/band/overzicht (internal/server/
// bandoverzicht.go), band totals only: never a figure per person. Pure
// builders here, so a unit test pins the sentences; band.ts draws them.
import { type Tile } from './tiles.ts';
import { eventPath } from './destinations.ts';
import { bytes } from './units.ts';
import { euro, balanceText } from './potmoney.ts';
import { weekTileLine } from './cijfers.ts';

export interface Readiness {
  event: { id: number; day: string; part: string; kind: string; state: string; start?: string; place?: string; setlist?: number; setlist_name?: string };
  songs?: { total: number; klaar: number; oefenen: number; uitzoeken: number; open: { id: number; title: string; status: string }[] };
  avail: { kan: number; misschien: number; niet: number; open: number };
  crew_open: string[];
  /** The date's line-up (K47 step 2): every part played, and the parts still missing. */
  lineup?: { complete: boolean; parts: number; missing: string[] };
}
export interface BandOverzicht {
  ready?: Readiness;
  year: { year: number; gigs: number; sessions: number; songs: number; top?: string; top_n?: number };
  waiting?: number;
  releases?: { live: number; public: number; week_plays?: number };
  plan?: { label: string; storage: number; storage_max: number; members: number; max_members: number };
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const CREW: Record<string, string> = { welcome: 'ontvangst', door: 'deur', merch: 'merch', photo: 'fotografie', sound: 'geluid', house: 'huisband', close: 'afbouw' };
const KIND: Record<string, string> = uiTable(() => ({ optreden: uiText('firstsub.gig'), repetitie: uiText('uiBand.repetitie') }));
const short = new Intl.DateTimeFormat('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
const long = new Intl.DateTimeFormat('nl-NL', { weekday: 'long' });
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const daysTo = (day: string, now: Date) => Math.round((+new Date(day + 'T12:00') - +new Date(localDay(now) + 'T12:00')) / 864e5);

/** "vandaag", "morgen" or "vr 20 dec" (the tile's question). */
export function readyDay(day: string, now = new Date()): string {
  const n = daysTo(day, now);
  return n === 0 ? 'vandaag' : n === 1 ? 'morgen' : short.format(new Date(day + 'T12:00')).replace(/\./g, '');
}
/** In a sentence: "vandaag", "morgen", "vrijdag" within the week, else "vr 20 dec". */
function sayDay(day: string, now: Date): string {
  const n = daysTo(day, now);
  return n >= 2 && n <= 6 ? long.format(new Date(day + 'T12:00')) : readyDay(day, now);
}
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const answers = (a: Readiness['avail']) => [a.kan ? `${a.kan} ${a.kan === 1 ? 'kan' : 'kunnen'}` : '', a.misschien ? `${a.misschien} misschien` : '',
  a.niet ? `${a.niet} ${uiText('agenda.fxNo')}` : '', a.open ? `${a.open} open` : ''].filter(Boolean).join(' · ');

/** The line-up in words: "bezetting compleet" or "mist bas, drums" (nothing without parts). */
export function lineupWords(r: Readiness): string {
  const l = r.lineup;
  if (!l?.parts) return '';
  return l.complete ? 'bezetting compleet' : `mist ${l.missing.join(', ')}`;
}

/** Straks's pointer to the tile (U99b): "Klaar voor vrijdag? 12 van 14", only for a gig with songs in its set. */
export function readyLink(r: Readiness | undefined, now = new Date()): string {
  return r?.songs?.total && r.event.kind === 'optreden' ? `${uiText('uiBand.klaarVoor')} ${sayDay(r.event.day, now)}? ${r.songs.klaar} ${uiText('uiBand.van')} ${r.songs.total}` : '';
}

/** The set as one bar: Klaar, Oefenen, Uitzoeken, in that order (counts in words beside it, never colour alone). */
function bar(s: NonNullable<Readiness['songs']>): string {
  const pct = (n: number) => (100 * n / s.total).toFixed(1) + '%';
  const seg = (cls: string, n: number) => n ? `<i class="${cls}" style="width:${pct(n)}"></i>` : '';
  return `<div class="brbar" role="img" aria-label="${s.klaar} ${uiText('uiBand.klaar')} ${s.oefenen} ${uiText('uiBand.oefenen')} ${s.uitzoeken} uitzoeken">${seg('k', s.klaar)}${seg('o', s.oefenen)}${seg('u', s.uitzoeken)}</div>
    <p class="brlegend"><span><i class="k"></i>${s.klaar} ${uiText('uiBand.klaar2')}</span><span><i class="o"></i>${s.oefenen} ${uiText('uiBand.oefenen2')}</span><span><i class="u"></i>${s.uitzoeken} uitzoeken</span></p>`;
}

/** *Klaar voor {dag}?*: the next gig (else rehearsal), wide and first. It opens the Planner day. */
export function readyTile(r: Readiness | undefined, now = new Date()): Tile {
  if (!r) return { id: 'bReady', title: uiText('uiBand.klaarVoorHetVolgendeOptreden'), wide: true, accent: true, value: uiText('firstday.empty'), href: '/planner', lines: [uiText('uiBand.planEenRepetitieOfOptreden')] };
  const e = r.event, s = r.songs;
  const where = [KIND[e.kind] ?? e.kind, e.start, e.place, e.setlist_name ? `“${e.setlist_name}”` : ''].filter(Boolean).join(' · ');
  const rows: string[] = [];
  if (s?.total) rows.push(bar(s));
  if (s?.open.length) {
    const more = s.total - s.klaar - s.open.length;
    rows.push(`<p class="brline"><b>${uiText('uiBand.nogNietOpKlaar')}</b> ${s.open.map(o => `<a href="/liedjes/${o.id}">${esc(o.title)}</a>`).join(', ')}${more > 0 ? ` ${uiText('uiLiedjes.enNog')} ${more}` : ''}</p>`);
  }
  const ans = answers(r.avail);
  if (ans) rows.push(`<p class="brline"><b>${uiText('uiBand.beschikbaar')}</b> ${esc(ans)}</p>`);
  if (r.lineup?.parts) rows.push(`<p class="brline brlineup"><b>${uiText('uiBand.bezetting')}</b> ${r.lineup.complete ? uiText('uiBand.compleetElkePartijWordtGespeeld') : `mist ${esc(r.lineup.missing.join(', '))}`}</p>`);
  if (r.crew_open.length) rows.push(`<p class="brline"><b>${uiText('uiBand.takenOpen')}</b> ${esc(r.crew_open.map(c => CREW[c] ?? c).join(', '))}</p>`);
  return {
    id: 'bReady', title: `${uiText('uiBand.klaarVoor')} ${readyDay(e.day, now)}?`, wide: true, accent: true,
    badge: e.state === 'optie' ? 'optie' : undefined,
    value: s?.total ? `${s.klaar} ${uiText('uiBand.van')} ${s.total} klaar` : where,
    lines: s?.total ? [where] : [e.kind === 'repetitie' ? uiText('uiBand.nogGeenOptredenGepland') : uiText('firstday.noSet')],
    href: eventPath(e.day, e.id),
    extra: rows.length ? `<div class="brrows">${rows.join('')}</div>` : undefined,
    more: { href: eventPath(e.day, e.id), label: uiText('uiBand.naarDeDagInDe') },
  };
}

/** *Leden*: faces with presence (the gallery, drawn by band.ts), the count per tier, and for lids what waits. */
export function ledenTile(o: { gallery: string; lid: number; invaller: number; aanhang: number; online: number; waiting?: number }): Tile {
  const tiers = [plural(o.lid, 'lid', 'leden'), o.invaller ? plural(o.invaller, 'invaller', 'invallers') : '', o.aanhang ? `${o.aanhang} aanhang` : ''].filter(Boolean).join(' · ');
  return {
    id: 'bLedenTile', title: uiText('bandtab.leden'), wide: true, href: '/band/leden',
    value: tiers,
    lines: [o.online ? `${o.online} online` : '', o.waiting ? `${o.waiting} ${o.waiting === 1 ? 'wacht' : 'wachten'} op jullie` : ''].filter(Boolean),
    extra: `<ul class="gallery bfaces" id="bGallery">${o.gallery}</ul>`,
    more: o.waiting ? { href: '/band/leden#wacht', label: uiText('firstday.decide') } : undefined,
  };
}

/** *Dit jaar*: band totals of the calendar year. It opens Statistiek. */
export function yearTile(y: BandOverzicht['year']): Tile {
  const nothing = !y.gigs && !y.sessions && !y.songs;
  return {
    id: 'bYear', title: `${uiText('uiBand.ditJaar')}${y.year})`, href: '/band/statistiek',
    value: nothing ? uiText('uiBand.nogNietsGespeeld') : plural(y.gigs, 'optreden', 'optredens'),
    lines: nothing ? [uiText('uiBand.watJullieSpelenKomtHier')] : [
      [y.sessions ? plural(y.sessions, 'repetitie', 'repetities') : '', y.songs ? plural(y.songs, 'liedje', 'liedjes') + ' gespeeld' : ''].filter(Boolean).join(' · '),
      y.top && (y.top_n ?? 0) > 1 ? `meest: ${y.top}` : '',
    ].filter(Boolean),
  };
}

/** *Releases* (lid): what the band released and whether there was activity this week. */
export function releasesTile(x: NonNullable<BandOverzicht['releases']>): Tile {
  return {
    id: 'bRelTile', title: pubText('firstchannel.releases'), href: '/band/bandpagina#uitgaven',
    value: x.live ? tn('publish.total', x.live) : uiText('uiBand.nogNietsUitgebracht'),
    lines: [x.live ? (x.public ? `${x.public} openbaar` : uiText('uiBand.nietsOpenbaar')) : uiText('uiBand.brengEenTakeUitVoor'), weekTileLine(x.week_plays)].filter(Boolean),
  };
}

/** *Plan en opslag* (lid). It opens Instellingen → Plan en gebruik. */
export function planTile(p: NonNullable<BandOverzicht['plan']>): Tile {
  return {
    id: 'bPlanTile', title: 'Plan en opslag', href: '/band/instellingen#plan',
    value: p.label,
    lines: [`${bytes(p.storage)}${p.storage_max ? ' van ' + bytes(p.storage_max) : ''}`, p.max_members ? `${p.members} ${uiText('uiBand.van')} ${p.max_members} leden` : ''].filter(Boolean),
  };
}

/** The tiles in their order (UX §4ad): Klaar voor, Leden, Dit jaar, Releases, Plan en opslag. */
/** The tiles after *Klaar voor …?*, which band.ts draws first, above the phone's section rows (U99b). */
export function overviewTiles(o: BandOverzicht | null, leden: Parameters<typeof ledenTile>[0]): Tile[] {
  const out: Tile[] = [];
  out.push(ledenTile({ ...leden, waiting: o?.waiting }));
  if (o) out.push(yearTile(o.year));
  if (o?.releases) out.push(releasesTile(o.releases));
  if (o?.plan) out.push(planTile(o.plan));
  return out;
}

// ---------- The section list on a phone (U92, seclist.ts): one line per Band tab ----------
// Band totals and what the tab itself shows the viewer: never a figure per person
// beyond that (an invaller's Pot shows only their own balance, so their line does too).

/** Leden: "5 leden · 2 invallers · 1 wacht" (wacht only for whoever sees what waits). */
export function ledenSum(o: { lid: number; invaller: number; aanhang: number; waiting?: number }): string {
  return [plural(o.lid, 'lid', 'leden'), o.invaller ? plural(o.invaller, 'invaller', 'invallers') : '', o.aanhang ? `${o.aanhang} aanhang` : '',
    o.waiting ? `${o.waiting} ${o.waiting === 1 ? 'wacht' : 'wachten'}` : ''].filter(Boolean).join(' · ');
}

/** Pot: the band's cash for whoever sees the whole ledger, else the viewer's own balance. */
export function potSum(p: { kas: number; limited?: boolean; balances: { member: number; balance: number }[] }, me: number): string {
  if (!p.limited) return `In kas ${euro(p.kas)}`;
  const b = p.balances.find(x => x.member === me)?.balance ?? 0;
  return b === 0 ? uiText('uiBand.jijStaatQuitte') : `${uiText('uiBand.jij')} ${balanceText(b)}`;
}

/** Podiumplan: what is on the stage plot and the input list. */
export function podiumSum(b: { items?: unknown[]; inputs?: unknown[] } | null): string {
  const i = b?.items?.length ?? 0, n = b?.inputs?.length ?? 0;
  if (!i && !n) return uiText('uiBand.nogLeegZetDeOpstelling');
  return [i ? plural(i, uiText('uiBand.dingOpHetPodium'), uiText('uiBand.dingenOpHetPodium')) : '', n ? plural(n, 'input', 'inputs') : ''].filter(Boolean).join(' · ');
}

/** Spullen: the band's gear and what is out on loan now. */
export function gearSum(items: { retired: boolean; loans: { state: string }[] | null }[]): string {
  const live = items.filter(i => !i.retired);
  if (!live.length) return uiText('uiBand.nogNietsZetGearIn');
  const out = live.filter(i => (i.loans ?? []).some(l => l.state === 'out')).length;
  return [plural(live.length, 'ding', 'dingen'), out ? `${out} uitgeleend` : ''].filter(Boolean).join(' · ');
}

/** Bandpagina: what others see, from the releases the lid's Overzicht counts. */
export function paginaSum(r: BandOverzicht['releases'] | undefined): string {
  if (!r?.live) return uiText('uiBand.watAnderenVanDeBand');
  // The Releases tile steps aside on a phone, so this line carries the activity indicator (U29).
  return [tn('publish.total', r.live), r.public ? `${r.public} openbaar` : uiText('uiBand.nietsOpenbaar'), weekTileLine(r.week_plays)].filter(Boolean).join(' · ');
}

/** Bandinstellingen: the plan and storage for a lid, else what the tab holds. */
export function instSum(p: BandOverzicht['plan'] | undefined): string {
  if (!p) return uiText('uiBand.naamToegangEnJeGegevens');
  return `${p.label} · ${bytes(p.storage)}${p.storage_max ? ' van ' + bytes(p.storage_max) : ''}`;
}
