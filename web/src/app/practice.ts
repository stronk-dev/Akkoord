// Oefenen: the member's own work list (Werklijst) and the chord-change drill
// (Wisseltrainer). Everything here is the member's own: the list and the
// drill scores go to /api/practice and nobody else sees them. There is no
// scheduling: you decide what needs work and tick it off. The change ranking
// is pure (music/changes.ts); this file only fetches, draws and times.

import { $, esc, api, app, load, store, look, toast, on, mascot, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { dia } from '../music/diagram.ts';
import { parseSong, type Song } from '../song/parse.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { useTuning, parseTuning } from '../music/tuning.ts';
import { parseMeter, parseTempo, clampBpm, barLen } from '../music/beat.ts';
import { run, type Run } from './metronome.ts';
import { gigLabel, gigCue, daysBetween, dayKey, splitWork, moveId, weakDrill, changeNote, type WorkItem, type Drill, type PGig } from '../music/practice.ts';
import { changesOf, changeId, drillTarget, suggestBpm, type Change } from '../music/changes.ts';

const now = () => Math.floor(Date.now() / 1000);

// ---------- data ----------
interface Data { work: WorkItem[]; drills: Drill[]; gig: PGig | null }
let data: Data = { work: [], drills: [], gig: null };
let loaded = false;
let songs: { id: number; title: string }[] = [];
const LS_PREF = 'akkoord.practice', LS_PENDING = 'akkoord.practice.pending';
const pref = { bpm: 60, seconds: 60, click: true, ...load<any>(LS_PREF, {}) };
const savePref = () => store(LS_PREF, pref);
type Pending = { path: string; body: any };
// Only drill scores wait offline; work-list edits need the server.
let pending: Pending[] = load<Pending[]>(LS_PENDING, []).filter(p => p.path.endsWith('/drills'));

async function fetchAll(): Promise<boolean> {
  if (!app.me) return false;
  const [p, s] = await Promise.all([api<Data>('GET', `/api/practice?today=${dayKey(now())}`), api<any[]>('GET', '/api/songs')]);
  if (p.ok) { data = p.j; loaded = true }
  if (s.ok) songs = s.j.map(x => ({ id: x.id, title: x.title || 'Naamloos' }));
  return p.ok;
}
/** Drills not sent yet count too. */
const allDrills = (): Drill[] => [...data.drills, ...pending.map(p => p.body as Drill)];

/** Send (or keep for later, offline) a drill score. */
async function sendDrill(body: Drill): Promise<boolean> {
  const r = await api('POST', '/api/practice/drills', body);
  if (r.ok) { data.drills.push(body); return true }
  if (r.status === 0) { pending.push({ path: '/api/practice/drills', body }); store(LS_PENDING, pending); toast('Offline: bewaard op dit apparaat, wordt verstuurd zodra er verbinding is.'); return true }
  toast('Niet bewaard: ' + (r.j?.error ?? r.status), 5000, 'shake');
  return false;
}
async function flushPending() {
  if (!pending.length || !app.me) return;
  const left: Pending[] = [];
  for (const p of pending) { const r = await api('POST', p.path, p.body, true); if (!r.ok && (r.status === 0 || r.status >= 500)) left.push(p) }
  pending = left; store(LS_PENDING, pending);
}

/** Work-list calls: the item back, or null (with a toast). */
async function work(method: string, path: string, body?: unknown): Promise<WorkItem | true | null> {
  const r = await api<WorkItem>(method, '/api/practice/work' + path, body);
  if (r.ok) return r.status === 204 ? true : r.j;
  toast(r.status === 0 ? 'Offline: de werklijst bijwerken lukt alleen met verbinding.' : 'Niet bewaard: ' + (r.j?.error ?? r.status), 5000, 'shake');
  return null;
}
function upsert(it: WorkItem) { data.work = [...data.work.filter(w => w.id !== it.id), it] }
/** Put a song or section on the list (or update the note of the open one). */
async function addWork(song: number, section: string, note: string): Promise<WorkItem | null> {
  const it = await work('POST', '', { song, section, note });
  if (!it || it === true) return null;
  upsert(it);
  mascot('nod');
  return it;
}
async function setDone(id: number, done: boolean) {
  const it = await work('PATCH', `/${id}`, { done });
  if (it && it !== true) upsert(it);
  if (done && it) mascot('sing');
}

const songTitle = (id: number) => songs.find(s => s.id === id)?.title ?? 'Liedje';
const songHref = (id: number, section: string) => `/liedjes/${id}${section ? `?oefen=${encodeURIComponent(section)}` : ''}`;
const openItem = (song: number, section: string) => data.work.find(w => !w.done && w.song === song && w.section === section);

// ---------- view ----------
type Tab = 'lijst' | 'wissels';
let tab: Tab = 'lijst';
let drillSong: number | 'lijst' | null = null;

export function initPractice() {
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.append(st);
  const v = $('vPrac');
  v.innerHTML = `<div class="prwrap"><div class="prhead"><h2>Oefenen</h2><div class="seg" role="tablist" aria-label="Oefenen">
    <button data-tab="lijst" data-tip="Jouw lijst van liedjes en stukken die nog werk nodig hebben. Vink af wat klaar is">Werklijst</button>
    <button data-tab="wissels" data-tip="Akkoordwissels uit een liedje, moeilijkste eerst, met je eigen grepen: oefen er een minuut lang een">Wisseltrainer</button></div></div>
    <section id="prLijst"></section><section id="prWissel" hidden></section></div>`;
  v.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const tb = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
    if (tb) { setTab(tb); return }
    const w = t.closest<HTMLElement>('[data-wissel]')?.dataset.wissel;
    if (w) { drillSong = w === 'lijst' ? 'lijst' : +w; setTab('wissels'); return }
    const dr = t.closest<HTMLElement>('[data-drill]')?.dataset.drill;
    if (dr) { openDrill(dr); return }
    const ac = t.closest<HTMLElement>('[data-addchange]')?.dataset.addchange;
    if (ac) { addChange(+ac, t.closest<HTMLButtonElement>('button')!); return }
    listClick(t);
  });
  v.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement;
    if (t.id === 'prSong') { drillSong = t.value === 'lijst' ? 'lijst' : +t.value; drawWissel() }
    if (t.id === 'prAddSong') fillSections($<HTMLSelectElement>('prAddSec'), +t.value, '');
  });
  v.addEventListener('submit', e => { e.preventDefault(); if ((e.target as HTMLElement).id === 'prAdd') submitAdd() });
  on('me', () => { if ($('vPrac').classList.contains('active')) showPractice() });
  addEventListener('online', () => flushPending());
  addEventListener('keydown', drillKey, true);
}

