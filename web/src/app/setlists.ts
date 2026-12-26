import { WIDE } from './widths.ts';
import { failGate } from './failgate.ts';
import { t as msg, tn, locale } from './i18n.ts';
import { bandReadonly, bandWritable, gated } from './bandgate.ts';
import { openSpotifyPlaylist, sharedPlaylistsHtml, fillShared, spotifyStatus, playGranted } from './spotify.ts';
import { listenOptions, type ListenFrom, type ListenOption } from './listenrun.ts';
import { showGone, isGone } from './gone.ts';
import { shareCard } from './spaceshare.ts';
import { setSongPath, setPracticePath, afspraakPath } from './afspraakpure.ts';
import { roleSummary } from './songroles.ts';
import { canPropose, proposeChange } from './changeproposal.ts';
import { discuss } from './overleg.ts';
import { batch } from './batch.ts';
import { objectHead, dropObjectHead, proxyItem } from './objectpage.ts';
// Setlijsten: ordered songs and breaks for a gig or rehearsal. Each item can
// be transposed or capo'd for this gig only; the song itself never changes.
// Play goes through the whole set on stage; print makes one bundle.

import { $, modal, esc, api, emit, app, full, load, store, owner, removeStored, toast, undoToast, arm, on, onCtx, nav, openMenu, settings, type CtxItem, may } from './core.ts';
import { openBulkSources } from './bulkbronnen.ts';
import { openLesbrief } from './lesbrief.ts';
import { shareButton } from './delen.ts';
import { shareSet } from './groepslink.ts';
import { setLine } from './delenpure.ts';
import { onLive } from './live.ts';
import { offBadge } from './offline.ts';
import { icon } from './icons.ts';
import { avatarStack, type AvMember } from './avatar.ts';
import { loadBandSongs, playSet, printSet, type SetEntry, type GigTimes } from './songs.ts';
import { listenSet, playSetLink, embedsAllowed, type Shown } from './follow.ts';
import { linkSources } from './sources.ts';
import { assignSong } from './prepare.ts';
import { following, onPlayer, queueItems, queueState, type QItem } from './recplayer.ts';
import { listenSongs } from './recordings.ts';
import { transposeKey, fmtSteps } from '../song/chord.ts';
import { parseTempo } from '../music/beat.ts';
import { parseClock, parseSong } from '../song/parse.ts';
import type { Grip } from '../song/resolve.ts';
import { markPlayed, suggestFill, factsOfBody, today, type EventLike } from './played.ts';
import { transitions } from './sethints.ts';
import { draftSaved } from './setdraftpure.ts';
import { finePointer } from './touch.ts';
import { biggestChange, silhouette, nextDated, layout as curveLayout, draw as curveDraw, legend as curveLegend, CURVE_CSS, type CurveItem } from './setcurve.ts';
import { installStaffCss, motion } from './staff.ts';
import type { Candidate } from './sethints.ts';
import * as M from './medley.ts';
import * as L from './setlengths.ts';
import { gigOfSet, whenOfSet, seenItems, setChanges, heldBy, groupSets, type SetGig, type SeenItem, type SetChange } from './setgig.ts';
import { copiedLine } from './setpick.ts';
import { choose } from './choose.ts';
import { eventName } from './firstday.ts';
import { addDays } from './weekpure.ts';
import * as R from './reserve.ts';
import { cachedLog, playedLog, STALE_MONTHS } from './played.ts';
import { lastPlayed } from './playlog.ts';

/** join: runs on from the song before it (one medley slot, E88); medley: that medley's name, on its first song. */
interface Item { bpm?:number; song?: number; version?: number; gone?: { id: number; name: string }; break?: boolean; transpose?: number; capo?: number; note?: string; join?: boolean; medley?: string }
/** targets: minutes per set of the evening (sets split by breaks), 0 or missing = 45 (E89). */
interface SetDoc { timing?: Record<number, {tempo?: string; duration?: string}>; id: number; name: string; rev: number; date: string; place: string; items: Item[]; targets?: number[]; updated_at: number;
  /** This evening's own changes to the band's Achter de hand list (W74): saved with the set; sent only once touched. */
  reserve?: R.SetReserve;
  /** The appointments this set belongs to (S52, derived on read; never sent back). */
  events?: SetGig[] }
interface SongInfo { rev:number; id: number; title: string; artist: string; key: string; status: string; versions?: number; tempo?: number; duration?: number; archived_at?: number }
type VerName = { id: number; name: string; band: boolean; old?: number }
interface SongDoc { title?: string; id: number; rev:number; body: string; sheet: { chords: Grip[] } | null }

let sets: SetDoc[] = [];
/** The band's Achter de hand list (W74): one per band, under every set. */
let reserveList: R.ReserveMark[] = [];
let cur: SetDoc | null = null;
let songs: SongInfo[] = [];
const docs = new Map<number, SongDoc>();
// Versions of songs that have them (DESIGN §4b): an item may be pinned to one.
const vers = new Map<number, VerName[]>();
/** Lids only: whose Leerlijst each song is on (GET /api/leerlijsten/liedjes),
 *  drawn as faces: the names come back, the band list gives the pictures. */
let learnOwners: Record<string, string[]> = {};
let roster = new Map<string, AvMember>();
async function loadLearnOwners() {
  if (!may('beheer')) { learnOwners = {}; return }
  const [r, ms] = await Promise.all([
    api<Record<string, string[]>>('GET', '/api/leerlijsten/liedjes', undefined, true),
    api<AvMember[]>('GET', '/api/members', undefined, true),
  ]);
  learnOwners = r.ok ? r.j : {};
  if (ms.ok) roster = new Map(ms.j.map(m => [m.name, m]));
}
const learnFaces = (song?: number) => {
  const who = song ? learnOwners[song] ?? [] : [];
  if (!who.length) return '';
  const text = msg('setlist.onLearn', { names: who.join(', ') });
  return `<span class="lrnof" data-tip="${esc(text[0].toUpperCase() + text.slice(1))}">${avatarStack(who.map((n, i) => roster.get(n) ?? { id: -1 - i, name: n }), 20, 3)}<span class="vh">${esc(text)}</span></span>`;
};
let saveT = 0, saving: Promise<void> | null = null, serial = 0, opening = 0, dirty = false, conflict: SetDoc | null = null;
let optionsOpen = false;
/** Phone (U89): the set reads first; "Volgorde aanpassen" shows the handles, the add field and the row's move and remove. */
let arrange = false;
let listenRequest = 0;
let listening = new Map<Item, string>();
// Listening skips missing takes and breaks. Keep occurrence identity even
// when the same recording appears twice in the local queue.
type SetPoint={id:number;rev:number;index:number};
let localRow:SetPoint|undefined, sharedRow:SetPoint|undefined;
let listenPlan:{items:QItem[];rows:SetPoint[];at:number}|undefined;
let linkCue:{player:ReturnType<typeof following>;row:SetPoint}|undefined;
export function setPoint(id?:number){
  if(cur && id===cur.id && localRow && localRow.id===id && localRow.rev===cur.rev && !dirty && !conflict)return localRow;
}
function drawPoint(scroll=false){
  const point=sharedRow??setPoint(cur?.id);
  const index=point && point.id===cur?.id && point.rev===cur.rev && !dirty && !conflict ? point.index : -1;
  for(const row of document.querySelectorAll<HTMLElement>('#lItems li[data-i]')){
    if(Number(row.dataset.i)!==index){row.removeAttribute('aria-current');continue}
    row.setAttribute('aria-current','step');
    if(scroll)row.scrollIntoView({block:'nearest'});
  }
}
export function showSetPoint(point?:SetPoint){
  sharedRow=point;
  drawPoint(!!point);
}
function listenStep(){
  if(linkCue){
    if(following()===linkCue.player)return;
    const previous=linkCue.row;
    linkCue=undefined;
    if(localRow!==previous)return;
    localRow=undefined;
  }else if(listenPlan){
    const at=queueItems()===listenPlan.items ? queueState().at : -1;
    if(at===listenPlan.at)return;
    localRow=listenPlan.rows[at];
    if(at<0)listenPlan=undefined;
    else listenPlan.at=at;
  }else return;
  if(!$('vSets').classList.contains('active'))return;
  drawPoint(false);
  emit('setcue');
}

/** The index of the song's Spotify track link (whole songs play tracks only), else -1. */
function spotifyTrack(it: Item) {
  const d = it.song ? docs.get(it.version || it.song) : undefined;
  return linkSources(d && parseSong(d.body).meta.link).findIndex(l => l.m.kind === 'spotify' && l.m.type === 'track');
}
/** Whole songs can play in this browser: linked, switched on, granted, players allowed, online (DESIGN §7.0c). */
async function wholeSongs() {
  if (app.me?.spotify !== 'linked' || !settings.spPlay || !embedsAllowed() || !navigator.onLine) return false;
  const s = await spotifyStatus();
  return s?.state === 'linked' && playGranted(s);
}
/** Luisteren with Spotify tracks in the set: how to hear it, one tap each (E41). */
function listenMenu(b: HTMLElement, ways: ListenOption[], pick: (o: ListenOption) => void) {
  const label = (o: ListenOption) => !o.takes ? msg('listenRun.allSpotify') : !o.spotify ? msg('listenRun.takes')
    : o.way === 'fill' ? msg('listenRun.fill') : msg('listenRun.spotifyFirst');
  const hint = (o: ListenOption) => [o.takes ? tn('listenRun.nTakes', o.takes) : '', o.spotify ? tn('listenRun.nSpotify', o.spotify) : '',
    o.gaps ? tn('listenRun.nGaps', o.gaps) : ''].filter(Boolean).join(' · ');
  const items: CtxItem[] = ways.map(o => ({ label: label(o), hint: hint(o), icon: o.spotify ? 'listen' : 'play', action: 'listen-' + o.way, run: () => pick(o) }));
  openMenu(items, { anchor: b }, msg('listenRun.title'));
}
/** The queue: per set song its take, its Spotify track, or nothing (a gap). */
function startListen(c: SetDoc, entries: Item[], r: NonNullable<Awaited<ReturnType<typeof listenSongs>>>, order: ListenFrom[]) {
  const items: QItem[] = [], rows: SetPoint[] = [], run: Shown[] = [];
  const index = new Map(entries.map((it, i) => [it, c.items.indexOf(it)]));
  listening = new Map(entries.map((it, i) => [it, order[i] === 'spotify' ? msg('listenRun.via') : order[i] === 'take' ? r.via[i] : '']));
  entries.forEach((it, i) => {
    const take = order[i] === 'take' ? r.items.find(x => x.occurrence === String(i)) : undefined;
    const item: QItem | undefined = take ?? (order[i] === 'spotify' ? { id: -(i + 1), name: titleOf(it), day: '', duration: 0, chapters: [], skips: [],
      link: 'spotify', song: it.song, gig: it.transpose ?? 0, occurrence: String(i), via: msg('listenRun.via') } : undefined);
    if (!item) return;
    const at = index.get(it)!, doc = docs.get(it.version || it.song!);
    items.push(item); rows.push({ id: c.id, rev: c.rev, index: at });
    run.push({ key: 'b' + it.song, song: it.song, version: it.version, body: doc?.body ?? '', rev: doc?.rev, bpm: it.bpm,
      occurrence: `${c.id}:${c.rev}:${at}`, editable: false, transpose: it.transpose ?? 0 });
  });
  linkCue = undefined;
  listenPlan = rows.length ? { items, rows, at: -1 } : undefined;
  localRow = undefined;
  listenSet(run, items);
  listenStep();
  drawMain();
  const takes = order.filter(x => x === 'take').length, whole = order.filter(x => x === 'spotify').length, gaps = order.filter(x => !x).length;
  if (!whole) toast(takes ? tn('setlist.queuedTakes', takes, { gap: gaps ? ' · ' + msg('setlist.gap', { n: gaps }) : '' }) : msg('setlist.noTakes'), 5500, takes ? 'nod' : undefined);
  else toast(msg('listenRun.queued', { what: [takes ? tn('listenRun.nTakes', takes) : '', tn('listenRun.nSpotify', whole)].filter(Boolean).join(' · '),
    gap: gaps ? ' · ' + tn('listenRun.nGaps', gaps) : '' }), 5500, 'nod');
}
function listenLine(it: Item) {
  if (!it.song || !listening.has(it)) return '';
  const d = docs.get(it.version || it.song);
  const links = linkSources(d && parseSong(d.body).meta.link);
  const via = listening.get(it);
  // Nothing to play yet: Bronnen opens at Koppelen to link a source.
  const path = '/liedjes/' + it.song + '?bronnen=' + (via ? '1' : 'koppelen') + (it.version ? '&amp;versie=' + it.version : '');
  const buttons = links.map((l,i) => `<button type="button" class="sm" data-a="listenlink" data-link-index="${i}">${icon('listen')} ${esc(msg('setlist.playLink',{name:l.label+(links.length>1?' '+(i+1):'')}))}</button>`).join('');
  return `<div class="listen-via small"><strong>${via ? esc(msg('setlist.queued',{source:via})) : links.length ? msg('setlist.noTake') : msg('setlist.noAudio')}</strong>
    ${it.transpose ? `<span>${msg('setlist.transposeNote',{steps:fmtSteps(it.transpose)})}</span>` : ''}
    ${buttons || `<a href="${path}">${msg('songs.sources')}</a>`}</div>`;
}
let fillMin = 45, fillSugg: Candidate[] | null = null; // target duration
const hintHtml = (hs: string[], inMedley = false) => hs.length ? `<li class="lhint${inMedley ? ' med' : ''}">${hs.map(h => `<span>${icon('warn')} ${esc(h)}</span>`).join('')}</li>` : '';

let songIndex = new Map<number, SongInfo>();
const songOf = (id?: number) => id ? songIndex.get(id) : undefined;
const STATUS: Record<string, string> = { suggestie: 'songs.stSuggestie', uitzoeken: 'songs.stUitzoeken', oefenen: 'songs.stOefenen', klaar: 'songs.stKlaar', nietmeer: 'songs.stNietmeer' };
const statusLabel = (k: string) => STATUS[k] ? msg(STATUS[k]) : k;
const fmtDate = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';

// ---------- data ----------
async function refresh() {
  if (!app.me) { sets = []; return }
  const [r, s, rl] = await Promise.all([api<SetDoc[]>('GET', navigator.onLine ? '/api/setlists?timing=1' : '/api/setlists'), loadBandSongs(), api<{ songs: R.ReserveMark[] }>('GET', '/api/setlists/reserve', undefined, true), loadLearnOwners()]);
  if (r.ok) sets = r.j;
  if (rl.ok) reserveList = rl.j.songs ?? [];
  songs = s as any;
  songIndex = new Map(songs.map(song => [song.id, song]));
  vers.clear();
  for (const [id,doc] of docs) if (songOf(id)?.rev !== doc.rev) docs.delete(id);
}
/** The doc ids of items: the song's, and a pinned version's. */
const itemDocs = (items: Item[]) => items.flatMap(it => it.song ? (it.version ? [it.song, it.version] : [it.song]) : []);
async function loadDocs(ids: number[]) {
  const need = [...new Set(ids)].filter(id => !docs.has(id));
  const ticket = opening, who = owner();
  const current = () => opening === ticket && owner() === who;
  // An old pin is still readable when only one live arrangement remains.
  // A deleted pin (W69) also needs the names, to pick again.
  const pinned = new Set(cur?.items.filter(it => it.version || it.gone).map(it => it.song));
  const multi = [...new Set(ids)].filter(id => (pinned.has(id) || (songOf(id)?.versions ?? 0) > 1) && !vers.has(id));
  await batch(multi, async id => {
    const r = await api<{ versions: VerName[] }>('GET', `/api/songs/${id}/versions`, undefined, true);
    if (r.ok && current()) vers.set(id, r.j.versions);
  }, current);
  await batch(need, async id => {
    const r = await api<SongDoc>('GET', `/api/songs/${id}`);
    if (r.ok && current()) docs.set(id, r.j);
  }, current);
}
function duration(id?: number): number {
  const d = id ? docs.get(id) : null;
  const m = d ? /^(\d{1,2}):(\d{2})$/.exec((parseSong(d.body).meta.duration || '').trim()) : null;
  return m ? +m[1] * 60 + +m[2] : 0;
}
const factsOf = (id: number) => { const d = docs.get(id); return d ? factsOfBody(d.body) : null };

const draftKey = (id: number) => `akkoord.set.draft.${owner()}.${id}`;
const checkpoint = (c: SetDoc) => !!app.me && store(draftKey(c.id), c);
function queueSave(delay = 600) {
  const c = cur;
  if (!c || trial) return; // nothing is saved or drafted while a trial is up (J11)
  dirty = true; ++serial; drawPoint(); drawList(); clearTimeout(saveT);
  saveT = window.setTimeout(() => { if (cur === c) void save() }, delay);
  $('lState').textContent = checkpoint(c) ? msg('setlist.pending') : msg('setlist.copyFail');
}
async function save() {
  if (saving) return saving;
  if (!cur || !dirty || conflict || !app.me || trial) return;
  clearTimeout(saveT);
  const c = cur, version = serial, key = draftKey(c.id), snapshot = JSON.stringify(c);
  $('lState').textContent = msg('setlist.saving');
  const request = api<SetDoc>('PUT', `/api/setlists/${c.id}`, { name: c.name, date: c.date, place: c.place, items: c.items, targets: c.targets ?? [], ...(c.reserve ? { reserve: c.reserve } : {}), rev: c.rev });
  saving = request.then(() => {});
  const r = await request;
  saving = null;
  if (cur !== c) return;
  if (r.ok) {
    c.rev = r.j.rev; c.updated_at = r.j.updated_at;
    if (version !== serial) { queueSave(0); return }
    if (JSON.stringify(load(key, null)) === snapshot) removeStored(key);
    dirty = false; $('lState').textContent = msg('setlist.saved'); drawList();
    if (changesFor?.id === c.id) changesFor.base = null;
    markSeen(c, false);
    roleSummary($('lRoles'),c.id,setEvent()||undefined);
  } else if (r.status === 409) { conflict = r.j.current; drawMain() }
  else {
    queueSave(5000);
    $('lState').textContent = checkpoint(c) ? msg('setlist.local') : msg('setlist.saveFail');
  }
}

