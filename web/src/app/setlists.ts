import { t as msg } from './i18n.ts';
import { openSpotifyPlaylist } from './spotify.ts';
import { showGone, isGone } from './gone.ts';
import { shareCard } from './spaceshare.ts';
import { roleSummary } from './songroles.ts';
import { canPropose, proposeChange } from './changeproposal.ts';
import { discuss } from './overleg.ts';
import { batch } from './batch.ts';
import { objectHead, dropObjectHead, proxyItem } from './objectpage.ts';
// Setlijsten: ordered songs and breaks for a gig or rehearsal. Each item can
// be transposed or capo'd for this gig only; the song itself never changes.
// Play goes through the whole set on stage; print makes one bundle.

import { $, modal, esc, api, emit, app, full, load, store, owner, removeStored, toast, undoToast, arm, on, onCtx, nav, type CtxItem, may } from './core.ts';
import { openBulkSources } from './bulkbronnen.ts';
import { openLesbrief } from './lesbrief.ts';
import { onLive } from './live.ts';
import { offBadge } from './offline.ts';
import { icon } from './icons.ts';
import { agendaTabs } from './tiers.ts';
import { avatarStack, type AvMember } from './avatar.ts';
import { loadBandSongs, playSet, printSet, type SetEntry } from './songs.ts';
import { listenSet, playSetLink, type Shown } from './follow.ts';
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
import { biggestChange, silhouette, nextDated, layout as curveLayout, draw as curveDraw, legend as curveLegend, CURVE_CSS, type CurveItem } from './setcurve.ts';
import { installStaffCss, motion } from './staff.ts';
import type { Candidate } from './sethints.ts';

interface Item { bpm?:number; song?: number; version?: number; break?: boolean; transpose?: number; capo?: number; note?: string }
interface SetDoc { timing?: Record<number, {tempo?: string; duration?: string}>; id: number; name: string; rev: number; date: string; place: string; items: Item[]; updated_at: number }
interface SongInfo { rev:number; id: number; title: string; artist: string; key: string; status: string; versions?: number }
type VerName = { id: number; name: string; band: boolean; old?: number }
interface SongDoc { title?: string; id: number; rev:number; body: string; sheet: { chords: Grip[] } | null }