function setTab(t: Tab) {
  tab = t;
  for (const b of $('vPrac').querySelectorAll<HTMLElement>('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)) }
  $('prLijst').hidden = t !== 'lijst'; $('prWissel').hidden = t !== 'wissels';
  if (t !== 'wissels') stopDrill(false);
  if (t === 'lijst') drawList();
  if (t === 'wissels') drawWissel();
}

export async function showPractice() {
  document.title = 'Oefenen · Akkoord';
  const q = new URLSearchParams(location.search);
  if (q.has('wissel')) { const w = q.get('wissel')!; drillSong = w === 'lijst' || w === 'rij' ? 'lijst' : +w; tab = 'wissels' }
  if (!app.me) {
    $('prLijst').innerHTML = `<div class="empty"><akkoord-mascot></akkoord-mascot><p>Oefenen werkt binnen een band: meld je eerst aan.</p></div>`;
    setTab('lijst'); return;
  }
  await flushPending();
  await fetchAll();
  setTab(tab);
}

// ---------- Werklijst ----------
function gigLine(): string {
  const g = data.gig;
  if (!g) return '';
  const d = daysBetween(dayKey(now()), g.day);
  const when = new Date(g.day + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
  const mine = splitWork(data.work).open.filter(w => g.songs.includes(w.song)).length;
  return `<p class="prgig">${icon('flag')} <span>Volgende optreden: <b>${esc(when)}</b>${g.place ? ' · ' + esc(g.place) : ''} · setlijst <b>${esc(g.setlist_name ?? '')}</b> <span class="small">(${gigLabel(d).replace('optreden ', '')}${mine ? `, ${mine} op je werklijst` : ''})</span></span></p>`;
}
const day = (t: number) => new Date(t * 1000).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
function itemHtml(w: WorkItem, i: number, n: number): string {
  const title = songTitle(w.song), cue = gigCue(w.song, data.gig, now());
  return `<li data-id="${w.id}"><button class="sm prtick" data-done="${w.id}" aria-label="Klaar: ${esc(title)}${w.section ? ' ' + esc(w.section) : ''}" data-tip="Klaar? Vink af">${icon('check')}</button>
    <a href="${songHref(w.song, w.section)}" class="prq-a"><span class="t"><b>${esc(title)}</b>${w.section ? ` <span class="prsec">${esc(w.section)}</span>` : ''}${cue ? ` <span class="prcue">${icon('flag')} ${esc(cue)}</span>` : ''}
      <span class="small prnote">${esc(w.note)}</span></span></a>
    <span class="prbtns"><button class="sm" data-note="${w.id}" aria-label="Notitie" data-tip="Notitie bewerken">${icon('pencil')}</button>
      <button class="sm" data-move="-1" aria-label="Omhoog"${i === 0 ? ' disabled' : ''}>${icon('up')}</button><button class="sm" data-move="1" aria-label="Omlaag"${i === n - 1 ? ' disabled' : ''}>${icon('down')}</button>
      <button class="sm" data-wissel="${w.song}" aria-label="Wissels van ${esc(title)}" data-tip="Wisseltrainer: de lastigste akkoordwissels uit dit liedje">${icon('repeat')}</button>
      <button class="sm" data-del="${w.id}" aria-label="Verwijderen" data-tip="Van de lijst halen">${icon('x')}</button></span></li>`;
}
function drawList() {
  if (!app.me) return;
  const { open, done } = splitWork(data.work);
  const prevSong = $<HTMLSelectElement>('prAddSong')?.value;
  $('prLijst').innerHTML = `${gigLine()}
    <form id="prAdd" class="row pradd"><select id="prAddSong" aria-label="Liedje">${songs.map(s => `<option value="${s.id}">${esc(s.title)}</option>`).join('')}</select>
      <select id="prAddSec" aria-label="Welk stuk"><option value="">het hele liedje</option></select>
      <input id="prAddNote" maxlength="200" placeholder="Notitie, bv. bridge: wissel naar F#m" aria-label="Notitie">
      <button class="pri" id="prAddGo"${songs.length ? '' : ' disabled'}>${icon('plus')} Op werklijst</button></form>
    ${open.length ? `<ol class="prq" id="prWork">${open.map((w, i) => itemHtml(w, i, open.length)).join('')}</ol>`
    : `<div class="empty"><akkoord-mascot></akkoord-mascot><p>Je werklijst is leeg.</p><p class="small">Zet hier een liedje of een stuk op. In een liedje kan het ook: met ${icon('list')} in de balk, of rechtsklik op een sectie. En vanuit de Wisseltrainer.</p></div>`}
    ${done.length ? `<details id="prDone"><summary>Klaar (${done.length})</summary><ul class="prlog">${done.map(w => `<li data-id="${w.id}"><span class="small">${esc(day(w.done!))}</span>
      <a href="${songHref(w.song, w.section)}">${esc(songTitle(w.song))}</a>${w.section ? ` <span class="prsec">${esc(w.section)}</span>` : ''}${w.note ? ` <span class="small">${esc(w.note)}</span>` : ''}
      <span class="sp"></span><button class="sm" data-reopen="${w.id}">${icon('undo')} Heropenen</button><button class="sm" data-del="${w.id}" aria-label="Verwijderen">${icon('x')}</button></li>`).join('')}</ul></details>` : ''}
    <p class="small">Alleen jij ziet je werklijst.</p>`;
  const sel = $<HTMLSelectElement>('prAddSong');
  if (prevSong && songs.some(s => String(s.id) === prevSong)) sel.value = prevSong;
  if (sel.value) fillSections($<HTMLSelectElement>('prAddSec'), +sel.value, '');
}

/** Fill a section select with a song's sections. */
async function fillSections(sel: HTMLSelectElement, song: number, want: string) {
  const d = await songDoc(song);
  const secs = [...new Set((d?.song.sections ?? []).map(s => s.name).filter(Boolean))];
  if (want && !secs.includes(want)) secs.push(want);
  sel.innerHTML = `<option value="">het hele liedje</option>${secs.map(s => `<option${s === want ? ' selected' : ''}>${esc(s)}</option>`).join('')}`;
}

async function submitAdd() {
  const song = +$<HTMLSelectElement>('prAddSong').value, section = $<HTMLSelectElement>('prAddSec').value, note = $<HTMLInputElement>('prAddNote').value.trim();
  if (!song) return;
  const it = await addWork(song, section, note);
  if (!it) return;
  drawList();
  $('prWork')?.querySelector(`[data-id="${it.id}"]`)?.classList.add('fresh');
}

async function listClick(t: HTMLElement) {
  const li = t.closest<HTMLElement>('li[data-id]'), id = li ? +li.dataset.id! : 0;
  if (!id) return;
  if (t.closest('[data-done]')) { li!.classList.add('ticking'); await setDone(id, true); drawList(); return }
  if (t.closest('[data-reopen]')) { await setDone(id, false); drawList(); return }
  const mv = t.closest<HTMLElement>('[data-move]')?.dataset.move;
  if (mv) {
    const ids = moveId(splitWork(data.work).open.map(w => w.id), id, +mv as -1 | 1);
    ids.forEach((x, i) => { const w = data.work.find(y => y.id === x); if (w) w.pos = i + 1 });
    drawList();
    $('prWork')?.querySelector<HTMLElement>(`[data-id="${id}"] [data-move="${mv}"]:not(:disabled)`)?.focus();
    await work('PUT', '/order', { ids });
    return;
  }
  const del = t.closest<HTMLButtonElement>('[data-del]');
  if (del) {
    if (!del.classList.contains('armed')) { del.classList.add('armed'); del.innerHTML = 'Weghalen?'; setTimeout(() => { if (del.isConnected) { del.classList.remove('armed'); del.innerHTML = icon('x') } }, 4000); return }
    if (await work('DELETE', `/${id}`)) { data.work = data.work.filter(w => w.id !== id); drawList() }
    return;
  }
  if (t.closest('[data-note]')) editNote(li!, id);
}

function editNote(li: HTMLElement, id: number) {
  const w = data.work.find(x => x.id === id), span = li.querySelector<HTMLElement>('.prnote');
  if (!w || !span) return;
  const inp = document.createElement('input');
  inp.className = 'prnote-in'; inp.maxLength = 200; inp.value = w.note; inp.setAttribute('aria-label', 'Notitie');
  inp.placeholder = 'bv. tempo 100 halen';
  li.querySelector('.prq-a')!.replaceWith(inp);
  inp.focus();
  let done = false;
  const save = async (keep: boolean) => {
    if (done) return; done = true;
    if (keep && inp.value.trim() !== w.note) { const it = await work('PATCH', `/${id}`, { note: inp.value }); if (it && it !== true) upsert(it) }
    drawList();
  };
  inp.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); save(true) } if (e.key === 'Escape') save(false) };
  inp.onblur = () => save(true);
}