/** A band change to the open setlist with an undo toast: undo saves the items as they were (a new rev). */
function bandEdit(label: string, change: (c: SetDoc) => void) {
  const c = cur;
  if (!c || trial) return;
  const snap = () => JSON.stringify([c.items, c.targets ?? [], c.reserve ?? null]);
  const before = snap();
  change(c); const after = snap(); queueSave(); drawMain();
  undoToast(forBand(label), () => {
    if (cur !== c) { toast(msg('setlist.otherOpen')); return }
    if (snap() !== after) { toast(msg('setlist.changed')); return }
    let r: R.SetReserve | null;
    [c.items, c.targets, r] = JSON.parse(before);
    if (r || c.reserve) c.reserve = r ?? {};
    queueSave(); drawMain(); toast(msg('setlist.undone'), 2500);
  });
}
/** "… voor de band." (J11 §4): every band change names its scope; offline it says when it goes. */
const forBand = (label: string) => msg(navigator.onLine ? 'setlist.forBand' : 'setlist.forBandOffline', { what: label.replace(/\.$/, '') });

// ---------- Proberen (J11 §4): Vul aan tot adds many rows at once, so it is tried before the band gets it ----------
/** A trial of the open set: base is the set as the band has it, after what Toepassen would save.
 *  kept: waiting on this device for the network (J11 Q2), also across a reload; stale: the band's newer set. */
interface SetTrial { id: number; base: { rev: number; items: Item[]; targets: number[] }; after: Item[]; n: number; kept?: boolean; stale?: SetDoc; saving?: boolean }
let trial: SetTrial | null = null;
const trialKey = (id: number) => `akkoord.set.trial.${owner()}.${id}`;
const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));
/** The songs a fill adds (by id) on top of `items`, the ones already there left out. */
const fillOn = (items: Item[], add: number[]): Item[] => [...clone(items), ...add.filter(id => !items.some(x => x.song === id)).map(id => ({ song: id }))];
async function tryFill(c: SetDoc, add: number[]) {
  if (trial) return;
  if (dirty) await save();
  // A trial starts from the set as the band has it, so Toepassen names a base the band knows (rule 4).
  if (cur !== c || dirty || conflict) { if (dirty) toast(msg('setlist.tryWait'), 5000); return }
  const after = fillOn(c.items, add);
  if (after.length === c.items.length) return;
  trial = { id: c.id, base: { rev: c.rev, items: clone(c.items), targets: clone(c.targets ?? []) }, after, n: after.length - c.items.length };
  c.items = clone(after); fillSugg = null;
  await loadDocs(itemDocs(c.items));
  drawMain();
  document.getElementById('lTryApply')?.focus({ preventScroll: true });
}
function tryBack() {
  const t = trial, c = cur;
  if (!t || t.saving) return;
  trial = null; removeStored(trialKey(t.id));
  if (c?.id === t.id) {
    if (t.stale) { Object.assign(c, t.stale) } else { c.items = clone(t.base.items); c.targets = clone(t.base.targets) }
    drawMain(); drawList();
  }
}
/** Offline: the trial waits on this device with its base, and is asked again once online (never applied by itself). */
function tryKeep(t: SetTrial) {
  t.kept = true;
  store(trialKey(t.id), { base: t.base, after: t.after, n: t.n });
  toast(msg('setlist.tryKept'), 6000);
  drawMain();
}
async function tryApply() {
  const t = trial, c = cur;
  if (!t || !c || c.id !== t.id || t.saving || t.stale) return;
  if (!navigator.onLine) { tryKeep(t); return }
  t.saving = true; drawTry();
  const r = await api<SetDoc>('PUT', `/api/setlists/${c.id}`, { name: c.name, date: c.date, place: c.place, items: t.after, targets: t.base.targets, rev: t.base.rev });
  t.saving = false;
  if (trial !== t || cur !== c) return;
  if (r.ok) {
    trial = null; removeStored(trialKey(t.id));
    c.rev = r.j.rev; c.updated_at = r.j.updated_at; c.items = clone(t.after);
    dirty = false; drawMain(); drawList();
    $('lState').textContent = msg('setlist.saved');
    const snap = () => JSON.stringify([c.items, c.targets ?? []]), after = snap();
    undoToast(forBand(msg('setlist.filled')), () => {
      if (cur !== c) { toast(msg('setlist.otherOpen')); return }
      if (trial || snap() !== after) { toast(msg('setlist.changed')); return }
      c.items = clone(t.base.items); queueSave(); drawMain(); toast(msg('setlist.undone'), 2500);
    });
    return;
  }
  if (r.status === 409 && r.j?.current) { t.stale = r.j.current; drawTry(); document.querySelector<HTMLElement>('#lTry [data-a=tryretry]')?.focus(); return }
  if (!r.status || r.status >= 502) { tryKeep(t); return }
  toast(msg('setlist.saveFail'), 5000, 'shake'); drawTry();
}
/** Opnieuw proberen: the same songs on the band's newer set. */
async function tryRetry() {
  const t = trial, c = cur;
  if (!t?.stale || !c || c.id !== t.id) return;
  const add = t.after.slice(t.base.items.length).flatMap(x => x.song ? [x.song] : []);
  Object.assign(c, t.stale);
  trial = null; removeStored(trialKey(t.id));
  const after = fillOn(c.items, add);
  if (after.length === c.items.length) { toast(msg('setlist.tryNothing'), 5000); drawMain(); return }
  trial = { id: c.id, base: { rev: c.rev, items: clone(c.items), targets: clone(c.targets ?? []) }, after, n: after.length - c.items.length };
  c.items = clone(after);
  await loadDocs(itemDocs(c.items)); drawMain();
}
/** A trial kept offline comes back when its set opens (after a reload too); a moved set makes it stale. */
async function tryRestore(c: SetDoc) {
  const k = load<Omit<SetTrial, 'id'> | null>(trialKey(c.id), null);
  if (!k || trial || dirty) return;
  trial = { id: c.id, base: k.base, after: k.after, n: k.n, kept: true };
  if (c.rev !== k.base.rev) trial.stale = clone(c);
  c.items = clone(k.after);
}
/** The bar's state: trying, waiting offline, asked again online, or stale. */
function tryHtml(): string {
  const t = trial;
  if (!t) return '';
  const n = tn('setlist.tryChanges', t.n), online = navigator.onLine;
  const what = `<span class="trywhat">${msg('setlist.tryWhat')}</span>`;
  const label = t.stale ? esc(msg('setlist.tryStale'))
    : t.kept && !online ? `${msg('setlist.tryWaiting')}${what} · ${esc(n)}`
    : t.kept ? `${msg('setlist.tryAsk')} <span class="trywhat">${msg('setlist.tryWhatPlain')} · </span>${esc(n)}`
    : `${msg('setlist.try')}${what} · ${esc(n)}`;
  const go = t.stale ? `<button class="pri tryRetry" data-a="tryretry">${msg('setlist.tryRetry')}</button>`
    : t.kept && !online ? ''
    : `<button class="pri" id="lTryApply" data-a="tryapply"${t.saving ? ' disabled' : ''}>${msg(online ? 'setlist.tryApply' : 'setlist.tryApplyOffline')}</button>`;
  return `<div class="trybar" id="lTry" role="region" aria-label="${esc(msg('setlist.tryRegion'))}"><span class="tryt" role="status">${label}</span><button id="lTryBack" data-a="tryback">${icon('back')} ${msg('login.back')}</button>${go}</div>`;
}
function drawTry() {
  const el = document.getElementById('lTry');
  if (!trial) { el?.remove(); return }
  if (el) el.outerHTML = tryHtml();
}

const titleOf = (it?: Item) => (it?.song ? songOf(it.song)?.title || msg('songs.add') : msg('context.pause'));

// ---------- list ----------
/** Setlijsten finds a set by its date (M19, A2 BC-10): coming sets nearest first, played ones latest first, then sets
 *  without a date; past a handful of sets a search over name and place. One set per gig makes the list grow by a set
 *  per date, so a band in its second year still finds last month's set in two taps. */
const FIND_FROM = 6;
let listTerm = '';
function setRow(s: SetDoc) {
  return `<li><button data-id="${s.id}" class="${cur?.id === s.id ? 'cur' : ''}"><b>${esc(s.name || msg('songs.untitled'))}${offBadge('set', s.id, true)}</b><span class="small">${esc([...whenLine(s), tn('setlist.songs', s.items.filter(i => i.song).length)].filter(Boolean).join(' · '))}</span>${silhouette(curveItems(s, true))}</button></li>`;
}
function drawList() {
  // A bandmate's save redraws the list: keyboard focus on a set stays on that set.
  const list = $('lList'), had = list.contains(document.activeElement) ? (document.activeElement as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id : undefined;
  $('lNew').hidden = !app.me;
  drawBandReserve();
  if (!app.me || !sets.length) { listTerm = ''; list.innerHTML = `<p class="small pad">${msg(app.me ? 'setlist.empty' : 'setlist.join')}</p>`; return }
  let find = list.querySelector<HTMLInputElement>('#lFind');
  const wantFind = sets.length >= FIND_FROM || !!listTerm;
  if (!wantFind) { find = null; listTerm = '' }
  if (!find || !list.querySelector('#lGroups')) {
    list.innerHTML = `${wantFind ? `<input id="lFind" type="search" autocomplete="off" placeholder="${esc(msg('setlist.findPh'))}" aria-label="${esc(msg('setlist.find'))}" value="${esc(listTerm)}">` : ''}<div id="lGroups"></div>`;
    list.querySelector<HTMLInputElement>('#lFind')?.addEventListener('input', e => { listTerm = (e.target as HTMLInputElement).value; drawList() });
  }
  const g = groupSets(sets, today(), listTerm);
  const parts = ([['coming', g.coming], ['past', g.past], ['loose', g.loose]] as const).filter(([, xs]) => xs.length);
  const heads = parts.length > 1 || (parts.length === 1 && (parts[0][0] !== 'loose' || !!listTerm.trim()));
  list.querySelector('#lGroups')!.innerHTML = parts.length
    ? parts.map(([k, xs]) => `${heads ? `<h3 data-group="${k}">${msg(k === 'coming' ? 'setlist.groupComing' : k === 'past' ? 'setlist.groupPast' : 'setlist.groupLoose')}</h3>` : ''}<ul>${xs.map(setRow).join('')}</ul>`).join('')
    : `<p class="small pad">${esc(msg('setlist.findNone', { q: listTerm.trim() }))}</p>`;
  if (had) (list.querySelector<HTMLElement>(`[data-id="${had}"]`) ?? list.querySelector<HTMLElement>('[data-id]') ?? $('lNew')).focus({ preventScroll: true });
}

// ---------- Achter de hand on Setlijsten, without a set (M44, A2 BC-9) ----------
// R1 in the first month has no set yet, and anyone may want to park a song without opening one: the band's list
// under the list of sets, folded to one line once it holds songs. Band list only (an evening's own adds and
// leave-outs live with their set); a change goes to the band at once with undo, like under a set.
let bandResOpen = false;
function bandReserveHost(): HTMLElement {
  let host = document.getElementById('lBandRes');
  if (!host) {
    host = Object.assign(document.createElement('section'), { id: 'lBandRes', className: 'lbandres' });
    host.setAttribute('aria-labelledby', 'lBandResH');
    $('lList').after(host);
    host.addEventListener('toggle', e => { if ((e.target as HTMLElement).tagName === 'DETAILS') bandResOpen = (e.target as HTMLDetailsElement).open }, true);
    host.addEventListener('click', e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-br]');
      if (!b) return;
      const id = +b.dataset.song!;
      if (b.dataset.br === 'pick') { const i = document.getElementById('lBandAdd') as HTMLInputElement | null; if (i) i.value = ''; drawBandResults(); void reserveMark(id, true) }
      if (b.dataset.br === 'off') void reserveMark(id, false);
    });
    host.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'lBandAdd') drawBandResults() });
    host.addEventListener('keydown', e => {
      if ((e.target as HTMLElement).id !== 'lBandAdd' || e.key !== 'Enter') return;
      const first = host!.querySelector<HTMLElement>('#lBandHits [data-br=pick]');
      if (first) { e.preventDefault(); first.click() }
    });
  }
  return host;
}
function drawBandReserve() {
  // An open set has its own Achter de hand under it (the evening's list); the band list stands alone without one.
  const show = !!app.me && full() && !bandReadonly() && !cur;
  const host = show ? bandReserveHost() : document.getElementById('lBandRes');
  if (!host) return;
  host.hidden = !show;
  if (!show) return;
  const rows = R.evening(reserveList, { items: [] }, reserveSong, (a, b) => a.localeCompare(b, locale())), can = bandWritable(), last = lastDays();
  const list = rows.map(r => {
    const s = songOf(r.song)!;
    return `<li data-song="${r.song}"><span class="tw"><a class="t" href="/liedjes/${r.song}"><i class="dot st-${s.status}" aria-hidden="true"></i><b>${esc(s.title || msg('songs.untitled'))}</b></a><span class="small lsub">${esc(reserveMeta(r, last))}</span></span>${can ? `<button type="button" class="sm" data-br="off" data-song="${r.song}" aria-label="${esc(msg('reserve.offOf', { title: s.title || msg('songs.untitled') }))}" data-tip="${esc(msg('reserve.offListHint'))}">${icon('x')}</button>` : ''}</li>`;
  }).join('');
  const sig = JSON.stringify([rows.map(r => [r.song, r.by]), can, !!last, songs.length]);
  if (host.dataset.sig === sig) return;
  host.dataset.sig = sig;
  const focused = document.activeElement?.id === 'lBandAdd' ? (document.activeElement as HTMLInputElement).value : null;
  // An empty list opens, so the first month reads what it is for; with songs it folds to its count.
  const open = bandResOpen || !rows.length;
  host.innerHTML = `<details${open ? ' open' : ''}><summary><h3 id="lBandResH">${icon('list')} ${msg('reserve.title')}${rows.length ? ` <span class="small">${tn('setlist.songs', rows.length)}</span>` : ''}</h3></summary>
    <p class="small lrnote">${msg(rows.length ? 'reserve.bandNote' : 'reserve.empty')}</p>
    ${list ? `<ul class="lrlist">${list}</ul>` : ''}
    ${can ? `<div class="lsearch"><input id="lBandAdd" placeholder="${esc(msg('reserve.find'))}" autocomplete="off" aria-label="${esc(msg('reserve.find'))}"><div id="lBandHits" class="lres lbandhits" hidden></div></div>` : ''}
  </details>`;
  if (focused !== null) { const i = document.getElementById('lBandAdd') as HTMLInputElement; i.value = focused; i.focus(); drawBandResults() }
}
function drawBandResults() {
  const inp = document.getElementById('lBandAdd') as HTMLInputElement | null, box = document.getElementById('lBandHits');
  if (!inp || !box) return;
  const on = new Set(reserveList.map(m => m.song)), q = inp.value.trim();
  const res = q ? songMatches(songs, q).filter(s => !on.has(s.id)).slice(0, 8) : [];
  box.hidden = !res.length;
  box.innerHTML = res.map((s, i) => `<button type="button" data-br="pick" data-song="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || msg('songs.untitled'))}</b><span class="small">${esc([s.artist, s.key, statusLabel(s.status)].filter(Boolean).join(' · '))}</span></button>`).join('');
}

// ---------- one setlist ----------
/** "Am", or "Am → Bm" when this gig moves it. */
function keyFor(it: Item) {
  const s = songOf(it.song);
  if (!s?.key) return '';
  return it.transpose ? `${esc(s.key)} → <b>${esc(transposeKey(s.key, it.transpose))}</b>` : esc(s.key);
}
const clock = (sec: number) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
const setEvent = () => Number(new URLSearchParams(location.search).get('event'));
type GigEv = GigTimes & { id: number; day: string; kind: string; state?: string; setlist?: number };
/**
 * The gig this set is for, for the times on its printed running order (E33):
 * the event the page was opened from, else a gig on the set's date linked to
 * it. Read at the moment of printing; offline or unknown, the set prints
 * without times.
 */
async function gigOf(c: SetDoc): Promise<GigTimes | null> {
  if (!c.id) return null;
  const id = setEvent() || gigOfSet(c.events, today())?.id || 0;
  if (id > 0) {
    const r = await api<GigEv>('GET', '/api/planner/events/' + id, undefined, true);
    if (r.ok && r.j.setlist === c.id) return r.j;
  }
  if (!c.date) return null;
  const r = await api<{ events?: GigEv[] }>('GET', `/api/planner?from=${c.date}&to=${c.date}`, undefined, true);
  const evs = (r.ok ? r.j.events ?? [] : []).filter(e => e.setlist === c.id && e.state !== 'geschrapt');
  return evs.find(e => e.kind === 'optreden') ?? evs[0] ?? null;
}
// ---------- the appointment (S52) ----------
/** The day and place a set is for, as words: its appointment's, else its own (a set from before S52). */
const whenPick = (s: SetDoc) => { const w = whenOfSet(s, today(), cur === s ? setEvent() : 0); return { date: w.day, place: w.place } };
const whenLine = (s: SetDoc) => { const w = whenPick(s); return [fmtDate(w.date), w.place] };
const shortDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...(d.slice(0, 4) !== today().slice(0, 4) ? { year: 'numeric' as const } : {}) });
/** "Optreden za 26 dec · 20:30 · De Kelder" */
const gigParts = (g: SetGig) => [`${eventName(g.kind) ?? g.kind} ${shortDay(g.day)}`, g.start, g.place].filter(Boolean) as string[];
const gigLabel = (g: SetGig) => gigParts(g).join(' · ');
/** The phone header's line: the appointment's day, time and place (the link itself sits under the order), else the set's own. */
const gigSub = (c: SetDoc) => { const g = gigOfSet(c.events, today(), cur === c ? setEvent() : 0); return g ? [shortDay(g.day), g.start ?? '', g.place ?? ''] : whenLine(c) };
/** A lid links a set to an appointment (the planner's own setlist field, on the appointment). */
const mayLink = (c: SetDoc) => !!app.me && !!c.id && may('beheer');
/**
 * Where the set is played: one link to the appointment, at every width (on a phone under the order,
 * with its day, time and place in the header line). A set without one shows its
 * own old date and place (sets from before S52) and, for a lid at the desk or in Volgorde aanpassen,
 * Aan afspraak koppelen; on a phone's read view that offer is in ⋯ (reading never edits).
 */
