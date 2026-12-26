import { COVERING, PHONE } from './widths.ts';
import { t as uiText, uiAttribute, uiTable, type Speech } from './i18n.ts';
// Shared app plumbing: DOM helpers, API, storage, settings, toasts, inspector.

import { useInstrument } from '../music/instrument.ts';
import { byId, gripId } from '../music/instruments.ts';
import { instrumentFor, sheetParts, profileInstruments, ownInstrument, gripPlace, cueParts, type PartLite, type Playing } from './instrumentfor.ts';
import { icon } from './icons.ts';
import { t as translate } from './i18n.ts';
import { effective, type Doc } from './prefsync.ts';
import { slot as bar3Slot, suggest as bar3Suggest, note as bar3Note, type Days as Bar3Days } from './bar3pure.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const uid = () => Math.random().toString(36).slice(2, 10);

/** Membership tier in a band (docs/DESIGN.md §10 Tiers): wacht = joined, waiting for a second lid's OK; oud-lid = left (§10.2b). */
export type Tier = 'lid' | 'invaller' | 'aanhang' | 'wacht' | 'oud-lid' | 'geen'; // geen: signed in, in no band (Ik only)
export interface MyBand { id: number; name: string; slug: string; logo?: number; member: number; instrument?: string; unread: number; tier?: Tier; /** the coach label on the invaller tier (DESIGN §10.2 "Coach") */ coach?: boolean }
/** A tier as Band → Leden shows and gives it: a tier, or an invaller with the coach label (DESIGN §10.2 "Coach"). */
export type TierLabel = Tier | 'coach';
/** The label a member carries: 'coach' for an invaller (or someone waiting to come in as one) with the coach label. */
export const tierLabel = (t: Tier | undefined, coach?: boolean): TierLabel => coach && (t === 'invaller' || t === 'wacht') ? 'coach' : t ?? 'lid';
export interface Me { id: number; name: string; workspace: { id: number; name: string; slug?: string }; avatar?: number; roles?: string[]; usual?: string[];
  account?: number; bands?: MyBand[]; band_start?: 'direct' | 'request' | 'waiting'; instrument?: string; tier?: Tier;
  /** The instruments on my own Muzikantkaart (shown or not): the answer of someone in no band (P0-30). */
  card_instruments?: string[];
  /** No live video on this server (no Frameworks tenant): skip every live request. */
  live_off?: boolean;
  /** A band of one or a duo (E95): the kind picked in Band aanvragen (band or solo, a manual choice) and the active lids now, which the count rules and their words follow. */
  band_kind?: 'band' | 'solo'; band_lids?: number;
  /** The rules of the server's tier table (internal/server/tierrules.go) this member has: may(). */
  may?: TierRule[];
  /** A coach in this band (DESIGN §10.2 "Coach"): an invaller who reads and comments; no votes, money or line-up. */
  coach?: boolean;
  /** M20: a band refused this person after a personal or founding group link let them in (the last 7 days): said once, in one line. */
  refused?: { band: string; at: number };
  /** In no band (tier geen): ever let in, so the whole home stays (Muzikantkaart, Scene, invallerlijst, pleinen; ownership step 4). */
  home?: boolean;
  /** Not lid or invaller in this band, but a musician account-wide (lid or invaller in another band, or the Muzikantkaart on): the Scene's Pleinen, Prikbord and Muzikanten are theirs (server: store.Musician). */
  musician?: boolean;
  can_coffee?: boolean;
  /** Server admin (only ever sent to the admin), the one-time offer, a band paused by the admin (DESIGN §6.4). */
  admin?: boolean; admin_offer?: boolean; /** The Bemiddelaar role (the mediated evening). */ mediator?: boolean; /** Ik → Privacy: don't show the band where I am (presence detail). */ hide_where?: boolean; /** M36: unix s when the admin approved this band after it waited as a draft (last 7 days). */ band_live?: number; /** A member's own Spotify link (spotify.ts), only while the admin offers it. */ spotify?: 'none' | 'linked' | 'expired'; band_status?: { fallback?: string; state: 'grace' | 'readonly' | 'draft'; reason?: 'admin' | 'plan' | 'rustend' | 'opheffen' | 'shutdown' | 'move' | 'afgewezen'; note?: string; /** reason move (V10): this server's side of the move and the other server's host */ move?: { role: 'source' | 'target'; state: string; peer?: string }; /** unix ms: the band is being closed and is deleted then (bandclose.ts) */ closes?: number } }