// ---------- Wisseltrainer ----------
interface Row { song: number; title: string; c: Change<Grip>; best: number; last: Drill | null }
let rows: Row[] = [];
const docs = new Map<number, { song: Song; sheet: Grip[] }>();
async function songDoc(id: number) {
  if (docs.has(id)) return docs.get(id)!;
  const r = await api<any>('GET', `/api/songs/${id}`);
  if (!r.ok) return null;
  const d = { song: parseSong(r.j.body), sheet: (r.j.sheet?.chords ?? []) as Grip[] };
  docs.set(id, d);
  return d;
}
function sectionOf(c: Change<Grip>) { return c.sections.length === 1 ? c.sections[0] : '' }
const onList = (r: Row) => data.work.some(w => !w.done && w.song === r.song && w.section === sectionOf(r.c) && w.note === changeNote(changeId(r.c)));
const addChangeBtn = (r: Row, i: number) => onList(r) ? `<span class="small">op je werklijst</span>`
  : `<button class="sm" data-addchange="${i}" data-tip="Zet deze wissel op je werklijst">${icon('list')} Op werklijst</button>`;
/** A hard change from the drill onto the work list, with the change as note. */
async function addChange(i: number, btn: HTMLButtonElement) {
  const r = rows[i];
  if (!r) return;
  btn.disabled = true;
  const it = await addWork(r.song, sectionOf(r.c), changeNote(changeId(r.c)));
  if (it) btn.outerHTML = `<span class="small">op je werklijst</span>`; else btn.disabled = false;
}
async function drawWissel() {
  const el = $('prWissel');
  if (!app.me) return;
  const q = splitWork(data.work).open;
  if (drillSong === null) drillSong = q[0]?.song ?? songs[0]?.id ?? null;
  const opt = (v: string, l: string) => `<option value="${v}"${String(drillSong) === v ? ' selected' : ''}>${esc(l)}</option>`;
  const head = `<div class="row"><label for="prSong">Liedje</label><select id="prSong">${q.length ? opt('lijst', 'Alles van mijn werklijst') : ''}${songs.map(s => opt(String(s.id), s.title)).join('')}</select></div>
    <div id="prDrillBox"></div>`;
  if (drillSong === null) { el.innerHTML = head + `<p class="small">Nog geen liedjes.</p>`; return }
  el.innerHTML = head + `<p class="small">Wissels zoeken…</p>`;
  const ids = drillSong === 'lijst' ? [...new Set(q.map(e => e.song))] : [drillSong];
  const want = drillSong;
  const out: Row[] = [];
  const log = allDrills();
  for (const id of ids) {
    const d = await songDoc(id);
    if (!d || want !== drillSong) continue;
    useTuning(parseTuning(d.song.meta.tuning));
    for (const c of changesOf(d.song, (sym, sec) => resolve(sym, sec || null, d.sheet, d.song).grip)) {
      const mine = log.filter(e => e.song === id && e.change === changeId(c));
      out.push({ song: id, title: songTitle(id), c, best: Math.max(0, ...mine.map(e => Math.round((e.count ?? 0) * 60 / (e.seconds || 60)))), last: mine[mine.length - 1] ?? null });
    }
  }
  if (want !== drillSong) return;
  rows = out.sort((a, b) => b.c.cost.score - a.c.cost.score || b.c.count - a.c.count);
  const small = (g: Grip | null, n: string) => g ? dia({ ...g, n }, { ...look(), title: false }) : `<span class="prq-unk">?</span>`;
  el.querySelector('p.small')?.remove();
  el.insertAdjacentHTML('beforeend', rows.length ? `<ol class="prch" id="prChanges">${rows.map((r, i) => `<li data-key="${esc(r.c.key)}">
      <span class="prpair"><span class="dg">${small(r.c.a, r.c.from)}</span><b>${esc(r.c.from)}</b>${icon('right')}<b>${esc(r.c.to)}</b><span class="dg">${small(r.c.b, r.c.to)}</span></span>
      <span class="t"><span><span class="lv lv-${r.c.cost.level}">${r.c.cost.level}</span> ${r.c.count}× · ${r.c.sections.map(s => esc(s || 'zonder naam')).join(', ')}${drillSong === 'lijst' ? ` · ${esc(r.title)}` : ''}</span>
        <span class="small">${r.c.cost.hints.map(esc).join(' · ')}</span>
        ${r.best ? `<span class="small">beste: ${r.best} per minuut${r.last?.bpm ? ` · laatst ${r.last.count} op ${r.last.bpm} BPM` : ''}</span>` : ''}</span>
      ${r.last && weakDrill(r.last) ? addChangeBtn(r, i) : ''}<button class="sm pri" data-drill="${i}">${icon('play')} Oefenen</button></li>`).join('')}</ol>`
    : `<p class="small">Geen akkoordwissels in dit liedje.</p>`);
}