function gigHtml(c: SetDoc, fromEvent: number) {
  const g = gigOfSet(c.events, today(), fromEvent);
  if (g) return `<a id="lGig" class="lgig" href="${esc(afspraakPath(g.id))}" data-tip="${esc(msg('setlist.gigOpen'))}">${icon('calendar')}<span>${gigParts(g).map(x => `<span class="lgp">${esc(x)}</span>`).join(' · ')}</span>${icon('right')}</a>`;
  const old = [fmtDate(c.date), c.place].filter(Boolean).join(' · ');
  const link = mayLink(c) ? `<button type="button" class="sm lgigadd" data-a="linkgig" data-tip="${esc(msg('setlist.linkGigHint'))}">${icon('calendar')} ${msg('setlist.linkGig')}</button>` : '';
  return old || link ? `<div id="lGig" class="lgig none">${old ? `<span class="small">${esc(old)}</span>` : ''}${link}</div>` : '';
}
/** Kopie als nieuwe set (M19): the order, breaks, medleys, keys and targets under "{name} (kopie)", without the
 *  evening's own reserve changes and without a date; it opens, to rename it or link it to a date. */
async function copyAsNew(id: number, name: string) {
  const r = await api<SetDoc>('POST', `/api/setlists/${id}/copy`, { name: msg('setlist.copyName', { name: name || msg('songs.untitled') }) });
  if (!r.ok) { toast(msg('setlist.copyFail'), 5000, 'shake'); return }
  sets = [r.j, ...sets.filter(x => x.id !== r.j.id)];
  await openSet(r.j.id);
  toast(msg('setlist.copyDone', { name: r.j.name }), 5000, 'nod');
}
type PlanEv = SetGig & { rev: number; note?: string; setlist?: number; setlist_name?: string; set_copied?: number };
/** Aan afspraak koppelen: the band's coming appointments; the pick gets this set as its setlist. */
async function linkGig(c: SetDoc) {
  const from = today();
  const r = await api<{ events?: PlanEv[] }>('GET', `/api/planner?from=${from}&to=${addDays(from, 366)}`, undefined, true);
  if (!r.ok) { toast(msg('setlist.linkGigFail'), 5000, 'shake'); return }
  const evs = (r.j.events ?? []).filter(e => e.state !== 'geschrapt' && e.setlist !== c.id && ['optreden', 'repetitie', 'studio'].includes(e.kind));
  if (!evs.length) { toast(msg('setlist.linkGigNone'), 6000); return }
  const pick = await choose(msg('setlist.linkGigPick'), evs.map(e => ({ id: e.id, name: gigLabel(e), detail: e.setlist ? msg('setlist.linkGigHas', { name: e.setlist_name || msg('agenda.setlist') }) : undefined })));
  if (!pick || cur !== c) return;
  const g = await api<PlanEv>('GET', '/api/planner/events/' + pick.id, undefined, true);
  const e = g.ok ? g.j : null;
  const put = e && await api<PlanEv>('PUT', `/api/planner/events/${e.id}`, { day: e.day, part: e.part, kind: e.kind, start: e.start || '', place: e.place ?? '', note: e.note ?? '', setlist: c.id, rev: e.rev }, true);
  if (!put?.ok) { toast(msg('setlist.linkGigFail'), 5000, 'shake'); return }
  const d = put.j;
  if (d.set_copied && d.setlist) {
    // One set per gig: this set holds another date, so the pick got its own copy; open that one.
    toast(copiedLine(c.name, heldBy(c, d.id)), 6000, 'nod');
    nav(`/setlijsten/${d.setlist}?event=${d.id}`);
    return;
  }
  c.events = [...(c.events ?? []), { id: d.id, day: d.day, part: d.part, kind: d.kind, start: d.start, place: d.place, state: d.state }];
  if (cur === c) { drawMain(); drawList() }
  toast(msg('setlist.linkGigDone', { what: gigLabel(d) }), 4000, 'nod');
}

// ---------- changed since your last look (S52) ----------
/** What this device last showed of a set: its rev and songs. Own saves count as seen. */
const seenKey = (id: number) => `akkoord.set.seen.${owner()}.${id}`;
let changesFor: { id: number; base: SeenItem[] | null } | null = null;
function markSeen(c: SetDoc, opening: boolean) {
  if (!app.me || !c.id) return;
  const k = seenKey(c.id), was = load<{ rev: number; items: SeenItem[] } | null>(k, null);
  if (opening && changesFor?.id !== c.id) changesFor = { id: c.id, base: was && was.rev !== c.rev ? was.items : null };
  else if (!opening && changesFor?.id === c.id && !changesFor.base && was && was.rev !== c.rev) changesFor.base = was.items;
  store(k, { rev: c.rev, items: seenItems(c.items) });
}
function changesHtml(c: SetDoc) {
  const base = changesFor?.id === c.id ? changesFor.base : null;
  if (!base) return '';
  const list = setChanges(base, seenItems(c.items));
  if (!list.length) return '';
  const name = (id: number) => songOf(id)?.title || msg('songs.untitled');
  const word = (x: SetChange) => x.kind === 'order' ? msg('setlist.chOrder') : x.kind === 'gone' ? msg('setlist.chGone', { title: name(x.song) })
    : msg(x.kind === 'new' ? 'setlist.chNew' : x.kind === 'key' ? 'setlist.chKey' : 'setlist.chVersion', { n: x.n, title: name(x.song) });
  const shown = list.slice(0, 4).map(word), more = list.length - shown.length;
  return `<p class="lchanged" role="status">${icon('info')}<span><b>${msg('setlist.changedSince')}</b> ${esc(shown.join(' · '))}${more > 0 ? ' ' + esc(msg('setlist.chMore', { n: more })) : ''}</span></p>`;
}

/** Rows whose controls are open, by position. A reorder or another setlist closes them. */
const openRows = new Set<number>();
/** One row of the running order: read first (number, title, key, tempo,
 *  duration, whose Leerlijst it is on), its controls one tap away. */