// ---------- the band of this tab (docs/BANDS.md) ----------
// A person can be in several bands. Each tab is in one, named by its URL:
// /b/{slug}/liedjes/12. Code keeps using bare paths ('/liedjes/12',
// '/api/songs'): history and fetch add the band here, and here() gives the
// path without it.
const BAND_RE = /^\/b\/([a-z0-9-]{1,64})(?=\/|$)/;
let bandSlug = BAND_RE.exec(location.pathname)?.[1] ?? '';
/** The band this tab is in ('' before sign-in or on public pages). */
export const band = () => bandSlug;
export function setBand(slug: string) { bandSlug = slug }
/** location.pathname without the /b/{slug} prefix. */
export const here = () => location.pathname.replace(BAND_RE, '') || '/';
/** Paths that are the person's, not a band's: never prefixed. */
const ACCOUNT_API = /^\/api\/(b\/|account|devices|recover|logout|bands(?:\/|$|\?)|me\/settings|me\/agenda|me\/crew(?:\/|$|\?)|join|claim|invites\/|s\/|pair)/;
/** An /api path for this tab's band: /api/b/{slug}/… */
export function bp(path: string): string {
  if (!bandSlug || !path.startsWith('/api/') || ACCOUNT_API.test(path)) return path;
  return '/api/b/' + bandSlug + path.slice(4);
}
/** Pages the server serves itself, outside any band (policies, licences): never prefixed. */
const SERVER_PAGE = /^\/(privacy|huisregels|cookies|licenties|melden|geheim|kijken|muzikant|luisteren|uitagenda(?:\.ics|\.rss)?)(\/|$|\?|#)/;
/** An app path for this tab's band: /b/{slug}/… (public link pages stay as they are). */
export function pagePath(path: string): string {
  if (!bandSlug || !path.startsWith('/') || path.startsWith('/b/') || path.startsWith('/api/') || /^\/(i|d|s|p|ruimte|koppel)\//.test(path) || SERVER_PAGE.test(path)) return path;
  return '/b/' + bandSlug + (path === '/' ? '' : path);
}
// The reader, directories and panels scroll independently. Store only offsets
// in memory, keyed by an opaque history entry (including Back then Forward).
const scrollAreas = ['.view.active', '.slist', '#sList', '#lList', '.setl', '.tkpanel', '.tkside',
  '.tkmain', '.scpage', '#rLib', '#rList', '.recm', '.bmain', '.ikmain', '.plwrap', '.rwrap'];
const offsets = new Map<number, number[]>();
let entry = 1, sequence = 1;
history.replaceState({...history.state, akEntry:entry}, '');
function rememberScroll() {
  const view = document.querySelector<HTMLElement>('.view.active');
  if (!view) return;
  offsets.set(entry, scrollAreas.map((sel,i) => (i ? view.querySelector(sel) : view)?.scrollTop ?? 0));
  if (offsets.size > 80) offsets.delete(offsets.keys().next().value!);
}
// An async detail may redraw its source before its navigation succeeds.
// Preserve the offset at selection time, without pushing an early history
// entry for a request that could still fail or be superseded.
export function keepScroll(selector: string) {
  const id = entry, index = scrollAreas.indexOf(selector);
  const position = document.querySelector<HTMLElement>('.view.active ' + selector)?.scrollTop;
  return () => {
    const saved = offsets.get(id);
    if (saved && index >= 0 && position != null) saved[index] = position;
  };
}
export function returning() {
  rememberScroll();
  entry = history.state?.akEntry ?? ++sequence;
  const old = offsets.get(entry), id = entry;
  return () => {
    const view = document.querySelector<HTMLElement>('.view.active');
    // A fresh entry (a notice or link landing on its #target) has no saved
    // offsets and keeps the target's own scroll; Back and Forward to an
    // entry seen before restore it, hash or not.
    if (!view || entry !== id || !old) return;
    scrollAreas.forEach((sel,i) => {
      const area = i ? view.querySelector<HTMLElement>(sel) : view;
      if (!area) return;
      area.scrollTop = old[i];
      // The session album loads below its takes on narrow screens. A
      // return near the end can be clamped until its controls have rendered.
      const content = area.classList.contains('recm') && area.querySelector('#rMain');
      if (!content || area.scrollTop >= old[i] - 1) return;
      let at = area.scrollTop;
      const resize = new ResizeObserver(() => {
        if (entry !== id || !area.isConnected || Math.abs(area.scrollTop-at) > 1) return resize.disconnect();
        area.scrollTop = old[i];
        at = area.scrollTop;
        if (at >= old[i] - 1) resize.disconnect();
      });
      resize.observe(content);
      setTimeout(() => resize.disconnect(), 1500);
    });
  };
}
for (const k of ['pushState', 'replaceState'] as const) {
  const orig = history[k].bind(history);
  history[k] = (data: unknown, unused: string, url?: string | URL | null) => {
    if (k === 'pushState') { rememberScroll(); entry = ++sequence }
    orig({...data as object, akEntry:entry}, unused, typeof url === 'string' ? pagePath(url) : url);
  };
}
{
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => orig(typeof input === 'string' ? bp(input) : input, init);
}
export interface ApiRes<T = any> { ok: boolean; status: number; j: T }

// ---------- mascot: the header pick reacts to what happens ----------
export type Mood = 'idle' | 'strum' | 'nod' | 'shake' | 'sing' | 'wink';
let busyN = 0, busyT = 0, strumming = false;
/** Play a one-shot mood on every reacting mascot (ms=0: until the next call). */
export function mascot(s: Mood, ms?: number) {
  if (s !== 'strum') strumming = false;
  for (const m of document.querySelectorAll<any>('akkoord-mascot[data-react]')) m.play?.(s, ms);
}
function busy(d: number) {
  busyN = Math.max(0, busyN + d);
  // keepview.ts: a redraw while the person's own change is on its way is theirs, not a bandmate's.
  dispatchEvent(new CustomEvent('akkoord-writing', { detail: busyN }));
  clearTimeout(busyT);
  if (busyN > 0 && !strumming) busyT = window.setTimeout(() => { strumming = true; mascot('strum', 0); strumming = true }, 350);
  if (busyN === 0 && strumming) { strumming = false; mascot('idle', 0) }
}

/** This page's id on the live channel, so it can skip its own echoes. */
export const clientId = Math.random().toString(36).slice(2, 12);

/** Set by offline.ts: tells whether a response came from the network (kept here to avoid an import cycle). */
let netHook: (fromNetwork: boolean) => void = () => {};
export const setNetHook = (f: typeof netHook) => { netHook = f };

const otherBand = (path: string) => { const m = /^\/api\/b\/([a-z0-9-]+)\//.exec(path); return !!m && m[1] !== (bandSlug || app.me?.workspace.slug) };
/** Calls of the app still waiting for an answer (the tour's plan waits for a page that is still loading, M71). */
let inFlight = 0;
export const callsInFlight = () => inFlight;
export async function api<T = any>(method: string, path: string, body?: unknown, quiet = false, capture?: string): Promise<ApiRes<T>> {
  const identity = owner();
  const mut = !quiet && method !== 'GET';
  if (mut) busy(1);
  inFlight++;
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      ...(capture ? {signal:AbortSignal.timeout(30000)} : {}),
      headers: { ...(capture ? {'X-Akkoord-Capture':capture} : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Akkoord': '1', 'X-Akkoord-Client': clientId,
        // The owner names this tab's member; a call into another of my bands
        // (/api/b/{other}/…) is another member of mine, so it goes without.
        ...(app.me && !otherBand(path) ? { 'X-Akkoord-Owner': owner() } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j: any = null;
    try { j = await r.json() } catch { /* empty */ }
    if (identity && identity !== owner()) return { ok:false, status:401, j:null as T };
    if (r.status === 401 && app.me) { app.me = null; emit('me') }
    if (r.status === 404 && j?.band === false && bandSlug && app.me) bandLost(bandSlug);
    if (r.status === 410 && j?.moved && bandSlug) movedHook(j.moved);
    if (method !== 'GET' && r.ok && /^\/api\/(?:songs|songroles|setlists|ink|agenda|sheets|planner)(?:\/|$)/.test(path)) {
      // The live stream drops this tab's echoes.
      dispatchEvent(new Event('akkoord-library-changed'));
    }
    // A2 M36: a draft band reaches nobody outside yet. Said after the caller's own
    // message (a toast replaces the one before), so the reason is what stays.
    if (r.status === 403 && j?.draft) setTimeout(() => toast(translate('draft.blocked'), 6000), 60);
    // A2 M28: the person's own answer on a date (secondway.ts asks after the first one).
    if (method === 'PUT' && r.ok && path === '/api/planner/availability' && !(body as { for?: number } | undefined)?.for) dispatchEvent(new Event('akkoord-answered'));
    netHook(!r.headers.get('X-Akkoord-Offline'));
    // A server error carries a request id that its log line has too
    // (server/serverlog.go): Probleem melden keeps it (datarights.ts).
    if (r.status >= 500 && !r.headers.get('X-Akkoord-Offline')) dispatchEvent(new CustomEvent('akkoord-server-error', { detail: { status: r.status, method, path, request: j?.request || r.headers.get('X-Akkoord-Request') || '' } }));
    return { ok: r.ok, status: r.status, j };
  } catch { netHook(false); return { ok: false, status: 0, j: null as T } }
  finally { inFlight--; if (mut) busy(-1) }
}

export const load = <T>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } };
export const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } };

// ---------- settings: per account (with device overrides), applied everywhere ----------
export interface Settings {
  // grips
  instrument: string; // an id of the one list (music/instruments.json); grips for guitar, guitar7, bass, bass5, ukulele, bariuke
  lefty: boolean;
  lab: 'g' | 'i' | 'n' | '-'; // dot labels: fingers, intervals, notes, none
  diaSize: number; // grip diagram scale, 0.5 .. 3
  // sheet (screen, print, stage)
  grips: 'top' | 'sections' | 'off'; // where grip diagrams go on the sheet
  textSize: 'compact' | 'normal' | 'large' | 'xl';
  hideTabs: boolean;
  otherParts: 'hide' | 'show';
  printAllParts: boolean;
  sheetPart: string; // last resort for a player without an assignment or instrument
  hideSolos: boolean; // solo notes only: tab in a [Solo] section or under a Solo label (song/solo.ts)
  maxPages: number;
  columns: 'auto' | '1' | '2';
  // paper (Opmaak → Papier; paper.ts): follows the account, it is about my printer and binder
  paper: 'a4' | 'letter';
  margin: 'narrow' | 'normal' | 'wide';
  punch: 'none' | '2' | '4' | '23'; // binder holes: none, 2 or 4 holes (ISO 838), 23 rings
  duplex: boolean; // double-sided: the punched side alternates, each song of a set starts on a new sheet
  printFoot: boolean; // page number (and the title from page 2 on) at the bottom
  setIndex: boolean; // a setlist prints its running order first
  setReserve: 'off' | 'list' | 'sheets'; // the evening's Achter de hand on a printed set: off, under the running order, or also its sheets at the back (W84)
  // screen (Opmaak → Scherm): the room around the sheet on this screen and on stage
  screenMargin: 'narrow' | 'normal' | 'wide';
  // chords
  accidentals: 'auto' | 'sharp' | 'flat';
  sheetReading: import('../song/reading.ts').ReadingMode;
  capoView: 'shapes' | 'sounding'; // with a capo: the shapes you play, or what sounds
  hNotation: boolean;
  chordColor: 'red' | 'blue' | 'ink';
  chordBold: boolean;
  // app
  theme: 'auto' | 'light' | 'dark';
  stageScale: number; // stage text size factor
  stageLayout: 'auto' | 'pages' | 'scroll'; // auto: scroll when portrait, pages when landscape
  stageLight: 'auto' | 'normal' | 'dark' | 'amber' | 'red'; // Follow the app theme unless explicitly set.
  lowVideo: boolean; // prefer the smaller playback copy of audio and session videos
  embeds: boolean; // play YouTube/Spotify links in embedded players (AGENTS rule 5); off: a new tab and a manual clock
  ytHost: 'nocookie' | 'youtube'; // where the YouTube player loads from: youtube-nocookie.com, or youtube.com (recognises Premium)
  spPlay: boolean; // whole Spotify songs through the member's own linked Spotify (Premium), DESIGN §7.0c
  spDevice: 'auto' | 'browser' | 'app'; // where they play: Automatisch, here in the browser (Web Playback SDK), or the member's Spotify app (Connect)
  penDraw: boolean; // a stylus draws on the sheet without choosing Tekenen, Podium too (ink.ts, P58); off: it taps and scrolls like a finger
  penTaps: boolean; // a two-finger tap on the sheet takes back the last stroke, three fingers put it back
  lang: string; // interface language (i18n.ts): '' = from the browser, else nl, en, de, fr (xx: pseudo-locale, layout checks)
  // Scene (J42): the last view and filters, following the account across devices; {} = not chosen yet
  // Personal choices on the evening page follow the account. Each band has its own latest reminder.
  hiddenNight: Record<string,string>; reviewedRehearsals: number[];
  prikView: ViewMemo; prikFilter: Record<string, string>;
  agendaView: ViewMemo; agendaFilter: Record<string, string>; listeningFilter: Record<string, string>; topicMine: boolean; sceneEverywhere: boolean; sceneWelcome: '' | 'started' | 'done';
  musiciansView: ViewMemo; musiciansFilter: { instrument?: string; region?: string; sub?: boolean };
  bandsView: ViewMemo; bandsFilter: { sort?: boolean; badge?: string; region?: string };
  bar3: '' | 'scene' | 'oefenen'; // the phone bar's third slot (lid, invaller): '' = Automatisch (bar3(), E51), the other one sits under Meer
  bar3Days: Bar3Days; // the days of the last four weeks Scene and Oefenen were opened, for Automatisch (bar3pure.ts)
  talkThingSeen: boolean; // E70/S43: the band channel's "Begin daar" line was shown once to this person
  bar3Shown: '' | 'scene' | 'oefenen'; // the slot the bar shows under Automatisch (S97 V1: it never moves by itself; Meer's suggestion or the person moves it)
  planFilter: Record<string, { min: number; roles: string[]; parts: ('middag' | 'avond')[] }>; // the planner's Filter (G24), per band id: a way of looking, only this person's
  start: StartPrefs; // Vandaag's own choices (UX §4af Personalisation): widgets switched off and pinned; the composer reads the same key (startwidgets.go)
}
/** Vandaag's widgets this person switched off or pinned (ids of the catalogue). */
export interface StartPrefs { hidden?: string[]; pinned?: string[] }
/** A list/bord/kaart switch's last choice (regionmap.ts): the view and, on the map, the area. */
export interface ViewMemo { mode?: string; gebied?: string }
// Settings follow the account (prefs.ts syncs, prefsync.ts merges): defaults,
// then the account's document (cached here), then this device's overrides for
// the settings that depend on the screen ("alleen op dit apparaat").
const LS_SET = 'akkoord.settings'; // the account's document (before Dec 2026: this device's settings)
const LS_DEV = 'akkoord.settings.device'; // device-only overrides, key -> value
export const DEFAULTS: Readonly<Settings> = { instrument: 'guitar', lefty: false, lab: 'g', diaSize: 1, grips: 'top', textSize: 'normal', hideTabs: false, hideSolos: false, otherParts: 'hide', sheetPart: '', printAllParts: false, maxPages: 2, columns: 'auto',
  paper: 'a4', margin: 'normal', punch: 'none', duplex: false, printFoot: true, setIndex: true, setReserve: 'list', screenMargin: 'normal', accidentals: 'auto', sheetReading: 'auto', capoView: 'shapes', hNotation: false, chordColor: 'red', chordBold: true, theme: 'auto', stageScale: 1, stageLayout: 'auto', stageLight: 'auto', lowVideo: false, embeds: true, ytHost: 'nocookie', spPlay: true, spDevice: 'auto', penDraw: true, penTaps: true, lang: '',
  hiddenNight: {}, reviewedRehearsals: [], prikView: {}, prikFilter: {}, agendaView: {}, agendaFilter: {}, listeningFilter: {}, topicMine: false, sceneEverywhere: false, sceneWelcome: '', musiciansView: {}, musiciansFilter: {}, bandsView: {}, bandsFilter: {}, bar3: '', bar3Days: {}, bar3Shown: '', talkThingSeen: false, planFilter: {}, start: {} };
/** Settings that may differ per device (they depend on the screen, or on what this browser is signed in to). */
export const SCREEN_KEYS: (keyof Settings)[] = ['diaSize', 'textSize', 'screenMargin', 'stageLayout', 'stageScale', 'stageLight', 'theme', 'lowVideo', 'embeds', 'ytHost', 'spDevice', 'penDraw', 'penTaps'];
function loadAccount(): Doc {
  const d: Doc = {};
  const old = load<any>('akkoordkaart.v1', null)?.view; // the original app's view settings
  if (old) { d.lefty = !!old.lefty; if (['g', 'i', 'n', '-'].includes(old.lab)) d.lab = old.lab }
  const sv = load<any>('akkoord.songs.view', null); // the old songs page's print options
  if (sv?.maxp) d.maxPages = +sv.maxp || 2;
  if (sv?.cols) d.columns = sv.cols;
  const saved = load<any>(LS_SET, {});
  if (saved.printGrips === false && !saved.grips) saved.grips = 'off';
  delete saved.printGrips;
  if (typeof saved.diaSize === 'string') saved.diaSize = ({ s: 0.75, m: 1, l: 1.3 } as any)[saved.diaSize] ?? 1;
  return { ...d, ...saved };
}
/** The account's settings document as this device knows it (may hold keys from newer versions). */
export const account: Doc = loadAccount();
/** This device's overrides; a key present here is "alleen op dit apparaat". */
export const device: Doc = load<Doc>(LS_DEV, {});
/** Settings this band sets for the person (only the instrument, docs/BANDS.md Q4). */
const bandOver: Doc = {};
const layered = () => effective(DEFAULTS, account, { ...bandOver, ...device });
export const settings: Settings = layered();

// ---------- the instrument I play (J57): the song's part, my band, my account ----------
let songParts: readonly PartLite[] | null = null;
/**
 * Printing for a bandmate (Voor wie, E33): their member id, instrument, usual
 * parts and print settings stand in for mine while one print or paper preview
 * renders (asPerson). views: their own key and capo per song. speech: their
 * language for the cover and labels of what is printed (null: mine).
 */
export interface PrintPerson { id: number; name: string; instrument: string; usual: string[]; settings: Partial<Settings>; views: Map<number, { semis: number; capo: number | null }>; speech: Speech | null }
/** The settings a print takes from the person it is for: paper, fit, what shows and how chords read (store.PrintSettingKeys). */
export const PRINT_KEYS: (keyof Settings)[] = ['paper', 'margin', 'punch', 'duplex', 'printFoot', 'setIndex', 'setReserve', 'maxPages', 'columns', 'textSize',
  'printAllParts', 'hideTabs', 'hideSolos', 'grips', 'capoView', 'sheetReading', 'sheetPart', 'accidentals', 'hNotation', 'lefty', 'lab', 'diaSize', 'instrument', 'chordColor', 'chordBold'];
let stand: PrintPerson | null = null;
/** The bandmate a print is rendering for, else null. Anything of the printing
 *  person's own on a sheet (my ink layer, a private note, E85) checks this and stays off. */
export const standIn = () => stand;
/** Their value of a print setting: what they chose, else the default (never mine). */
export function personSettings(p: PrintPerson): Partial<Settings> {
  const out: Partial<Settings> = {};
  for (const k of PRINT_KEYS) (out as Record<string, unknown>)[k] = p.settings[k] ?? DEFAULTS[k];
  return out;
}
/** Render as p: their part, instrument and print settings, mine again after. fn must not wait. */
export function asPerson<T>(p: PrintPerson | null, fn: () => T): T {
  if (!p) return fn();
  const keep = { ...settings }, was = stand;
  stand = p;
  Object.assign(settings, personSettings(p));
  applyInst();
  try { return fn() } finally { stand = was; Object.assign(settings, keep); applyInst() }
}
function instrumentProfile() {
  if (stand) return { band: stand.instrument || undefined, usual: stand.usual, account: stand.settings.instrument as string | undefined };
  return { band: bandOver.instrument as string | undefined, usual: app.me?.usual, roles: app.me?.roles, card: app.me?.card_instruments,
    account: (device.instrument ?? account.instrument) as string | undefined };
}
export const suggestedInstruments = () => profileInstruments(instrumentProfile());
/** What I play outside a song and where that answer comes from (Grepen → Instrument shows it, P0-30). */
export const ownInstrumentNow = (choice = true) => { const p = instrumentProfile(); return ownInstrument(choice ? p : { ...p, band: undefined }) };
/** The instrument I play now: in the open song (its Bezetting), else this band's, else the account's (instrumentfor.ts). */
export function playing(parts: readonly PartLite[] | null = songParts): Playing {
  const profile = instrumentProfile();
  return instrumentFor(stand?.id ?? app.me?.id ?? 0, parts, { ...profile, account: profile.account ?? DEFAULTS.instrument });
}
/** Whose lines and cues are mine on the sheet (W79, M46): the parts my line marks follow, those marked
 *  Backing (2e stem), and the instrument a keys cue checks (never the app's default guitar). */
export function cueSinging(parts: readonly PartLite[] | null = songParts) {
  const pl = playing(parts), p = instrumentProfile();
  return { sung: cueParts(pl, laneChoices(parts).mine, p), backing: pl.backing ?? [], inst: pl.source === 'account' && !p.account ? undefined : pl.inst?.id };
}
export function laneChoices(parts: readonly PartLite[] | null = songParts) {
  return app.me && (stand || full()) ? sheetParts(stand?.id ?? app.me.id, parts, instrumentProfile(), settings.sheetPart)
    : { mine: [], names: [], fallback: false };
}
/** Grips go with the instrument: one without (zang, sax, drums) shows none on the sheet. */
export const sheetGrips = (p: Playing = playing()) => !p.inst || !!p.inst.grip;
/** Where grips go on my sheet and Podium now (P59 B5): a place chosen in Blad → Scherm wins
 *  (the bandmate's own when printing for them); without one a bassist reads none. */
export function sheetGripPlace(p: Playing = playing()): Settings['grips'] {
  const own = (stand ? stand.settings.grips : device.grips ?? account.grips) as unknown;
  const explicit = own === 'top' || own === 'sections' || own === 'off' ? own : undefined;
  return gripPlace(p.inst, explicit, DEFAULTS.grips);
}
function applyInst() {
  const p = playing();
  useInstrument(gripId(p.inst) ?? gripId(byId(settings.instrument)) ?? gripId(byId(account.instrument as string)) ?? 'guitar');
}
/** The parts of the song on screen (the open song or a set's song on stage); null: none. Returns whether the instrument changed. */
export function setSongParts(parts: readonly PartLite[] | null): boolean {
  const before = playing().inst?.id;
  songParts = parts;
  const after = playing().inst?.id;
  applyInst();
  return before !== after;
}
// At start (app.me comes later): the setting's grips.
useInstrument(gripId(byId(settings.instrument)) ?? 'guitar');
/** Set by prefs.ts: the account document changed here and should be saved. */
let pushHook: () => void = () => {};
export const setPushHook = (f: () => void) => { pushHook = f };
function applied(prevInstrument: string) {
  Object.assign(settings, layered());
  applyTheme();
  void prevInstrument; applyInst(); // the band's instrument or my roles may have changed what I play
  emit('settings');
}
/** The instrument of this tab's band ('' = the account's). */
export function setBandInstrument(v: string) {
  const prev = settings.instrument;
  if (v) bandOver.instrument = v; else delete bandOver.instrument;
  applied(prev);
}
let bandInstHook: (v: string) => void = () => {};
/** Set by prefs.ts: the instrument was changed for this band. */
export const setBandInstHook = (f: typeof bandInstHook) => { bandInstHook = f };
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  const prev = settings.instrument;
  if (k === 'instrument' && app.me && !(k in device) && !v) { // follow what I play again (roles, card): drop this band's choice
    delete bandOver.instrument; bandInstHook(''); applied(prev); return;
  }
  if (k === 'instrument' && app.me && !(k in device)) { // per band (Q4): the account's stays the default for other bands
    bandOver.instrument = v; bandInstHook(v as string);
    // Set once (J57): an account without its own instrument takes it too, so a new band starts from it.
    if (account.instrument === undefined) { account.instrument = v; store(LS_SET, account); pushHook() }
    applied(prev); return;
  }
  if (k in device) { device[k] = v; store(LS_DEV, device) }
  else { account[k] = v; store(LS_SET, account); pushHook() }
  applied(prev);
}
/** Mark a setting as device-only (keeps its current value here) or let it follow the account again. */
export function setDeviceOnly(k: keyof Settings, only: boolean) {
  const prev = settings.instrument;
  if (only) device[k] = settings[k]; else delete device[k];
  store(LS_DEV, device);
  applied(prev);
}
/** Replace the cached account document (prefs.ts, after a sync). */
export function adoptAccount(doc: Doc) {
  const prev = settings.instrument, before = JSON.stringify(settings);
  for (const k of Object.keys(account)) delete account[k];
  Object.assign(account, doc);
  store(LS_SET, account);
  Object.assign(settings, layered());
  if (JSON.stringify(settings) !== before) applied(prev);
}
const CHORD_COLORS = { red: '#c33620', blue: '#1f45c7', ink: '#141210' };
// On the screen sheet the paper follows the theme (app.html #pages.screen): chords keep AA on dark paper too.
const CHORD_SCREEN = { red: 'light-dark(#c33620,#ff917e)', blue: 'light-dark(#1f45c7,#a8beff)', ink: 'var(--st-fret)' };
export function applyTheme() {
  const r = document.documentElement;
  if (settings.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = settings.theme;
  r.style.setProperty('--ak-chord', CHORD_COLORS[settings.chordColor] ?? CHORD_COLORS.red);
  r.style.setProperty('--ak-chord-screen', CHORD_SCREEN[settings.chordColor] ?? CHORD_SCREEN.red);
  r.style.setProperty('--editor-chord', settings.chordColor === 'ink' ? 'var(--ink)' : settings.chordColor === 'blue' ? 'var(--sup)' : 'var(--accent-text)');
  r.style.setProperty('--ak-chord-w', settings.chordBold ? '700' : '400');
  r.style.setProperty('--dia-w', Math.round(86 * settings.diaSize) + 'px');
}
/** Calls f once the theme changed, by Ik → Instellingen (data-theme) or by the
 *  system's preference while the theme follows it: for a canvas that reads its
 *  colours from the page when it draws (a take's waveform, S78). */
export function onTheme(f: () => void) {
  let q = 0;
  const run = () => { if (!q) q = requestAnimationFrame(() => { q = 0; f() }) };
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', run);
  new MutationObserver(run).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
}
export const notation = () => ({ accidentals: settings.accidentals, h: settings.hNotation });
/** Options for dia() on screen. */
export const look = () => ({ lefty: settings.lefty, lab: settings.lab, ink: 'var(--ink)', bg: 'var(--bg)', acc: 'var(--acc)' });

// ---------- app state + events ----------
export const app: { me: Me | null } = { me: null };
let lostHook: (slug: string) => void = () => {};
/** Set by main.ts: this tab's band is no longer one of mine (removed, or a wrong link). */
export const onBandLost = (f: typeof lostHook) => { lostHook = f };
function bandLost(slug: string) { lostHook(slug) }
/** The band moved to another server (a 410 with moved, V10): the Verhuisd page. */
let movedHook: (m: { move: string; target?: string; resolver?: string; band?: string }) => void = () => {};
export const onBandMoved = (f: typeof movedHook) => { movedHook = f };
/** me: logged in/out or renamed; profile: my avatar or roles changed; band: the band's profile changed. */
export const owner = () => app.me ? `${app.me.workspace.id}.${app.me.id}` : '';
/** My tier in this tab's band ('lid' when signed out: nothing to hide then). */
export const tier = (): Tier => app.me?.tier ?? 'lid';
/** The phone bar's third slot for a lid or invaller (E51): the account's choice, else Automatisch: what the bar showed,
 *  Oefenen at first. It never moves by itself (S97 V1); Meer suggests the Scene to someone who opens it on most days
 *  (bar3Suggestion, bar3pure.ts). */
export const bar3 = (): 'scene' | 'oefenen' => bar3Slot(settings.bar3, settings.bar3Shown);
/** Automatisch's suggestion for Meer (null: none). */
export const bar3Suggestion = (): 'scene' | 'oefenen' | null => bar3Suggest(settings.bar3, bar3(), settings.bar3Days, new Date());
/** A lid or invaller opened the Scene or Oefenen (main.ts route): the day counts for Automatisch, saved at most once a day each. */
export function noteBar3(kind: 'scene' | 'oefenen') {
  if (!app.me || !['lid', 'invaller'].includes(tier())) return;
  const next = bar3Note(settings.bar3Days, kind, new Date());
  if (next) setSetting('bar3Days', next);
}
/** The rules of the one tier table (internal/server/tierrules.go; tiers.ts
 *  explains them): muziek, stemmen, geld, bezetting and oefenruimte are an
 *  invaller's too (a coach keeps only muziek); lesbrief is a lid's and a
 *  coach's; bandnaam, bandagenda and beheer are a lid's. */
export type TierRule = 'muziek' | 'stemmen' | 'geld' | 'bezetting' | 'oefenruimte' | 'lesbrief' | 'bandnaam' | 'bandagenda' | 'beheer';
/** May I do this in this tab's band? From /api/me "may", the server's own
 *  table, so a control shows exactly when its endpoint would say yes. Signed
 *  out: yes (nothing to hide then, as tier()); an older cached me without the
 *  list: a lid has every rule, anyone else only muziek when full(). */
export const may = (rule: TierRule): boolean => {
  if (!app.me) return true;
  if (app.me.may) return app.me.may.includes(rule);
  return tier() === 'lid' || (rule === 'muziek' && full());
};
/** Lid or invaller: sees the band's songs, setlists, rehearsals and practice. The server enforces it; this only keeps the UI from asking. */
export const full = () => tier() === 'lid' || tier() === 'invaller';
/** The home without a band only (UX §4q3): an oud-lid, or someone in no band who was ever let in. */
export const homeOnly = () => tier() === 'oud-lid' || (tier() === 'geen' && !!app.me?.home);
/** A musician (the Scene's forum is for them only), account-wide: lid or invaller in any band, or the Muzikantkaart on. */
export const musician = () => full() || !!app.me?.musician;
export const TIER_NAME: Record<TierLabel, string> = uiTable(() => ({ lid: translate('landing.whoLid'), invaller: uiText('firstday.sub'), coach: uiText('tier.coachName'), aanhang: uiText('gigsub.fan'), wacht: uiText('wait.title'), 'oud-lid': translate('gigsub.former'), geen: uiText('uiShell.geenBand') }));
export const TIER_HINT: Record<TierLabel, string> = uiTable(() => ({
  lid: translate('tier.lid'),
  invaller: uiText('tier.invaller'),
  coach: uiText('tier.coach'),
  aanhang: uiText('tier.aanhang'),
  wacht: uiText('uiShell.nogNietBinnenEenTweede'),
  geen: uiText('uiShell.inGeenBandAlleenIk'),
  'oud-lid': uiText('uiShell.heeftAfscheidGenomenZietNiets'),
}));
/** A small pill with the tier (lid only when asked: it is the normal case). */
export const tierPill = (t: TierLabel | undefined, always = false) => !t || (t === 'lid' && !always) ? '' :
  `<span class="tierpill t-${t}" data-tip="${esc(TIER_HINT[t])}">${esc(TIER_NAME[t])}</span>`;
export function removeStored(key: string) { try { localStorage.removeItem(key) } catch { /* storage disabled */ } }
type Ev = 'setcue' | 'destination' | 'me' | 'settings' | 'route' | 'profile' | 'band';
const subs: Record<string, Array<() => void>> = {};
export const on = (e: Ev, f: () => void) => { (subs[e] ||= []).push(f) };
export const emit = (e: Ev) => { for (const f of subs[e] || []) f() };
on('profile', applyInst);

// ---------- toast ----------
let toastT = 0, onStage = false;
let notice: { who:string; action:boolean; show:()=>void } | undefined;
// Keep one notice, as on the sheet. An action must not expire or be
// displaced by a routine save while the player's hands are occupied.
function holdNotice(show:()=>void, action=false) {
  if (!onStage || action || !notice?.action) notice = { who:owner(), action, show };
  return onStage;
}
export function stageNotices(open:boolean) {
  if (onStage === open) return;
  const el = $('toast');
  onStage = open;
  if (open && (el.hidden || el.classList.contains('background-news'))) notice = undefined;
  clearTimeout(toastT);
  el.hidden = true;
  el.onmouseenter = el.onmouseleave = null;
  if (open) $('stageStatus').append(el);
  else {
    $('stage').before(el);
    const pending = notice;
    notice = undefined;
    if (pending?.who === owner()) pending.show();
  }
}
/** Short status message. mood: 'nod' for good news from/for the band, 'shake' for problems. */
export function toast(t: string, ms = 5000, mood?: Mood, background=false) {
  if (background && onStage) return;
  if (holdNotice(() => toast(t, ms, mood, background))) return;
  stageToast(t, ms, mood, background);
}
/** Feedback to an explicit stage action lives in the measured status row. */
export function stageToast(t:string, ms=5000, mood?:Mood, background=false) {
  if (mood) setTimeout(() => mascot(mood), 30);
  const el = $('toast');
  el.classList.toggle('background-news',background);
  el.classList.remove('act'); el.onmouseenter = el.onmouseleave = null;
  el.textContent = t; el.hidden = !t;
  clearTimeout(toastT);
  if (t) toastT = window.setTimeout(() => { el.hidden = true }, ms);
}
/**
 * A band change just happened: say what, for whom, with one "Ongedaan maken"
 * (docs/UX.md §4b3 (edit model)). undo must not rewrite history: it saves the previous
 * state as a new change (a new revision, the old value back through the API).
 * 8 s like the sheet-drag undo; it waits while the pointer is on it.
 */
/** The one undo toast for a change (J11): `stage`: the member acted on Podium itself, so it shows there too. */
export function undoToast(label: string, undo: () => unknown, ms = 8000, mood: Mood | undefined = 'nod', stage = false) {
  actToast(label, [{ label: translate('firstday.undo'), icon: 'undo', run: async () => { try { await undo() } catch { toast(translate('firstday.undoFail'), 5000, 'shake') } } }], ms, mood, stage);
}
/** A toast with one or two actions (buttons); it waits while the pointer is on it. */
export function actToast(label: string, acts: { label: string; icon?: string; run: () => unknown; cls?: string }[], ms = 8000, mood?: Mood, stageAction=false) {
  if (!stageAction && holdNotice(() => actToast(label, acts, ms, mood), true)) return;
  if (mood) setTimeout(() => mascot(mood), 30);
  const el = $('toast');
  const span = document.createElement('span'); span.textContent = label;
  const btns = acts.map(a => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'undo' + (a.cls ? ' ' + a.cls : ''); b.innerHTML = `${a.icon ? icon(a.icon) + ' ' : ''}${esc(a.label)}`;
    b.onclick = () => { clearTimeout(toastT); el.hidden = true; el.classList.remove('act'); void a.run() };
    return b;
  });
  el.replaceChildren(span, ...btns); el.classList.remove('background-news'); el.classList.add('act'); el.hidden = false;
  const arm = () => { clearTimeout(toastT); toastT = window.setTimeout(() => { el.hidden = true }, ms) };
  el.onmouseenter = () => clearTimeout(toastT); el.onmouseleave = arm;
  arm();
}

