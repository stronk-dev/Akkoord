// What the music chapters of the tour share (I20 design §3, chapters 2–7, row F12):
// which song, set and take a step stands on, the taps a probeer step waits for,
// the named anchors on the real controls, and the one sound the tour may make.
//
// Real first (§6.5): the lists are read through the example layer (tourmock.ts),
// so a band with songs gets its own first song and an empty band the example.
// A probeer step on an example is answered in the page (tourmock.ts localWrite);
// on the band's own songs nothing is written while a chapter runs, and the strip
// says so. The sound (leader's answer to §10 question 2): only Kortjakje and Oh
// Susanna, public domain, from this server's own file, softly, only after the
// person's tap, and it stops with the step.
import { api, app, nav } from '../core.ts';
import { anchors, hooks } from '../tourbook.ts';
import { EX } from '../tourmockdata.ts';

// Coachen (19) stands on a set and a take too.
export const MUSIC = new Set(['liedjes', 'liedblad', 'oefenen', 'kiezen', 'set', 'opnemen', 'coachen']);

interface Picks { song: number; along: number; suggestion: number; set: number; take: number; songs: number }
/** The objects the chapter's steps stand on, chosen when it begins. */
export const pick: Picks = { song: 0, along: 0, suggestion: 0, set: 0, take: 0, songs: 0 };
let running = '';
/** The music chapter that runs now ('' when none). */
export const runningChapter = () => running;
export const isExample = (id: number) => id >= EX.zomerregen && id <= EX.susannaTake + 100;

interface Row { id: number; status?: string; take?: boolean; kind?: string; sample?: boolean }
async function list<T>(path: string): Promise<T[]> {
  const r = await api<T[]>('GET', path, undefined, true);
  return r.ok && Array.isArray(r.j) ? r.j : [];
}

hooks.begin.push(async c => {
  if (!MUSIC.has(c.id)) return;
  running = c.id;
  taps = [];
  const songs = await list<Row>('/api/songs');
  const ex = songs.some(s => s.id === EX.nachtbus);
  pick.songs = ex ? 0 : songs.length;
  // The sheet: Nachtbus among the examples (its parts are filled in), else the band's own first song.
  pick.song = ex ? EX.nachtbus : songs.find(s => s.status === 'oefenen')?.id ?? songs[0]?.id ?? 0;
  // Meespelen with sound: Kortjakje among the examples.
  pick.along = ex ? EX.kortjakje : pick.song;
  // A suggestion: the band's own when there is one, else the example (the page of an example is
  // answered by the layer, never by the server, beside the band's real list).
  pick.suggestion = songs.find(s => s.status === 'suggestie' && !isExample(s.id))?.id ?? (c.mock?.length && ex ? EX.lantaarn : 0);
  // (A band with songs but no suggestion opens no example page beside its real songs, F22.)
  // A set with songs (Podium needs one); an empty set of the band only when it has no other.
  if (c.id === 'set' || c.id === 'coachen') { const sets = await list<Row & { items?: unknown[] }>('/api/setlists'); pick.set = (sets.find(s => s.items?.length) ?? sets[0])?.id ?? 0 }
  if (c.id === 'opnemen' || c.id === 'coachen') {
    const recs = await list<Row>('/api/recordings');
    // The take that plays (7.3, 7.4): Oh Susanna among the examples, else the band's own first take or session.
    pick.take = recs.some(r => isExample(r.id)) ? EX.susannaTake : recs.find(r => r.take)?.id ?? recs[0]?.id ?? 0;
  }
});
hooks.end.push(c => {
  if (!MUSIC.has(c.id)) return;
  running = ''; taps = []; quiet();
});

/** Nu echt: go to the place, wait until its control is drawn and stays, then focus or press it. */
export async function settle(path: string, id: string, press = false) {
  nav(path);
  const ready = () => { const e = document.getElementById(id); return e && e.offsetWidth && e.closest('.view.active') ? e : null };
  let e: HTMLElement | null = null;
  for (let k = 0; k < 50 && !(e = ready()); k++) await new Promise(r => setTimeout(r, 100));
  await new Promise(requestAnimationFrame); await new Promise(requestAnimationFrame);
  e = ready();
  if (!e) return;
  if (press) { e.click(); return }
  e.focus();
  // The place may draw once more as its data arrives: keep the focus on the control for a moment.
  for (let k = 0; k < 15; k++) {
    await new Promise(r => setTimeout(r, 100));
    const now = ready();
    if (now && document.activeElement !== now && (document.activeElement === document.body || !document.activeElement)) now.focus();
  }
}

// ---------- taps: what a probeer step waits for ----------
let taps: Element[] = [];
addEventListener('click', e => { if (running && e.target instanceof Element) taps.push(e.target) }, true);
/** The person tapped something matching sel since the step began. */
export const tapped = (sel: string) => taps.some(t => !!t.closest(sel));
/** A step's after(): forget the taps, stop the sound. */
export const forget = () => { taps = []; quiet() };