let sets: SetDoc[] = [];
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
  const [r, ms] = await Promise.all([api<Record<string, string[]>>('GET', '/api/leerlijsten/liedjes', undefined, true), api<AvMember[]>('GET', '/api/members', undefined, true)]);
  learnOwners = r.ok ? r.j : {};
  if (ms.ok) roster = new Map(ms.j.map(m => [m.name, m]));
}
const learnFaces = (song?: number) => {
  const who = song ? learnOwners[song] ?? [] : [];
  if (!who.length) return '';
  const text = 'op leerlijst van ' + who.join(', ');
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

function listenLine(it: Item) {
  if (!it.song || !listening.has(it)) return '';
  const d = docs.get(it.version || it.song);
  const links = linkSources(d && parseSong(d.body).meta.link);
  const via = listening.get(it);
  // Nothing to play yet: Bronnen opens at Koppelen to link a source.
  const path = '/liedjes/' + it.song + '?bronnen=' + (via ? '1' : 'koppelen') + (it.version ? '&amp;versie=' + it.version : '');
  const buttons = links.map((l,i) => `<button type="button" class="sm" data-a="listenlink" data-link-index="${i}">${icon('listen')} ${l.label}${links.length>1?' '+(i+1):''} afspelen</button>`).join('');
  return `<div class="listen-via small"><strong>${via ? 'In de rij · ' + via : links.length ? 'Los afspelen · geen bandtake' : 'Geen opname of afspeellink'}</strong>
    ${it.transpose ? `<span>Setlijst ${fmtSteps(it.transpose)} · Opnames van de band volgen de setlijst. YouTube en Spotify blijven in de oorspronkelijke toonsoort.</span>` : ''}
    ${buttons || `<a href="${path}">Bronnen</a>`}</div>`;
}
let fillMin = 45, fillSugg: Candidate[] | null = null; // "vul aan tot N minuten"
const hintHtml = (hs: string[]) => hs.length ? `<li class="lhint">${hs.map(h => `<span>${icon('warn')} ${esc(h)}</span>`).join('')}</li>` : '';

let songIndex = new Map<number, SongInfo>();
const songOf = (id?: number) => id ? songIndex.get(id) : undefined;
const STATUS: Record<string, string> = { suggestie: 'Suggestie', uitzoeken: 'Uitzoeken', oefenen: 'Oefenen', klaar: 'Klaar', nietmeer: 'Niet meer' };
const fmtDate = (d: string) => d ? new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : '';

// ---------- data ----------
async function refresh() {
  if (!app.me) { sets = []; return }
  const [r, s] = await Promise.all([api<SetDoc[]>('GET', navigator.onLine ? '/api/setlists?timing=1' : '/api/setlists'), loadBandSongs(), loadLearnOwners()]);
  if (r.ok) sets = r.j;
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
  const multi = [...new Set(ids)].filter(id => (songOf(id)?.versions ?? 0) > 1 && !vers.has(id));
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
  if (!c) return;
  dirty = true; ++serial; drawPoint(); drawList(); clearTimeout(saveT);
  saveT = window.setTimeout(() => { if (cur === c) void save() }, delay);
  $('lState').textContent = checkpoint(c) ? 'Niet opgeslagen…' : 'Lokale kopie mislukt. Houd de pagina open.';
}
async function save() {
  if (saving) return saving;
  if (!cur || !dirty || conflict || !app.me) return;
  clearTimeout(saveT);
  const c = cur, version = serial, key = draftKey(c.id), snapshot = JSON.stringify(c);
  $('lState').textContent = 'Opslaan…';
  const request = api<SetDoc>('PUT', `/api/setlists/${c.id}`, { name: c.name, date: c.date, place: c.place, items: c.items, rev: c.rev });
  saving = request.then(() => {});
  const r = await request;
  saving = null;
  if (cur !== c) return;
  if (r.ok) {
    c.rev = r.j.rev; c.updated_at = r.j.updated_at;
    if (version !== serial) { queueSave(0); return }
    if (JSON.stringify(load(key, null)) === snapshot) removeStored(key);
    dirty = false; $('lState').textContent = 'Opgeslagen voor de band.'; drawList();
    roleSummary($('lRoles'),c.id,Number(new URLSearchParams(location.search).get('event'))||undefined);
  } else if (r.status === 409) { conflict = r.j.current; drawMain() }
  else {
    queueSave(5000);
    $('lState').textContent = checkpoint(c) ? 'Lokaal bewaard. Ik probeer het opnieuw.' : 'Opslaan mislukt. Houd de pagina open.';
  }
}

/** A band change to the open setlist with an undo toast: undo saves the items as they were (a new rev). */
function bandEdit(label: string, change: (c: SetDoc) => void) {
  const c = cur;
  if (!c) return;
  const before = JSON.stringify(c.items);
  change(c); const after=JSON.stringify(c.items); queueSave(); drawMain();
  undoToast(label, () => {
    if (cur !== c) { toast('Kan niet meer: een andere setlijst is open.'); return }
    if (JSON.stringify(c.items)!==after) { toast('De setlijst is intussen gewijzigd.'); return }
    c.items = JSON.parse(before); queueSave(); drawMain(); toast('Ongedaan gemaakt.', 2500);
  });
}
const titleOf = (it?: Item) => (it?.song ? songOf(it.song)?.title || 'Liedje' : 'Pauze');

// ---------- list ----------
function drawList() {
  $('lList').innerHTML = app.me
    ? (sets.length ? `<ul>${sets.map(s => `<li><button data-id="${s.id}" class="${cur?.id === s.id ? 'cur' : ''}"><b>${esc(s.name || 'Naamloos')}${offBadge('set', s.id, true)}</b><span class="small">${esc([fmtDate(s.date), s.place, `${s.items.filter(i => i.song).length} liedjes`].filter(Boolean).join(' · '))}</span>${silhouette(curveItems(s, true))}</button></li>`).join('')}</ul>`
      : `<p class="small pad">Nog geen setlijsten. Een setlijst is de volgorde van de liedjes voor een optreden of repetitie. Begin er een met <b>Nieuwe setlijst</b>.</p>`)
    : '<p class="small pad">Setlijsten zijn van de band. Meld je aan met een uitnodiging (Band).</p>';
  $('lNew').hidden = !app.me;
}

// ---------- one setlist ----------
/** "Am", or "Am → Bm" when this gig moves it. */
function keyFor(it: Item) {
  const s = songOf(it.song);
  if (!s?.key) return '';
  return it.transpose ? `${esc(s.key)} → <b>${esc(transposeKey(s.key, it.transpose))}</b>` : esc(s.key);
}
const clock = (sec: number) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');
/** Rows whose controls are open, by position. A reorder or another setlist closes them. */
const openRows = new Set<number>();
/** One row of the running order: read first (number, title, key, tempo,
 *  duration, whose Leerlijst it is on), its controls one tap away. */
function rowHtml(it: Item, i: number, n: number) {
  const name = it.break ? 'Pauze' : titleOf(it), open = openRows.has(i);
  const handle = `<button type="button" class="hd" data-a="grab" aria-label="Verplaatsen: ${esc(name)}" aria-describedby="lMoveHelp" data-tip="Slepen, of pijltjes omhoog en omlaag">${icon('move')}</button>`;
  const toggle = `<button type="button" class="lx" data-a="expand" aria-expanded="${open}" aria-controls="lEd${i}" aria-label="Aanpassen: ${esc(name)}" data-tip="Toonsoort, capo, versie, notitie, verplaatsen">${icon('down')}</button>`;
  const move = `<span class="mv"><button data-a="mvup" aria-label="Omhoog" data-tip="Eén plek omhoog"${i === 0 ? ' disabled' : ''}>${icon('up')}</button><button data-a="mvdn" aria-label="Omlaag" data-tip="Eén plek omlaag"${i === (cur?.items.length ?? 1) - 1 ? ' disabled' : ''}>${icon('down')}</button></span>`;
  const rm = `<button data-a="rm" class="rm" data-tip="Van de setlijst halen (het liedje blijft bestaan)">${icon('x')} Weghalen</button>`;
  const note = `<label class="lnote"><span class="vh">Notitie</span><input data-a="note" value="${esc(it.note ?? '')}" placeholder="${it.break ? 'Pauze, bv. 15 min' : 'Notitie, bv. drumtrack'}"></label>`;
  const noteLine = it.note ? `<span class="lnoteline">${esc(it.note)}</span>` : '';
  if (it.break) return `<li class="brk${open ? ' open' : ''}" draggable="true" data-i="${i}">${handle}<span class="n"></span><span class="t">${it.note ? (/^pauze/i.test(it.note.trim()) ? esc(it.note) : 'Pauze · ' + esc(it.note)) : 'Pauze'}</span>${toggle}
    <div class="led" id="lEd${i}"${open ? '' : ' hidden'}>${note}${move}${rm}</div></li>`;
  const s = songOf(it.song);
  const tr = it.transpose ?? 0;
  const vs = vers.get(it.song!) ?? [];
  const sec = duration(it.song);
  const ver = vs.length > 1 || it.version ? `<label class="cp ver" data-tip="Welke versie van het liedje op dit optreden. Bandversie: volgt wat de band als bandversie kiest.">versie <select data-a="ver"><option value="">bandversie${(n => n ? ` (${esc(n)})` : '')(vs.find(v => v.band)?.name)}</option>${vs.filter(v => !v.band && (!v.old || v.id === it.version)).map(v => `<option value="${v.id}"${it.version === v.id ? ' selected' : ''}>${esc(v.name)}</option>`).join('')}</select></label>` : '';
  const status = s ? `<i class="dot st-${s.status}" aria-hidden="true"></i><span class="vh">${STATUS[s.status] ?? ''}</span>` : '';
  return `<li class="${open ? 'open' : ''}" draggable="true" data-i="${i}">${handle}<span class="n">${n}</span>
    <span class="tw"><span class="tl"><a class="t" href="/liedjes/${it.song}" data-tip="Open het liedje">${status}<b>${esc(s?.title || 'Verwijderd liedje')}</b></a>${learnFaces(it.song)}</span><span class="small lsub">${esc(s?.artist ?? '')}${it.version ? ` · <span class="vertag">${icon('branch')}${esc(vs.find(v => v.id === it.version)?.name ?? 'versie')}</span>` : ''}${noteLine ? (s?.artist || it.version ? ' · ' : '') + noteLine : ''}</span></span>
    <span class="lmeta"><span class="ktr" data-tip="Halve toon voor dit optreden, voor de hele band"><button type="button" data-a="dn" aria-label="Halve toon omlaag voor dit optreden: ${esc(s?.title || 'liedje')}">−½</button><button type="button" data-a="up" aria-label="Halve toon omhoog voor dit optreden: ${esc(s?.title || 'liedje')}">+½</button></span><button type="button" class="key slotKey" data-a="keyopen" aria-controls="lEd${i}" data-tip="Toonsoort bij dit optreden; tik om te transponeren">${keyFor(it) || '<span class="small">–</span>'}${it.capo ? ` <span class="small">capo ${it.capo}</span>` : ''}</button>${tempoButton(it)}<span class="dur" data-tip="Duur">${sec ? clock(sec) : '–:–'}</span></span>${toggle}
    <div class="led" id="lEd${i}"${open ? '' : ' hidden'}>
      <span class="tr" data-tip="Voor dit optreden transponeren, voor de hele band; het liedje zelf blijft zoals het is. Op het podium volgt de opname deze toonsoort. Je eigen capo bepaalt de grepen."><button data-a="dn" aria-label="Halve toon omlaag voor dit optreden">−½</button><b data-tip="${tr ? `${Math.abs(tr)} halve ${Math.abs(tr) === 1 ? 'toon' : 'tonen'} ${tr > 0 ? 'hoger' : 'lager'}` : 'Originele toonsoort'}">${tr ? fmtSteps(tr) : 'orig'}</b><button data-a="up" aria-label="Halve toon omhoog voor dit optreden">+½</button></span>
      ${ver}<label class="cp" data-tip="Capo voor dit optreden (de grepen schuiven mee)">capo <select data-a="capo"><option value="">liedje</option>${[0, 1, 2, 3, 4, 5, 6, 7].map(c => `<option value="${c}"${it.capo === c ? ' selected' : ''}>${c === 0 ? 'geen' : c}</option>`).join('')}</select></label>
      ${note}<button data-a="play" data-tip="Op het podium, vanaf dit liedje">${icon('play')} Vanaf hier</button>${move}${rm}
      <p class="small lcolhelp">Toonsoort, capo en tempo gelden voor dit optreden en voor de hele band; het liedje zelf blijft zoals het is.</p></div>${listenLine(it)}</li>`;
}
function tempoButton(it:Item) {
  const song = factsOf(it.version || it.song!)?.tempo;
  const bpm = it.bpm ?? song;
  const source = it.bpm ? 'Settempo' : song ? 'Liedtempo' : 'Tempo onbekend';
  return `<button type="button" class="slotTempo" data-a="tempo" data-custom="${!!it.bpm}" aria-haspopup="dialog" aria-label="${source}${bpm ? ' '+bpm+' BPM' : ''} wijzigen" data-tip="${source}. Alleen voor deze plek op de setlijst.">${it.bpm?'Set · ':''}${bpm ?? '–'} bpm</button>`;
}
function compareTempos(c:SetDoc, other:SetDoc) {
  if (![...c.items,...other.items].some(it=>it.bpm)) return '';
  const list = (s:SetDoc) => s.items.map((it,i)=>`<li>${i+1}. ${esc(titleOf(it))}${it.break?'':' · '+(it.bpm ? it.bpm+' bpm' : 'liedtempo')}${it.version?' · '+esc(vers.get(it.song!)?.find(v=>v.id===it.version)?.name || 'versie '+it.version):''}</li>`).join('');
  return `<details><summary>Volgorde en tempo’s vergelijken</summary><div class="row"><div>Jouw invoer<ul>${list(c)}</ul></div><div>Nu bij de band<ul>${list(other)}</ul></div></div></details>`;
}
/** Het verloop (J53-1): the set as a tempo map, replacing the duration strip. The set tempo wins over the
 *  song's; a song without one stays neutral. Each block links to the song, as the row's title does. */
function curveItems(c: SetDoc, preview = false): CurveItem[] {
  return c.items.map((it, pos) => {
    if (it.break) return { pos, brk: true, note: it.note };
    const id = it.version || it.song, s = songOf(it.song);
    const raw = id && preview ? c.timing?.[id] : undefined;
    const f = id && !raw ? factsOf(id) : null;
    return { pos, song: it.song, title: s?.title || 'Liedje', key: s?.key ? (it.transpose ? transposeKey(s.key, it.transpose) : s.key) : '',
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
  const next = nextDated(sets, today());
  if (!next || !app.me || !matchMedia('(min-width:1100px)').matches) return '';
  const items = curveItems(next, true);
  const c = curveLayout(items, Math.max($('lMain').clientWidth, 56 * items.length + 20));
  const jump = biggestChange(items);
  return `<section id="lNext" data-next="${next.id}">
    <div class="small">${msg('setpreview.next')} · ${esc([fmtDate(next.date), next.place].filter(Boolean).join(' · '))}</div>
    <h2>${esc(next.name || 'Naamloos')}</h2>
    ${c.blocks.length ? `<div class="vlwrap">${curveLegend(c)}${curveDraw(c, 'off', next.id)}</div>` : ''}
    ${jump ? `<p>${esc(msg('setpreview.change', {song:jump.a, from:jump.from, to:jump.to}))}</p>` : ''}
    <button class="pri" data-open-set>${msg('setpreview.open')} ${icon('right')}</button>
  </section>`;
}
function drawMain() {
  const m = $('lMain');
  if (!cur) {
    m.innerHTML = nextPreview() + `<div class="lempty"><akkoord-mascot follow></akkoord-mascot><p>${app.me ? 'Kies een setlijst of maak een nieuwe.' : 'Setlijsten zijn van de band.'}</p></div>`;
    head();
    return;
  }
  const c = cur;
  let n = 0;
  const fromEvent = Number(new URLSearchParams(location.search).get('event'));
  const logNow = !!app.me && (fromEvent > 0 || !!c.date && c.date <= today());
  const logButton = `<button data-a="played" data-tip="Vastleggen wat jullie echt speelden">${icon('check')} Gespeeld</button>`;
  const total = c.items.reduce((a, it) => a + duration(it.song), 0), known = c.items.filter(it => it.song && duration(it.song)).length, count = c.items.filter(i => i.song).length;
  m.innerHTML = `
    ${conflict ? `<div class="banner"><span>Iemand anders heeft deze setlijst intussen aangepast.</span>${compareTempos(c,conflict)}<span class="row"><button data-a="theirs">Hun versie laden</button><button data-a="mine">Mijn versie erover</button></span></div>` : ''}
    <div class="lhead">
      <input id="lName" class="lname" value="${esc(c.name)}" placeholder="Naam, bv. Café de Zon" aria-label="Naam van de setlijst">
      <div class="row">
        <input type="date" id="lDate" value="${esc(c.date)}" aria-label="Datum" data-tip="Datum van het optreden of de repetitie">
        <input id="lPlace" value="${esc(c.place)}" placeholder="Plaats" aria-label="Plaats">
        <div class="lplay">
        <button class="pri" data-a="playall" data-tip="Alle liedjes achter elkaar op het podium; pijltjes of tikken bladeren door, aan het eind naar het volgende liedje">${icon('play')} Podium</button>
        ${app.me ? `<button data-a="listen" aria-label="Luisteren: band-takes" data-tip="De opnames van de band achter elkaar beluisteren: per liedje de referentie-take (zonder referentie: de nieuwste take), in de speler onderin. Per liedje zie je wat speelt en welke links je apart kunt openen.">${icon('listen')} <span>Luisteren<span class="listen-label">: band-takes</span></span></button>` : ''}
        ${logNow ? logButton : ''}
        <button data-a="train" data-tip="Naar Oefenen: wat jij voor dit optreden nog moet afvinken, met Grepen oefenen erbij">${icon('repeat')} Oefenen</button>
        <button data-a="options" aria-expanded="${optionsOpen}" aria-controls="lOptions">${optionsOpen ? 'Minder' : 'Meer'} ${icon('down')}</button>
        <button class="pri lklaar" data-a="arrangedone" data-tip="Klaar met aanpassen: terug naar de setlijst om te lezen">${icon('check')} Klaar</button>
        </div>
      </div>
      <div id="lOptions" ${optionsOpen ? '' : 'hidden'}>
        ${app.me ? `<button data-a="discuss">${icon('chat')} Overleg</button>${canPropose()&&c.id?`<button data-a="proposal">${icon('calendar')} Voorstel met deadline</button>`:''}<button data-a="space">${icon('space')} Met andere band delen…</button>` : ''}
        ${logNow ? '' : logButton}
        ${app.me && full() && count ? `<button data-a="sources" data-tip="Zoekt voor alle liedjes op deze setlijst de ontbrekende Spotify, Deezer en MusicBrainz, liedje voor liedje. Je kijkt alles na voor er iets bewaard wordt.">${icon('link')} Bronnen aanvullen</button>` : ''}
        ${app.me && may('beheer') && c.id ? `<button data-a="lesbrief" data-tip="Voor de leerlingen en ouders van je lesband, zonder account: tijden, plaats, akkoorden per instrument en je oefenopnames. Nooit songteksten of namen.">${icon('link')} Lesbrief…</button>` : ''}
        <button data-a="print" data-tip="Overzicht en alle liedjes in één keer afdrukken (met de transpose en capo van deze setlijst)">Afdrukken</button>
        ${app.me?.spotify && c.id ? `<button data-a="spotify" data-tip="Deze setlijst als afspeellijst in je eigen Spotify (niet op je profiel), in deze volgorde. Nog een keer werkt dezelfde lijst bij.">${icon('listen')} Naar Spotify</button>` : ''}
        <button data-a="del" data-tip="Setlijst verwijderen (de liedjes blijven)">Verwijderen</button>
      </div>
      ${count > 1 ? `<div class="vlwrap" id="lCurve">${curveHtml(c)}</div>` : ''}
      <p class="small">${count} liedje${count === 1 ? '' : 's'}${total ? ` · ongeveer ${Math.round(total / 60)} min${known < count ? ` (van ${known} met een Duur:)` : ''}` : ''} · <span id="lState">${dirty ? 'Niet opgeslagen…' : 'Opgeslagen voor de band.'}</span> ${offBadge('set', c.id)}</p>
    </div>
    <div id="lRoles"></div>
    <ol class="litems" id="lItems" aria-label="Volgorde">${(() => { const hs = transitions(c.items, factsOf); return c.items.map((it, i) => hintHtml(hs[i]) + rowHtml(it, i, it.song ? ++n : 0)).join('') })() || '<li class="small pad">Nog leeg. Voeg hieronder liedjes toe.</li>'}</ol>
    <div class="ladd">
      <div class="lsearch"><input id="lAdd" placeholder="Liedje toevoegen… (titel, artiest of toonsoort)" autocomplete="off" aria-label="Liedje toevoegen"><div id="lAddRes" class="lres" hidden></div></div>
      <button data-a="brk" data-tip="Een pauze tussen twee sets">${icon('plus')} Pauze</button>
    </div>
    <div class="lfill"><span data-tip="Stelt Klaar-liedjes voor die lang niet gespeeld zijn, tot de set zo lang is (met de Duur: van elk liedje)">Vul aan tot</span>
      <input type="number" id="lFillMin" min="5" max="300" step="5" value="${fillMin}" aria-label="Minuten"> min <button class="sm" data-a="fill">Voorstellen</button></div>
    ${fillSugg ? `<div class="lsugg">${fillSugg.length ? fillSugg.map(f => `<button class="sm" data-add="${f.id}" data-tip="${esc(f.last ? 'Laatst gespeeld ' + fmtDate(f.last) : 'Nog nooit gespeeld')}">${icon('plus')} ${esc(f.title || 'Naamloos')} <span class="small">${Math.floor(f.duration / 60)}:${String(f.duration % 60).padStart(2, '0')}</span></button>`).join('') + `<button class="sm" data-a="fillall">Alles toevoegen</button>` : '<span class="small">Niets voor te stellen: de set is al zo lang, of er zijn geen Klaar-liedjes met een Duur: die er nog niet op staan.</span>'}<button class="sm" data-a="fillx" aria-label="Voorstellen sluiten">${icon('x')}</button></div>` : ''}
    <p id="lMoveHelp" hidden>Pijltje omhoog of omlaag verplaatst het nummer één plek.</p>`;
  fitCurve();
  drawPoint();
  head();
  if (app.me&&count&&!dirty) roleSummary($('lRoles'),c.id,fromEvent||undefined);
}
/**
 * The page's object header on a phone (objectpage.ts, U89): the set's name, its gig line (date · place · songs ·
 * minutes), back to where you came from (else Setlijsten), and ⋯ with everything that is not reading or playing,
 * grouped by step. From 701 px the header is not shown and the page keeps its own head and Meer row.
 */
function head() {
  const host = $('vSets').querySelector<HTMLElement>('.setl')!, c = cur;
  if (!c) { dropObjectHead(host); host.classList.remove('arrange'); return }
  const count = c.items.filter(i => i.song).length, total = c.items.reduce((a, it) => a + duration(it.song), 0);
  host.classList.toggle('arrange', arrange || !c.items.length);
  host.classList.toggle('can-done', arrange && !!c.items.length);
  objectHead(host, {
    title: c.name || 'Setlijst', back: '/setlijsten', backLabel: 'Setlijsten', more: sheetItems, moreLabel: 'Meer bij deze setlijst',
    sub: [fmtDate(c.date), c.place, count + ' liedje' + (count === 1 ? '' : 's'), total ? Math.round(total / 60) + ' min' : ''].filter(Boolean).join(' · '),
  });
}
function setArrange(on: boolean) {
  arrange = on;
  if (!on) document.getElementById('lAddRes')?.setAttribute('hidden', '');
  head();
}
/** The ⋯ sheet: Spelen, Voorbereiden, Aanpassen, Delen, Beheren; each taps the page's own control where it has one. */
function sheetItems(): CtxItem[] {
  const c = cur;
  if (!c) return [];
  const out: CtxItem[] = [];
  // Gespeeld sits in the bottom bar on the day itself (or opened from the appointment); else here.
  const px = (a: string, ic: string, label?: string): CtxItem | null => {
    const el = document.querySelector<HTMLElement>(`#lMain ${a === 'played' ? '#lOptions ' : ''}[data-a=${a}]`);
    if (!el) return null;
    const it = proxyItem(el, label) as Exclude<CtxItem, '-'>;
    return it.lead ? it : { ...it, lead: undefined, icon: ic };
  };
  const group = (label: string, items: (CtxItem | null)[]) => { const xs = items.filter((x): x is CtxItem => !!x); if (xs.length) out.push({ label }, ...xs) };
  group('Spelen', [px('played', 'check', 'Gespeeld')]);
  group('Voorbereiden', [px('train', 'repeat', 'Oefenen'), px('sources', 'link', 'Bronnen aanvullen')]);
  group('Aanpassen', [
    px('proposal','calendar','Voorstel met deadline'),
    { label: 'Volgorde aanpassen', icon: 'move', hint: 'Slepen, weghalen, pauzes', on: arrange, run: () => setArrange(!arrange) },
    { label: 'Liedje toevoegen', icon: 'plus', run: () => { setArrange(true); const a = $<HTMLInputElement>('lAdd'); a.scrollIntoView({ block: 'center' }); a.focus() } },
    { label: 'Pauze toevoegen', icon: 'pause', run: () => { setArrange(true); document.querySelector<HTMLElement>('#lMain [data-a=brk]')?.click() } },
    { label: 'Naam, datum en plaats', icon: 'pencil', run: () => { setArrange(true); const n = $<HTMLInputElement>('lName'); n.scrollIntoView({ block: 'center' }); n.focus() } },
  ]);
  group('Delen', [px('lesbrief', 'link', 'Lesbrief'), px('space', 'space', 'Met andere band delen'), px('spotify', 'listen', 'Naar Spotify'), px('print', 'page', 'Afdrukken'), px('discuss', 'chat', 'Overleg')]);
  if (app.me) group('Beheren', [{ label: 'Verwijderen', icon: 'x', hint: 'De liedjes blijven', danger: true, run: () => void confirmRemove(c) }]);
  return out;
}
async function removeSet(c: SetDoc) {
  if (!(await api('DELETE', `/api/setlists/${c.id}`)).ok) { toast('Verwijderen mislukt.'); return }
  removeStored(draftKey(c.id)); sets = sets.filter(s => s.id !== c.id); dirty = false; await openSet(null); toast('Setlijst verwijderd.');
}
async function confirmRemove(c: SetDoc) {
  if (!await modal({ title: 'Setlijst verwijderen?', icon: 'x', note: `${c.name || 'Deze setlijst'} verdwijnt voor de hele band. De liedjes zelf blijven.`, ok: 'Verwijderen' })) return;
  if (cur === c) await removeSet(c);
}
/** Lower case, no accents: "Café" finds "cafe". */
const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
/** Every song that matches all typed words (title, artist, key, status), none cut off: the list scrolls.
 *  Klaar first, then alphabetical; songs already on the set last. Never a song on Niet meer (K38). */
export function songMatches(all: SongInfo[], q: string, onSet: (id: number) => boolean = () => false): SongInfo[] {
  const words = fold(q).split(/\s+/).filter(Boolean);
  return all.filter(s => s.status !== 'nietmeer').filter(s => { const hay = fold([s.title, s.artist, s.key, STATUS[s.status] ?? s.status].join(' ')); return words.every(w => hay.includes(w)) })
    .sort((a, b) => (+onSet(a.id) - +onSet(b.id)) || (+(b.status === 'klaar') - +(a.status === 'klaar')) || a.title.localeCompare(b.title, 'nl'));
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
  box.innerHTML = res.map((s, i) => `<button data-add="${s.id}" class="${i === 0 ? 'on' : ''}"><i class="dot st-${s.status}"></i><b>${esc(s.title || 'Naamloos')}</b><span class="small">${esc([s.artist, s.key, STATUS[s.status]].filter(Boolean).join(' · '))}${cur?.items.some(it => it.song === s.id) ? ' · staat er al op' : ''}</span></button>`).join('');
}
function addSong(id: number) {
  if (!cur) return;
  cur.items.push({ song: id });
  if (fillSugg) fillSugg = fillSugg.filter(f => f.id !== id);
  loadDocs([id]).then(drawMain);
  queueSave(); drawMain();
  const a = $<HTMLInputElement>('lAdd'); a.focus(); drawResults();
}

async function entries(from = 0): Promise<SetEntry[]> {
  const c = cur!;
  // The set supplies the sounding key. A personal capo still applies to the shapes.
  const [, my] = await Promise.all([loadDocs(itemDocs(c.items)), app.me ? api<{ song: number; semis: number; capo: number | null }[]>('GET', '/api/myviews', undefined, true) : null]);
  return stageEntries(c, from, docs, my?.ok ? my.j : [], id => songOf(id)?.title);
}

interface MyView { song: number; semis: number; capo: number | null }
function stageEntries(c: SetDoc, from: number, docs: Map<number, SongDoc>, views: MyView[], title: (id:number) => string | undefined) {
  const mine = new Map(views.map(v => [v.song, { semis: v.semis, capo: v.capo ?? null }]));
  return c.items.slice(from).flatMap((it,index): SetEntry[] => {
    if (it.break) return [{ kind: 'break', note: it.note ?? '' }];
    const d = docs.get(it.version || it.song!);
    return d ? [{ kind: 'song', id: it.song, version:it.version,rev:d.rev, bpm:it.bpm,occurrence:`${c.id}:${c.rev}:${from+index}`, title: title(it.song!) || 'Naamloos', body: d.body, chords: d.sheet?.chords ?? [], transpose: it.transpose ?? 0, capo: it.capo ?? null, note: it.note ?? '', mine: mine.get(it.song!) }] : [];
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
    kind:'song',id,version,rev:doc.j.rev,title:doc.j.title||'Naamloos',body:doc.j.body,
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

export async function openSet(id: number | null, push = true) {
  listening.clear(); ++listenRequest;localRow=sharedRow=listenPlan=linkCue=undefined;
  const seq = ++opening;
  if (saving) await saving;
  if (seq !== opening) return;
  if (dirty && !conflict) await save();
  if (seq !== opening || (dirty && cur && !checkpoint(cur))) return;
  clearTimeout(saveT);
  dirty = false; conflict = null; fillSugg = null;
  if (cur?.id !== id) { optionsOpen = false; arrange = false; openRows.clear() }
  cur = id ? sets.find(s => s.id === id) ?? null : null;
  if (id && !cur && app.me) {
    const r = await api<SetDoc>('GET', `/api/setlists/${id}`); if (seq !== opening) return;
    if (r.ok) cur = r.j;
    else if (isGone(r.status)) { if (push) history.pushState(null, '', `/setlijsten/${id}`); $('vSets').classList.remove('has-set'); drawList(); drawMain(); showGone('setlist'); return }
  }
  if (cur && app.me) {
    const draft = load<SetDoc | null>(draftKey(cur.id), null);
    if (draft) {
      // The list may itself contain our in-memory edits. Compare against the server.
      const current = await api<SetDoc>('GET', `/api/setlists/${cur.id}`);
      if (seq !== opening) return;
      if (current.ok && draft.rev !== current.j.rev) conflict = current.j;
      Object.assign(cur, draft); dirty = true;
      if (!conflict) { const c = cur; saveT = window.setTimeout(() => { if (cur === c) void save() }, 600) }
    }
  }
  if (push) history.pushState(null, '', cur ? `/setlijsten/${cur.id}` : '/setlijsten');
  document.title = `${cur ? cur.name || 'Setlijst' : 'Setlijsten'} · Akkoord`;
  $('vSets').classList.toggle('has-set', !!cur);
  drawList(); drawMain();
  // Opened: a newcomer's Begin hier on Vandaag drops "De set voor …" (startbegin.go).
  if (cur && app.me && full()) void api('POST', `/api/setlists/${cur.id}/seen`, undefined, true);
  if (cur) { await loadDocs(itemDocs(cur.items)); drawMain() }
}

function toggleRow(li: HTMLElement) {
  const i = +li.dataset.i!, open = !openRows.has(i);
  if (open) openRows.add(i); else openRows.delete(i);
  li.classList.toggle('open', open);
  li.querySelector('.led')?.toggleAttribute('hidden', !open);
  li.querySelector('[data-a=expand]')?.setAttribute('aria-expanded', String(open));
}
/** Swap a row with its neighbour (buttons and arrow keys): saved for the band like any edit. */
function moveRow(i: number, j: number): boolean {
  const c = cur;
  if (!c || j < 0 || j >= c.items.length || i === j) return false;
  [c.items[i], c.items[j]] = [c.items[j], c.items[i]];
  const a = openRows.has(i), b = openRows.has(j);
  openRows.delete(i); openRows.delete(j); if (a) openRows.add(j); if (b) openRows.add(i);
  queueSave(); drawMain();
  const live = document.getElementById('lLive');
  if (live) live.textContent = `${titleOf(c.items[j])}: plek ${j + 1} van ${c.items.length}.`;
  return true;
}
/** Drag and drop (mouse, or the handle on a touch screen): one band edit with undo. */
function dropRow(f: number, to: number) {
  if (!cur || f === to) return;
  openRows.clear();
  bandEdit(`${titleOf(cur.items[f])} verplaatst.`, c => { const [x] = c.items.splice(f, 1); c.items.splice(to, 0, x) });
}

function bind() {
  const updateResults = () => { if (document.activeElement?.id === 'lAdd') drawResults() };
  window.visualViewport?.addEventListener('resize', updateResults);
  window.addEventListener('resize', updateResults);
  $('lNew').onclick = async () => {
    const r = await api<SetDoc>('POST', '/api/setlists', { name: '', items: [] });
    if (!r.ok) { toast('Maken lukte niet.', 5000, 'shake'); return }
    sets.unshift(r.j); await openSet(r.j.id); $('lName').focus();
  };
  $('lList').addEventListener('click', e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-id]'); if (b) openSet(+b.dataset.id!) });
  const m = $('lMain');
  m.addEventListener('input', e => {
    const t = e.target as HTMLInputElement;
    if (!cur) return;
    if (t.id === 'lName') { cur.name = t.value; queueSave() }
    if (t.id === 'lDate') { cur.date = t.value; queueSave() }
    if (t.id === 'lPlace') { cur.place = t.value; queueSave() }
    if (t.id === 'lFillMin') fillMin = Math.max(5, Math.min(300, +t.value || 45));
    if (t.id === 'lAdd') drawResults();
    if (t.dataset.a === 'note') { cur.items[+t.closest<HTMLElement>('[data-i]')!.dataset.i!].note = t.value; queueSave() }
  });
  m.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement;
    if (cur && t.dataset.a === 'ver') {
      const i = +t.closest<HTMLElement>('[data-i]')!.dataset.i!, v = +t.value, it = cur.items[i];
      const name = vers.get(it.song!)?.find(x => x.id === v)?.name;
      bandEdit(`${titleOf(it)}: ${v ? `versie ${name}` : 'de bandversie'} voor dit optreden.`, c => { const x = c.items[i]; if (v) x.version = v; else delete x.version });
      void loadDocs(itemDocs(cur.items)).then(drawMain);
    }
    if (cur && t.dataset.a === 'capo') {
      const i = +t.closest<HTMLElement>('[data-i]')!.dataset.i!, v = t.value;
      bandEdit(`${titleOf(cur.items[i])}: ${v === '' ? 'capo van het liedje' : +v ? `capo ${v}` : 'geen capo'} voor dit optreden.`, c => { const it = c.items[i]; if (v === '') delete it.capo; else it.capo = +v });
    }
  });
  m.addEventListener('focusin', e => { if ((e.target as HTMLElement).id === 'lAdd') drawResults() });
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
    const i = +h.closest<HTMLElement>('[data-i]')!.dataset.i!, j = i + (e.key === 'ArrowUp' ? -1 : 1);
    if (moveRow(i, j)) document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] .hd`)?.focus();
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
      // The key in the read row opens the row's controls with the half-tone step focused (U62).
      case 'keyopen': if (li) { if (!openRows.has(i)) toggleRow(li); li.querySelector<HTMLElement>('.led [data-a=up]')?.focus() } break;
      case 'grab': break;
      case 'tempo': {
        const original = factsOf(it.version || it.song!)?.tempo;
        const v = await modal({title: `Tempo · ${titleOf(it)}`, icon:'metro',
          note: `Alleen voor plek ${i+1} op deze setlijst. Laat leeg om het liedtempo${original ? ' ('+original+' bpm)' : ''} te volgen.`,
          field:{label:'Tempo in bpm (30–300)', type:'number', optional:true, min:30, max:300, value:String(it.bpm ?? '')}, ok:'Toepassen'});
        if (typeof v !== 'string') break;
        if (c!==cur || c.items[i]!==it) { toast('De setlijst is veranderd. Kies de plek opnieuw.'); break }
        const value = v ? Number(v) : undefined;
        if (value===it.bpm) break;
        bandEdit(`${titleOf(it)} · ${value ? value+' bpm' : 'liedtempo'} voor deze plek.`, () => {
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
        b.innerHTML = `${open ? 'Minder' : 'Meer'} ${icon('down')}`;
        break;
      }
      case 'up': case 'dn': {
        const n = Math.max(-11, Math.min(11, (it.transpose ?? 0) + (b.dataset.a === 'up' ? 1 : -1)));
        bandEdit(`${titleOf(it)}: ${n ? `${fmtSteps(n)} (${(k => k ? 'in ' + k : Math.abs(n) + ' halve ' + (Math.abs(n) === 1 ? 'toon' : 'tonen'))(songOf(it.song)?.key ? transposeKey(songOf(it.song)!.key, n) : '')})` : 'originele toonsoort'} voor dit optreden.`, c => { const x = c.items[i]; x.transpose = n; if (!x.transpose) delete x.transpose });
        // Keep focus on the step that was tapped: inline in the read row (wide) or in the open row.
        const inline = !!b.closest('.ktr');
        document.querySelector<HTMLElement>(`#lItems [data-i="${i}"] ${inline ? '.ktr' : '.led'} [data-a="${b.dataset.a}"]`)?.focus(); break;
      }
      case 'mvup': case 'mvdn': { const j = i + (b.dataset.a === 'mvup' ? -1 : 1); if (!moveRow(i, j)) return; const f = document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] [data-a="${b.dataset.a}"]`); (f && !(f as HTMLButtonElement).disabled ? f : document.querySelector<HTMLElement>(`#lItems [data-i="${j}"] [data-a=expand]`))?.focus(); break }
      case 'rm': openRows.clear(); bandEdit(`${titleOf(it)} van de setlijst gehaald.`, c => { c.items.splice(i, 1) }); break;
      case 'brk': c.items.push({ break: true }); queueSave(); drawMain(); break;
      case 'play': { ++listenRequest; const es = await entries(); const before=es.findIndex(x=>x.kind==='song' && x.occurrence===`${c.id}:${c.rev}:${i}`); if(before<0){toast('Deze versie is niet beschikbaar.');break} playSet(es, before, undefined, !dirty && !conflict && es.length === c.items.length ? c : undefined); break }
      case 'playall': { ++listenRequest; const es = await entries(); if (!es.length) toast('Nog geen liedjes op deze setlijst.'); else playSet(es, 0, undefined, !dirty && !conflict && es.length === c.items.length ? c : undefined); break }
      case 'space': void shareCard(b,'setlist',c.id,c.name); break;
      case 'proposal': void proposeChange({setlist:c.id}); break;
      case 'discuss': void discuss('setlist', c.id, c.name || 'Setlijst'); break;
      case 'played': {
        const id = Number(new URLSearchParams(location.search).get('event'));
        let event: EventLike | undefined;
        if (id > 0) {
          const linked = await api<EventLike>('GET', '/api/planner/events/' + id);
          if (!linked.ok || linked.j.setlist !== c.id) { toast('Deze afspraak hoort niet meer bij de setlijst of is niet bereikbaar.'); break }
          event = linked.j;
        }
        if (cur === c) await markPlayed({setlist:c, event});
        break;
      }
      // One place to practise a gig (UX §4ap): its group on Oefenen, the trainer one tap from there.
      case 'train': nav(`/oefenen?voor=setlist:${c.id}`); break;
      case 'sources': void openBulkSources({ title: c.name ? 'Setlijst ' + c.name : 'Setlijst', ids: c.items.flatMap(x => x.song ? [x.version || x.song] : []) }); break;
      case 'fill': {
        const onSet = c.items.flatMap(x => x.song ? [x.song] : []);
        b.setAttribute('disabled', '');
        fillSugg = await suggestFill(fillMin, onSet, c.items.reduce((a, x) => a + duration(x.song), 0));
        drawMain(); break;
      }
      case 'fillall': if (fillSugg) { for (const f of fillSugg) c.items.push({ song: f.id }); fillSugg = null; await loadDocs(c.items.flatMap(x => x.song ? [x.song] : [])); queueSave(); drawMain() } break;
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
        listening = new Map(entries.map((it,i) => [it, r.via[i]]));
        const rows=c.items.flatMap((it,index)=>listening.get(it)?[{id:c.id,rev:c.rev,index}]:[]);
        const run = rows.map(({ index }): Shown => {
          const it = c.items[index], doc = docs.get(it.version || it.song!);
          const occurrence = `${c.id}:${c.rev}:${index}`;
          return { key:'b'+it.song, song:it.song, version:it.version, body:doc?.body ?? '', rev:doc?.rev, bpm:it.bpm,
            occurrence, editable:false, transpose:it.transpose ?? 0 };
        });
        linkCue=undefined;
        listenPlan=rows.length?{items:r.items,rows,at:-1}:undefined;
        localRow=undefined;
        listenSet(run, r.items);
        listenStep();
        drawMain();
        toast(r.n ? `${r.n} ${r.n === 1 ? 'take' : 'takes'} van de band in de rij${r.missing ? ' · ' + r.missing + ' nog geen opname' : ''}. Zie de bron per liedje.` : 'Geen bandtakes in de rij. Kies per liedje een bron.', 5500, r.n ? 'nod' : undefined);
        break;
      }
      case 'lesbrief': void openLesbrief(c); break;
      case 'spotify': if (c.id) void openSpotifyPlaylist('setlist', c.id); break;
      case 'print': printSet(c.name, [fmtDate(c.date), c.place].filter(Boolean).join(' · '), await entries(), c.id ?? undefined); break;
      case 'del': arm(b, 'Echt verwijderen?', () => void removeSet(c)); break;
      case 'arrangedone': setArrange(false); break;
      case 'theirs': if (conflict) { removeStored(draftKey(c.id)); Object.assign(c, conflict); conflict = null; dirty = false; drawMain(); drawList() } break;
      case 'mine': if (conflict) {
        const other = conflict;
        if ([...c.items,...other.items].some(x=>x.bpm) && !await modal({title:'Hele setlijst vervangen?',note:'Je bewaart je eigen volgorde, tempo’s en notities. Wijzigingen van anderen in deze setlijst gaan verloren.',ok:'Mijn setlijst bewaren'})) break;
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
    const move = (j: number) => { openRows.clear(); bandEdit(`${titleOf(it)} verplaatst.`, c => { const [x] = c.items.splice(i, 1); c.items.splice(j, 0, x) }) };
    const items: CtxItem[] = [];
    if (it.song) items.push({ label: 'Speel vanaf hier', icon: 'play', run: () => act(i, 'play') },
      { label: 'Liedje openen', icon: 'open', run: () => { nav('/liedjes/' + it.song) } },
      ...(may('beheer') ? [{ label: 'Op leerlijst van…', icon: 'people', hint: learnOwners[it.song!]?.length ? 'Nu: ' + learnOwners[it.song!].join(', ') : undefined,
        run: () => void assignSong(it.song!, titleOf(it)).then(async () => { await loadLearnOwners(); drawMain() }) }] : []),
      { label: 'Halve toon omhoog', icon: 'up', run: () => act(i, 'up') }, { label: 'Halve toon omlaag', icon: 'down', run: () => act(i, 'dn') }, '-');
    items.push({ label: 'Naar boven', icon: 'up', off: i === 0, run: () => move(0) },
      { label: 'Naar beneden', icon: 'down', off: i === n - 1, run: () => move(n - 1) },
      { label: 'Pauze hierna', icon: 'pause', run: () => { openRows.clear(); c.items.splice(i + 1, 0, { break: true }); queueSave(); drawMain() } });
    if (it.song) items.push({ label: 'Dubbel (nog een keer)', icon: 'copy', run: () => { openRows.clear(); bandEdit(`${titleOf(it)} nog een keer op de setlijst.`, c => { c.items.splice(i + 1, 0, { ...it }) }) } });
    items.push('-', { label: 'Weghalen', icon: 'x', danger: true, run: () => act(i, 'rm') });
    return items;
  });
  onCtx($('lList'), t => {
    const b = t.closest<HTMLElement>('[data-id]'); if (!b) return null;
    const id = +b.dataset.id!;
    return [{ label: 'Openen', icon: 'open', run: () => openSet(id) },
      { label: 'Podium', icon: 'play', run: () => openSet(id).then(() => document.querySelector<HTMLElement>('#lMain [data-a="playall"]')?.click()) },
      { label: 'Afdrukken', icon: 'page', run: () => openSet(id).then(() => document.querySelector<HTMLElement>('#lMain [data-a="print"]')?.click()) }];
  });
}

export function setBusy(id?:number){
  return !!(dirty || saving || conflict || (id && load<SetDoc|null>(draftKey(id),null)));
}
function focusPosition(id: number, pos: string) {
  if (cur?.id !== id || !/^\d+$/.test(pos)) return;
  const row = document.querySelector<HTMLElement>(`#lItems li[data-i="${pos}"] a.t`);
  row?.focus({ preventScroll: true });
  row?.scrollIntoView({ block: 'center' });
}

export async function showSets(id: number | null, following?:()=>boolean) {
  // Agenda on a phone (U85): Komend, Maand and Setlijsten switch above the list.
  if (!document.querySelector('#vSets .slist .agseg')) $('lNew').insertAdjacentHTML('beforebegin', agendaTabs('sets'));
  await refresh();
  if(following && !following())return;
  openRows.clear();
  if (id !== (cur?.id ?? null) || !cur) await openSet(id, false);
  else { await loadDocs(itemDocs(cur.items)); drawList(); drawMain() }
  if (id && location.hash.startsWith('#set-')) focusPosition(id, location.hash.slice(5));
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
  on('me', () => { ++opening; clearTimeout(saveT); dirty = false; conflict = null; localRow=sharedRow=listenPlan=linkCue=undefined; cur = null; sets = []; songs = []; songIndex.clear(); docs.clear(); vers.clear(); drawList(); drawMain() });
  addEventListener('online', () => { if (dirty) void save() });
  addEventListener('beforeunload', e => { if (dirty && cur && !checkpoint(cur)) e.preventDefault() });
  const pull = async (changed?:Event|string) => {
    if (document.hidden || !app.me || !$('vSets').classList.contains('active')) return;
    await refresh(); drawList();
    if (!cur) { drawMain(); return }
    if (cur && changed!=='setlists' && !dirty && !saving && !$('lMain').contains(document.activeElement)) { await loadDocs(itemDocs(cur.items)); drawMain() }
    if (dirty || saving || !cur) return;
    const r = await api<SetDoc>('GET', `/api/setlists/${cur.id}`);
    if (r.ok && cur && r.j.id === cur.id && r.j.rev > cur.rev && !dirty && !saving) { Object.assign(cur, r.j); await loadDocs(itemDocs(cur.items)); drawMain(); drawList() }
  };
  addEventListener('visibilitychange', pull);
  onLive(e => { if (e.type === 'changed' && (e.topic === 'setlists' || e.topic === 'songs')) pull(e.topic) });
}

/* The setlist on a phone (U89, UX "Object pages on a phone"): the object header replaces the top bar, the back
   button and the name, date and place fields; the running order comes first, readable at arm's length, with the
   duration strip and the save state under it; Podium and Luisteren (and Gespeeld on the day) stick to the bottom. Everything else is in ⋯.
   "Volgorde aanpassen" (.arrange, also for an empty set) shows the fields, the handles, the add row and the row's
   move and remove, with Klaar at the bottom. From 701 px nothing here applies. */
const PHONE_CSS = `
.lplay .lklaar{display:none}
.lhead:has(.vlwrap){grid-template-columns:minmax(0,1fr)}
@media(max-width:700px){
  #vSets:has(.setl>.objhead) #lBack{display:none}
  .setl:has(>.objhead){display:flex;flex-direction:column;padding-bottom:0}
  .setl>.objhead{margin:-8px -10px 4px;top:-8px;padding-inline:8px}
  .setl:has(>.objhead) #lMain{flex:1 0 auto;display:flex;flex-direction:column}
  .setl:has(>.objhead) #lMain>*{order:3}
  .setl:has(>.objhead) :is(.lhead,.lhead>.row){display:contents}
  .setl:has(>.objhead) .banner{order:0}
  .setl:has(>.objhead) :is(#lName,#lDate,#lPlace){order:1;margin-bottom:6px;flex:none;min-height:44px}
  .setl:has(>.objhead) #lItems{order:2}
  .setl:has(>.objhead) :is(.ladd,.lfill,.lsugg){order:4;margin-bottom:8px}
  .setl:has(>.objhead) .vlwrap{order:5}
  .setl:has(>.objhead) .lhead>p{order:6;margin:6px 0}
  .setl:has(>.objhead) #lOptions,.setl:has(>.objhead) .lplay [data-a=options]{display:none}
  .setl:has(>.objhead) .lplay{order:99;margin-top:auto;position:sticky;bottom:0;z-index:5;display:grid;grid-auto-flow:column;grid-auto-columns:minmax(0,1fr);grid-template-columns:none;gap:8px;
    margin-inline:-10px;padding:8px 10px calc(8px + var(--safe-b,0px));background:var(--bg);border-top:1px solid var(--line)}
  main.player-float .setl:has(>.objhead) .lplay{bottom:var(--player-overlap,0px)}
  .setl:has(>.objhead) .lplay button{min-height:48px;font-size:16px;white-space:nowrap;width:auto;padding:0 10px}
  /* Oefenen for this gig beside Podium and Luisteren (K29); on the day itself Gespeeld takes its place (Oefenen stays in ⋯). */
  .setl:has(>.objhead) .lplay:has([data-a=played]) [data-a=train]{display:none}
  .setl.can-done .lplay>:not(.lklaar){display:none}
  .setl.can-done .lplay .lklaar{display:inline-flex}
  /* Read mode: number, title, key, tempo and length; notes under the title. */
  .setl:not(.arrange) :is(#lName,#lDate,#lPlace,.ladd,.lfill,.lsugg){display:none}
  .setl:not(.arrange) .litems{grid-template-columns:1.4em minmax(0,1fr) auto;column-gap:8px}
  .setl:not(.arrange) .litems :is(.hd,.lx){display:none}
  .setl:not(.arrange) .litems .led :is(.mv,.rm){display:none}
  .setl:not(.arrange) .litems>li[data-i]{min-height:52px;padding:6px 8px}
  .setl:not(.arrange) .litems .n{font-size:16px}
  .setl:not(.arrange) .litems .t b{font-size:17px;line-height:22px}
  .setl:not(.arrange) .litems .lsub{font-size:14px}
  .setl:not(.arrange) .litems .lmeta .key{font-size:16px}
}
`;