// One drill at a time.
let drill: { row: Row; count: number; start: number; secs: number; timer: number; click: Run | null; clicked: boolean; running: boolean; bpm: number } | null = null;

function openDrill(i: string) {
  const row = rows[+i];
  if (!row) return;
  stopDrill(false);
  const d = docs.get(row.song);
  const tempo = d ? parseTempo(d.song.meta.tempo) : null;
  const last = row.last?.bpm;
  const bpm = clampBpm(last || pref.bpm || tempo || 60);
  drill = { row, count: 0, start: 0, secs: pref.seconds, timer: 0, click: null, clicked: false, running: false, bpm };
  const big = (g: Grip | null, n: string) => g ? dia({ ...g, n }, look()) : `<div class="prq-unk big">${esc(n)}<span class="small">greep onbekend</span></div>`;
  const box = $('prDrillBox');
  box.innerHTML = `<div class="prdrill" id="prDrill">
    <div class="prbig">${big(row.c.a, row.c.from)}<span class="arr">${icon('repeat')}</span>${big(row.c.b, row.c.to)}</div>
    <p class="small prhint">${row.c.cost.hints.map(esc).join(' · ')}</p>
    <div class="row prctl">
      <span class="dk-grp"><button class="sm" data-b="-4" aria-label="Langzamer">−</button><b id="prBpm">${bpm}</b> BPM<button class="sm" data-b="4" aria-label="Sneller">+</button></span>
      <label class="chk"><input type="checkbox" id="prClick"${pref.click ? ' checked' : ''}> tik</label>
      <select id="prSecs" aria-label="Duur">${[30, 60, 120].map(s => `<option value="${s}"${s === pref.seconds ? ' selected' : ''}>${s === 60 ? '1 minuut' : s === 120 ? '2 minuten' : '30 seconden'}</option>`).join('')}</select>
      <span class="sp"></span><button class="pri" id="prGo">${icon('play')} Start</button><button id="prStop" hidden>Stoppen</button><button id="prClose" aria-label="Sluiten">${icon('x')}</button>
    </div>
    <button class="prtap" id="prTap" disabled><b id="prCount">0</b><span id="prLeft">Wissel heen en weer op de tik. Tik hier (of spatie) bij elke schone wissel.</span></button>
    <p id="prRes" class="prres" hidden></p></div>`;
  box.querySelector<HTMLElement>('#prDrill')!.onclick = e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-b]')?.dataset.b;
    if (b && drill && !drill.running) { drill.bpm = clampBpm(drill.bpm + +b); pref.bpm = drill.bpm; savePref(); $('prBpm').textContent = String(drill.bpm) }
    if (t.closest('#prGo')) startDrill();
    if (t.closest('#prStop')) stopDrill(true);
    if (t.closest('#prClose')) { stopDrill(false); box.innerHTML = '' }
    const up = t.closest<HTMLElement>('[data-up]')?.dataset.up;
    if (up && drill) { drill.bpm = +up; pref.bpm = drill.bpm; savePref(); $('prBpm').textContent = up; $('prRes').hidden = true }
  };
  $<HTMLInputElement>('prClick').onchange = e => { pref.click = (e.target as HTMLInputElement).checked; savePref() };
  $<HTMLSelectElement>('prSecs').onchange = e => { pref.seconds = +(e.target as HTMLSelectElement).value; savePref(); if (drill) drill.secs = pref.seconds };
  $('prTap').addEventListener('pointerdown', e => { e.preventDefault(); tap() });
  box.scrollIntoView({ block: 'start', behavior: 'smooth' });
}