// ---------- menus, questions, contextual panels and full-page tasks ----------
type OverlayKind = 'menu' | 'ask' | 'panel' | 'page';
interface OverlayOptions {
  kind: OverlayKind;
  root: HTMLElement;
  title?: string;
  /** A header already containing the title, optionally also the close button. */
  head?: HTMLElement;
  /** Menus manage focus as a stack. The inspector supplies its own opener. */
  opener?: HTMLElement | null;
  onDismiss?: () => void;
  dirty?: () => boolean;
  busy?: () => boolean;
  focusHeading?: boolean;
}
type Control = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;
const fields = 'input:not([type=hidden],[type=search],[type=submit],[type=button]),textarea,select';
const fieldValue = (f: Control) => f instanceof HTMLInputElement && /^(checkbox|radio)$/.test(f.type)
  ? String(f.checked) : f instanceof HTMLSelectElement && f.multiple
    ? JSON.stringify([...f.selectedOptions].map(o => o.value)) : f.value;

function loopTab(e: KeyboardEvent, box: HTMLElement) {
  if (e.key !== 'Tab' || e.defaultPrevented) return;
  const items = [...box.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,summary,[tabindex]')].filter(el => el.tabIndex >= 0 && el.offsetWidth && !el.matches(':disabled'));
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1)) {
    e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus();
  }
}