function rowHtml(it: Item, i: number, n: number, event: number, p?: M.Place) {
  const name = it.break ? msg('context.pause') : titleOf(it), open = openRows.has(i);
  const items = cur?.items ?? [], med = !!p && p.size > 1;
  const handle = `<button type="button" class="hd" data-a="grab" aria-label="${msg('setlist.move')}: ${esc(name)}" aria-describedby="lMoveHelp" data-tip="${esc(msg('setlist.drag'))}">${icon('move')}</button>`;
  const toggle = `<button type="button" class="lx" data-a="expand" aria-expanded="${open}" aria-controls="lEd${i}" aria-label="${msg('setlist.edit')}: ${esc(name)}" data-tip="${esc(msg('setlist.editHint'))}">${icon('down')}</button>`;
  // Inside a medley the arrows move a song within it; the medley's own line moves it whole (E88).
  const move = `<span class="mv"><button data-a="mvup" aria-label="${esc(msg(med ? 'setlist.upInMedley' : 'setlist.up'))}" data-tip="${esc(msg(med ? 'setlist.upInMedley' : 'setlist.oneUp'))}"${M.step(items, i, -1) ? '' : ' disabled'}>${icon('up')}</button><button data-a="mvdn" aria-label="${esc(msg(med ? 'setlist.downInMedley' : 'setlist.down'))}" data-tip="${esc(msg(med ? 'setlist.downInMedley' : 'setlist.oneDown'))}"${M.step(items, i, 1) ? '' : ' disabled'}>${icon('down')}</button></span>`;
  // Runs on from the song before it: a gig setting of the row like −½/+½, also in read mode on a phone.
  const join = !it.break && M.canJoin(items, i) ? `<button type="button" class="ljoin" data-a="join" aria-pressed="${!!it.join}" data-tip="${esc(msg(it.join ? 'setlist.joinOffHint' : 'setlist.joinHint'))}">${icon('merge')} ${msg('setlist.medleyJoin')}</button>` : '';
  const rm = `<button data-a="rm" class="rm" data-tip="${esc(msg('setlist.removeHint'))}">${icon('x')} ${msg('setlist.remove')}</button>`;
  const note = `<label class="lnote"><span class="vh">${msg('setlist.note')}</span><input data-a="note" value="${esc(it.note ?? '')}" placeholder="${it.break ? msg('setlist.breakHint') : msg('setlist.noteHint')}"></label>`;
  const noteLine = it.note ? `<span class="lnoteline">${esc(it.note)}</span>` : '';
  if (it.break) return `<li class="brk${open ? ' open' : ''}" draggable="${finePointer()}" data-i="${i}">${handle}<span class="n"></span><span class="t">${it.note ? (/^pauze/i.test(it.note.trim()) ? esc(it.note) : msg('context.pause') + ' · ' + esc(it.note)) : msg('context.pause')}</span>${toggle}
    <div class="led" id="lEd${i}"${open ? '' : ' hidden'}>${note}${move}${rm}</div></li>`;
  const s = songOf(it.song);
  const tr = it.transpose ?? 0;
  const vs = vers.get(it.song!) ?? [];
  const sec = duration(it.song);
  // Keep the pin selected while names load, including an archived or currently default version.
  const options = vs.filter(v => !v.old || v.id === it.version);
  if (it.version && !options.some(v => v.id === it.version)) {
    options.push({ id: it.version, name: msg('setlist.version') + ' ' + it.version, band: false });
  }
  // A deleted pin (W69) stays named and selected until someone picks again.
  const gone = !it.version && it.gone ? it.gone : undefined;
  const goneOpt = gone ? `<option value="gone" disabled selected>${esc(msg('verGone.option', { name: gone.name }))}</option>` : '';
  const ver = vs.length > 1 || it.version || gone ? `<label class="cp ver" data-tip="${esc(msg('setlist.verHint'))}">${msg('setlist.version')} <select data-a="ver">${goneOpt}<option value="">${msg('setlist.bandVersion')}${(n => n ? ` (${esc(n)})` : '')(vs.find(v => v.band)?.name)}</option>${options.map(v => `<option value="${v.id}"${it.version === v.id ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : '';
  // A tap on it opens the row at its version choice (the row's own toggle stays the keyboard way).
  const goneTag = gone ? `<span class="vertag gone" data-a="pickver" data-tip="${esc(msg('verGone.pick'))}">${icon('warn')}${esc(msg('verGone.tag', { name: gone.name }))}</span>` : '';
  const status = s ? `<i class="dot st-${s.status}" aria-hidden="true"></i><span class="vh">${esc(statusLabel(s.status))}</span>` : '';
  const medCls = med ? ` med${p!.pos === p!.size - 1 ? ' med-end' : ''}` : '';
  return `<li class="${open ? 'open' : ''}${medCls}" draggable="${finePointer()}" data-i="${i}"${med ? ` data-med="${p!.start}"` : ''}>${handle}<span class="n">${med ? '' : n}</span>
    <span class="tw"><span class="tl"><a class="t" href="${esc(setSongPath(it.song!, it.version, cur?.id, event, gone?.id))}" data-tip="${esc(msg('setlist.openSong'))}">${status}<b>${esc(s?.title || msg('setlist.gone'))}</b></a>${learnFaces(it.song)}</span><span class="small lsub${gone ? ' lgone' : ''}">${esc(s?.artist ?? '')}${it.version ? ` · <span class="vertag">${icon('branch')}${esc(vs.find(v => v.id === it.version)?.name ?? msg('setlist.version'))}</span>` : goneTag ? (s?.artist ? ' · ' : '') + goneTag : ''}${noteLine ? (s?.artist || it.version || gone ? ' · ' : '') + noteLine : ''}</span></span>
    <span class="lmeta"><span class="ktr" data-tip="${esc(msg('setlist.stepHint'))}"><button type="button" data-a="dn" aria-label="${msg('setlist.stepDown')}: ${esc(s?.title || msg('setlist.song'))}">−½</button><button type="button" data-a="up" aria-label="${msg('setlist.stepUp')}: ${esc(s?.title || msg('setlist.song'))}">+½</button></span><button type="button" class="key slotKey" data-a="keyopen" aria-controls="lEd${i}" data-tip="${esc(msg('setlist.keyHint'))}">${keyFor(it) || '<span class="small">–</span>'}${it.capo ? ` <span class="small">capo ${it.capo}</span>` : ''}</button>${tempoButton(it)}<span class="dur" data-tip="${esc(msg('setlist.duration'))}">${sec ? clock(sec) : '–:–'}</span></span>${toggle}
    <div class="led" id="lEd${i}"${open ? '' : ' hidden'}>
      <span class="tr" data-tip="${esc(msg('setlist.transpose'))}"><button data-a="dn" aria-label="${esc(msg('setlist.stepDown'))}">−½</button><b data-tip="${tr ? msg(tr > 0 ? 'setlist.higher' : 'setlist.lowerBy', {steps:tn('setlist.steps',Math.abs(tr))}) : msg('setlist.orig')}">${tr ? fmtSteps(tr) : 'orig'}</b><button data-a="up" aria-label="${esc(msg('setlist.stepUp'))}">+½</button></span>
      ${ver}<label class="cp" data-tip="${esc(msg('setlist.capoHint'))}">capo <select data-a="capo"><option value="">${msg('setlist.song')}</option>${[0, 1, 2, 3, 4, 5, 6, 7].map(c => `<option value="${c}"${it.capo === c ? ' selected' : ''}>${c === 0 ? msg('setlist.none') : c}</option>`).join('')}</select></label>
      ${join}${note}<button data-a="play" data-tip="${esc(msg('setlist.stageFrom'))}">${icon('play')} ${msg('setlist.from')}</button>${move}${rm}${app.me ? `<button data-a="toreserve" class="toreserve" data-tip="${esc(msg('reserve.fromSetHint'))}">${icon('down')} ${msg('reserve.title')}</button>` : ''}
      <p class="small lcolhelp">${msg('setlist.gigHint')}</p></div>${listenLine(it)}</li>`;
}
/** A length in the reader's words ("48 min", "2 u 14 min"), with ≈ when an estimate is in it (E89, rule 7). */
function lenText(sec: number, guessed = 0) {
  const t = L.hm(sec);
  const v = t.h ? (t.m ? msg('setlist.lenHM', { h: t.h, m: t.m }) : msg('setlist.lenH', { h: t.h })) : msg('setlist.lenM', { n: t.total });
  return guessed ? msg('setlist.approx', { len: v }) : v;
}
const evOf = (c: SetDoc) => L.evening(c.items, it => duration(it.song), c.targets);
/** The set's header line: songs, and the evening when the breaks split it into sets (E89). */
function summaryText(ev: L.Evening, count: number) {
  if (!count) return tn('setlist.songs', 0);
  const est = ev.guessed ? msg('setlist.guessed', { n: ev.guessed }) : '';
  if (ev.sets.length > 1) return [tn('setlist.songs', count), tn('setlist.nSets', ev.sets.length), msg('setlist.music', { len: lenText(ev.music, ev.guessed) }), msg('setlist.evening', { len: lenText(ev.total, ev.guessed) }), est].filter(Boolean).join(' · ');
  return [tn('setlist.songs', count), lenText(ev.music, ev.guessed), est].filter(Boolean).join(' · ');
}
/** The line above a set's first song when the breaks split the evening (E89): its length against its own target, the target one tap away.
 *  On a phone the read view shows the target as text; it changes in Volgorde aanpassen (S43: a stray tap in the van starts no band edit). */
function setLineHtml(s: L.SetLen) {
  const v = L.verdict(s), len = lenText(s.sec, s.guessed);
  const word = v.state === 'ok' ? msg('setlist.onTarget') : msg(v.state === 'long' ? 'setlist.tooLong' : 'setlist.tooShort', { n: Math.round(v.diff / 60) });
  const est = s.guessed ? msg('chart.estimated', { n: s.guessed }) : '';
  return `<li class="lset" data-set="${s.n}" aria-label="${esc([msg('setlist.setN', { n: s.n }), len, msg('setlist.targetOf', { n: s.target }), word, est].filter(Boolean).join(', '))}"><span class="st"><b>${msg('setlist.setN', { n: s.n })}</b><span class="sdur">${esc(len)}</span><button type="button" class="sm starget" data-a="target" data-tip="${esc(msg('setlist.targetHint'))}">${msg('setlist.targetOf', { n: s.target })}</button><span class="stargt">${msg('setlist.targetOf', { n: s.target })}</span><span class="sv ${v.state}">${v.state === 'ok' ? icon('check') : ''}${esc(word)}</span>${s.guessed ? `<span class="sg" data-tip="${esc(est)}">${msg('setlist.guessed', { n: s.guessed })}</span>` : ''}</span></li>`;
}
/** The line above a medley's songs (E88): its number, name, how many songs and the sum of their lengths; rename, move it whole, dissolve. */
function medleyHtml(c: SetDoc, p: M.Place, n: number) {
  const name = M.nameOf(c.items, p), len = M.slotSeconds(c.items, p, it => duration(it.song));
  const title = name ? `${msg('setlist.medley')} · ${esc(name)}` : msg('setlist.medley');
  const known = len.known < len.songs ? ` (${msg('setlist.known', { n: len.known })})` : '';
  return `<li class="lmed" data-med="${p.start}" aria-label="${esc(msg('setlist.medleyLabel', { n, name: name || msg('setlist.medley'), songs: len.songs }))}"><span class="hd"></span><span class="n">${n}</span>
    <span class="mt">${icon('merge')} <b>${title}</b> <span class="small mcount">${esc(tn('setlist.songs', len.songs))}</span>
    <span class="medact"><button type="button" class="sm" data-a="medname" data-tip="${esc(msg('setlist.medleyNameHint'))}">${icon('pencil')} ${msg('setlist.medleyName')}</button><span class="mv"><button data-a="medup" aria-label="${esc(msg('setlist.medleyUp'))}" data-tip="${esc(msg('setlist.medleyUp'))}"${M.step(c.items, p.start, -1, true) ? '' : ' disabled'}>${icon('up')}</button><button data-a="meddn" aria-label="${esc(msg('setlist.medleyDown'))}" data-tip="${esc(msg('setlist.medleyDown'))}"${M.step(c.items, p.start, 1, true) ? '' : ' disabled'}>${icon('down')}</button></span><button type="button" class="sm" data-a="medoff" data-tip="${esc(msg('setlist.medleyOffHint'))}">${icon('x')} ${msg('setlist.medleyOff')}</button></span></span>
    <span class="lmeta"><span class="dur" data-tip="${esc(msg('setlist.medleyLength'))}">${len.sec ? clock(len.sec) + known : '–:–'}</span></span></li>`;
}
function tempoButton(it:Item) {
  const song = factsOf(it.version || it.song!)?.tempo;
  const bpm = it.bpm ?? song;
  const source = it.bpm ? msg('setlist.setTempo') : song ? msg('setlist.songTempo') : msg('setlist.unknown');
  return `<button type="button" class="slotTempo" data-a="tempo" data-custom="${!!it.bpm}" aria-haspopup="dialog" aria-label="${esc(msg('setlist.tempoEdit',{tempo: source+(bpm ? ' '+bpm+' BPM' : '')}))}" data-tip="${source}. ${msg('setlist.tempoHere')}">${it.bpm?'Set · ':''}${bpm ?? '–'} bpm</button>`;
}
function compareTempos(c:SetDoc, other:SetDoc) {
  if (![...c.items,...other.items].some(it=>it.bpm)) return '';
  const list = (s:SetDoc) => s.items.map((it,i)=>`<li>${i+1}. ${esc(titleOf(it))}${it.break?'':' · '+(it.bpm ? it.bpm+' bpm' : msg('setlist.songTempo').toLocaleLowerCase(locale()))}${it.version?' · '+esc(vers.get(it.song!)?.find(v=>v.id===it.version)?.name || msg('setlist.version')+' '+it.version):''}</li>`).join('');
  return `<details><summary>${msg('setlist.compare')}</summary><div class="row"><div>${msg('setlist.mine')}<ul>${list(c)}</ul></div><div>${msg('setlist.theirs')}<ul>${list(other)}</ul></div></div></details>`;
}
/** Het verloop (J53-1): the set as a tempo map, replacing the duration strip. The set tempo wins over the
 *  song's; a song without one stays neutral. Each block links to the song, as the row's title does. */
function curveItems(c: SetDoc, preview = false): CurveItem[] {
  return c.items.map((it, pos) => {
    if (it.break) return { pos, brk: true, note: it.note };
    const id = it.version || it.song, s = songOf(it.song);
    const raw = id && preview ? c.timing?.[id] : undefined;
    const f = id && !raw ? factsOf(id) : null;
    return { pos, song: it.song, title: s?.title || msg('songs.add'), key: s?.key ? (it.transpose ? transposeKey(s.key, it.transpose) : s.key) : '',
      from: s?.key && it.transpose ? s.key : '', bpm: it.bpm ?? f?.tempo ?? parseTempo(raw?.tempo),
      sec: raw ? Math.round(parseClock(raw.duration ?? '') ?? 0) : f?.duration ?? 0, status: s?.status, capo: it.capo ?? f?.capo ?? 0 };
  });
}
/** The set whose curve was drawn last: the line draws itself once per set opened, not on every edit. */
let curveFor = 0;
function curveHtml(c: SetDoc, width?: number) {
  const host = document.getElementById('lCurve') ?? $('lMain');
  const W = Math.round(width ?? (host.clientWidth || 360));
  const lay = curveLayout(curveItems(c), Math.max(280, W));
  const mo = curveFor === c.id ? 'off' : motion();
  curveFor = c.id;
  return curveLegend(lay) + curveDraw(lay, mo);
}
/** Redraw the curve at its real width when the page width changed (rotation, a wider window). */
function fitCurve() {
  if (!cur && $('vSets').classList.contains('active')) { drawMain(); return }
  const box = document.getElementById('lCurve'), drawn = box?.querySelector<HTMLElement>('.verloop');
  if (!box || !drawn || !cur) return;
  const w = box.clientWidth;
  if (w && Math.abs(w - Number(drawn.dataset.w)) > Math.max(24, w * .06)) box.innerHTML = curveHtml(cur, w);
}
function nextPreview() {
  const next = nextDated(sets.map(s => ({ s, date: whenOfSet(s, today()).day })), today())?.s;
  if (!next || !app.me || !matchMedia(WIDE).matches) return '';
  const items = curveItems(next, true);
  const c = curveLayout(items, Math.max($('lMain').clientWidth, 56 * items.length + 20));
  const jump = biggestChange(items);
  return `<section id="lNext" data-next="${next.id}">
    <div class="small">${msg('setpreview.next')} · ${esc(whenLine(next).filter(Boolean).join(' · '))}</div>
    <h2>${esc(next.name || msg('songs.untitled'))}</h2>
    ${c.blocks.length ? `<div class="vlwrap">${curveLegend(c)}${curveDraw(c, 'off', next.id)}</div>` : ''}
    ${jump ? `<p>${esc(msg('setpreview.change', {song:jump.a, from:jump.from, to:jump.to}))}</p>` : ''}
    <button class="pri" data-open-set>${msg('setpreview.open')} ${icon('right')}</button>
  </section>`;
}
/* The Lesbrief chip (S97 P4): the teacher resends or checks the lesson link the evening before. Once a
   link of this set still works the chip sits beside Podium and Luisteren; a set without one keeps
   Lesbrief under ⋯ only. Read from the set's own GET (only for who may make lesbrieven). */
const briefs = new Map<number, { n: number; until: number } | null>();
const briefFailed = failGate();
function briefChip(c: SetDoc): string {
  if (!app.me || !may('lesbrief') || !c.id) return '';
  if (!briefs.has(c.id)) { if (briefFailed.mayTry(String(c.id))) void loadBrief(c.id); return '' }
  const b = briefs.get(c.id);
  if (!b) return '';
  const until = new Date(b.until * 1000).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
  return `<button class="sm" data-a="lesbrief" data-brief-chip data-tip="${esc(msg('setlist.lessonHint'))}">${icon('link')} ${esc(msg('setlist.lessonUntil', { date: until }))}</button>`;
}
async function loadBrief(id: number) {
  briefs.set(id, null);
  const r = await api<{ lesbrief?: { n: number; until: number } }>('GET', `/api/setlists/${id}`, undefined, true);
  // ROB-0: a failed read waits a while; drawMain asks again only after the backoff.
  if (!r.ok) { briefs.delete(id); briefFailed.fail(String(id)); return }
  briefFailed.ok(String(id));
  briefs.set(id, r.j.lesbrief ?? null);
  const slot = document.getElementById('lBrief');
  if (slot && cur?.id === id) slot.innerHTML = briefChip(cur);
}

function drawMain() {
  const m = $('lMain');
  if (!cur) {
    m.innerHTML = nextPreview() + `<div class="lempty"><akkoord-mascot follow></akkoord-mascot><p>${app.me ? msg('setlist.choose') : msg('setlist.band')}</p></div>`;
    head();
    return;
  }
  const c = cur;
  let n = 0;
  const fromEvent = setEvent();
  const day = whenOfSet(c, today(), fromEvent).day, logNow = !!app.me && (fromEvent > 0 || !!day && day <= today());
  const logButton = `<button data-a="played" data-tip="${esc(msg('setlist.playedHint'))}">${icon('check')} ${msg('setlist.played')}</button>`;
  const count = c.items.filter(i => i.song).length, ev = evOf(c), setAt = new Map(ev.sets.length > 1 ? ev.sets.map(s => [s.start, s] as const) : []);
  const last = ev.sets[ev.sets.length - 1];
  fillMin = L.targetOf(c.targets, last?.n ?? 1);
  const ro = bandReadonly(); // read-only band (S38): the fields read, an empty one is not shown
  m.innerHTML = `
    ${conflict ? `<div class="banner"><span>${msg('setlist.conflict')}</span>${compareTempos(c,conflict)}<span class="row"><button data-a="theirs">${msg('setlist.load')}</button><button data-a="mine">${msg('setlist.replace')}</button></span></div>` : ''}
    <div class="lhead">
      <input id="lName" class="lname"${ro ? ' readonly' : ''} value="${esc(c.name)}" placeholder="${esc(msg('setlist.nameHint'))}" aria-label="${esc(msg('setlist.name'))}">
      <div class="row">
        ${gigHtml(c, fromEvent)}
        <div class="lplay">
        <button class="pri" data-a="playall" data-tip="${esc(msg('setlist.stageHint'))}">${icon('play')} ${msg('songs.stage')}</button>
        ${app.me ? `<button data-a="listen" aria-label="${esc(msg('setlist.listen'))}" data-tip="${esc(msg('setlist.listenHint'))}">${icon('listen')} <span>${msg('set.listen')}<span class="listen-label">${msg('setlist.takes')}</span></span></button>` : ''}
        ${logNow ? logButton : ''}
        <button data-a="train" data-tip="${esc(msg('setlist.practiceHint'))}">${icon('repeat')} ${msg('rail.oefenen')}</button>
        <button data-a="options" aria-expanded="${optionsOpen}" aria-controls="lOptions">${optionsOpen ? msg('setlist.less') : msg('rail.more')} ${icon('down')}</button>
        <button class="pri lklaar" data-a="arrangedone" data-tip="${esc(msg('setlist.doneHint'))}">${icon('check')} ${msg('setlist.done')}</button>
        </div>
        <span id="lBrief" class="lbrief">${briefChip(c)}</span>
      </div>
      <div id="lOptions" ${optionsOpen ? '' : 'hidden'}>
        ${app.me && full() && c.id ? shareButton('data-a="delen"', '') : ''}
        ${app.me ? `<button data-a="discuss">${icon('chat')} ${msg('rail.overleg')}</button>${canPropose()&&c.id?`<button data-a="proposal">${icon('calendar')} ${msg('setlist.proposal')}</button>`:''}<button data-a="space">${icon('space')} ${msg('setlist.shareBand')}…</button>` : ''}
        ${logNow ? '' : logButton}
        ${app.me && full() && count ? `<button data-a="sources" data-tip="${esc(msg('setlist.sourcesHint'))}">${icon('link')} ${msg('setlist.sources')}</button>` : ''}
        ${app.me && may('lesbrief') && c.id ? `<button data-a="lesbrief" data-tip="${esc(msg('setlist.lessonHint'))}">${icon('link')} ${msg('setlist.lesson')}…</button>` : ''}
        <button data-a="print" data-tip="${esc(msg('setlist.printHint'))}">${msg('songs.print')}</button>
        ${app.me?.spotify && c.id ? `<button data-a="spotify" data-tip="${esc(msg('setlist.spotifyHint'))}">${icon('listen')} ${msg('setlist.spotify')}</button>` : ''}
        <button data-a="del" data-tip="${esc(msg('setlist.deleteHint'))}">${msg('setlist.delete')}</button>
      </div>
      ${count > 1 ? `<div class="vlwrap" id="lCurve">${curveHtml(c)}</div>` : ''}
      <p class="small">${esc(summaryText(ev, count))} · <span id="lState">${trial ? msg('setlist.tryState') : dirty ? msg('setlist.pending') : msg('setlist.saved')}</span> ${offBadge('set', c.id)}</p>
      ${c.id ? sharedPlaylistsHtml(c.id, c.rev) : ''}
    </div>
    ${changesHtml(c)}
    <div id="lRoles"></div>
    ${tryHtml()}
    <ol class="litems" id="lItems" aria-label="${esc(msg('setlist.order'))}">${(() => { const hs = transitions(c.items, factsOf), ps = M.places(c.items); return c.items.map((it, i) => { const p = ps[i]; n = p.n; const sl = setAt.get(i); return (sl ? setLineHtml(sl) : '') + hintHtml(hs[i], p.pos > 0) + (p.size > 1 && p.pos === 0 ? medleyHtml(c, p, n) : '') + rowHtml(it, i, n, fromEvent, p) }).join('') })() || `<li class="small pad">${msg('setlist.addBelow')}</li>`}</ol>
    <div class="ladd">
      <div class="lsearch"><input id="lAdd" placeholder="${esc(msg('setlist.find'))}" autocomplete="off" aria-label="${esc(msg('songs.addLabel'))}"><div id="lAddRes" class="lres" hidden></div></div>
      <button data-a="brk" data-tip="${esc(msg('setlist.breakHelp'))}">${icon('plus')} ${msg('context.pause')}</button>
    </div>
    <div class="lfill"><span data-tip="${esc(msg('setlist.fillHint'))}">${msg('setlist.fill')}</span>
      <input type="number" id="lFillMin" min="5" max="300" step="5" value="${fillMin}" aria-label="${esc(msg('setlist.minutes'))}"> min <button class="sm" data-a="fill">${msg('setlist.suggest')}</button></div>
    ${fillSugg ? `<div class="lsugg">${fillSugg.length ? fillSugg.map(f => `<button class="sm" data-add="${f.id}" data-tip="${esc(f.last ? msg('setlist.last',{day:fmtDate(f.last)}) : msg('setlist.never'))}">${icon('plus')} ${esc(f.title || msg('songs.untitled'))} <span class="small">${Math.floor(f.duration / 60)}:${String(f.duration % 60).padStart(2, '0')}</span></button>`).join('') + `<button class="sm" data-a="fillall">${msg('setlist.addAll')}</button>` : `<span class="small">${msg('setlist.nothing')}</span>`}<button class="sm" data-a="fillx" aria-label="${esc(msg('setlist.close'))}">${icon('x')}</button></div>` : ''}
    ${reserveHtml(c)}
    <p id="lMoveHelp" hidden>${msg('setlist.moveHint')}</p>`;
  fitCurve();
  if (trial) {
    // The added rows are marked; while trying, the set is read only (J11 §4: Terug or Toepassen first).
    for (const li of m.querySelectorAll<HTMLElement>('#lItems li[data-i]')) li.classList.toggle('tryadd', +li.dataset.i! >= trial.base.items.length && !trial.stale);
    for (const el of m.querySelectorAll<HTMLElement>('#lItems,.ladd,.lfill,.lsugg,#lName,#lDate,#lPlace')) el.inert = true;
  }
  $('vSets').querySelector('.setl')?.classList.toggle('trying', !!trial);
  if (c.id) fillShared(document.getElementById('lSpotify'), c.id);
  drawPoint();
  head();
  if (app.me&&count&&!dirty) roleSummary($('lRoles'),c.id,fromEvent||undefined);
}
// ---------- Achter de hand (W74, I15): the band's reserve list under every set ----------
const reserveSong = (id: number) => songOf(id);
const reserveRows = (c: SetDoc) => R.evening(reserveList, c, reserveSong, (a, b) => a.localeCompare(b, locale()));
const shortDate = (ms: number) => new Date(ms).toLocaleDateString(locale(), { day: 'numeric', month: 'short' });
/** When a song was last played, from the Gespeeld log (loaded once; the block redraws when it is there). */
function lastDays(): Map<number, string> | null {
  const log = cachedLog();
  // Draw again only once the log arrived: offline or failing, a redraw would ask again at once, without end.
  if (!log) { void playedLog().then(() => { if (cachedLog() && cur && !dirty) drawMain() }); return null }
  return lastPlayed(log);
}
/** A reserve song's facts: artist, key, tempo, length, who put it there (or "alleen vanavond") and, when long ago, the last time played. */
function reserveMeta(row: R.ReserveRow, last: Map<number, string> | null) {
  const s = songOf(row.song)!;
  const when = last?.get(row.song);
  const long = last && (!when || Date.parse(when + 'T12:00') <= Date.now() - STALE_MONTHS * 30.44 * 864e5);
  return [s.artist, s.key, s.tempo ? s.tempo + ' bpm' : '', s.duration ? clock(s.duration) : '',
    row.only ? msg('reserve.only') : row.by ? msg('reserve.by', { name: row.by, day: shortDate(row.at!) }) : '',
    long ? (when ? msg('reserve.longAgo', { day: shortDay(when) }) : msg('reserve.never')) : ''].filter(Boolean).join(' · ');
}
/** The block under the set: the evening's list (not counted in the length), what is left out tonight, Akkoord's suggestion and the add field. */
function reserveHtml(c: SetDoc): string {
  if (!app.me || !c.id) return '';
  const rows = reserveRows(c), left = R.leftOut(reserveList, c, reserveSong), can = bandWritable(), last = lastDays();
  const onSet = new Set(c.items.flatMap(it => it.song ? [it.song] : []));
  const sugg = can && last ? R.suggest(songs, new Set([...reserveList.map(m => m.song), ...rows.map(r => r.song)]), onSet, last, today()) : [];
  const list = rows.map(r => {
    const s = songOf(r.song)!;
    return `<li data-song="${r.song}"${r.only ? ' class="only"' : ''}><span class="tw"><a class="t" href="${esc(setSongPath(r.song, undefined, c.id, setEvent()))}"><i class="dot st-${s.status}" aria-hidden="true"></i><b>${esc(s.title || msg('songs.untitled'))}</b></a><span class="small lsub">${esc(reserveMeta(r, last))}</span></span>${can ? `<span class="lract"><button type="button" class="sm" data-r="toset" data-write data-tip="${esc(msg('reserve.toSetHint'))}">${icon('plus')} ${msg('reserve.toSet')}</button><button type="button" class="sm lrmore" data-r="more" data-write aria-haspopup="menu" aria-label="${esc(msg('reserve.more', { title: s.title || msg('songs.untitled') }))}">${icon('dots')}</button></span>` : ''}</li>`;
  }).join('');
  const leftLine = left.length ? `<p class="small lrleft">${msg('reserve.leftOut')} ${left.map(id => `<span class="lrl">${esc(songOf(id)?.title || msg('songs.untitled'))}${can ? ` <button type="button" class="sm" data-r="back" data-song="${id}" data-write>${msg('reserve.back')}</button>` : ''}</span>`).join(' ')}</p>` : '';
  const suggLine = sugg.length ? `<div class="lrsugg"><span class="small">${msg('reserve.suggest')}</span>${sugg.map(s => `<button type="button" class="sm" data-r="suggest" data-song="${s.id}" data-write data-tip="${esc(s.last ? msg('setlist.last', { day: fmtDate(s.last) }) : msg('setlist.never'))}">${icon('plus')} ${esc(s.title || msg('songs.untitled'))}<span class="small"> · ${esc(s.last ? shortDay(s.last) : msg('reserve.neverShort'))}</span></button>`).join('')}</div>` : '';
  return `<section class="lreserve" id="lReserve" aria-labelledby="lReserveH">
    <div class="lrhead"><h3 id="lReserveH">${icon('list')} ${msg('reserve.title')}${rows.length ? ` <span class="small">${tn('setlist.songs', rows.length)}</span>` : ''}</h3>${can ? `<button type="button" class="sm lredit" data-r="edit">${msg('reserve.edit')}</button>` : ''}</div>
    <p class="small lrnote">${msg(rows.length ? 'reserve.note' : 'reserve.empty')}</p>
    ${rows.length ? `<ul class="lrlist">${list}</ul>` : ''}
    ${leftLine}${suggLine}
    ${can ? `<div class="lradd"><div class="lsearch"><input id="lResAdd" data-write placeholder="${esc(msg('reserve.find'))}" autocomplete="off" aria-label="${esc(msg('reserve.find'))}"><div id="lResRes" class="lres" hidden></div></div><label class="lronly"><input type="checkbox" id="lResOnly" data-write> ${msg('reserve.onlyTonight')}</label></div>` : ''}
  </section>`;
}
function drawReserveResults() {
  const inp = document.getElementById('lResAdd') as HTMLInputElement | null, box = document.getElementById('lResRes');
  if (!inp || !box || !cur) return;
  const shown = new Set([...reserveRows(cur).map(r => r.song), ...cur.items.flatMap(it => it.song ? [it.song] : [])]);
  const q = inp.value.trim();
  const res = q ? songMatches(songs, q).filter(s => !shown.has(s.id)).slice(0, 8) : [];
  box.hidden = !res.length;
  box.innerHTML = res.map((s, i) => `<button type="button" data-r="pick" data-song="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || msg('songs.untitled'))}</b><span class="small">${esc([s.artist, s.key, statusLabel(s.status)].filter(Boolean).join(' · '))}</span></button>`).join('');
}
/** Put a song on the band's list or take it off (no revision: band data beside the song), with undo. */
async function reserveMark(id: number, on: boolean, undo = true) {
  const title = songOf(id)?.title || msg('songs.untitled'), before = reserveList;
  reserveList = on ? [...reserveList.filter(m => m.song !== id), { song: id, by: app.me?.name, at: Date.now() }] : reserveList.filter(m => m.song !== id);
  if (cur) drawMain();
  drawBandReserve();
  const r = await api(on ? 'PUT' : 'DELETE', `/api/setlists/reserve/${id}`);
  if (!r.ok) { reserveList = before; if (cur) drawMain(); drawBandReserve(); toast(msg('reserve.fail')); return }
  const text = msg(on ? 'reserve.added' : 'reserve.removed', { title });
  if (undo) undoToast(text, () => void reserveMark(id, !on, false)); else toast(text, 2500);
}
/** A reserve action under the set. Band list changes go to the band at once; the evening's changes are a change of the set (bandEdit, a revision). */
async function reserveAct(b: HTMLElement) {
  const c = cur;
  if (!c || trial) return;
  const id = Number(b.dataset.song ?? b.closest<HTMLElement>('[data-song]')?.dataset.song ?? 0), title = songOf(id)?.title || msg('songs.untitled');
  const onBand = reserveList.some(m => m.song === id);
  switch (b.dataset.r) {
    case 'edit': setArrange(true); drawMain(); document.getElementById('lReserve')?.scrollIntoView({ block: 'start' }); return;
    case 'toset':
      bandEdit(msg('reserve.toSetDone', { title }), c => { c.items.push({ song: id }) });
      void loadDocs([id]).then(() => { if (cur === c) drawMain() });
      return;
    case 'back': bandEdit(msg('reserve.backDone', { title }), c => { c.reserve = R.backTonight(c.reserve, id) }); return;
    case 'suggest': void reserveMark(id, true); return;
    case 'pick': {
      const only = (document.getElementById('lResOnly') as HTMLInputElement | null)?.checked;
      if (onBand || only) bandEdit(msg(onBand ? 'reserve.backDone' : 'reserve.tonightDone', { title }), c => { c.reserve = R.addTonight(c.reserve, id, onBand) });
      else void reserveMark(id, true);
      document.getElementById('lResAdd')?.focus();
      return;
    }
    case 'more': {
      const only = !onBand;
      openMenu([
        { label: msg('reserve.notTonight'), icon: 'x', hint: msg(only ? 'reserve.notTonightOnly' : 'reserve.notTonightHint'), run: () => bandEdit(msg('reserve.notTonightDone', { title }), c => { c.reserve = R.notTonight(c.reserve, id) }) },
        ...(only ? [] : [{ label: msg('reserve.offList'), icon: 'archive', hint: msg('reserve.offListHint'), danger: true, run: () => void reserveMark(id, false) }]),
      ], { anchor: b, align: 'end' }, title);
      return;
    }
  }
}

/**
 * The page's object header on a phone (objectpage.ts, U89): the set's name, its gig line (date · place · songs ·
 * minutes), back to where you came from (else Setlijsten), and ⋯ with everything that is not reading or playing,
 * grouped by step. From 701 px the header is not shown and the page keeps its own head and Meer row.
 */
function head() {
  const host = $('vSets').querySelector<HTMLElement>('.setl')!, c = cur;
  if (!c) { dropObjectHead(host); host.classList.remove('arrange'); return }
  const count = c.items.filter(i => i.song).length, ev = evOf(c);
  host.classList.toggle('arrange', arrange || !c.items.length);
  host.classList.toggle('can-done', arrange && !!c.items.length);
  objectHead(host, {
    title: c.name || msg('agenda.setlist'), back: '/setlijsten', backLabel: msg('rail.setlijsten'), more: sheetItems, moreLabel: msg('setlist.more'),
    sub: [...gigSub(c), tn('setlist.songs', count), count ? lenText(ev.music, ev.guessed) : ''].filter(Boolean).join(' · '),
  });
}
function setArrange(on: boolean) {
  arrange = on;
  if (!on) document.getElementById('lAddRes')?.setAttribute('hidden', '');
  head();
}
/** The ⋯ sheet: Spelen, Voorbereiden, Aanpassen, Delen, Samen, Beheren; each taps the page's own control where it has one. */
function sheetItems(): CtxItem[] {
  const c = cur;
  if (!c) return [];
  const out: CtxItem[] = [];
  // Gespeeld sits in the bottom bar on the day itself (or opened from the appointment); else here.
  const px = (a: string, ic: string, label?: string): CtxItem | null => {
    const el = document.querySelector<HTMLElement>(`#lMain ${a === 'played' ? '#lOptions ' : ''}[data-a=${a}]`);
    if (!el || gated(el)) return null;
    const it = proxyItem(el, label) as Exclude<CtxItem, '-'>;
    return it.lead ? it : { ...it, lead: undefined, icon: ic };
  };
  const group = (label: string, items: (CtxItem | null)[]) => { const xs = items.filter((x): x is CtxItem => !!x); if (xs.length) out.push({ label }, ...xs) };
  group(msg('setlist.play'), [px('played', 'check', msg('setlist.played'))]);
  group(msg('setlist.prepare'), [px('train', 'repeat', msg('rail.oefenen')), px('sources', 'link', msg('setlist.sources'))]);
  if (bandWritable()) group(msg('setlist.edit'), [
    px('proposal','calendar',msg('setlist.proposal')),
    { label: msg('setlist.arrange'), icon: 'move', hint: msg('setlist.arrangeHint'), on: arrange, run: () => setArrange(!arrange) },
    { label: msg('songs.addLabel'), icon: 'plus', run: () => { setArrange(true); const a = $<HTMLInputElement>('lAdd'); a.scrollIntoView({ block: 'center' }); a.focus() } },
    { label: msg('setlist.addBreak'), icon: 'pause', run: () => { setArrange(true); document.querySelector<HTMLElement>('#lMain [data-a=brk]')?.click() } },
    { label: msg('setlist.rename'), icon: 'pencil', run: () => { setArrange(true); const n = $<HTMLInputElement>('lName'); n.scrollIntoView({ block: 'center' }); n.focus() } },
    mayLink(c) && !gigOfSet(c.events, today()) ? { label: msg('setlist.linkGig'), icon: 'calendar', hint: msg('setlist.linkGigHint'), run: () => void linkGig(c) } : null,
    c.id ? { label: msg('setlist.copyAsNew'), icon: 'copy', hint: msg('setlist.copyAsNewHint'), run: () => void copyAsNew(c.id, c.name) } : null,
  ]);
  group(msg('setlist.share'), [px('delen', 'share', msg('delen.toGroup')), px('lesbrief', 'link', msg('setlist.lesson')), px('space', 'space', msg('setlist.shareBand')), px('spotify', 'listen', msg('setlist.spotify')), px('print', 'page', msg('songs.print'))]);
  group(msg('setlist.together'), [px('discuss', 'chat', msg('rail.overleg'))]);
  if (app.me && bandWritable()) group(msg('setlist.manage'), [{ label: msg('setlist.delete'), icon: 'x', hint: msg('setlist.keep'), danger: true, run: () => void confirmRemove(c) }]);
  return out;
}
async function removeSet(c: SetDoc) {
  const r = await api('DELETE', `/api/setlists/${c.id}`);
  if (!r.ok && r.status !== 404) { toast(msg('setlist.fail')); return } // 404: already gone
  removeStored(draftKey(c.id)); sets = sets.filter(s => s.id !== c.id); dirty = false; await openSet(null); toast(msg('setlist.deleted'));
}
async function confirmRemove(c: SetDoc) {
  if (!await modal({ title: msg('setlist.confirm'), icon: 'x', note: msg('setlist.confirmNote',{name:c.name || msg('setlist.this')}), ok: msg('setlist.delete') })) return;
  if (cur === c) await removeSet(c);
}
/** Lower case, no accents: "Café" finds "cafe". */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Every song that matches all typed words (title, artist, key, status), none cut off: the list scrolls.
 *  Klaar first, then alphabetical; songs already on the set last. Never a song on Niet meer (K38). */
export function songMatches(all: SongInfo[], q: string, onSet: (id: number) => boolean = () => false): SongInfo[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return all.filter(s => s.status !== 'nietmeer').filter(s => { const hay = fold([s.title, s.artist, s.key, statusLabel(s.status), s.status].join(' ')); return words.every(w => hay.includes(w)) })
    .sort((a, b) => (+onSet(a.id) - +onSet(b.id)) || (+(b.status === 'klaar') - +(a.status === 'klaar')) || a.title.localeCompare(b.title, locale()));
}
function drawResults() {
  const q = $<HTMLInputElement>('lAdd').value.trim();
  const res = songMatches(songs, q, id => !!cur?.items.some(it => it.song === id));
  const box = $('lAddRes');
  box.hidden = !res.length || document.activeElement !== $('lAdd');
  if (!box.hidden) {
    const field = $('lAdd').getBoundingClientRect();
    const area = box.closest('.setl')!.getBoundingClientRect();
    const above = field.top - area.top;
    const below = Math.min(area.bottom, visualViewport?.height ?? innerHeight) - field.bottom;
    box.classList.toggle('above', above > below);
    box.style.maxHeight = Math.min(340, Math.max(50, above, below) - 10) + 'px';
  }
  box.innerHTML = res.map((s, i) => `<button data-add="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || msg('songs.untitled'))}</b><span class="small">${esc([s.artist, s.key, statusLabel(s.status)].filter(Boolean).join(' · '))}${cur?.items.some(it => it.song === s.id) ? ' · '+msg('setlist.already') : ''}</span></button>`).join('');
}
function addSong(id: number) {
  if (!cur || trial) return;
  if (fillSugg) fillSugg = fillSugg.filter(f => f.id !== id);
  bandEdit(msg('setlist.added', { title: songOf(id)?.title || msg('songs.untitled') }), c => { c.items.push({ song: id }) });
  loadDocs([id]).then(drawMain);
  const a = $<HTMLInputElement>('lAdd'); a.focus(); drawResults();
}

async function entries(from = 0): Promise<SetEntry[]> {
  const c = cur!;
  // The set supplies the sounding key. A personal capo still applies to the shapes.
  const [, my] = await Promise.all([loadDocs(itemDocs(c.items)), app.me ? api<{ song: number; semis: number; capo: number | null }[]>('GET', '/api/myviews', undefined, true) : null]);
  return stageEntries(c, from, docs, my?.ok ? my.j : [], id => songOf(id)?.title);
}

interface MyView { song: number; semis: number; capo: number | null }
/** The evening's Achter de hand for the printed set (W84): by title as under the set, each song in the band's version with my own view, no gig key. */
async function reserveEntries(c: SetDoc): Promise<Extract<SetEntry, { kind: 'song' }>[]> {
  const ids = app.me && c.id ? reserveRows(c).map(r => r.song) : [];
  if (!ids.length) return [];
  const [, my] = await Promise.all([loadDocs(ids), api<MyView[]>('GET', '/api/myviews', undefined, true)]);
  const mine = new Map((my.ok ? my.j ?? [] : []).map(v => [v.song, { semis: v.semis, capo: v.capo ?? null }]));
  return ids.flatMap(id => {
    const d = docs.get(id);
    return d ? [{ kind: 'song' as const, id, rev: d.rev, title: songOf(id)?.title || msg('songs.untitled'), body: d.body, chords: d.sheet?.chords ?? [], transpose: 0, capo: null, note: '', mine: mine.get(id) }] : [];
  });
}
function stageEntries(c: SetDoc, from: number, docs: Map<number, SongDoc>, views: MyView[], title: (id:number) => string | undefined) {
  const mine = new Map(views.map(v => [v.song, { semis: v.semis, capo: v.capo ?? null }]));
  // A medley's songs run on from each other on stage (E88): no count-in, no wait.
  // Only when the song before it is on stage too (not when starting mid-medley).
  let prev = -2;
  return c.items.slice(from).flatMap((it,index): SetEntry[] => {
    const at = from + index;
    if (it.break) { prev = -2; return [{ kind: 'break', note: it.note ?? '' }] }
    const d = docs.get(it.version || it.song!);
    if (!d) { prev = -2; return [] }
    const join = M.runsOn(c.items, at) && prev === at - 1;
    prev = at;
    const head = M.places(c.items)[at];
    return [{ kind: 'song', id: it.song, version:it.version,rev:d.rev, bpm:it.bpm,occurrence:`${c.id}:${c.rev}:${at}`, title: title(it.song!) || msg('songs.untitled'), body: d.body, chords: d.sheet?.chords ?? [], transpose: it.transpose ?? 0, capo: it.capo ?? null, note: it.note ?? '', mine: mine.get(it.song!),
      ...(!it.version && it.gone ? { gone: it.gone.name } : {}), ...(join ? { join: true } : {}), ...(head.size > 1 && head.pos === 0 && M.nameOf(c.items, head) ? { medley: M.nameOf(c.items, head) } : {}) }];
  });
}

// Read the saved band version without opening the editor or touching its
// local drafts. All documents must resolve, including pinned arrangements.
export async function liveSong(id:number, version?:number){
  const [doc,views]=await Promise.all([
    api<SongDoc & {version_of?:number}>('GET','/api/songs/'+(version||id),undefined,true),
    api<MyView[]>('GET','/api/myviews',undefined,true),
  ]);
  if(!doc.ok || !views.ok || doc.j.id!==(version||id) || (version && doc.j.version_of!==id))return;
  const entry:Extract<SetEntry,{kind:'song'}>={
    kind:'song',id,version,rev:doc.j.rev,title:doc.j.title||msg('songs.untitled'),body:doc.j.body,
    chords:doc.j.sheet?.chords??[],transpose:0,capo:null,note:'',mine:views.j?.find(v=>v.song===id)
  };
  return entry;
}
export async function liveEntries(id: number, rev: number, current: () => boolean) {
  const r = await api<SetDoc>('GET', '/api/setlists/'+id, undefined, true);
  if (!current() || !r.ok || r.j.id !== id || r.j.rev !== rev) return;
  const ids = [...new Set(itemDocs(r.j.items))];
  const [results, my] = await Promise.all([
    batch(ids, key => api<SongDoc>('GET', '/api/songs/'+key, undefined, true), current),
    api<MyView[]>('GET', '/api/myviews', undefined, true)
  ]);
  if (!results || !current() || !my.ok || results.some(x => !x.ok)) return;
  const sheets = new Map(results.map((x, i) => [ids[i], x.j] as const));
  return stageEntries(r.j, 0, sheets, my.j ?? [], key => sheets.get(key)?.title);
}

// ---------- quick swaps on stage (E90) ----------
// Podium changes the set it plays: the next song swapped, pushed later or
// skipped. Each change is a save on the set's own revision (rule 4: base rev,
// a 409 is a conflict, never overwritten). Without a network the changed set
// waits on this device (one copy per set, on top of the revision Podium
// played) and goes to the band when the network returns; a conflict then
// becomes the set page's own draft with its usual choice.
export type StageSave = { rev: number; entries: SetEntry[]; queued: boolean } | { error: 'conflict' | 'song' | 'fail' };
interface StagePending { id: number; base: number; items: Item[]; name: string; date: string; place: string; targets?: number[]; reserve?: R.SetReserve }
const stageKey = (id: number) => `akkoord.set.stage.${owner()}.${id}`;
/** Song documents for swaps, kept for this page (the suggestions are fetched ahead so a swap works offline). */
const swapDocs = new Map<number, SongDoc>();
export async function prefetchSwap(ids: number[]) {
  await batch(ids.filter(id => !swapDocs.has(id)), async id => {
    const r = await api<SongDoc>('GET', '/api/songs/' + id, undefined, true);
    if (r.ok && r.j?.id === id) swapDocs.set(id, r.j);
  }, () => true);
}
/** The set Podium plays, as saved (or as changed on this device while offline) at revision rev. */
async function stageBase(id: number, rev: number): Promise<StagePending | 'conflict' | null> {
  const pending = load<StagePending | null>(stageKey(id), null);
  if (pending?.id === id && pending.base === rev) return pending;
  // A copy this page already has at that revision is enough: the save names its base, so a newer set is a 409, never overwritten.
  const known = (cur?.id === id && cur.rev === rev && !dirty ? cur : undefined) ?? sets.find(x => x.id === id && x.rev === rev);
  if (known) return { id, base: rev, items: known.items, name: known.name, date: known.date, place: known.place, targets: known.targets, reserve: known.reserve };
  const r = await api<SetDoc>('GET', '/api/setlists/' + id, undefined, true);
  if (r.ok && r.j?.id === id && r.j.rev === rev) return { id, base: rev, items: r.j.items, name: r.j.name, date: r.j.date, place: r.j.place, targets: r.j.targets, reserve: r.j.reserve };
  // Online and newer: someone changed the set. Offline the service worker's copy may be older: no decision then.
  return r.ok && r.j?.id === id && navigator.onLine && r.j.rev > rev ? 'conflict' : null;
}
/**
 * The evening's Achter de hand songs of the set Podium plays (W74): the band's
 * list with the set's own adds and leave-outs, minus its songs. Read when the
 * stage opens its swap section; an empty list when it cannot be read.
 */
export async function stageReserve(id: number, rev: number): Promise<number[]> {
  const [base, list, all] = await Promise.all([stageBase(id, rev), api<{ songs: R.ReserveMark[] }>('GET', '/api/setlists/reserve', undefined, true), songs.length ? songs : loadBandSongs() as Promise<SongInfo[]>]);
  if (!base || base === 'conflict') return [];
  if (list.ok) reserveList = list.j.songs ?? [];
  const index = songs.length ? songIndex : new Map(all.map(s => [s.id, s]));
  return R.evening(reserveList, base, id => index.get(id), (a, b) => a.localeCompare(b, locale())).map(r => r.song);
}
/** Write the changed set; a network failure keeps it on this device. */
async function stagePut(p: StagePending): Promise<{ rev: number } | 'conflict' | 'queued'> {
  const r = await api<SetDoc>('PUT', '/api/setlists/' + p.id, { name: p.name, date: p.date, place: p.place, items: p.items, targets: p.targets ?? [], rev: p.base }, true);
  if (r.ok) {
    removeStored(stageKey(p.id));
    const doc: SetDoc = { ...r.j, items: p.items };
    sets = sets.map(x => x.id === p.id ? { ...x, ...doc } : x);
    if (cur?.id === p.id && !dirty && !saving) { Object.assign(cur, doc); cur.reserve = doc.reserve; if ($('vSets').classList.contains('active')) { drawMain(); drawList() } }
    return { rev: r.j.rev };
  }
  if (r.status === 409) return 'conflict';
  store(stageKey(p.id), p);
  return 'queued';
}
/**
 * Change the set Podium plays (id at revision rev) with `change` on its items,
 * and rebuild the stage's entries from the ones it has (only a swapped-in song
 * needs its document). Returns the new revision and entries, or why not.
 */
export async function stageChange(id: number, rev: number, entries: SetEntry[], change: (items: Item[]) => Item[] | null): Promise<StageSave> {
  if (flushing) await flushing;
  const base = await stageBase(id, rev);
  if (base === 'conflict') return { error: 'conflict' };
  if (!base) return { error: 'fail' };
  const items = change(base.items.map(x => ({ ...x })));
  if (!items) return { error: 'fail' };
  // The documents Podium already has, keyed like stageEntries wants them.
  const sheets = new Map<number, SongDoc>(), views: MyView[] = [];
  for (const e of entries) if (e.kind === 'song' && e.id) {
    sheets.set(e.version || e.id, { id: e.version || e.id, rev: e.rev ?? 0, title: e.title, body: e.body, sheet: { chords: e.chords } });
    if (e.mine) views.push({ song: e.id, semis: e.mine.semis, capo: e.mine.capo });
  }
  for (const it of items) if (it.song && !sheets.has(it.version || it.song)) {
    const d = swapDocs.get(it.version || it.song) ?? (await api<SongDoc>('GET', '/api/songs/' + (it.version || it.song), undefined, true)).j;
    if (!d || d.id !== (it.version || it.song)) return { error: 'song' };
    sheets.set(d.id, d);
  }
  const next: StagePending = { ...base, items };
  const put = await stagePut(next);
  if (put === 'conflict') return { error: 'conflict' };
  const newRev = put === 'queued' ? rev : put.rev;
  const doc = { id, rev: newRev, name: base.name, date: base.date, place: base.place, items, updated_at: 0 } as SetDoc;
  return { rev: newRev, entries: stageEntries(doc, 0, sheets, views, key => sheets.get(key)?.title), queued: put === 'queued' };
}
/** Back online: every set changed on this device goes to the band; tells Podium the new revision. */
let flushing: Promise<void> | null = null;
export function flushStageChanges() {
  flushing ??= flushNow().finally(() => { flushing = null });
  return flushing;
}
async function flushNow() {
  if (!app.me || !navigator.onLine) return;
  const prefix = `akkoord.set.stage.${owner()}.`;
  for (const k of Object.keys(localStorage).filter(k => k.startsWith(prefix))) {
    const p = load<StagePending | null>(k, null);
    if (!p) { removeStored(k); continue }
    const put = await stagePut(p);
    if (put === 'queued') return;
    if (put === 'conflict') {
      // Someone changed the set meanwhile: the set page shows the usual choice (rule 4).
      removeStored(k);
      const known = sets.find(x => x.id === p.id);
      store(draftKey(p.id), { ...(known ?? {}), id: p.id, rev: p.base, name: p.name, date: p.date, place: p.place, items: p.items, targets: p.targets, updated_at: 0 });
      toast(msg('setlist.stageConflict'), 8000);
      continue;
    }
    dispatchEvent(new CustomEvent('akkoord-stage-saved', { detail: { id: p.id, base: p.base, rev: put.rev } }));
  }
}

export async function openSet(id: number | null, push = true) {
  listening.clear(); ++listenRequest;localRow=sharedRow=listenPlan=linkCue=undefined;
  const seq = ++opening;
  if (saving) await saving;
  if (seq !== opening) return;
  if (dirty && !conflict) await save();
  if (seq !== opening || (dirty && cur && !checkpoint(cur))) return;
  clearTimeout(saveT);
  dirty = false; conflict = null; fillSugg = null;
  if (trial && trial.id !== id) { if (!trial.kept && cur?.id === trial.id) { cur.items = clone(trial.base.items); cur.targets = clone(trial.base.targets) } trial = null }
  if (cur?.id !== id) { optionsOpen = false; arrange = false; openRows.clear() }
  cur = id ? sets.find(s => s.id === id) ?? null : null;
  if (id && !cur && app.me) {
    const r = await api<SetDoc>('GET', `/api/setlists/${id}`); if (seq !== opening) return;
    if (r.ok) cur = r.j;
    else if (isGone(r.status)) { if (push) history.pushState(null, '', `/setlijsten/${id}`); $('vSets').classList.remove('has-set'); drawList(); drawMain(); showGone('setlist'); return }
  }
  if (cur) markSeen(cur, true);
  if (cur && app.me) {
    const draft = load<SetDoc | null>(draftKey(cur.id), null);
    if (draft) {
      // The list may itself contain our in-memory edits. Compare against the server.
      const current = await api<SetDoc>('GET', `/api/setlists/${cur.id}`);
      if (seq !== opening) return;
      // The page went away while the save was on its way and the band holds it: forget the draft (M74).
      if (current.ok && draftSaved(draft, current.j)) { removeStored(draftKey(cur.id)); Object.assign(cur, current.j) }
      else {
        if (current.ok && draft.rev !== current.j.rev) conflict = current.j;
        Object.assign(cur, draft); dirty = true;
        if (!conflict) { const c = cur; saveT = window.setTimeout(() => { if (cur === c) void save() }, 600) }
      }
    }
  }
  if (cur && trial?.id === cur.id && !trial.stale) cur.items = clone(trial.after);
  if (cur && app.me && !trial) await tryRestore(cur);
  if (seq !== opening) return;
  if (push) history.pushState(null, '', cur ? `/setlijsten/${cur.id}` : '/setlijsten');
  document.title = `${cur ? cur.name || msg('agenda.setlist') : msg('rail.setlijsten')} · Akkoord`;
  $('vSets').classList.toggle('has-set', !!cur);
  drawList(); drawMain();
  // Opened: a newcomer's Begin hier on Vandaag drops "De set voor …" (startbegin.go).
  if (cur && app.me && full()) void api('POST', `/api/setlists/${cur.id}/seen`, undefined, true);
  if (cur) { await loadDocs(itemDocs(cur.items)); drawMain() }
  // From the date page's Achter de hand line (W74): the block under the set.
  if (cur && location.hash === '#lReserve') document.getElementById('lReserve')?.scrollIntoView({ block: 'start' });
}

function toggleRow(li: HTMLElement) {
  const i = +li.dataset.i!, open = !openRows.has(i);
  if (open) openRows.add(i); else openRows.delete(i);
  li.classList.toggle('open', open);
  li.querySelector('.led')?.toggleAttribute('hidden', !open);
  li.querySelector('[data-a=expand]')?.setAttribute('aria-expanded', String(open));
}
/**
 * One place up or down (buttons and arrow keys): saved for the band like any edit. A song
 * past a medley jumps the whole medley; inside a medley a song moves within it; `whole`
 * (the medley's line) moves the medley (E88). Returns where the row went, or -1.
 */
function moveRow(i: number, dir: -1 | 1, whole = false): number {
  const c = cur;
  if (!c) return -1;
  const r = M.step(c.items, i, dir, whole);
  if (!r) return -1;
  const open = openRows.has(i);
  openRows.clear(); if (open && !whole) openRows.add(r.at);
  c.items = r.items;
  queueSave(); drawMain();
  const live = document.getElementById('lLive');
  if (live) live.textContent = msg('setlist.position',{title:titleOf(c.items[r.at]), pos:r.at+1, total:c.items.length});
  return r.at;
}
/** Drag and drop (mouse, or the handle on a touch screen): one band edit with undo. A medley moves whole. */
function dropRow(f: number, to: number) {
  if (!cur || f === to) return;
  openRows.clear();
  bandEdit(msg('setlist.moved',{title:titleOf(cur.items[f])}), c => { c.items = M.drop(c.items, f, to) });
}

function bind() {
  const updateResults = () => { if (document.activeElement?.id === 'lAdd') drawResults() };
  window.visualViewport?.addEventListener('resize', updateResults);
  window.addEventListener('resize', updateResults);
  $('lNew').onclick = async () => {
    const r = await api<SetDoc>('POST', '/api/setlists', { name: '', items: [] });
    if (!r.ok) { toast(msg('setlist.createFail'), 5000, 'shake'); return }
    sets.unshift(r.j); await openSet(r.j.id); $('lName').focus();
  };
  $('lList').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (b) openSet(+b.dataset.id!) });
  const m = $('lMain');
  m.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (!cur) return;
    if (t.id === 'lName') { cur.name = t.value; queueSave() }
    if (t.id === 'lFillMin') fillMin = Math.max(5, Math.min(300, +t.value || 45));
    if (t.id === 'lAdd') drawResults();
    if (t.dataset.a === 'note') { cur.items[+t.closest<HTMLElement>('[data-i]')!.dataset.i!].note = t.value; queueSave() }
  });
  m.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement;
    // Vul aan tot is the last set's target (E89): kept with the set for the band.
    if (cur && t.id === 'lFillMin') {
      const n = evOf(cur).sets.at(-1)?.n ?? 1, v = Math.round(+t.value);
      if (v >= 5 && v <= 300 && v !== L.targetOf(cur.targets, n)) bandEdit(msg('setlist.targetSaved', { n, m: v }), c => { c.targets = L.withTarget(c.targets, n, v) });
      return;
    }
    if (cur && t.dataset.a === 'ver') {
      const i = +t.closest<HTMLElement>('[data-i]')!.dataset.i!, v = +t.value, it = cur.items[i];
      const name = vers.get(it.song!)?.find(x => x.id === v)?.name;
      bandEdit(msg('setlist.gigChange',{title:titleOf(it), change:v ? `${msg('setlist.version')} ${name}` : msg('setlist.versionGig')}), c => { const x = c.items[i]; if (v) x.version = v; else delete x.version; delete x.gone });
      void loadDocs(itemDocs(cur.items)).then(drawMain);
    }
    if (cur && t.dataset.a === 'capo') {
      const i = +t.closest<HTMLElement>('[data-i]')!.dataset.i!, v = t.value;
      bandEdit(msg('setlist.gigChange',{title:titleOf(cur.items[i]), change:v === '' ? msg('setlist.capoSong') : +v ? `capo ${v}` : msg('setlist.noCapo')}), c => { const it = c.items[i]; if (v === '') delete it.capo; else it.capo = +v });
    }
  });
  m.addEventListener('focusin', e => { if ((e.target as HTMLElement).id === 'lAdd') drawResults() });
  m.addEventListener('input', e => { if ((e.target as HTMLElement).id === 'lResAdd') drawReserveResults() });
  m.addEventListener('focusout', e => { if ((e.target as HTMLElement).id === 'lResAdd') setTimeout(() => { const b = document.getElementById('lResRes'); if (b && document.activeElement !== document.getElementById('lResAdd')) b.hidden = true }, 150) });
  m.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('#lResRes')) e.preventDefault() });
  m.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.id !== 'lResAdd' || e.key !== 'Enter') return;
    const first = document.querySelector<HTMLElement>('#lResRes [data-r=pick]');
    if (first) { e.preventDefault(); void reserveAct(first) }
  });
  m.addEventListener('focusout', e => { if ((e.target as HTMLElement).id === 'lAdd') setTimeout(() => { const b = document.getElementById('lAddRes'); if (b && document.activeElement !== $('lAdd')) b.hidden = true }, 150) });
  m.addEventListener('keydown', e => {
    const t = e.target as HTMLElement;
    if (t.id !== 'lAdd') return;
    const btns = [...document.querySelectorAll<HTMLElement>('#lAddRes [data-add]')], i = btns.findIndex(b => b.classList.contains('on'));
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const j = (i + (e.key === 'ArrowDown' ? 1 : btns.length - 1)) % btns.length; btns.forEach((b, k) => b.classList.toggle('on', k === j)); btns[j]?.scrollIntoView({ block: 'nearest' }) }
    if (e.key === 'Enter' && btns[i]) { e.preventDefault(); addSong(+btns[i].dataset.add!) }
  });
  m.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('#lAddRes')) e.preventDefault() });
  m.addEventListener('keydown', e => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('#lItems .hd');
    if (!h || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const i = +h.closest<HTMLElement>('[data-i]')!.dataset.i!, j = moveRow(i, e.key === 'ArrowUp' ? -1 : 1);
    if (j >= 0) document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] .hd`)?.focus();
  });
  // Touch: drag a row by its handle (HTML drag and drop is mouse-only on phones).
  m.addEventListener('pointerdown', e => {
    const h = (e.target as HTMLElement).closest<HTMLElement>('#lItems .hd');
    if (!h || e.pointerType === 'mouse') return;
    e.preventDefault();
    const from = +h.closest<HTMLElement>('[data-i]')!.dataset.i!;
    let to = from;
    h.setPointerCapture(e.pointerId);
    h.closest('li')!.classList.add('drag');
    const over = (ev: PointerEvent) => {
      const li = document.elementFromPoint(ev.clientX, ev.clientY)?.closest<HTMLElement>('#lItems li[data-i]');
      document.querySelectorAll('#lItems .over').forEach(x => x.classList.remove('over'));
      if (li) { to = +li.dataset.i!; li.classList.add('over') }
    };
    const end = (ev: PointerEvent) => {
      h.removeEventListener('pointermove', over); h.removeEventListener('pointerup', end); h.removeEventListener('pointercancel', end);
      document.querySelectorAll('#lItems .drag,#lItems .over').forEach(x => x.classList.remove('drag', 'over'));
      if (ev.type === 'pointerup') dropRow(from, to);
    };
    h.addEventListener('pointermove', over); h.addEventListener('pointerup', end); h.addEventListener('pointercancel', end);
  });
  m.addEventListener('click', async e => {
    const t = e.target as HTMLElement, c = cur;
    if (!c) {
      const preview = t.closest<HTMLElement>('#lNext');
      const target = t.closest<HTMLElement>('[data-pos],[data-open-set]');
      if (!preview || !target || e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      const id = Number(preview.dataset.next), pos = target.dataset.pos;
      await openSet(id);
      if (pos !== undefined) focusPosition(id, pos);
      return;
    }
    const res = t.closest<HTMLElement>('#lReserve [data-r]');
    if (res) { void reserveAct(res); return }
    const add = t.closest<HTMLElement>('[data-add]');
    if (add) { addSong(+add.dataset.add!); return }
    const b = t.closest<HTMLElement>('[data-a]');
    if (!b) {
      // A tap on the row itself (not its title, a field or a button) opens its controls.
      const row = t.closest<HTMLElement>('#lItems li[data-i]');
      if (row && !t.closest('a,input,select,label,button,.led,.listen-via')) toggleRow(row);
      return;
    }
    if (b.tagName === 'INPUT' || b.tagName === 'SELECT') return;
    const li = b.closest<HTMLElement>('[data-i]'), i = li ? +li.dataset.i! : -1, it = c.items[i];
    switch (b.dataset.a) {
      case 'expand': if (li) toggleRow(li); break;
      // A deleted pin (W69): open the row at its version choice.
      case 'pickver': if (li) { if (!openRows.has(i)) toggleRow(li); li.querySelector<HTMLElement>('.led select[data-a=ver]')?.focus() } break;
      // The key in the read row opens the row's controls with the half-tone step focused (U62).
      case 'keyopen': if (li) { if (!openRows.has(i)) toggleRow(li); li.querySelector<HTMLElement>('.led [data-a=up]')?.focus() } break;
      case 'grab': break;
      case 'tempo': {
        const original = factsOf(it.version || it.song!)?.tempo;
        const v = await modal({title: `Tempo · ${titleOf(it)}`, icon:'metro',
          note: msg('setlist.tempoHint',{pos:i+1,bpm:original ? ' ('+original+' bpm)' : ''}),
          field:{label:msg('setlist.bpm'), type:'number', optional:true, min:30, max:300, value:String(it.bpm ?? '')}, ok:msg('setlist.apply')});
        if (typeof v !== 'string') break;
        if (c!==cur || c.items[i]!==it) { toast(msg('setlist.changedPos')); break }
        const value = v ? Number(v) : undefined;
        if (value===it.bpm) break;
        bandEdit(msg('setlist.slotTempo',{title:titleOf(it), tempo:value ? value+' bpm' : msg('setlist.songTempo').toLocaleLowerCase(locale())}), () => {
          if (value) it.bpm=value; else delete it.bpm;
        });
        break;
      }
      case 'jump': {
        const link = m.querySelector<HTMLAnchorElement>(`#lItems li[data-i="${b.dataset.pos}"] a.t`);
        if(link){
          localRow={id:c.id,rev:c.rev,index:Number(b.dataset.pos)};
          emit('destination');drawPoint();
        }
        link?.focus({preventScroll:true}); link?.scrollIntoView({block:'center'}); break;
      }
      case 'options': {
        const open = b.getAttribute('aria-expanded') !== 'true';
        b.setAttribute('aria-expanded', String(open));
        optionsOpen = open;
        $('lOptions').hidden = !open;
        b.innerHTML = `${open ? msg('setlist.less') : msg('rail.more')} ${icon('down')}`;
        break;
      }
      case 'up': case 'dn': {
        const n = Math.max(-11, Math.min(11, (it.transpose ?? 0) + (b.dataset.a === 'up' ? 1 : -1)));
        bandEdit(msg('setlist.gigChange',{title:titleOf(it),change:n ? `${fmtSteps(n)} (${(k => k ? 'in ' + k : tn('setlist.steps', Math.abs(n)))(songOf(it.song)?.key ? transposeKey(songOf(it.song)!.key, n) : '')})` : msg('setlist.orig').toLocaleLowerCase(locale())}), c => { const x = c.items[i]; x.transpose = n; if (!x.transpose) delete x.transpose });
        // Keep focus on the step that was tapped: inline in the read row (wide) or in the open row.
        const inline = !!b.closest('.ktr');
        document.querySelector<HTMLElement>(`#lItems [data-i="${i}"] ${inline ? '.ktr' : '.led'} [data-a="${b.dataset.a}"]`)?.focus(); break;
      }
      case 'mvup': case 'mvdn': { const j = moveRow(i, b.dataset.a === 'mvup' ? -1 : 1); if (j < 0) return; const f = document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] [data-a="${b.dataset.a}"]`); (f && !(f as HTMLButtonElement).disabled ? f : document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] [data-a=expand]`))?.focus(); break }
      case 'rm': openRows.clear(); bandEdit(msg('setlist.removed',{title:titleOf(it)}), c => { c.items = M.remove(c.items, i) }); break;
      // From the set to Achter de hand (W74, I15 moment 7): off the set, onto the band's list with the member's name; no vote.
      case 'toreserve': {
        const id = it?.song;
        if (!id) break;
        openRows.clear();
        bandEdit(msg('reserve.moved', { title: titleOf(it) }), c => { c.items = M.remove(c.items, i); if (c.reserve?.skip?.includes(id)) c.reserve = R.backTonight(c.reserve, id) });
        if (!reserveList.some(m => m.song === id)) void reserveMark(id, true, false);
        break;
      }
      // A medley (E88): this song runs on from the one before it, or no longer (the medley splits here).
      case 'join': {
        const on = !it.join;
        bandEdit(msg(on ? 'setlist.joined' : 'setlist.unjoined', { title: titleOf(it) }), c => { c.items = M.setJoin(c.items, i, on) });
        document.querySelector<HTMLElement>(`#lItems [data-i="${i}"] [data-a=join]`)?.focus();
        break;
      }
      case 'medname': case 'medoff': case 'medup': case 'meddn': {
        const at = Number(b.closest<HTMLElement>('[data-med]')?.dataset.med ?? -1);
        if (!(at >= 0) || !c.items[at]) break;
        if (b.dataset.a === 'medup' || b.dataset.a === 'meddn') {
          const to = moveRow(at, b.dataset.a === 'medup' ? -1 : 1, true);
          if (to >= 0) document.querySelector<HTMLElement>(`#lItems [data-med="${to}"] [data-a=${b.dataset.a}]:not(:disabled), #lItems [data-med="${to}"] [data-a=medname]`)?.focus();
          break;
        }
        if (b.dataset.a === 'medoff') { openRows.clear(); bandEdit(msg('setlist.medleyGone'), c => { c.items = M.dissolve(c.items, at) }); break }
        const p = M.places(c.items)[at];
        const v = await modal({ title: msg('setlist.medleyName'), icon: 'merge', note: msg('setlist.medleyNameNote'),
          field: { label: msg('setlist.medleyName'), optional: true, value: M.nameOf(c.items, p) }, ok: msg('setlist.apply') });
        if (typeof v !== 'string' || c !== cur) break;
        if (M.places(c.items)[at]?.start !== at) { toast(msg('setlist.changedPos')); break }
        bandEdit(msg('setlist.medleyRenamed'), c => { c.items = M.rename(c.items, at, v) });
        break;
      }
      // A set's own target (E89): minutes, 45 unless changed; a band edit with undo.
      case 'target': {
        const n = Number(b.closest<HTMLElement>('[data-set]')?.dataset.set ?? 0);
        if (!n) break;
        const v = await modal({ title: msg('setlist.targetTitle', { n }), icon: 'flag', note: msg('setlist.targetNote'),
          field: { label: msg('setlist.minutes'), value: String(L.targetOf(c.targets, n)), type: 'number', min: 5, max: 300 }, ok: msg('setlist.apply') });
        if (typeof v !== 'string' || c !== cur) break;
        const mins = Math.round(+v);
        if (!(mins >= 5 && mins <= 300)) { toast(msg('setlist.targetRange')); break }
        bandEdit(msg('setlist.targetSaved', { n, m: mins }), c => { c.targets = L.withTarget(c.targets, n, mins) });
        document.querySelector<HTMLElement>(`#lItems li.lset[data-set="${n}"] [data-a=target]`)?.focus();
        break;
      }
      case 'brk': bandEdit(msg('setlist.breakAdded'), c => { c.items.push({ break: true }) }); break;
      // Podium plays the band's revision, so Samen can share it: an edit still waiting for its save goes first (M74).
      case 'play': { ++listenRequest; if (dirty && !conflict) await save(); if (c !== cur) break; const es = await entries(); const before=es.findIndex(x=>x.kind==='song' && x.occurrence===`${c.id}:${c.rev}:${i}`); if(before<0){toast(msg('setlist.unavailable'));break} playSet(es, before, undefined, !dirty && !conflict && es.length === c.items.length ? c : undefined); break }
      case 'playall': { ++listenRequest; if (dirty && !conflict) await save(); if (c !== cur) break; const es = await entries(); if (!es.length) toast(msg('setlist.noSongs')); else playSet(es, 0, undefined, !dirty && !conflict && es.length === c.items.length ? c : undefined); break }
      case 'space': void shareCard(b,'setlist',c.id,c.name); break;
      case 'proposal': void proposeChange({setlist:c.id}); break;
      case 'discuss': void discuss('setlist', c.id, c.name || msg('agenda.setlist')); break;
      case 'played': {
        const id = Number(new URLSearchParams(location.search).get('event'));
        let event: EventLike | undefined;
        if (id > 0) {
          const linked = await api<EventLike>('GET', '/api/planner/events/' + id);
          if (!linked.ok || linked.j.setlist !== c.id) { toast(msg('setlist.eventGone')); break }
          event = linked.j;
        }
        if (cur === c) await markPlayed({setlist:c, event});
        break;
      }
      // One place to practise a gig (UX §4ap): its group on Oefenen, the trainer one tap from there.
      case 'train': nav(setPracticePath(c.id, setEvent())); break;
      case 'sources': void openBulkSources({ title: c.name ? msg('agenda.setlist') + ' ' + c.name : msg('agenda.setlist'), ids: c.items.flatMap(x => x.song ? [x.version || x.song] : []) }); break;
      case 'fill': {
        const onSet = c.items.flatMap(x => x.song ? [x.song] : []);
        b.setAttribute('disabled', '');
        // The last set (E89): the fill adds to the end, so it fills the last set to that set's target.
        const lastSet = evOf(c).sets.at(-1);
        fillSugg = await suggestFill(fillMin, onSet, lastSet?.sec ?? 0, new Set(reserveRows(c).map(r => r.song)));
        drawMain(); break;
      }
      // Alles toevoegen adds many rows at once: a trial first (J11 §3 row 36).
      case 'fillall': if (fillSugg?.length) await tryFill(c, fillSugg.map(f => f.id)); break;
      case 'tryapply': void tryApply(); break;
      case 'tryback': tryBack(); break;
      case 'tryretry': void tryRetry(); break;
      case 'fillx': fillSugg = null; drawMain(); break;
      case 'listenlink': {
        if (!it?.song || !listening.has(it)) break;
        const doc = docs.get(it.version || it.song);
        if (!doc) break;
        // Replacing a take queue emits a deferred state change. It must not
        // clear the cue belonging to the new player.
        ++listenRequest;
        listenPlan=undefined;
        playSetLink({key:'b'+it.song, song:it.song, version:it.version, body:doc.body, bpm:it.bpm, occurrence:`${c.id}:${c.rev}:${i}`,
          rev:doc.rev, editable:false, transpose:it.transpose ?? 0}, Number(b.dataset.linkIndex));
        localRow = {id:c.id,rev:c.rev,index:i};
        linkCue={player:following(),row:localRow};
        drawPoint(); emit('setcue');
        break;
      }
      case 'listen': {
        // One entry per performance, including repeated songs in different keys.
        // Capo changes the fingering only.
        const entries = c.items.filter(it => !!it.song);
        const request = ++listenRequest, rev = serial;
        const current = () => request === listenRequest && c === cur && rev === serial && $('vSets').classList.contains('active');
        const r = await listenSongs(entries.map(it => it.song!), entries.map(it => it.transpose ?? 0), current);
        if (!r || !current()) break;
        const took = entries.map((_, i) => r.items.some(x => x.occurrence === String(i)));
        // Whole songs through the member's own Spotify (E41): only when it can
        // play them here, and only as the member's own choice for this run.
        const ways = await wholeSongs() ? listenOptions(took, entries.map(it => spotifyTrack(it) >= 0)) : [];
        if (!current()) break;
        if (!ways.length) { startListen(c, entries, r, took.map(t => t ? 'take' : '')); break }
        listenMenu(b, ways, o => { if (current()) startListen(c, entries, r, o.order) });
        break;
      }
      case 'lesbrief': briefs.delete(c.id); void openLesbrief(c); break;
      case 'linkgig': void linkGig(c); break;
      case 'delen': if (c.id) {
        // Naar de groepsapp (E11): the set's name, date, place and size, with
        // its group link (M21): order, keys, lengths and scat sheets without sign-in.
        const total = c.items.reduce((a, it) => a + duration(it.song), 0);
        void shareSet(c.id, setLine({ name: c.name, ...whenPick(c), songs: c.items.filter(i => i.song).length, minutes: total ? Math.round(total / 60) : 0 }), `${c.name || msg('agenda.setlist')} · Akkoord`);
      } break;
      case 'spotify': if (c.id) void openSpotifyPlaylist('setlist', c.id); break;
      case 'print': { const [es, gig, res] = await Promise.all([entries(), gigOf(c), reserveEntries(c)]); printSet(c.name, () => whenLine(c).filter(Boolean).join(' · '), es, c.id ?? undefined, gig, res); break }
      case 'del': arm(b, msg('setlist.really'), () => void removeSet(c)); break;
      case 'arrangedone': setArrange(false); break;
      case 'theirs': if (conflict) { removeStored(draftKey(c.id)); Object.assign(c, conflict); c.reserve = conflict.reserve; conflict = null; dirty = false; drawMain(); drawList() } break;
      case 'mine': if (conflict) {
        const other = conflict;
        if ([...c.items,...other.items].some(x=>x.bpm) && !await modal({title:msg('setlist.overwrite'),note:msg('setlist.overwriteHint'),ok:msg('setlist.saveMine')})) break;
        if (other!==conflict || c!==cur) break;
        c.rev = conflict.rev; conflict = null; checkpoint(c); await save(); drawMain() } break;
    }
  });
  // Drag to reorder.
  let from = -1;
  m.addEventListener('dragstart', e => { const li = (e.target as HTMLElement).closest<HTMLElement>('[data-i]'); if (!li) return; from = +li.dataset.i!; li.classList.add('drag'); e.dataTransfer!.effectAllowed = 'move' });
  m.addEventListener('dragover', e => { const li = (e.target as HTMLElement).closest<HTMLElement>('#lItems [data-i]'); if (li && from >= 0) { e.preventDefault(); document.querySelectorAll('#lItems .over').forEach(x => x.classList.remove('over')); li.classList.add('over') } });
  m.addEventListener('drop', e => {
    const li = (e.target as HTMLElement).closest<HTMLElement>('#lItems [data-i]');
    if (!li || from < 0 || !cur) return;
    e.preventDefault();
    const to = +li.dataset.i!, f = from;
    from = -1;
    dropRow(f, to);
  });
  m.addEventListener('dragend', () => { from = -1; document.querySelectorAll('#lItems .drag,#lItems .over').forEach(x => x.classList.remove('drag', 'over')) });
  $('lBack').onclick = () => openSet(null);
  // Right click (long press) on a row: the row's actions in one place.
  const act = (i: number, a: string) => document.querySelector<HTMLElement>(`#lItems [data-i="${i}"] [data-a="${a}"]`)?.click();
  onCtx(m, t => {
    const li = t.closest<HTMLElement>('#lItems [data-i]'); if (!li || !cur) return null;
    const c = cur, i = +li.dataset.i!, it = c.items[i], n = c.items.length;
    const move = (top: boolean) => { openRows.clear(); bandEdit(msg('setlist.moved',{title:titleOf(it)}), c => { c.items = M.toEnd(c.items, i, top) }) };
    const p = M.places(c.items)[i], first = p.start === 0, last = p.end === n;
    const items: CtxItem[] = [];
    if (it.song) items.push({ label: msg('setlist.playHere'), icon: 'play', run: () => act(i, 'play') },
      { label: msg('context.song'), icon: 'open', run: () => { nav(setSongPath(it.song!, it.version, c.id, setEvent(), it.gone?.id)) } },
      ...(bandReadonly() ? [] : [
      ...(may('beheer') ? [{ label: msg('context.assign'), icon: 'people', hint: learnOwners[it.song!]?.length ? msg('setlist.current', {names: learnOwners[it.song!].join(', ')}) : undefined,
        run: () => void assignSong(it.song!, titleOf(it)).then(async () => { await loadLearnOwners(); drawMain() }) }] : []),
      { label: msg('setlist.raise'), icon: 'up', run: () => act(i, 'up') }, { label: msg('setlist.lower'), icon: 'down', run: () => act(i, 'dn') }, '-' as const]));
    if (bandReadonly()) return items.length ? items : null; // read-only band (S38): only playing and opening
    // A medley moves whole; a break or a repeat goes after it, never inside (E88).
    if (it.song && M.canJoin(c.items, i)) items.push({ label: msg(it.join ? 'setlist.medleyUnjoin' : 'setlist.medleyJoin'), icon: 'merge', hint: msg(it.join ? 'setlist.joinOffHint' : 'setlist.joinHint'), run: () => act(i, 'join') }, '-');
    items.push({ label: msg('setlist.moveUp'), icon: 'up', off: first, run: () => move(true) },
      { label: msg('setlist.moveDown'), icon: 'down', off: last, run: () => move(false) },
      { label: msg('setlist.after'), icon: 'pause', run: () => { openRows.clear(); bandEdit(msg('setlist.breakAfter', { title: titleOf(it) }), c => { c.items = M.insertAfterSlot(c.items, i, { break: true }).items }) } });
    if (it.song) items.push({ label: msg('setlist.double'), icon: 'copy', run: () => { openRows.clear(); bandEdit(msg('setlist.again',{title:titleOf(it)}), c => { c.items = M.insertAfterSlot(c.items, i, { ...it }).items }) } });
    items.push('-', { label: msg('setlist.remove'), icon: 'x', danger: true, run: () => act(i, 'rm') });
    return items;
  });
  onCtx($('lList'), t => {
    const b = t.closest<HTMLElement>('[data-id]'); if (!b) return null;
    const id = +b.dataset.id!;
    return [{ label: msg('set.open'), icon: 'open', run: () => openSet(id) },
      { label: msg('songs.stage'), icon: 'play', run: () => openSet(id).then(() => document.querySelector<HTMLElement>('#lMain [data-a="playall"]')?.click()) },
      { label: msg('songs.print'), icon: 'page', run: () => openSet(id).then(() => document.querySelector<HTMLElement>('#lMain [data-a="print"]')?.click()) },
      ...(bandWritable() ? [{ label: msg('setlist.copyAsNew'), icon: 'copy', hint: msg('setlist.copyAsNewHint'), run: () => void copyAsNew(id, sets.find(x => x.id === id)?.name ?? '') }] : [])];
  });
}