function tap() {
  if (!drill?.running || performance.now() < drill.start) return;
  drill.count++;
  $('prCount').textContent = String(drill.count);
  const b = $('prTap'); b.classList.remove('hit'); void b.offsetWidth; b.classList.add('hit');
}
function drillKey(e: KeyboardEvent) {
  if (!drill?.running) return;
  if ([' ', 'Enter', 'PageDown', 'ArrowRight', 'ArrowDown'].includes(e.key) && !(e.target as HTMLElement).closest?.('input,select,textarea')) {
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat) tap();
  }
}

function startDrill() {
  if (!drill) return;
  const d = docs.get(drill.row.song), m = parseMeter(d?.song.meta.time);
  const lead = pref.click ? barLen(drill.bpm, m) : 0; // one bar to count in
  drill.count = 0; drill.running = true; drill.clicked = pref.click; drill.start = performance.now() + lead * 1000;
  try { drill.click = pref.click ? run(0, drill.bpm, m, { countIn: true, clicks: true }) : null } catch { drill.click = null }
  $('prCount').textContent = '0';
  $<HTMLButtonElement>('prTap').disabled = false;
  $('prGo').hidden = true; $('prStop').hidden = false; $('prRes').hidden = true;
  const tick = () => {
    if (!drill?.running) return;
    const t = (performance.now() - drill.start) / 1000;
    $('prLeft').textContent = t < 0 ? `Aftellen… ${Math.ceil(-t)}` : `nog ${Math.max(0, Math.ceil(drill.secs - t))} s`;
    if (t >= drill.secs) { stopDrill(true); return }
    drill.timer = window.setTimeout(tick, 200);
  };
  tick();
  $('prTap').focus();
}