// ---------- the sound ----------
let audio: HTMLAudioElement | null = null;
/** Play one of the two public-domain backings, softly; the tap that led here unlocks it. */
export function sound(name: 'kortjakje' | 'oh-susanna') {
  quiet();
  if (!app.me) return;
  audio = new Audio('/api/tour/audio/' + name);
  audio.volume = 0.35;
  audio.dataset.tourSound = name;
  void audio.play().catch(() => { /* blocked by the browser: the step still counts */ });
}
export const playing = () => !!audio && !audio.paused;
export function quiet() { if (audio) { audio.pause(); audio.removeAttribute('src'); audio = null } }

// ---------- anchors on the real controls ----------
const shown = (e: Element | null): e is HTMLElement => !!e && (e as HTMLElement).getClientRects().length > 0;
const first = (...sels: string[]) => {
  for (const s of sels) { const e = [...document.querySelectorAll<HTMLElement>(s)].find(shown); if (e) return [e] }
  return [];
};
// Liedjes: one song in by hand. On an empty list its own button (Plakken of bestand), else + Liedje.
anchors['song-one'] = () => first('#vSongs.active #sList [data-empty=import]', '#vSongs.active #sAdd');
anchors['song-samples'] = () => first('#vSongs.active #sList [data-smp=add]');
// The song page: its status (the chip in the head on a phone, the state button on a desk).
anchors['sheet-status'] = () => first('#vSongs.active .objhead .objchip.stat', '#vSongs.active #sState');
anchors['sheet-transpose'] = () => first('#vSongs.active #sUp').length ? [...document.querySelectorAll<HTMLElement>('#vSongs.active #sDn, #vSongs.active #sUp')].filter(shown) : [];
anchors['sheet-up'] = () => first('#vSongs.active #sUp');
anchors['sheet-layout'] = () => first('#vSongs.active #pLay');
anchors['sheet-roles'] = () => first('#vSongs.active #sRoles');
anchors['sheet-edit'] = () => first('#vSongs.active #pEdit');
anchors['sheet-more'] = () => first('#vSongs.active .objhead .objmore', '#vSongs.active #sInfo');
// The song's study row (W30): Werklijst is on the page, under the head.
anchors['sheet-work'] = () => first('#vSongs.active #sPractice');
// Oefenen.
anchors['worklist'] = () => first('#vPrac.active #prLijst ul', '#vPrac.active #prLijst');
anchors['trainer'] = () => first('#vPrac.active [data-tab=wissels]');
anchors['tune'] = () => first('#vPrac.active #prTune');
// Kiezen: the suggestion in the list (the band's own, or the example row in an empty band);
// a band with songs but no suggestion: + Liedje, where Voorstellen aan de band is.
// On a phone always + Liedje at the top of the list, as the text says (a row scrolled to the top
// of a phone sat half under the header, F23), with the Suggestie filter as the second ring.
const narrow = () => matchMedia('(max-width:700px)').matches;
anchors['suggestion'] = () => {
  const row = narrow() ? null : [...document.querySelectorAll<HTMLElement>('#vSongs.active #sList .stw[data-st=suggestie]')].map(s => s.closest<HTMLElement>('button, li')).find(shown);
  return row ? [row] : first('#vSongs.active #sAdd');
};
anchors['suggestion-filter'] = () => narrow() ? first('#vSongs.active #sFilter [data-f=suggestie]') : [];
anchors['vote'] = () => first('#vSongs.active #sKiezen .kzvote');
anchors['decide'] = () => first('#vSongs.active #sKiezen .kzcard');
// Setlijsten.
// No set yet (a band with songs gets no example set, F22): Nieuwe setlijst on the real, empty page.
anchors['set-row'] = () => first('#vSets.active #lList [data-id]', '#vSets.active [data-id]', '#vSets.active #lNew');
anchors['set-key'] = () => first('#vSets.active .slotKey[data-a=keyopen]');
anchors['set-stage'] = () => first('#vSets.active [data-a=playall]');
anchors['set-more'] = () => first('#vSets.active .objhead .objmore', '#vSets.active [data-a=options]');
anchors['samen'] = () => first('header.top #samen');
// Opnames.
anchors['rec-add'] = () => first('#vRec.active #rNew');
anchors['rec-whole'] = () => first('#vRec.active [data-oscope=whole]');
anchors['rec-share'] = () => [...document.querySelectorAll<HTMLElement>('#vRec.active .lad-step[data-a=ladder]')].filter(shown);
anchors['rec-play'] = () => first('#vRec.active #rPlay');
anchors['rec-work'] = () => first('#vRec.active [data-a=practiceTake]', '#vRec.active .objhead .objmore');

// 7.4: Afspelen on the example take plays the generated Oh Susanna from this server; the
// player itself never asks the server for an example (its id never leaves the page).
addEventListener('click', e => {
  if (running !== 'opnemen' || !(e.target instanceof Element) || !e.target.closest('#rPlay')) return;
  const id = +(/\/opnames\/(\d+)/.exec(location.pathname)?.[1] ?? 0);
  if (!isExample(id)) return;
  e.preventDefault(); e.stopImmediatePropagation();
  if (playing()) quiet(); else sound('oh-susanna');
}, true);
