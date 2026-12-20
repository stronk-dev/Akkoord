// Band → Overzicht (/band, UX §4ad): the band as a whole in tiles. *Klaar
// voor {dag}?* (the next gig's readiness from the set's song statuses, the
// players' answers and open crew tasks), *Leden*, *Dit jaar*, and for lids
// *Uitgaven* and *Plan en opslag*; the Kroniek follows below (lineup.ts).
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
const KIND: Record<string, string> = { optreden: 'Optreden', repetitie: 'Repetitie' };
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
  a.niet ? `${a.niet} kan niet` : '', a.open ? `${a.open} open` : ''].filter(Boolean).join(' · ');

/** The Kop's line about the band: readiness for the next gig, in words. */
export function summaryLine(r: Readiness | undefined, now = new Date()): string {
  if (!r) return '';
  const head = `Klaar voor ${sayDay(r.event.day, now)}: `;
  const open = r.avail.open ? ` Nog ${r.avail.open === 1 ? 'één antwoord' : r.avail.open + ' antwoorden'} open.` : '';
  if (r.songs?.total) return `${head}${r.songs.klaar} van ${r.songs.total} liedjes op Klaar.${open}`;
  return `${head}${KIND[r.event.kind] ?? r.event.kind}${r.event.start ? ' om ' + r.event.start : ''}.${open || ' Iedereen heeft geantwoord.'}`;
}

/** The line-up in words: "compleet" or "mist bas, drums" (nothing without parts). */
export function lineupWords(r: Readiness): string {
  const l = r.lineup;
  if (!l?.parts) return '';
  return l.complete ? 'bezetting compleet' : `mist ${l.missing.join(', ')}`;
}

/** One line for the start page's Straks tile: "Klaar: 12 van 14 liedjes · 4 kunnen · 1 open · mist bas". */
export function readyShort(r: Readiness): string {
  return [r.songs?.total ? `Klaar: ${r.songs.klaar} van ${r.songs.total} liedjes` : '', answers(r.avail), lineupWords(r), r.crew_open.length ? `${r.crew_open.length} ${r.crew_open.length === 1 ? 'taak' : 'taken'} open` : ''].filter(Boolean).join(' · ');
}

/** The set as one bar: Klaar, Oefenen, Uitzoeken, in that order (counts in words beside it, never colour alone). */
function bar(s: NonNullable<Readiness['songs']>): string {
  const pct = (n: number) => (100 * n / s.total).toFixed(1) + '%';
  const seg = (cls: string, n: number) => n ? `<i class="${cls}" style="width:${pct(n)}"></i>` : '';
  return `<div class="brbar" role="img" aria-label="${s.klaar} klaar, ${s.oefenen} oefenen, ${s.uitzoeken} uitzoeken">${seg('k', s.klaar)}${seg('o', s.oefenen)}${seg('u', s.uitzoeken)}</div>
    <p class="brlegend"><span><i class="k"></i>${s.klaar} klaar</span><span><i class="o"></i>${s.oefenen} oefenen</span><span><i class="u"></i>${s.uitzoeken} uitzoeken</span></p>`;
}

/** *Klaar voor {dag}?*: the next gig (else rehearsal), wide and first. It opens the Planner day. */
export function readyTile(r: Readiness | undefined, now = new Date()): Tile {
  if (!r) return { id: 'bReady', title: 'Klaar voor het volgende optreden?', wide: true, accent: true, value: 'Nog niets gepland', href: '/planner', lines: ['Plan een repetitie of optreden in de Planner.'] };
  const e = r.event, s = r.songs;
  const where = [KIND[e.kind] ?? e.kind, e.start, e.place, e.setlist_name ? `“${e.setlist_name}”` : ''].filter(Boolean).join(' · ');
  const rows: string[] = [];
  if (s?.total) rows.push(bar(s));
  if (s?.open.length) {
    const more = s.total - s.klaar - s.open.length;
    rows.push(`<p class="brline"><b>Nog niet op Klaar:</b> ${s.open.map(o => `<a href="/liedjes/${o.id}">${esc(o.title)}</a>`).join(', ')}${more > 0 ? ` en nog ${more}` : ''}</p>`);
  }
  const ans = answers(r.avail);
  if (ans) rows.push(`<p class="brline"><b>Beschikbaar:</b> ${esc(ans)}</p>`);
  if (r.lineup?.parts) rows.push(`<p class="brline brlineup"><b>Bezetting:</b> ${r.lineup.complete ? 'compleet, elke partij wordt gespeeld' : `mist ${esc(r.lineup.missing.join(', '))}`}</p>`);
  if (r.crew_open.length) rows.push(`<p class="brline"><b>Taken open:</b> ${esc(r.crew_open.map(c => CREW[c] ?? c).join(', '))}</p>`);
  return {
    id: 'bReady', title: `Klaar voor ${readyDay(e.day, now)}?`, wide: true, accent: true,
    badge: e.state === 'optie' ? 'optie' : undefined,
    value: s?.total ? `${s.klaar} van ${s.total} klaar` : where,
    lines: s?.total ? [where] : [e.kind === 'repetitie' ? 'Nog geen optreden gepland.' : 'Nog geen setlijst gekoppeld.'],
    href: eventPath(e.day, e.id),
    extra: rows.length ? `<div class="brrows">${rows.join('')}</div>` : undefined,
    more: { href: eventPath(e.day, e.id), label: 'Naar de dag in de Planner' },
  };
}