// Multi-field questions and inspectors keep their form and submit handlers.
// Mount only after populating the fields so dismissals can detect edits.
export function formDialog(kind: 'ask' | 'panel') {
  const dialog = document.createElement('dialog');
  const show = (options: Omit<OverlayOptions, 'root' | 'kind'> = {}) =>
    overlay({ ...options, kind, root: dialog });
  return { dialog, show };
}

/** Adopt an existing surface so its forms, native dialog semantics and
 *  any live resources remain the responsibility of the calling feature.
 *  User dismissals are guarded. Successful saves and forced account changes
 *  can still call close() directly. */
// How the last thing was opened (S56): a heading that takes focus as its
// panel opens keeps that focus for screen readers, but shows the ring only
// when a key opened it, as a focused field or button would.
let keyed = false;
document.addEventListener('keydown', e => { if (!['Shift','Control','Alt','Meta'].includes(e.key)) keyed = true }, true);
document.addEventListener('pointerdown', () => { keyed = false }, true);
function focusHeading(h: HTMLElement) {
  if (keyed) delete h.dataset.quiet;
  else { h.dataset.quiet = ''; h.addEventListener('blur', () => { delete h.dataset.quiet }, { once: true }) }
  h.focus({ preventScroll: true });
}
export function overlay(o: OverlayOptions) {
  const { root, kind } = o, d = root instanceof HTMLDialogElement ? root : null;
  const opener = o.opener === undefined ? document.activeElement as HTMLElement | null : o.opener;
  const events = new AbortController(), { signal } = events;
  root.dataset.overlay = kind;
  const head = o.head ?? document.createElement('div');
  head.classList.add('ovHead');
  if (!o.head) {
    if (kind === 'menu') {
      head.classList.add('popDismiss');
      head.innerHTML = `<b>${esc(o.title)}</b>`;
    } else {
      const title = root.querySelector('h2') ?? document.createElement('h2');
      if (o.title) title.textContent = o.title;
      head.append(title);
    }
    root.prepend(head);
  }
  const heading = head.querySelector<HTMLElement>('h2,b')!;
  heading.tabIndex = -1;
  if (!root.hasAttribute('aria-labelledby') && !root.hasAttribute('aria-label')) {
    heading.id ||= 'ov' + uid();
    root.setAttribute('aria-labelledby', heading.id);
  }
  const x = head.querySelector<HTMLButtonElement>('button.ovClose') ?? Array.from(head.querySelectorAll<HTMLButtonElement>('button[aria-label]')).find(b => b.getAttribute('aria-label') === translate('common.close')) ?? document.createElement('button');
  x.type = 'button'; x.classList.add('ovClose'); x.setAttribute('aria-label', translate('common.close'));
  if (!x.parentNode) { x.innerHTML = icon('x'); head.append(x) }
  const grab = head.querySelector<HTMLElement>('.ovGrab') ?? document.createElement('span');
  grab.className = 'ovGrab'; grab.setAttribute('aria-hidden', 'true'); head.prepend(grab);
  const initial = new WeakMap<Control, string>();
  const formFields = () => [...root.querySelectorAll<Control>(fields)].filter(f => f.form);
  const clean = () => { for (const f of formFields()) initial.set(f, fieldValue(f)) };
  const changed = () => formFields().some(f => initial.has(f) && initial.get(f) !== fieldValue(f));
  let asking = false;
  const dismiss = async (after?: () => void) => {
    if (asking || signal.aborted || o.busy?.()) return;
    if ((o.dirty ?? changed)()) {
      asking = true;
      const discard = await modal({ title: translate('firstday.discard'), note: translate('firstday.dirty'), ok: translate('firstday.throw'), cancel: translate('firstday.resume') });
      asking = false;
      if (!discard || signal.aborted || o.busy?.()) return;
    }
    if (after) after();
    else if (o.onDismiss) o.onDismiss();
    else d?.close();
  };
  const release = (restore = true) => {
    events.abort();
    if (restore && opener?.isConnected && (document.activeElement === document.body || root.contains(document.activeElement))) opener.focus({ preventScroll: true });
  };
  const request = () => { void dismiss() };
  x.addEventListener('click', request, { signal });
  if (kind === 'page') {
    const back = document.createElement('button');
    back.type = 'button'; back.innerHTML = icon('left') + ' ' + esc(translate('context.back')); back.className = 'ovBack';
    back.addEventListener('click', request, { signal }); head.prepend(back);
  }
  // Start only on the handle. Scrolling a list, typing or moving the caret
  // can never discard a form. Pointer capture also works with a stylus.
  let start: { id: number; x: number; y: number } | null = null;
  grab.addEventListener('pointerdown', e => {
    if (!e.isPrimary || e.button !== 0) return;
    start = { id: e.pointerId, x: e.clientX, y: e.clientY };
    if (e.isTrusted) grab.setPointerCapture(e.pointerId);
  }, { signal });
  grab.addEventListener('pointercancel', () => { start = null }, { signal });
  grab.addEventListener('pointerup', e => {
    if (!start || e.pointerId !== start.id) return;
    const dy = e.clientY - start.y, dx = Math.abs(e.clientX - start.x);
    start = null;
    if (dy >= 48 && dy > dx) request();
  }, { signal });
  if (kind !== 'menu') {
    clean();
    // Inspector forms can arrive after a fetch. Remember a newly mounted
    // field before the first edit, without treating searches as drafts.
    root.addEventListener('focusin', e => {
      const f = e.target as Control;
      if (f.matches(fields) && f.form && !initial.has(f)) initial.set(f, fieldValue(f));
    }, { signal });
    if (d) {
      d.classList.add('dlg');
      d.addEventListener('keydown', e => {
        // A browser close request can be non-cancellable without a recent
        // user activation. Guard Escape before it can drop an edited draft.
        if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing && !d.querySelector('.ctx')) {
          // close() clears [open] synchronously. The same key must not also
          // navigate away from the detail behind this question.
          e.preventDefault();
          e.stopPropagation();
          request();
        } else loopTab(e, d);
      }, { signal });
      d.addEventListener('cancel', e => {
        if (e.defaultPrevented) return;
        e.preventDefault(); request();
      }, { signal });
      d.addEventListener('close', () => release(), { signal });
      d.addEventListener('click', e => {
        if (e.target !== d) return;
        const r = d.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) request();
      }, { signal });
      if (!d.isConnected) document.body.append(d);
      d.showModal();
    }
    const focus = () => {
      if (signal.aborted || root.hidden || !root.isConnected) return;
      const first = [...root.querySelectorAll<HTMLElement>('input,textarea,select')].find(f =>
        f.offsetWidth && !f.matches(':disabled,[readonly],[type=hidden],[type=radio],[type=checkbox],[type=range],[type=file]'));
      if (o.focusHeading || !first) focusHeading(heading); else first.focus({ preventScroll: true });
    };
    if (d) focus();
    else {
      focusHeading(heading);
      queueMicrotask(() => { if (!signal.aborted) { clean(); if (document.activeElement === heading) focus() } });
    }
  }
  // A phone sheet opened on a section should leave its first lines visible.
  // Reserve only the space needed above that panel, inside the song scroller.
  const section = kind === 'panel' && opener?.closest<HTMLElement>('#pages [data-seq],#stage [data-seq]');
  if (section) requestAnimationFrame(() => {
    if (signal.aborted || !section.isConnected || !matchMedia(PHONE).matches) return;
    const scroller = section.closest<HTMLElement>('#pages,#stage')!;
    const top = scroller.getBoundingClientRect().top + 8;
    if (section.getBoundingClientRect().bottom > root.getBoundingClientRect().top) {
      scroller.scrollTop += section.getBoundingClientRect().top - top;
      root.classList.add('ovContext');
      root.style.setProperty('--ov-context', (top + Math.min(120, section.offsetHeight)) + 'px');
      signal.addEventListener('abort', () => {
        root.classList.remove('ovContext'); root.style.removeProperty('--ov-context');
      }, { once: true });
    }
  });
  return { dismiss, release, clean };
}