async function stopDrill(keep: boolean) {
  if (!drill || !drill.running) return;
  const d = drill;
  d.running = false; clearTimeout(d.timer); d.click?.stop(); d.click = null;
  const secs = Math.min(d.secs, Math.round((performance.now() - d.start) / 1000));
  if (!$('prDrill')) return;
  $<HTMLButtonElement>('prTap').disabled = true;
  $('prGo').hidden = false; $('prStop').hidden = true;
  $('prLeft').textContent = 'Klaar.';
  if (!keep || secs < 5) { $('prLeft').textContent = 'Gestopt (te kort om te bewaren).'; return }
  const sec = sectionOf(d.row.c);
  const body = { song: d.row.song, section: sec, change: changeId(d.row.c), bpm: d.clicked ? d.bpm : 0, count: d.count, seconds: secs, at: now() };
  const ok = await sendDrill(body);
  if (!ok) return;
  const e: Drill = body;
  const perMin = Math.round(d.count * 60 / secs), target = drillTarget(body.bpm);
  const prevBest = d.row.best;
  d.row.best = Math.max(prevBest, perMin); d.row.last = e;
  const hist = allDrills().filter(x => x.song === d.row.song && x.change === body.change).map(x => ({ bpm: x.bpm ?? 0, count: x.count ?? 0, seconds: x.seconds }));
  const up = suggestBpm(hist, body.bpm);
  const res = $('prRes');
  res.hidden = false;
  res.innerHTML = `<b>${d.count}</b> wissels${secs !== 60 ? ` in ${secs} s (${perMin} per minuut)` : ''}${body.bpm ? ` · doel op ${body.bpm} BPM: ${Math.round(target)}` : ''}${perMin > prevBest && prevBest ? ' · nieuw record!' : ''}.
    ${up ? ` Het gaat goed: <button class="sm" data-up="${up}">${up} BPM proberen</button>` : weakDrill(e) ? ` Blijft lastig? ${addChangeBtn(d.row, rows.indexOf(d.row))}` : ''}`;
  mascot(perMin >= target ? 'sing' : 'nod');
}

// ---------- work-list bar in the song view ----------
let barSong: number | null = null, sectionsOf: () => string[] = () => [];

/**
 * Called by the song view whenever a song is shown (songs.ts). A button in the
 * song bar opens a small bar to put the song or a section on the work list.
 * With ?oefen=<section> in the URL (from the list) the bar opens on that
 * section and the sheet scrolls to it.
 */