/** *Leden*: faces with presence (the gallery, drawn by band.ts), the count per tier, and for lids what waits. */
export function ledenTile(o: { gallery: string; lid: number; invaller: number; aanhang: number; online: number; waiting?: number }): Tile {
  const tiers = [plural(o.lid, 'lid', 'leden'), o.invaller ? plural(o.invaller, 'invaller', 'invallers') : '', o.aanhang ? `${o.aanhang} aanhang` : ''].filter(Boolean).join(' · ');
  return {
    id: 'bLedenTile', title: 'Leden', wide: true, href: '/band/leden',
    value: tiers,
    lines: [o.online ? `${o.online} online` : '', o.waiting ? `${o.waiting} ${o.waiting === 1 ? 'wacht' : 'wachten'} op jullie` : ''].filter(Boolean),
    extra: `<ul class="gallery bfaces" id="bGallery">${o.gallery}</ul>`,
    more: o.waiting ? { href: '/band/leden#wacht', label: 'Beslissen' } : undefined,
  };
}

/** *Dit jaar*: band totals of the calendar year. It opens Statistiek. */
export function yearTile(y: BandOverzicht['year']): Tile {
  const nothing = !y.gigs && !y.sessions && !y.songs;
  return {
    id: 'bYear', title: `Dit jaar (${y.year})`, href: '/band/statistiek',
    value: nothing ? 'Nog niets gespeeld' : plural(y.gigs, 'optreden', 'optredens'),
    lines: nothing ? ['Wat jullie spelen komt hier.'] : [
      [y.sessions ? plural(y.sessions, 'repetitie', 'repetities') : '', y.songs ? plural(y.songs, 'liedje', 'liedjes') + ' gespeeld' : ''].filter(Boolean).join(' · '),
      y.top && (y.top_n ?? 0) > 1 ? `meest: ${y.top}` : '',
    ].filter(Boolean),
  };
}

/** *Uitgaven* (lid): what the band released and, when played this week, how often (never who). */
export function releasesTile(x: NonNullable<BandOverzicht['releases']>): Tile {
  return {
    id: 'bRelTile', title: 'Uitgaven', href: '/band/bandpagina#uitgaven',
    value: x.live ? plural(x.live, 'uitgave', 'uitgaven') : 'Nog niets uitgebracht',
    lines: [x.live ? (x.public ? `${x.public} openbaar` : 'niets openbaar') : 'Breng een take uit voor aanhang of de scene.', weekTileLine(x.week_plays)].filter(Boolean),
  };
}

/** *Plan en opslag* (lid). It opens Instellingen → Plan en gebruik. */
export function planTile(p: NonNullable<BandOverzicht['plan']>): Tile {
  return {
    id: 'bPlanTile', title: 'Plan en opslag', href: '/band/instellingen#plan',
    value: p.label,
    lines: [`${bytes(p.storage)}${p.storage_max ? ' van ' + bytes(p.storage_max) : ''}`, p.max_members ? `${p.members} van ${p.max_members} leden` : ''].filter(Boolean),
  };
}

/** The tiles in their order (UX §4ad): Klaar voor, Leden, Dit jaar, Uitgaven, Plan en opslag. */
export function overviewTiles(o: BandOverzicht | null, leden: Parameters<typeof ledenTile>[0], now = new Date()): Tile[] {
  const out: Tile[] = [];
  if (o) out.push(readyTile(o.ready, now));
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
  return b === 0 ? 'Jij staat quitte' : `Jij ${balanceText(b)}`;
}

/** Podiumplan: what is on the stage plot and the input list. */
export function podiumSum(b: { items?: unknown[]; inputs?: unknown[] } | null): string {
  const i = b?.items?.length ?? 0, n = b?.inputs?.length ?? 0;
  if (!i && !n) return 'Nog leeg: zet de opstelling klaar';
  return [i ? plural(i, 'ding op het podium', 'dingen op het podium') : '', n ? plural(n, 'input', 'inputs') : ''].filter(Boolean).join(' · ');
}

/** Spullen: the band's gear and what is out on loan now. */
export function gearSum(items: { retired: boolean; loans: { state: string }[] | null }[]): string {
  const live = items.filter(i => !i.retired);
  if (!live.length) return 'Nog niets: zet gear in de lijst';
  const out = live.filter(i => (i.loans ?? []).some(l => l.state === 'out')).length;
  return [plural(live.length, 'ding', 'dingen'), out ? `${out} uitgeleend` : ''].filter(Boolean).join(' · ');
}

/** Bandpagina: what others see, from the releases the lid's Overzicht counts. */
export function paginaSum(r: BandOverzicht['releases'] | undefined): string {
  if (!r?.live) return 'Wat anderen van de band zien';
  // The Uitgaven tile steps aside on a phone, so this line carries its week's plays (U29).
  return [`${plural(r.live, 'uitgave', 'uitgaven')}`, r.public ? `${r.public} openbaar` : 'niets openbaar', weekTileLine(r.week_plays)].filter(Boolean).join(' · ');
}

/** Bandinstellingen: the plan and storage for a lid, else what the tab holds. */
export function instSum(p: BandOverzicht['plan'] | undefined): string {
  if (!p) return 'Naam, toegang en je gegevens';
  return `${p.label} · ${bytes(p.storage)}${p.storage_max ? ' van ' + bytes(p.storage_max) : ''}`;
}