// ---------- inspector: the one contextual panel ----------
let inspReturn: HTMLElement | null = null;
const covering = matchMedia(COVERING);
let inspOverlay: ReturnType<typeof overlay> | undefined;
export const dismissInspector = () => { void inspOverlay?.dismiss() };
function inspectorMode() {
  const box = $('insp');
  const modal = covering.matches && !box.hidden && !box.classList.contains('dock');
  $('inspShade').hidden = !modal;
  if (modal) {
    box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true');
  } else { box.removeAttribute('role'); box.removeAttribute('aria-modal') }
}
covering.addEventListener('change', inspectorMode);
document.addEventListener('keydown', e => {
  const box = $('insp');
  if (e.key !== 'Tab' || !box.hasAttribute('aria-modal') || box.hidden || document.querySelector('dialog[open],.ctx') || !$('stage').hidden) return;
  loopTab(e, box);
});
let inspClose: (() => void) | null = null;
export function inspector(title: string, onClose?: () => void): HTMLElement {
  if (inspClose) { const f = inspClose; inspClose = null; f() }
  $('inspT').textContent = title;
  const opening = $('insp').hidden;
  if (opening) inspReturn = document.activeElement as HTMLElement;
  $('insp').hidden = false;
  inspectorMode();
  inspOverlay?.release(false);
  // Reading a shared inspector must not put a follower into edit mode.
  // Its filters and optional fields only take focus when explicitly chosen.
  inspOverlay = overlay({ kind: 'panel', focusHeading: true, root: $('insp'), head: $('insp').querySelector('header')!, opener: inspReturn, onDismiss: closeInspector });
  document.body.classList.add('insp-open');
  inspClose = onClose ?? null;
  const b = $('inspB');
  b.scrollTop = 0;
  return b;
}
export function inspTitle(t: string) { $('inspT').textContent = t }
export function closeInspector() {
  inspOverlay?.release();
  inspOverlay = undefined;
  $('insp').hidden = true;
  inspectorMode();
  inspReturn = null;
  document.body.classList.remove('insp-open');
  $('inspB').replaceChildren();
  if (inspClose) { const f = inspClose; inspClose = null; f() }
}
export const inspectorOpen = () => !$('insp').hidden;

/** A draggable divider that sets a width (CSS variable on :root), kept per device.
 *  edge 'right': the handle sits on the panel's right edge; 'left': on its left edge. */
const WIDTHS = 'akkoord.widths';
export function dragWidth(panel: HTMLElement, cssVar: string, def: number, min: number, max: number, edge: 'right' | 'left', tip: string, host: HTMLElement = panel) {
  const saved = load<Record<string, number>>(WIDTHS, {});
  const h = document.createElement('div');
  h.className = 'vgrip'; h.tabIndex = 0;
  h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical'); h.setAttribute('aria-label', tip);
  h.setAttribute('aria-valuemin', String(min)); h.setAttribute('aria-valuemax', String(max));
  const apply = (w: number) => {
    const value = Math.max(min, Math.min(max, Math.round(w)));
    document.documentElement.style.setProperty(cssVar, value + 'px');
    h.setAttribute('aria-valuenow', String(value));
  };
  apply(saved[cssVar] ?? def);
  h.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key)) return;
    e.preventDefault();
    const step = (e.key === 'ArrowLeft' ? -10 : 10) * (edge === 'right' ? 1 : -1);
    apply(e.key === 'Enter' ? def : e.key === 'Home' ? min : e.key === 'End' ? max : panel.offsetWidth + step);
    store(WIDTHS, { ...load(WIDTHS, {}), [cssVar]: Number(h.getAttribute('aria-valuenow')) });
    dispatchEvent(new Event('resize'));
  };
  h.dataset.tip = tip + ' (dubbelklik: standaard)';
  if (host !== panel) h.classList.add('at-' + cssVar.slice(2));
  edge === 'right' ? host.append(h) : host.prepend(h);
  let w = 0;
  h.onpointerdown = e => {
    if (e.button !== 0) return;
    w = 0; e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('drag');
    const r = panel.getBoundingClientRect();
    h.onpointermove = m => { w = Math.max(min, Math.min(max, edge === 'right' ? m.clientX - r.left : r.right - m.clientX)); apply(w); dispatchEvent(new Event('resize')) };
    h.onpointercancel = h.onpointerup = () => { h.onpointermove = null; h.classList.remove('drag'); if (w) { const s = load<Record<string, number>>(WIDTHS, {}); s[cssVar] = w; store(WIDTHS, s) } };
  };
  h.ondblclick = () => { apply(def); const s = load<Record<string, number>>(WIDTHS, {}); delete s[cssVar]; store(WIDTHS, s); dispatchEvent(new Event('resize')) };
}