export function setBusy(id?:number){
  return !!(dirty || saving || conflict || trial || (id && (load<SetDoc|null>(draftKey(id),null) || load<unknown>(trialKey(id),null))));
}
function focusPosition(id: number, pos: string) {
  if (cur?.id !== id || !/^\d+$/.test(pos)) return;
  const row = document.querySelector<HTMLElement>(`#lItems li[data-i="${pos}"] a.t`);
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

export async function showSets(id: number | null, following?:()=>boolean) {
  await refresh();
  if(following && !following())return;
  openRows.clear();
  if (id !== (cur?.id ?? null) || !cur) await openSet(id, false);
  else {
    // Deleting a version marks its saved pins gone (W69), including while we were on the sheet.
    const latest = sets.find(s => s.id === id);
    if (!dirty && !saving && !trial && latest && latest.rev > cur.rev) cur = latest;
    await loadDocs(itemDocs(cur.items)); drawList(); drawMain();
  }
  if (id && location.hash.startsWith('#set-')) focusPosition(id, location.hash.slice(5));
  // The bell's full lesbrief inbox (S98 P5): the setlist with its Lesbrief panel open.
  if (id && cur?.id === id && new URLSearchParams(location.search).get('lesbrief')==='1') {
    history.replaceState(null,'','/setlijsten/'+id);
    void openLesbrief(cur);
  }
  if (id && cur?.id === id && new URLSearchParams(location.search).get('delen')==='1') {
    history.replaceState(null,'','/setlijsten/'+id);
    if (!optionsOpen) document.querySelector<HTMLElement>('#lMain [data-a=options]')?.click();
    document.querySelector<HTMLElement>('#lMain [data-a=space]')?.click();
  }
}
export function initSets() {
  document.head.append(Object.assign(document.createElement('style'), { id: 'setPhoneCss', textContent: PHONE_CSS + CURVE_CSS }));
  installStaffCss();
  let fitT = 0;
  addEventListener('resize', () => { clearTimeout(fitT); fitT = window.setTimeout(fitCurve, 150) });
  bind();
  onPlayer(e=>{if(e==='state'&&(listenPlan||linkCue))queueMicrotask(listenStep)});
  on('me', () => { ++opening; clearTimeout(saveT); trial = null; dirty = false; conflict = null; localRow=sharedRow=listenPlan=linkCue=undefined; cur = null; sets = []; songs = []; songIndex.clear(); docs.clear(); vers.clear(); drawList(); drawMain() });
  addEventListener('online', () => { if (dirty) void save(); void flushStageChanges(); if (trial) drawTry() });
  addEventListener('offline', () => { if (trial) drawTry() });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && trial && !trial.saving && $('vSets').classList.contains('active') && !document.querySelector('dialog[open],.ctx,.pop')) { e.preventDefault(); tryBack() } });
  on('me', () => { if (app.me) void flushStageChanges() });
  addEventListener('beforeunload', e => { if (dirty && cur && !checkpoint(cur)) e.preventDefault() });
  const pull = async (changed?:Event|string) => {
    if (document.hidden || !app.me || !$('vSets').classList.contains('active')) return;
    await refresh(); drawList();
    if (trial) return; // a trial keeps its rows; a newer set is met at Toepassen (409)
    if (!cur) { drawMain(); return }
    const fresh = sets.find(s => s.id === cur!.id);
    if (fresh && fresh !== cur && JSON.stringify(fresh.events ?? []) !== JSON.stringify(cur.events ?? [])) { cur.events = fresh.events; if (!dirty) drawMain() }
    if (cur && changed!=='setlists' && !dirty && !saving && !$('lMain').contains(document.activeElement)) { await loadDocs(itemDocs(cur.items)); drawMain() }
    if (dirty || saving || !cur) return;
    const r = await api<SetDoc>('GET', `/api/setlists/${cur.id}`);
    if (r.ok && cur && r.j.id === cur.id && r.j.rev > cur.rev && !dirty && !saving) { Object.assign(cur, r.j); cur.reserve = r.j.reserve; markSeen(cur, false); await loadDocs(itemDocs(cur.items)); drawMain(); drawList() }
  };
  addEventListener('visibilitychange', pull);
  onLive(e => { if (e.type === 'changed' && (e.topic === 'setlists' || e.topic === 'songs' || e.topic === 'planner')) pull(e.topic) });
}

