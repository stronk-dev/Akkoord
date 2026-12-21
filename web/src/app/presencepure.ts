// Presence detail, the pure part: what a bandmate's page path ("where") and
// activity ("doing") mean, worded for the top bar. The server only relays the
// path; titles are looked up by the viewer from what they may open themselves
// (live.ts), so a private recording or a conversation they are not in shows
// only its area.

export type Kind = 'song' | 'set' | 'rec' | 'conv' | 'plein' | 'space';

export interface Spot {
  /** The area, shown when the item can't be named: "Opnames", "Overleg". */
  area: string;
  /** What a named item is called before its title: "Liedjes", "Setlijst", "Plein". */
  item?: string;
  kind?: Kind;
  id?: number;
  /** The area's own page, for Ga erheen when the item can't be opened. */
  root: string;
  /** The person's own pages (Ik, account, privacy): never more than that. */
  own?: boolean;
}

/** What a page path is, or null for paths the app doesn't know. */
export function spotOf(where: string | undefined): Spot | null {
  if (!where || where[0] !== '/') return null;
  const p = where.split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  let m: RegExpExecArray | null;
  const n = (s?: string) => (s ? +s : undefined);
  if (p === '/' || (m = /^\/(?:liedjes|songs)(?:\/(\d+))?$/.exec(p))) return { area: 'Liedjes', item: 'Liedjes', kind: m?.[1] ? 'song' : undefined, id: n(m?.[1]), root: '/liedjes' };
  if ((m = /^\/setlijsten(?:\/(\d+))?$/.exec(p))) return { area: 'Setlijsten', item: 'Setlijst', kind: m[1] ? 'set' : undefined, id: n(m[1]), root: '/setlijsten' };
  if (/^\/planner(?:\/\d{4}-\d{2})?$/.test(p)) return { area: 'Agenda', root: '/planner' };
  if (p === '/oefenen') return { area: 'Oefenen', root: '/oefenen' };
  if ((m = /^\/opnames(?:\/(\d+)(?:\/bewerken)?)?$/.exec(p))) return { area: 'Opnames', item: 'Opnames', kind: m[1] ? 'rec' : undefined, id: n(m[1]), root: '/opnames' };
  if (/^\/opnames\//.test(p)) return { area: 'Opnames', root: '/opnames' };
  if (/^\/repetitie\/\d+$/.test(p)) return { area: 'Repetitie', root: '/planner' };
  if (/^\/afspraak\/\d+$/.test(p)) return { area: 'Afspraak', root: '/planner' };
  if (p === '/grepen') return { area: 'Grepen', root: '/grepen' };
  if (/^\/band(?:\/(?:statistiek|leden|instellingen))?$/.test(p)) return { area: 'Band', root: '/band' };
  if (/^\/(?:ik|account|privacy)(?:\/|$)/.test(p)) return { area: 'eigen instellingen', root: '', own: true };
  if ((m = /^\/scene\/plein\/(\d+)$/.exec(p))) return { area: 'Pleinen', item: 'Plein', kind: 'plein', id: n(m[1]), root: '/scene/pleinen' };
  if (p === '/scene/pleinen') return { area: 'Pleinen', root: '/scene/pleinen' };
  if ((m = /^\/overleg\/ruimte\/(\d+)$/.exec(p))) return { area: 'Overleg', item: 'Ruimte', kind: 'space', id: n(m[1]), root: '/overleg' };
  if ((m = /^\/overleg\/(\d+)$/.exec(p))) return { area: 'Overleg', item: 'Overleg', kind: 'conv', id: n(m[1]), root: '/overleg' };
  if (/^\/overleg(?:\/|$)/.test(p)) return { area: 'Overleg', root: '/overleg' };
  if (p === '/agenda') return { area: 'Agenda', root: '/agenda' };
  if (p === '/beheer') return { area: 'Beheer', root: '' };
  if (/^\/(?:over|afspraken|nieuw)$/.test(p)) return { area: 'Over Akkoord', root: '/over' };
  return null;
}

/** The activities a page may announce (the server keeps this same list, live.go liveDoing). */
export const DOING = {
  record: 'neemt op', edit: 'bewerkt', sing: 'zingt mee', practice: 'oefent', play: 'speelt mee', listen: 'luistert',
};
export type Activity = keyof typeof DOING;
/** When a page does several at once, the one that matters most to the band. */
export const DOING_ORDER: readonly string[] = Object.keys(DOING);

/** "Liedjes: Maybe in Time", or the area alone when the item has no title for this viewer. */
export function placeLabel(s: Spot, title?: string | null): string {
  if (s.kind && title) return `${s.item}: ${s.kind === 'conv' ? '#' : ''}${title}`;
  return s.area;
}

/** The whole line: "Anna · Liedjes: Maybe in Time", "Anna bewerkt Maybe in Time",
 *  "Anna luistert · Opnames", "Anna heeft Akkoord open". */
export function presenceLine(name: string, where: string | undefined, doing: string | undefined, title?: string | null): string {
  const s = spotOf(where), verb = doing && Object.prototype.hasOwnProperty.call(DOING, doing) ? DOING[doing as Activity] : '';
  if (!s) return verb ? `${name} ${verb}` : `${name} heeft Akkoord open`;
  if (s.own) return `${name} · eigen instellingen`;
  if (doing === 'practice' && s.root === '/oefenen') return `${name} ${verb}`;
  if ((doing === 'play' || doing === 'sing') && s.kind === 'song' && title) return `${name} ${verb} met ${title}`;
  if (verb && s.kind && title) return `${name} ${verb} ${s.kind === 'conv' ? '#' : ''}${title}`;
  if (verb) return `${name} ${verb} · ${s.area}`;
  return `${name} · ${placeLabel(s, title)}`;
}

/** The line for a bandmate whose page is hidden ("away": still reachable) or
 *  who just left ("left": the stream dropped a moment ago). Never a place. */
export function stateLine(name: string, state: 'away' | 'left'): string {
  return state === 'away' ? `${name} · op de achtergrond` : `${name} · net nog hier`;
}

/** Where Ga erheen goes for this viewer, or '' when there is nothing they may open. */
export function goTarget(where: string | undefined, title?: string | null): string {
  const s = spotOf(where);
  if (!s || s.own) return '';
  if (s.kind) return title ? where!.split(/[?#]/)[0] : s.root;
  return s.root ? where!.split(/[?#]/)[0] : '';
}

// ---------- one stream per device ----------
// The tabs of one device in one band share a live stream (live.ts): the
// leader tab holds it and tells the band what the device shows. Each tab
// reports its state; the device is visible when any tab is, says where its
// busiest visible tab is (the most recently looked at on a tie), and counts
// as hidden since its last tab went to the background.

/** One tab's state as its leader hears it (where and doing already withheld when they must be). */
export interface TabState { id: string; vis: boolean; since: number; bg: boolean; where: string; doing: string; seen: number; at: number }
export interface DeviceView { vis: boolean; since: number; bg: boolean; where: string; doing: string }

const busy = (d: string) => { const i = DOING_ORDER.indexOf(d); return i < 0 ? DOING_ORDER.length : i };

/** What the device as a whole shows; tabs not heard from since stale are left out (never the leader's own, the first). */
export function deviceView(tabs: TabState[], now: number, stale = 180_000): DeviceView {
  const all = tabs.filter((t, i) => i === 0 || now - t.at < stale);
  const shown = all.filter(t => t.vis);
  const pool = shown.length ? shown : all;
  const best = [...pool].sort((a, b) => busy(a.doing) - busy(b.doing) || b.seen - a.seen)[0];
  return {
    vis: shown.length > 0,
    since: shown.length ? 0 : Math.max(...all.map(t => t.since || now)),
    bg: all.some(t => t.bg),
    where: best?.where ?? '', doing: best?.doing ?? '',
  };
}

/** The stream the device needs: '' none, 'vis', 'away:<since>' or 'bg' (awayDone: the server ended its time as "here"). */
export function streamMode(d: DeviceView, awayDone: boolean): string {
  if (d.vis) return 'vis';
  if (awayDone) return d.bg ? 'bg' : '';
  return 'away:' + d.since;
}

/** Delay before trying again after the stream failed n times in a row: doubling from 2 s to a minute, spread by rnd (0..1). */
export function retryDelay(n: number, rnd: number): number {
  return Math.round(Math.min(60_000, 2000 * 2 ** n) * (0.5 + rnd));
}