// Fixed overlays use layout coordinates. The software keyboard can shrink
// and pan only the visual viewport, leaving innerHeight unchanged. Let the
// browser handle pinch zoom itself.
const viewport = window.visualViewport;
if (viewport) {
  const update = () => {
    const css = document.documentElement.style, zoom = Math.abs(viewport.scale - 1) > .01;
    const top = zoom ? 0 : viewport.offsetTop;
    const bottom = zoom ? 0 : Math.max(0, innerHeight - viewport.height - top);
    css.setProperty('--vv-top', top + 'px');
    css.setProperty('--vv-bottom', bottom + 'px');
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}

/** Clamp fixed popovers on both axes, including when a keyboard opens. */
export function placePopup(el: HTMLElement, x: number, y: number) {
  el.style.left = `clamp(calc(var(--safe-l) + 6px), ${x}px, calc(100vw - var(--safe-r) - ${el.offsetWidth + 6}px))`;
  el.style.top = `clamp(calc(var(--safe-y) + 6px), ${y}px, calc(var(--safe-y) + var(--safe-h) - ${el.offsetHeight + 6}px))`;
}
/** Place a popover against a trigger: below it (start or end aligned), above
 *  when there is no room below; side 'beside' (submenus) to the right, else the
 *  left, else below. Always clamped to the visible viewport. */
export function anchorPopup(el: HTMLElement, r: DOMRect, opts: { align?: 'start' | 'end'; side?: 'below' | 'beside'; gap?: number } = {}) {
  const w = el.offsetWidth, h = el.offsetHeight, gap = opts.gap ?? 6, vw = innerWidth, vh = visualViewport?.height ?? innerHeight;
  let x: number, y: number;
  if (opts.side === 'beside' && (r.right + w + 6 <= vw || r.left - w - 6 >= 0)) {
    x = r.right + w + 6 <= vw ? r.right - 2 : r.left - w + 2;
    y = r.top - 5;
  } else {
    x = opts.align === 'end' ? r.right - w : r.left;
    y = r.bottom + gap;
    if (y + h > vh - 6 && r.top - gap - h >= 6) y = r.top - gap - h;
    // Too tall for either side (a long Ik menu on a landscape tablet): stay against
    // the trigger on the roomier side and scroll inside, never cover the trigger.
    else if (y + h > vh - 6) {
      const below = vh - 6 - y, above = r.top - gap - 6;
      el.style.maxHeight = `${Math.max(below, above)}px`; el.style.overflowY = 'auto';
      if (above > below) y = r.top - gap - el.offsetHeight;
    }
  }
  placePopup(el, x, y);
}

/** One menu for the whole app: context menus (right click, long press) and
 *  menus opened from a button (band chip, Ik, Meer). An item without run or
 *  sub is a heading; '-' is a divider. Rows: icon (or lead, raw HTML) | label
 *  with an optional hint line | badge and key hint (kbd), or a chevron when
 *  the item opens a submenu. */
export type CtxItem = '-' | { action?: string; label: string; icon?: string; lead?: string; hint?: string; kbd?: string; badge?: string | number; dot?: boolean; run?: () => void; sub?: CtxItem[]; on?: boolean; danger?: boolean; off?: boolean };
type MenuAt = { x: number; y: number } | { anchor: HTMLElement; align?: 'start' | 'end' };
let ctxClose: (() => void) | null = null;
// A live update can redraw the list a menu was opened from (a bandmate's change elsewhere): its trigger
// is then replaced by the same button drawn again. That one is the trigger: same tag, same attributes
// (its state, look and tip aside), and the only one on the page. A trigger whose attributes hold a
// position (a row index that moves when a row is added above) names itself in data-menu-key instead.
// Two such buttons (one per block) are told apart by the nearest block above that names itself.
const SIG_SKIP = /^(aria-expanded|aria-pressed|aria-current|class|style|tabindex|title|data-tip|disabled|hidden|data-armed|data-label)$/;
const sigAttrs = (el: Element) => el.hasAttribute('data-menu-key') ? [el.getAttributeNode('data-menu-key')!] : [...el.attributes].filter(a => !SIG_SKIP.test(a.name));
const ownSig = (el: Element) => el.tagName + '\n' + sigAttrs(el).map(a => a.name + '=' + a.value).sort().join('\n');
function scopeSig(el: Element) {
  for (let up = el.parentElement; up && up !== document.body; up = up.parentElement)
    if (up.id || [...up.attributes].some(a => a.name.startsWith('data-') && !SIG_SKIP.test(a.name))) return ownSig(up);
  return '';
}
export type TriggerKey = { sel: string; sig: string; scope: string } | null;
export function triggerKey(el: HTMLElement): TriggerKey {
  const attrs = sigAttrs(el);
  if (!attrs.length) return null; // nothing tells two plain buttons apart
  return { sel: el.tagName.toLowerCase() + attrs.map(a => `[${CSS.escape(a.name)}="${CSS.escape(a.value)}"]`).join(''), sig: ownSig(el), scope: scopeSig(el) };
}
export function redrawnTrigger(key: TriggerKey): HTMLElement | null {
  if (!key) return null;
  let found = [...document.querySelectorAll<HTMLElement>(key.sel)].filter(el => ownSig(el) === key.sig);
  if (found.length > 1) found = found.filter(el => scopeSig(el) === key.scope);
  return found.length === 1 ? found[0] : null;
}
/** A menu item that taps a control of the page: the menu can outlive a live redraw of the page (openMenu
 *  follows its trigger), so it taps the control as drawn now. */
export function tapNow(el: HTMLElement): () => void {
  const key = triggerKey(el);
  return () => (el.isConnected ? el : redrawnTrigger(key) ?? el).click();
}
let lastShut: { el: HTMLElement | null; t: number } = { el: null, t: 0 };

function menuEl(items: CtxItem[], label: string) {
  const m = document.createElement('div');
  m.className = 'pop ctx'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label', label);
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr role="separator">' : !it.run && !it.sub ? (it.lead || it.icon
    ? `<div class="ctxi" role="presentation"><span class="mi-i" aria-hidden="true">${it.lead ?? icon(it.icon!)}</span><span class="mi-l">${esc(it.label)}${it.hint ? `<span class="small">${esc(it.hint)}</span>` : ''}</span></div>` // a line to read, not to pick
    : `<div class="ctxh" role="presentation">${esc(it.label)}</div>`)
    : `<button type="button" role="menuitem" tabindex="-1" data-ci="${i}"${it.action ? ` data-a="${esc(it.action)}"` : ''} class="${it.on ? 'on' : ''}${it.danger ? ' danger' : ''}"${it.on ? ' aria-current="true"' : ''}${it.sub ? ' aria-haspopup="menu" aria-expanded="false"' : ''}${it.off ? ' disabled' : ''}>`
      + `<span class="mi-i" aria-hidden="true">${it.lead ?? (it.icon ? icon(it.icon) : '')}</span>`
      + `<span class="mi-l">${esc(it.label)}${it.hint ? `<span class="small">${esc(it.hint)}</span>` : ''}</span>`
      + `<span class="mi-r">${it.dot ? `<span class="mi-dot" role="img" aria-label="${uiAttribute('plays.new')}"></span>` : ''}${it.badge ? `<span class="mi-b">${esc(it.badge)}</span>` : ''}${it.on && it.lead ? icon('check') : ''}${it.kbd ? `<kbd>${esc(it.kbd)}</kbd>` : ''}${it.sub ? icon('right') : ''}</span></button>`).join('');
  return m;
}

/** Phone menus always use a sheet. The old sheet flag remains accepted.
 *  focus is the initial row index. statuses provides song status radio values. */