/* The setlist on a phone (U89, UX "Object pages on a phone"): the object header replaces the top bar, the back
   button and the name field; the set's appointment (S52) is in the header line and, as a link, under the order; the running order comes first, readable at arm's length, with the
   duration strip and the save state under it; Podium and Luisteren (and Gespeeld on the day) stick to the bottom. Everything else is in ⋯.
   "Volgorde aanpassen" (.arrange, also for an empty set) shows the name field, the handles, the add row and the row's
   move and remove, with Klaar at the bottom. From 701 px nothing here applies. */
const PHONE_CSS = `
/* Setlijsten by date (M19): the search over the list, the group heads. */
#lFind{display:block;width:100%;box-sizing:border-box;min-height:44px;margin:0 0 12px;font-size:16px}
#lGroups h3:first-child{margin-top:2px}
.setl #lTry{flex-wrap:wrap;margin:0 0 8px;border:1px solid color-mix(in srgb,#d9a400 50%,transparent);border-radius:10px}
#lTry .tryt{flex:1 1 12em;min-width:0;order:2}
#lTryBack{order:1}
#lTry .pri{order:3}
#lTry button{min-height:40px}
.setl.trying #lItems{outline:3px solid color-mix(in srgb,#d9a400 55%,transparent);outline-offset:2px;border-radius:10px}
.litems>li.tryadd{background:color-mix(in srgb,#d9a400 14%,var(--card));box-shadow:inset 4px 0 0 #d9a400}
@media(max-width:600px){#lTry{gap:6px;padding:6px}#lTry .tryt{order:0;flex-basis:100%;font-size:13px;line-height:1.3}#lTry .trywhat{display:none}#lTry button{min-height:44px;padding-inline:10px;white-space:nowrap}#lTryBack{flex:0 0 auto}#lTry .pri{flex:1 1 auto}#lTry .tryRetry{white-space:normal;line-height:1.2}}
@media (pointer:coarse){#lTry button{min-height:44px}} /* COH-12: the same targets for a finger at any width */
.lplay .lklaar{display:none}
/* A medley (E88): one numbered line above its songs, which hang under it on one accent bar. */
.litems>li.lmed{display:grid;grid-template-columns:subgrid;align-items:center;column-gap:8px;background:color-mix(in srgb,var(--acc) 7%,var(--card));border-left:4px solid var(--acc);border-bottom-left-radius:0}
.litems>li.lmed .mt{display:flex;align-items:center;gap:6px;min-width:0;flex-wrap:wrap}
.litems>li.lmed .mt b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.litems>li.lmed .medact{display:inline-flex;align-items:center;gap:6px;margin-left:auto}
.litems>li.lmed .lmeta{justify-content:flex-end}
.litems>li.lhint.med{border-left:4px solid var(--acc);margin-top:-3px;padding-left:10px}
.litems>li.med{border-left:4px solid var(--acc);border-top-left-radius:0;border-bottom-left-radius:0;margin-top:-3px}
.litems>li.med.med-end{border-bottom-left-radius:10px}
.litems>li.lset{background:none;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:12px 2px 4px;margin-top:6px}
.litems>li.lset:first-child{margin-top:0;padding-top:2px}
.litems>li.lset .st{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;min-width:0}
.litems>li.lset b{font-size:15px}
.litems>li.lset .sdur{font-variant-numeric:tabular-nums;font-weight:600}
.litems>li.lset .starget{min-height:28px}
.litems>li.lset .sv{display:inline-flex;align-items:center;gap:4px;font-size:13px;color:var(--mut)}
.litems>li.lset .sv.ok{color:var(--ok)}
.litems>li.lset .sv:is(.long,.short){color:var(--maybe)}
.litems>li.lset .sv .ic{width:14px;height:14px}
.litems>li.lset .sg{font-size:12.5px;color:var(--mut);font-style:italic}
.litems>li.lset .stargt{display:none;font-size:13px;color:var(--mut)}
.litems .ljoin[aria-pressed=true]{border-color:var(--acc);background:color-mix(in srgb,var(--acc) 12%,var(--card))}
.lhead:has(.vlwrap){grid-template-columns:minmax(0,1fr)}
/* The set's appointment (S52): one link, the gig's one home. */
.lgig{display:inline-flex;align-items:center;gap:8px;min-height:40px;flex:1 1 260px;min-width:0;flex-wrap:wrap}
a.lgig{flex-wrap:nowrap;padding:6px 12px;border:1px solid var(--line);border-radius:10px;background:var(--card);color:inherit;text-decoration:none;font-weight:600;cursor:pointer;flex:0 1 auto}
a.lgig:hover{border-color:var(--acc)}
a.lgig span{min-width:0;flex:0 1 auto;overflow-wrap:anywhere}
/* Day, time and place each stay whole: a narrow link wraps between them, never inside one (S69). */
a.lgig .lgp{display:inline-block;max-width:100%}
a.lgig>.ic:first-child{color:var(--acc)}
a.lgig>.ic:last-child{color:var(--mut);width:16px;height:16px}
.lchanged{display:flex;align-items:flex-start;gap:8px;margin:4px 0 8px;padding:8px 12px;border-radius:10px;background:color-mix(in srgb,var(--acc) 9%,var(--card));max-width:1200px}
.lchanged>.ic{flex:none;margin-top:2px;color:var(--acc)}
/* Achter de hand (W74): the band's reserve under the set, quieter than the set (dashed edge), never counted in its length. */
.lreserve{max-width:1200px;margin:14px 0 8px;padding:10px 12px;border:1px dashed var(--line);border-radius:12px;background:color-mix(in srgb,var(--card) 55%,transparent)}
.lreserve .lrhead{display:flex;align-items:center;gap:8px;justify-content:space-between}
.lreserve h3{display:flex;align-items:center;gap:6px;margin:0;font-size:15px}
.lreserve h3 .ic{width:18px;height:18px;color:var(--mut)}
.lreserve h3 .small{font-weight:500;color:var(--mut)}
.lreserve .lredit{display:none}
.lreserve .lrnote{margin:4px 0 6px;color:var(--mut)}
.lrlist{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.lrlist>li{display:flex;align-items:center;gap:8px;min-height:48px;padding:4px 8px;border-radius:10px;background:var(--card)}
.lrlist>li.only{box-shadow:inset 3px 0 0 var(--acc)}
.lrlist .tw{flex:1 1 auto;min-width:0;display:flex;flex-direction:column}
.lrlist .t{display:flex;align-items:center;gap:6px;color:inherit;text-decoration:none;min-width:0}
.lrlist .t b{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.lrlist .lsub{color:var(--mut);overflow-wrap:anywhere}
.lrlist .lract{display:inline-flex;gap:6px;flex:none}
.lrlist .lract button{min-height:40px}
.lrleft{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin:8px 0 0}
.lrleft .lrl{display:inline-flex;align-items:center;gap:4px;text-decoration:line-through;text-decoration-color:var(--mut)}
.lrleft .lrl button{text-decoration:none;min-height:32px}
.lrsugg{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:8px}
.lradd{display:flex;flex-wrap:wrap;align-items:center;gap:6px 12px;margin-top:8px}
.lradd .lsearch{flex:1 1 220px;max-width:420px}
.lradd input[type=text],.lradd #lResAdd{width:100%;min-height:40px;box-sizing:border-box}
.lronly{display:inline-flex;align-items:center;gap:6px;font-size:13px;min-height:40px}
.litems .led .toreserve{white-space:nowrap}
/* Achter de hand on Setlijsten (M44): the band's list under the sets, quiet like under a set, folded to its count. */
.lbandres{margin:12px 8px 8px;padding:8px 10px;border:1px dashed var(--line);border-radius:12px;background:color-mix(in srgb,var(--card) 55%,transparent)}
.lbandres[hidden]{display:none}
.lbandres summary{display:flex;align-items:center;min-height:44px;cursor:pointer;list-style:none}
.lbandres summary::-webkit-details-marker{display:none}
.lbandres summary::after{content:"";margin-left:auto;width:8px;height:8px;border:solid var(--mut);border-width:0 2px 2px 0;transform:rotate(45deg);transition:transform .15s}
.lbandres details[open] summary::after{transform:rotate(-135deg)}
.lbandres h3{display:flex;align-items:center;gap:6px;margin:0;font-size:15px}
.lbandres h3 .ic{width:18px;height:18px;color:var(--mut)}
.lbandres h3 .small{font-weight:500;color:var(--mut)}
.lbandres .lrnote{margin:2px 0 6px;color:var(--mut)}
.lbandres details{border-top:0;padding-top:0;margin-top:0}
.lbandres h3{flex-wrap:wrap;row-gap:0}
.lbandres h3 .small{white-space:nowrap}
.lbandres .lrlist>li button{flex:none;width:44px;min-width:44px;min-height:44px;padding:0;justify-content:center}
.lbandres .lsearch{position:relative;margin-top:8px}
.lbandres #lBandAdd{width:100%;min-height:44px;box-sizing:border-box}
@media(max-width:700px){
  #vSets:has(.setl>.objhead) #lBack{display:none}
  .setl:has(>.objhead){display:flex;flex-direction:column;padding-bottom:0}
  .setl>.objhead{margin:-8px -10px 4px;top:-8px;padding-inline:8px}
  .setl:has(>.objhead) #lMain{flex:1 0 auto;display:flex;flex-direction:column}
  .setl:has(>.objhead) #lMain>*{order:3}
  .setl:has(>.objhead) :is(.lhead,.lhead>.row){display:contents}
  .setl:has(>.objhead) .banner{order:0}
  /* The appointment's day, time and place stand in the header; its link sits under the order, so the
     running order keeps its five rows at 360 (U89). The changes line, when there is one, stays on top. */
  .setl:has(>.objhead) #lMain>.lchanged{order:1;margin-bottom:6px}
  .setl:has(>.objhead) #lGig{order:5;margin:8px 0}
  .setl:has(>.objhead).arrange #lGig{order:1;margin:0 0 6px}
  .setl:has(>.objhead) a.lgig{min-height:44px;width:100%;justify-content:flex-start}
  .setl:has(>.objhead) a.lgig>.ic:last-child{margin-left:auto}
  .setl:not(.arrange) .lgig.none .lgigadd{display:none}
  .setl:has(>.objhead) #lName{order:1;margin-bottom:6px;flex:none;min-height:44px}
  .setl:has(>.objhead) #lItems{order:2}
  .setl:has(>.objhead) #lTry{order:2;top:44px}
  .setl:has(>.objhead) :is(.ladd,.lfill,.lsugg){order:4;margin-bottom:8px}
  .setl:has(>.objhead) .vlwrap{order:5}
  .setl:has(>.objhead) #lReserve{order:4;margin-top:10px}
  /* Read mode (S43): the reserve reads; changing it is in Volgorde aanpassen, one tap away on Aanpassen. */
  .setl:not(.arrange) .lreserve :is(.lract,.lrleft button,.lrsugg,.lradd){display:none}
  .setl:not(.arrange) .lreserve .lredit{display:inline-flex;min-height:40px}
  .lrlist .lract button{min-height:44px}
  .lradd #lResAdd{min-height:44px}
  .setl:has(>.objhead) .lhead>p{order:6;margin:6px 0}
  .setl:has(>.objhead) #lOptions,.setl:has(>.objhead) .lplay [data-a=options]{display:none}
  .setl:has(>.objhead) .lplay{order:99;margin-top:auto;position:sticky;bottom:0;z-index:5;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);grid-template-columns:none;gap:8px;
    margin-inline:-10px;padding:8px 10px calc(8px + var(--safe-b,0px));background:var(--bg);border-top:1px solid var(--line)}
  main.player-float .setl:has(>.objhead) .lplay{bottom:var(--player-overlap,0px)}
  .setl:has(>.objhead) .lplay button{min-height:48px;font-size:16px;white-space:nowrap;width:auto;padding:0 10px}
  /* Oefenen for this gig beside Podium and Luisteren (K29); on the day itself Gespeeld takes its place (Oefenen stays in ⋯). */
  .setl:has(>.objhead) .lplay:has([data-a=played]) [data-a=train]{display:none}
  /* Keep the longer practice and listening labels legible on a phone. */
  html:not(:lang(nl)) .setl:has(>.objhead) .lplay button{padding-inline:4px;white-space:normal;overflow-wrap:anywhere;hyphens:auto}
  html:lang(fr) .setl:has(>.objhead) .lplay [data-a=train]{font-size:14px}
  html:lang(fr) .setl:has(>.objhead) .lplay [data-a=train] .ic{display:none}
  .setl.can-done .lplay>:not(.lklaar){display:none}
  .setl.can-done .lplay .lklaar{display:inline-flex}
  /* Read mode: number, title, key, tempo and length; notes under the title. */
  .setl:not(.arrange) :is(#lName,.ladd,.lfill,.lsugg){display:none}
  .setl:not(.arrange) .litems{grid-template-columns:1.4em minmax(0,1fr) auto;column-gap:8px}
  .setl:not(.arrange) .litems :is(.hd,.lx){display:none}
  .setl:not(.arrange) .litems .led :is(.mv,.rm){display:none}
  .setl:not(.arrange) .litems>li.lmed .medact{display:none}
  .litems>li.lmed{min-height:44px;padding:6px 8px}
  .litems>li.lset .starget{min-height:40px;padding-inline:10px}
  .setl:not(.arrange) .litems>li.lset .starget{display:none}
  .setl:not(.arrange) .litems>li.lset .stargt{display:inline}
  .setl:not(.arrange) .litems>li[data-i]{min-height:52px;padding:6px 8px}
  .setl:not(.arrange) .litems .n{font-size:16px}
  .setl:not(.arrange) .litems .t b{font-size:17px;line-height:22px}
  .setl:not(.arrange) .litems .lsub{font-size:14px}
  .setl:not(.arrange) .litems .lmeta .key{font-size:16px}
}
@media (pointer:coarse){.setl:has(>.objhead) a.lgig{min-height:44px}.setl:has(>.objhead) #lName{min-height:44px}.lrlist .lract button{min-height:44px}.lradd #lResAdd{min-height:44px}.litems>li.lmed{min-height:44px}} /* COH-12: the same targets for a finger at any width */
`;