export function practiceSong(id: number | null, sections: () => string[]) {
  sectionsOf = sections;
  let btn = document.getElementById('sPractice');
  const bar = $('vSongs').querySelector('.sbar');
  if (!btn && bar) {
    btn = document.createElement('button');
    btn.id = 'sPractice'; btn.className = 'sm'; btn.innerHTML = icon('list'); btn.setAttribute('aria-label', 'Op mijn werklijst');
    btn.dataset.tip = 'Op je werklijst: dit liedje of een stuk eruit moet nog werk hebben';
    btn.onclick = () => { const b = document.getElementById('prBar'); if (b && !b.hidden) b.hidden = true; else if (barSong) openBar('') };
    bar.insertBefore(btn, $('sInfo'));
  }
  if (btn) btn.hidden = !id || !app.me;
  if (id !== barSong) { const b = document.getElementById('prBar'); if (b) b.hidden = true }
  barSong = app.me ? id : null;
  const q = new URLSearchParams(location.search);
  if (barSong && q.has('oefen')) {
    const sec = q.get('oefen') ?? '';
    openBar(sec);
    if (sec) scrollTo(sec);
  }
}

/** Context-menu entry for a section of the open song (songs.ts). */
export function practiceCtx(section: string): CtxItem[] {
  if (!barSong || !app.me) return [];
  return [{ label: 'Op mijn werklijst', icon: 'list', run: () => openBar(section) }];
}

function scrollTo(sec: string, tries = 12) {
  const el = [...document.querySelectorAll<HTMLElement>('#pages [data-sec]')].find(x => x.dataset.sec === sec);
  if (!el) { if (tries) setTimeout(() => scrollTo(sec, tries - 1), 150); return }
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  el.animate([{ background: 'rgba(230,80,40,.18)' }, { background: 'transparent' }], { duration: 1600 });
}