export type MenuOpts = { sheet?: boolean; focus?: number; statuses?: string[]; dialog?: HTMLDialogElement; origin?: HTMLElement };
/** Opens a menu at a point (context menu) or against a trigger. Returns a closer. */
export function openMenu(items: CtxItem[], at: MenuAt, label = uiText('context.actions'), opts: MenuOpts = {}): () => void {
  let anchor = 'anchor' in at ? at.anchor : null;
  // A click on the trigger of an open menu closes it (the pointerdown already did): don't reopen.
  if (anchor && lastShut.el === anchor && Date.now() - lastShut.t < 600) { lastShut = { el: null, t: 0 }; return () => {} }
  lastShut = { el: null, t: 0 };
  ctxClose?.(); tipHide();
  const identity = owner();
  let back = (anchor ?? document.activeElement) as HTMLElement | null;
  const stack: { m: HTMLElement; release: (restore: boolean) => void; items: CtxItem[]; from?: HTMLButtonElement }[] = [];
  let hoverT = 0;
  const btns = (m: HTMLElement) => [...m.querySelectorAll<HTMLButtonElement>(':scope>button:not([disabled])')];
  const closeFrom = (level: number) => {
    while (stack.length > level) { const s = stack.pop()!; s.release(false); s.m.remove(); s.from?.setAttribute('aria-expanded', 'false') }
    if (sheet && level) stack[level - 1].m.hidden = false;
  };
  const close = (focusBack = false) => {
    clearTimeout(hoverT); closeFrom(0);
    document.removeEventListener('pointerdown', out, true); removeEventListener('blur', onBlur); removeEventListener('resize', onBlur); removeEventListener('scroll', onScroll, true);
    redraws?.disconnect(); clearTimeout(gone);
    anchor?.setAttribute('aria-expanded', 'false');
    removeEventListener('popstate', onBlur);
    opts.dialog?.removeEventListener('close', onBlur);
    ctxClose = null;
    if (focusBack) back?.focus({ preventScroll: true });
  };
  const onBlur = () => close();
  const sheet = !opts.dialog && matchMedia(PHONE).matches;
  // The trigger, or the row a context menu was opened on.
  let origin = anchor ?? opts.origin ?? null;
  // A context menu's row is the nearest element above the pressed spot that names itself (redrawnTrigger).
  if (!anchor) for (let o = origin; o && o !== document.body; o = o.parentElement) if (triggerKey(o)) { origin = o; break }
  let openedAt = origin?.getBoundingClientRect();
  const originKey = origin ? triggerKey(origin) : null;
  // The trigger was redrawn (see redrawnTrigger): follow the new one and stay open; the scroll that
  // comes with the redraw (the page grew, the browser keeps the row in place) is not the person's.
  let redrawnAt = -1e9;
  const place0 = () => { if (anchor && !sheet && stack[0]) anchorPopup(stack[0].m, anchor.getBoundingClientRect(), { align: (at as { align?: 'start' | 'end' }).align }) };
  // The trigger, or the row a context menu was opened on, may be redrawn in two steps (emptied, then
  // filled after a read): a scroll in between waits a moment for it before closing the menu.
  let gone = 0;
  const follow = () => {
    if (!origin || origin.isConnected) return !!origin;
    const next = redrawnTrigger(originKey);
    if (!next) return false;
    clearTimeout(gone); gone = 0;
    if (back === origin) back = next;
    if (anchor === origin) { anchor = next; anchor.setAttribute('aria-expanded', 'true') }
    origin = next;
    redrawnAt = performance.now();
    if (!sheet && anchor) { closeFrom(1); place0() } // a submenu beside the old spot goes; a phone sheet keeps its level
    openedAt = origin.getBoundingClientRect();
    return true;
  };
  const redraws = originKey ? new MutationObserver(() => { if (origin && !origin.isConnected) follow() }) : null;
  const onScroll = (e: Event) => {
    const target = e.target;
    if (target instanceof Node && stack.some(s => s.m.contains(target))) return;
    if (originKey && origin && !origin.isConnected && !follow()) {
      gone ||= window.setTimeout(() => { gone = 0; if (origin && !origin.isConnected && !follow()) close() }, 1200);
      return;
    }
    if (origin && performance.now() - redrawnAt < 600) { place0(); openedAt = origin.getBoundingClientRect(); return }
    // A late scroll can arrive after a tap, or scroll messages under a sticky
    // header. A panel that grows above a row makes the browser scroll to keep
    // the row in place (scroll anchoring). Keep the menu while its trigger or
    // row stays at the same spot (anchoring rounds to a device pixel): the
    // person did not scroll.
    if (openedAt && origin?.isConnected && target instanceof Node && target.contains(origin)) {
      const now = origin.getBoundingClientRect();
      if (Math.abs(now.top - openedAt.top) < 1.5 && Math.abs(now.left - openedAt.left) < 1.5) return;
    }
    // A neighbouring panel can finish laying out while the menu is open.
    if (!anchor || !(target instanceof Node) || target.contains(anchor) || !anchor.isConnected) close();
  };
  // The trigger's own click comes after the press is released, however long it is held: count from the release.
  const out = (e: Event) => {
    if (stack.some(s => s.m.contains(e.target as Node))) return;
    if (anchor?.contains(e.target as Node)) {
      lastShut = { el: anchor, t: Date.now() };
      addEventListener('pointerup', () => { lastShut.t = Date.now() }, { capture: true, once: true });
    }
    if (sheet && e.target === document.body) e.preventDefault();
    close(true);
  };
  const open = (its: CtxItem[], level: number, place: (m: HTMLElement) => void, from?: HTMLButtonElement, focus = true) => {
    closeFrom(level);
    const m = menuEl(its, from ? from.querySelector('.mi-l')!.firstChild!.textContent ?? label : label);
    (opts.dialog ?? document.body).append(m);
    const surface = overlay({ kind: 'menu', root: m, title: m.getAttribute('aria-label')!, opener: null, onDismiss: () => close(true) });
    if (!level && opts.statuses) {
      m.classList.add('smenu');
      const statuses = opts.statuses;
      btns(m).forEach(b => {
        if (+b.dataset.ci! >= statuses.length) return; // a line after the choices (Weer vanzelf)
        b.dataset.status = statuses[+b.dataset.ci!];
        b.setAttribute('role', 'menuitemradio');
        b.setAttribute('aria-checked', String(b.classList.contains('on')));
      });
    }
    stack.push({ m, release: surface.release, items: its, from });
    from?.setAttribute('aria-expanded', 'true');
    if (sheet && level) {
      // Keep the parent mounted so Back can restore its scroll position and focus.
      stack[level - 1].m.hidden = true;
      m.classList.add('sheet');
      const up = document.createElement('button');
      up.type = 'button';
      up.className = 'ovBack';
      up.setAttribute('aria-label', translate('context.back'));
      up.innerHTML = icon('left');
      up.onclick = () => { closeFrom(level); from?.focus({ preventScroll: true }) };
      m.querySelector('.ovHead')!.prepend(up);
    } else place(m);
    const focusRow = (row?: HTMLButtonElement) => {
      if (!row) return;
      row.focus({ preventScroll: true });
      // Keep navigation local to the popup, even when the document is also scrollable.
      const r = row.getBoundingClientRect(), box = m.getBoundingClientRect();
      const top = m.querySelector('.ovHead')!.getBoundingClientRect().bottom;
      if (r.top < top) m.scrollTop += r.top - top;
      else if (r.bottom > box.bottom) m.scrollTop += r.bottom - box.bottom;
    };
    if (focus) focusRow((level === 0 && opts.focus != null ? m.querySelector<HTMLButtonElement>(`:scope>[data-ci="${opts.focus}"]:not([disabled])`) : null) ?? btns(m)[0]);
    m.onclick = e => {
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ci]'); if (!b || b.disabled) return;
      const it = its[+b.dataset.ci!] as Exclude<CtxItem, '-'>;
      if (it.sub) { openSub(b, it, level, true); return }
      close(true); if (identity === owner()) it.run?.();
    };
    m.oncontextmenu = e => { if (!contextSelection(m)) e.preventDefault() };
    m.onpointerover = e => {
      if (sheet) return;
      const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-ci]'); if (!b || byPress(e as PointerEvent)) return;
      clearTimeout(hoverT);
      const it = its[+b.dataset.ci!] as Exclude<CtxItem, '-'>;
      hoverT = window.setTimeout(() => {
        if (!m.isConnected) return;
        if (it.sub && !b.disabled) { if (stack[level + 1]?.from !== b) openSub(b, it, level, false) } else closeFrom(level + 1);
      }, 140);
    };
    m.onkeydown = e => {
      const b = btns(m), i = b.indexOf(document.activeElement as HTMLButtonElement), cur = b[i];
      const it = cur ? its[+cur.dataset.ci!] as Exclude<CtxItem, '-'> : null;
      if (e.key === 'Tab') { e.preventDefault(); close(true); return }
      if (e.key === 'Escape' || (e.key === 'ArrowLeft' && level > 0)) {
        e.preventDefault(); e.stopPropagation();
        if (level > 0) { closeFrom(level); from?.focus({ preventScroll: true }) } else close(true);
        return;
      }
      if ((e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ') && it?.sub) { e.preventDefault(); openSub(cur, it, level, true); return }
      if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); e.stopPropagation(); focusRow(b[e.key === 'Home' ? 0 : b.length - 1]) }
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); focusRow(b[(i + 1) % b.length]) }
      if (e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); focusRow(b[(i - 1 + b.length) % b.length]) }
      if (e.key.length === 1 && /\S/.test(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) { // type-ahead
        const k = e.key.toLocaleLowerCase('nl'), n = b.length;
        for (let j = 1; j <= n; j++) { const c = b[(i + j) % n]; if (c.querySelector('.mi-l')!.textContent!.trim().toLocaleLowerCase('nl').startsWith(k)) { focusRow(c); break } }
      }
    };
  };
  const openSub = (b: HTMLButtonElement, it: Exclude<CtxItem, '-'>, level: number, focus: boolean) => {
    if (stack[level + 1]?.from === b) { if (focus) btns(stack[level + 1].m)[0]?.focus(); return }
    open(it.sub!, level + 1, m => anchorPopup(m, b.getBoundingClientRect(), { side: 'beside' }), b, focus);
  };
  open(items, 0, m => sheet ? m.classList.add('sheet') : anchor ? anchorPopup(m, anchor.getBoundingClientRect(), { align: (at as { align?: 'start' | 'end' }).align }) : placePopup(m, (at as { x: number }).x, (at as { y: number }).y));
  if (anchor) anchor.setAttribute('aria-expanded', 'true');
  setTimeout(() => { if (!stack.length) return; document.addEventListener('pointerdown', out, true); addEventListener('blur', onBlur); addEventListener('resize', onBlur); addEventListener('scroll', onScroll, true) });
  redraws?.observe(document.body, { childList: true, subtree: true });
  addEventListener('popstate', onBlur);
  opts.dialog?.addEventListener('close', onBlur);
  // A mounted view can dispose its old menu after another view opened one.
  // Never clear the new menu's closer in that case.
  ctxClose = () => { if (stack.length) close() };
  return ctxClose;
}
/** Context menu at a point (right click, or long press on touch). */
export function ctxMenu(x: number, y: number, items: CtxItem[], label?: string, opts?: MenuOpts) { openMenu(items, { x, y }, label, opts) }
/** A menu opened from a button, anchored below it (or above, near the bottom). */
export function menu(anchor: HTMLElement, items: CtxItem[], label: string, align: 'start' | 'end' = 'start', opts?: MenuOpts) { openMenu(items, { anchor, align }, label, opts) }

/** A small modal: a title, a note (trusted HTML), optionally one field. Resolves
 *  with the field's value (or true without a field), or null when cancelled.
 *  Focus goes back to where it was. A bottom sheet on a phone. */
/** A modal's one choice under its field (radios): on OK, value holds the picked option. */
export interface ModalChoice { label: string; value: string; options: { value: string; label: string; hint?: string }[] }
export function modal(o: { title: string; icon?: string; note?: string; field?: { label: string; value?: string; type?: string; optional?:boolean; min?:number; max?:number }; choice?: ModalChoice; ok: string; cancel?: string }): Promise<string | true | null> {
  return new Promise(resolve => {
    const { dialog: d, show } = formDialog('ask');
    const id = 'dlg' + uid();
    d.className = 'dlg'; d.setAttribute('aria-labelledby', id);
    d.innerHTML = `<form method="dialog"><h2 id="${id}">${o.icon ? icon(o.icon) : ''}<span>${esc(o.title)}</span></h2>
      ${o.field ? `<label class="dlgf"><span>${esc(o.field.label)}</span><input name="v" ${o.field.optional ? '' : 'required'} maxlength="200" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(o.field.value ?? '')}"${o.field.type ? ` type="${o.field.type}"` : ''}></label>` : ''}
      ${o.choice ? `<fieldset class="dlgf dlgChoice"><legend>${esc(o.choice.label)}</legend>${o.choice.options.map(c => `<label><input type="radio" name="c" value="${esc(c.value)}"${c.value === o.choice!.value ? ' checked' : ''}><span>${esc(c.label)}${c.hint ? `<small>${esc(c.hint)}</small>` : ''}</span></label>`).join('')}</fieldset>` : ''}
      ${o.note ? `<p class="small">${o.note}</p>` : ''}
      <div class="dlga"><button type="button" value="">${esc(o.cancel ?? translate('common.cancel'))}</button><button class="pri" value="ok">${esc(o.ok)}</button></div></form>`;
    document.body.append(d);
    // Settle at once (not on the dialog's close event, which a background tab may hold back).
    let done = false;
    const end = (v: string | true | null) => { if (done) return; done = true; if (d.open) d.close(); d.remove(); resolve(v) };
    const f = d.querySelector('form')!, inp = f.querySelector('input');
    const cancel = f.querySelector<HTMLButtonElement>('[type=button]')!;
    f.onsubmit = e => {
      e.preventDefault();
      if (o.choice) o.choice.value = f.querySelector<HTMLInputElement>('input[name=c]:checked')?.value ?? o.choice.value;
      if (!inp) { end(true); return } const v = inp.value.trim(); if (v || o.field?.optional) end(v);
    };
    d.onclose = () => end(null);
    const surface = show({ onDismiss: () => end(null) });
    cancel.onclick = () => { void surface.dismiss() };
    if (inp) {
      if (o.field?.min != null) inp.min = String(o.field.min);
      if (o.field?.max != null) inp.max = String(o.field.max);
      inp.focus(); inp.select()
    }
  });
}
/** A finger or a stylus (Apple Pencil, S Pen): a press on the screen rather than a mouse.
 *  iPadOS sends the pencil as pointerType 'pen' and fires no contextmenu on a long press,
 *  so every touch-only gesture (long press, press for a tip, native pan) must take the pen too. */
export const byPress = (e: { pointerType?: string }) => e.pointerType === 'touch' || e.pointerType === 'pen';
/** Copying selected text takes priority even on a row with its own menu. */
export function contextSelection(t: Element) {
  const selection = document.getSelection();
  return !!selection && !selection.isCollapsed && selection.containsNode(t, true);
}

function nativeContext(t: HTMLElement) {
  const a = t.closest<HTMLAnchorElement>('a[href]');
  if (a && a.origin !== location.origin && !a.closest('#sourceLinks')) return true;
  return !!t.closest('input,textarea,select,option,[contenteditable],[role=textbox],audio,video,img,picture,iframe,a[download],[data-native-menu]') || contextSelection(t);
}

// A press can bubble through nested views. Only the innermost matching
// registration owns its timer. Right-click and keyboard events use bubbling.
const presses = new WeakSet<PointerEvent>();
type ContextOptions = MenuOpts & { pressWhen?: (t: HTMLElement) => boolean };
/** True means the row opened a panel. Null delegates to the parent or browser. Shift+F10 and
 *  Context Menu work on the focused row. Touch and pen use a stationary press. */
export function onCtx(root: HTMLElement, build: (t: HTMLElement, e: { x: number; y: number; keyboard?: boolean }) => CtxItem[] | true | null, label?: string | (() => string), opts?: ContextOptions) {
  let lp = 0, sx = 0, sy = 0, fired: HTMLElement | null = null, firedAt = 0;
  const show = (t: HTMLElement, x: number, y: number, press = false, keyboard = false) => {
    if (nativeContext(t)) return false;
    const items = build(t, { x, y, keyboard });
    if (items !== true && !items?.length) return false;
    if (press) { fired = t; firedAt = Date.now(); tipHide(); navigator.vibrate?.(10) }
    // The shell binds these handlers before the language catalogue loads.
    if (items !== true) ctxMenu(x, y, items, typeof label === 'function' ? label() : label, { ...opts, dialog: t.closest<HTMLDialogElement>('dialog[open]') ?? undefined, origin: t });
    return true;
  };
  root.addEventListener('keydown', e => {
    if (e.defaultPrevented || e.repeat || !(e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
    const t = e.target as HTMLElement, r = t.getBoundingClientRect();
    if (show(t, r.left + Math.min(20, r.width / 2), r.top + Math.min(32, r.height / 2), false, true)) e.preventDefault();
  });
  root.addEventListener('contextmenu', e => {
    clearTimeout(lp);
    if (e.defaultPrevented) return;
    const t = e.target as HTMLElement;
    if (fired === t && Date.now() - firedAt < 1000) { e.preventDefault(); return }
    if (show(t, e.clientX, e.clientY, byPress(e as PointerEvent))) e.preventDefault();
  });
  root.addEventListener('pointerdown', e => {
    clearTimeout(lp);
    fired = null;
    const t = e.target as HTMLElement;
    if (!byPress(e) || !e.isPrimary || e.button !== 0 || nativeContext(t) || (opts?.pressWhen && !opts.pressWhen(t))) return;
    sx = e.clientX; sy = e.clientY;
    lp = window.setTimeout(() => {
      if (!presses.has(e) && t.isConnected && t.getClientRects().length && show(t, sx, sy, true)) presses.add(e);
    }, 500);
  });
  const cancel = (e: PointerEvent) => { if (e.type !== 'pointermove' || Math.hypot(e.clientX - sx, e.clientY - sy) > 8) clearTimeout(lp) };
  root.addEventListener('pointermove', cancel); root.addEventListener('pointerup', cancel); root.addEventListener('pointercancel', cancel);
  // Only eat the release on the pressed target, never a click in the menu.
  root.addEventListener('click', e => {
    const target = e.target as Node;
    if (fired && e.detail && (fired.contains(target) || target.contains(fired))) { fired = null; e.preventDefault(); e.stopPropagation() }
  }, true);
}

/** Reveal a linked request once its owning panel has loaded. */
export function revealRequest(root: HTMLElement, attribute: 'q'|'req'|'approval') {
  const request = new URLSearchParams(location.search).get('vraag');
  if (!request || !/^\d+$/.test(request)) return;
  const row = root.querySelector<HTMLElement>(`[data-${attribute}="${request}"]`);
  if (!row || row.dataset.revealed || !row.getClientRects().length) return;
  row.dataset.revealed = '1';
  row.tabIndex = -1;
  row.focus({preventScroll: true});
  row.scrollIntoView({block:'center'});
}

/** Go to an in-app path (main.ts routes on popstate). */
export function nav(path: string) {
  if (here() + location.search + location.hash !== path) history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** A .tabs bar that scrolls sideways when it does not fit: never cut off.
 *  It fades at the edge that has more (.fade-l / .fade-r) and keeps the
 *  current tab (a.on) in view. Call after each redraw of the bar. */
export function fitTabs(bar: HTMLElement) {
  const edges = () => {
    const more = bar.scrollWidth - bar.clientWidth > 1;
    bar.classList.toggle('fade-l', more && bar.scrollLeft > 1);
    bar.classList.toggle('fade-r', more && bar.scrollLeft < bar.scrollWidth - bar.clientWidth - 1);
  };
  if (!bar.dataset.fit) {
    bar.dataset.fit = '1';
    bar.addEventListener('scroll', edges, { passive: true });
    new ResizeObserver(() => { keep(); edges() }).observe(bar);
  }
  const keep = () => {
    const on = bar.querySelector<HTMLElement>('a.on');
    if (!on || bar.scrollWidth <= bar.clientWidth) return;
    const l = on.getBoundingClientRect().left - bar.getBoundingClientRect().left + bar.scrollLeft, r = l + on.offsetWidth;
    if (l < bar.scrollLeft + 24) bar.scrollLeft = l - 24;
    else if (r > bar.scrollLeft + bar.clientWidth - 24) bar.scrollLeft = r - bar.clientWidth + 24;
  };
  keep(); edges();
}

/** Two-click confirm on a button (no modal dialogs). */
export function arm(btn: HTMLElement, label: string, run: () => void) {
  if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label!; run(); return }
  // A live redraw can draw the button anew between the two taps: the new one stays armed (see redrawnTrigger),
  // so the second tap still confirms.
  const key = triggerKey(btn);
  let cur = btn;
  const set = (b: HTMLElement) => { b.dataset.label = b.textContent!; b.dataset.armed = '1'; b.textContent = label };
  set(btn);
  const redraws = key ? new MutationObserver(() => {
    if (cur.isConnected || !cur.dataset.armed) return;
    const next = redrawnTrigger(key);
    if (next && !next.dataset.armed) { set(next); cur = next }
  }) : null;
  redraws?.observe(document.body, { childList: true, subtree: true });
  setTimeout(() => { redraws?.disconnect(); if (cur.dataset.armed) { delete cur.dataset.armed; cur.textContent = cur.dataset.label! } }, 4000);
}

export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// ---------- tooltips ----------
/**
 * A control that cannot be used now and says why in its data-tip. It takes
 * aria-disabled instead of disabled, so it stays a Tab stop and a keyboard or
 * screen-reader user reaches the explanation (the tip shows on focus, linked
 * by aria-describedby). initTips swallows its clicks and shows the tip.
 */
export const offTip = (off: unknown) => off ? ' aria-disabled="true" data-tipoff' : '';
// Any element with data-tip explains itself on hover (short delay), on keyboard
// focus, and on touch by pressing a moment. One floating bubble for the app.
let tipEl: HTMLElement | null = null, tipFor: HTMLElement | null = null, tipBy: HTMLElement | null = null, tipT = 0;
// `by` is the focused control the tip describes: the input inside a label
// that carries the tip, else the element itself.
function tipShow(el: HTMLElement, by = el) {
  const t = el.dataset.tip; if (!t) return;
  tipEl ||= Object.assign(document.createElement('div'), { id: 'tip', role: 'tooltip' });
  if (!tipEl.isConnected) document.body.append(tipEl);
  if (document.querySelector('.ctx') || !el.getClientRects().length) return;
  tipHide();
  if (!by.hasAttribute('aria-describedby')) by.setAttribute('aria-describedby', 'tip');
  tipEl.textContent = t; tipEl.hidden = false; tipFor = el; tipBy = by; tipWatch.observe(el);
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const below = r.bottom + 8 + h < innerHeight;
  placePopup(tipEl, r.left + (r.width - w) / 2, below ? r.bottom + 8 : r.top - h - 8);
}
// The router can replace a hovered control after a delayed response,
// without a pointerout, focusout or scroll event.
const tipWatch = new ResizeObserver(() => {
  if (tipFor && (!tipFor.getClientRects().length || tipFor.dataset.tip !== tipEl?.textContent)) tipHide();
});
export function tipHide() { tipWatch.disconnect(); clearTimeout(tipT); if (tipEl) tipEl.hidden = true; if (tipBy?.getAttribute('aria-describedby') === 'tip') tipBy.removeAttribute('aria-describedby'); tipFor = tipBy = null }
export function initTips() {
  const target = (e: Event) => (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]') ?? null;
  document.addEventListener('mouseover', e => {
    const el = target(e);
    if (el === tipFor) return;
    tipHide();
    if (el) tipT = window.setTimeout(() => tipShow(el), 450);
  });
  document.addEventListener('focusin', e => { const f = e.target as HTMLElement, el = target(e); if (el && f.matches?.(':focus-visible')) tipShow(el, f) });
  document.addEventListener('focusout', tipHide);
  document.addEventListener('pointerdown', e => {
    tipHide();
    if (!byPress(e as PointerEvent)) return;
    const el = target(e); if (el) tipT = window.setTimeout(() => tipShow(el), 550);
  });
  document.addEventListener('pointerup', () => clearTimeout(tipT));
  document.addEventListener('click', tipHide, true);
  // A control marked by offTip does nothing; a click (also Enter or Space,
  // or a tap on its label) shows why instead.
  document.addEventListener('click', e => {
    const off = (e.target as HTMLElement).closest?.<HTMLElement>('[data-tipoff]');
    if (!off) return;
    e.preventDefault(); e.stopImmediatePropagation();
    const el = off.closest<HTMLElement>('[data-tip]'); if (el) tipShow(el, off);
  }, true);
  document.addEventListener('pointercancel', tipHide);
  document.addEventListener('pointermove', e => { if (byPress(e) && e.buttons) tipHide() }); // a hovering pencil is no drag
  addEventListener('scroll', tipHide, true);
  addEventListener('keydown', e => { if (e.key === 'Escape') tipHide() });
}