async function openBar(section: string) {
  let bar = document.getElementById('prBar');
  if (!bar) {
    bar = document.createElement('form');
    bar.id = 'prBar'; bar.setAttribute('aria-label', 'Op je werklijst');
    $('vSongs').querySelector('.song')!.append(bar);
    bar.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      if (t.closest('[data-x]')) bar!.hidden = true;
      if (t.closest('[data-bdone]')) barDone();
    });
    bar.addEventListener('change', e => { if ((e.target as HTMLElement).id === 'prBarSec') barState() });
    bar.addEventListener('submit', e => { e.preventDefault(); barAdd() });
  }
  const secs = [...new Set(sectionsOf().filter(Boolean))];
  if (section && !secs.includes(section)) secs.push(section);
  bar.innerHTML = `<span class="lbl">${icon('list')} Werklijst</span><select id="prBarSec" aria-label="Welk stuk"><option value="">het hele liedje</option>${secs.map(s => `<option${s === section ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <input id="prBarNote" maxlength="200" placeholder="Notitie (mag leeg)" aria-label="Notitie">
    <button class="pri" id="prBarAdd">Op werklijst</button>
    <span class="small" id="prBarMsg"></span>
    <button type="button" class="sm" data-x aria-label="Sluiten">${icon('x')}</button>`;
  bar.hidden = false;
  if (!loaded) await fetchAll();
  barState(true);
}
/** Show whether the chosen part is already on the list. soft: keep what was typed meanwhile. */
function barState(soft = false) {
  if (!barSong) return;
  const it = openItem(barSong, $<HTMLSelectElement>('prBarSec').value), note = $<HTMLInputElement>('prBarNote');
  if (!soft || !note.value) note.value = it?.note ?? '';
  $('prBarAdd').textContent = it ? 'Notitie bewaren' : 'Op werklijst';
  $('prBarMsg').innerHTML = it ? `Staat op je werklijst. <button type="button" class="sm" data-bdone>${icon('check')} Klaar</button>` : '';
}
async function barAdd() {
  if (!barSong) return;
  const it = await addWork(barSong, $<HTMLSelectElement>('prBarSec').value, $<HTMLInputElement>('prBarNote').value.trim());
  if (!it) return;
  barState();
  $('prBarMsg').innerHTML = `<b>Op je werklijst.</b> <a href="/oefenen" class="prnext">Naar werklijst ${icon('right')}</a>`;
}
async function barDone() {
  if (!barSong) return;
  const it = openItem(barSong, $<HTMLSelectElement>('prBarSec').value);
  if (!it) return;
  await setDone(it.id, true);
  barState();
  $('prBarMsg').innerHTML = `<b>Afgevinkt.</b> <a href="/oefenen" class="prnext">Naar werklijst ${icon('right')}</a>`;
}

const CSS = `
#vPrac{overflow:auto;width:100%}
.prwrap{padding:14px 18px 40px;max-width:980px;width:100%;display:grid;gap:12px;align-content:start}
.prhead{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
.prgig{display:flex;gap:8px;align-items:center;margin:0;background:color-mix(in srgb,var(--acc) 10%,var(--card));border-radius:10px;padding:8px 10px}
.prgig .ic{color:var(--acc);flex:none}
.prq{list-style:none;margin:0;padding:0;display:grid;gap:5px}
.prq li{display:flex;gap:6px;align-items:center}
.prq-a{flex:1;display:flex;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px;color:inherit;text-decoration:none}
.prq-a:hover{border-color:var(--mut)}
.prq-a .t{flex:1;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}.prq-a .t .small{flex-basis:100%}
.pradd{display:flex;flex-wrap:wrap;gap:6px;align-items:center}.pradd input{flex:1 1 200px;min-width:0}
.prq li.fresh .prq-a{border-color:var(--acc)}.prq li.ticking{opacity:.4}
.prtick{flex:none;width:36px;height:36px;border-radius:50%;display:grid;place-items:center;padding:0}
.prtick .ic{opacity:.25}.prtick:hover .ic,.prtick:focus-visible .ic{opacity:1;color:#2f9e44}
.prbtns{display:inline-flex;gap:3px;flex:none}.prbtns .armed,.prlog .armed{color:var(--acc);border-color:var(--acc)}
.prnote:empty{display:none}.prnote-in{flex:1;min-width:0}
.prcue{font-size:12px;color:var(--acc);display:inline-flex;align-items:center;gap:3px}.prcue .ic{width:13px;height:13px}
#prDone summary{cursor:pointer;font-weight:600;margin-bottom:6px}.prlog .sp{flex:1}
.prsec{font-size:12px;font-weight:700;background:var(--ink);color:var(--bg);border-radius:6px;padding:1px 6px}
.prlog{list-style:none;padding:0;margin:0;display:grid;gap:3px;font-size:14px}.prlog li{display:flex;flex-wrap:wrap;gap:6px;align-items:baseline}
.prlog a{color:inherit;font-weight:600}
.prch{list-style:none;padding:0;margin:8px 0 0;display:grid;gap:6px}
.prch li{display:flex;flex-wrap:wrap;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:6px 10px}
.prpair{display:flex;align-items:center;gap:6px;flex:none}.prpair .dg{width:58px;display:block}.prpair .dg svg{display:block;width:100%;height:auto}
.prpair b{font-family:Archivo,Inter,sans-serif}
.prch .t{flex:1 1 220px;display:grid;gap:2px}
.lv{font-size:12px;font-weight:700;border-radius:6px;padding:1px 6px;background:var(--bg);border:1px solid var(--line)}
.lv-lastig{background:var(--acc);border-color:var(--acc);color:#fff}.lv-gemiddeld{background:#d9a400;border-color:#d9a400;color:#1d1a17}
.prq-unk{display:grid;place-items:center;min-height:50px;color:var(--mut);font-weight:700}.prq-unk.big{min-height:160px;font-size:22px}
.prdrill{background:var(--card);border:2px solid var(--acc);border-radius:16px;padding:12px;display:grid;gap:10px;margin-top:8px}
.prbig{display:flex;align-items:center;justify-content:center;gap:8px}.prbig>svg,.prbig>div{width:min(240px,40vw);height:auto}
.prbig .arr .ic{width:30px;height:30px;color:var(--mut)}
.prhint{text-align:center;margin:0}
.prctl .dk-grp{display:inline-flex;gap:4px;align-items:center}.prctl b{min-width:2.2em;text-align:center;font-variant-numeric:tabular-nums}
.prtap{min-height:140px;width:100%;border-radius:16px;font-size:16px;display:grid;place-items:center;gap:4px;touch-action:manipulation;user-select:none;background:var(--bg)}
.prtap b{font-size:56px;font-family:Archivo,Inter,sans-serif;line-height:1}
.prtap:not(:disabled){border:2px solid var(--acc)}
.prtap.hit{animation:prhit .18s}
@keyframes prhit{from{background:color-mix(in srgb,var(--acc) 30%,var(--bg))}to{background:var(--bg)}}
.prres{margin:0;text-align:center}
#prBar{position:absolute;left:50%;bottom:14px;transform:translateX(-50%);z-index:30;display:flex;flex-wrap:wrap;gap:6px;align-items:center;justify-content:center;
  background:var(--bg);border:1px solid var(--line);border-radius:14px;padding:8px 10px;box-shadow:0 8px 28px #0003;max-width:calc(100% - 20px)}
#prBar .lbl{font-weight:600;display:inline-flex;align-items:center;gap:4px}#prBar select,#prBar input{min-height:34px}#prBar input{width:min(190px,40vw)}
#prBar .prnext{color:var(--sup);font-weight:600;display:inline-flex;align-items:center;gap:2px;text-decoration:none}
.song{position:relative}
@media (max-width:700px){.prwrap{padding:10px 8px 30px}.prq li{flex-wrap:wrap}.prq .prq-a{flex:1 1 calc(100% - 48px)}.prbtns{margin-left:42px}.prpair .dg{width:44px}#prBar{bottom:6px}}
`;
