// Oefenen: today's practice queue (Oefenrij), the chord-change drill
// (Wisseltrainer) and a light practice log. Everything here is the member's
// own: ratings and scores go to /api/practice and nobody else sees them. The
// queue and the change ranking are pure (music/practice.ts, music/changes.ts);
// this file only fetches, draws and times.

import { $, esc, api, app, load, store, look, toast, on, mascot } from './core.ts';
import { icon } from './icons.ts';
import { dia } from '../music/diagram.ts';
import { parseSong, type Song } from '../song/parse.ts';
import { resolve, type Grip } from '../song/resolve.ts';
import { useTuning, parseTuning } from '../music/tuning.ts';
import { parseMeter, parseTempo, clampBpm, barLen } from '../music/beat.ts';
import { run, type Run } from './metronome.ts';
import { buildQueue, streak, calendar, dueLabel, gigLabel, daysBetween, dayKey, RATINGS, type PSong, type PItem, type PEntry, type PGig, type QEntry, type Queue } from '../music/practice.ts';
import { changesOf, changeId, drillTarget, suggestBpm, type Change } from '../music/changes.ts';

// ---------- clock (tests shift it with localStorage akkoord.clockShift, seconds) ----------
const now = () => Math.floor(Date.now() / 1000) + (+(localStorage.getItem('akkoord.clockShift') ?? 0) || 0);

// ---------- data ----------
interface Data { items: PItem[]; log: PEntry[]; gig: (PGig & { setlist_name: string; start?: string; place?: string }) | null }
let data: Data = { items: [], log: [], gig: null };
let songs: PSong[] = [];
const LS_PREF = 'akkoord.practice', LS_PENDING = 'akkoord.practice.pending';
const pref = { minutes: 20, newPerDay: 2, bpm: 60, seconds: 60, click: true, ...load<any>(LS_PREF, {}) };
const savePref = () => store(LS_PREF, pref);
type Pending = { path: string; body: any };
let pending: Pending[] = load(LS_PENDING, []);

async function fetchAll(): Promise<boolean> {
  if (!app.me) return false;
  const [p, s] = await Promise.all([api<Data>('GET', `/api/practice?today=${dayKey(now())}`), api<PSong[]>('GET', '/api/songs')]);
  if (p.ok) data = p.j;
  if (s.ok) songs = s.j.map(x => ({ id: x.id, title: x.title || 'Naamloos', status: x.status }));
  return p.ok;
}
/** Ratings and drills not sent yet count as done (they are in the log). */
const fullLog = (): PEntry[] => [...data.log, ...pending.map(p => ({ ...p.body, kind: p.path.endsWith('drills') ? 'drill' : 'rating' } as PEntry))];
function queue(minutes = pref.minutes): Queue {
  return buildQueue(songs, data.items, fullLog(), data.gig, { now: now(), minutes, newPerDay: pref.newPerDay });
}

/** Send (or keep for later, offline) a rating or drill. */
async function send(path: string, body: any): Promise<any | null> {
  const r = await api('POST', path, body);
  if (r.ok) return r.j;
  if (r.status === 0) { pending.push({ path, body }); store(LS_PENDING, pending); toast('Offline: bewaard op dit apparaat, wordt verstuurd zodra er verbinding is.'); return {} }
  toast('Niet bewaard: ' + (r.j?.error ?? r.status), 5000, 'shake');
  return null;
}
async function flushPending() {
  if (!pending.length || !app.me) return;
  const left: Pending[] = [];
  for (const p of pending) { const r = await api('POST', p.path, p.body, true); if (!r.ok && (r.status === 0 || r.status >= 500)) left.push(p) }
  pending = left; store(LS_PENDING, pending);
}

const songTitle = (id: number) => songs.find(s => s.id === id)?.title ?? 'Liedje';
const songHref = (id: number, section: string) => `/liedjes/${id}?oefen=${encodeURIComponent(section)}`;
function itemOf(song: number, section: string) { return data.items.find(i => i.song === song && i.section === section) }

// ---------- view ----------
type Tab = 'rij' | 'wissels' | 'log';
let tab: Tab = 'rij';
let drillSong: number | 'rij' | null = null;

export function initPractice() {
  const st = document.createElement('style');
  st.textContent = CSS;
  document.head.append(st);
  const v = $('vPrac');
  v.innerHTML = `<div class="prwrap"><div class="prhead"><h2>Oefenen</h2><div class="seg" role="tablist" aria-label="Oefenen">
    <button data-tab="rij" data-tip="Wat je vandaag oefent: wat weer aan de beurt is, liedjes voor het volgende optreden, en een paar nieuwe">Vandaag</button>
    <button data-tab="wissels" data-tip="Akkoordwissels uit een liedje, moeilijkste eerst, met je eigen grepen: oefen er een minuut lang een">Wisseltrainer</button>
    <button data-tab="log" data-tip="Wanneer je geoefend hebt">Logboek</button></div></div>
    <section id="prRij"></section><section id="prWissel" hidden></section><section id="prLog" hidden></section></div>`;
  v.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const tb = t.closest<HTMLElement>('[data-tab]')?.dataset.tab as Tab | undefined;
    if (tb) { setTab(tb); return }
    const w = t.closest<HTMLElement>('[data-wissel]')?.dataset.wissel;
    if (w) { drillSong = w === 'rij' ? 'rij' : +w; setTab('wissels'); return }
    const dr = t.closest<HTMLElement>('[data-drill]')?.dataset.drill;
    if (dr) { openDrill(dr); return }
  });
  v.addEventListener('change', e => {
    const t = e.target as HTMLSelectElement;
    if (t.id === 'prMin') { pref.minutes = +t.value; savePref(); drawRij() }
    if (t.id === 'prSong') { drillSong = t.value === 'rij' ? 'rij' : +t.value; drawWissel() }
  });
  on('me', () => { if ($('vPrac').classList.contains('active')) showPractice() });
  addEventListener('online', () => flushPending());
  addEventListener('keydown', drillKey, true);
}

function setTab(t: Tab) {
  tab = t;
  for (const b of $('vPrac').querySelectorAll<HTMLElement>('[data-tab]')) { b.classList.toggle('on', b.dataset.tab === t); b.setAttribute('aria-selected', String(b.dataset.tab === t)) }
  $('prRij').hidden = t !== 'rij'; $('prWissel').hidden = t !== 'wissels'; $('prLog').hidden = t !== 'log';
  if (t !== 'wissels') stopDrill(false);
  if (t === 'rij') drawRij();
  if (t === 'wissels') drawWissel();
  if (t === 'log') drawLog();
}

export async function showPractice() {
  document.title = 'Oefenen · Akkoord';
  const q = new URLSearchParams(location.search);
  if (q.has('wissel')) { const w = q.get('wissel')!; drillSong = w === 'rij' ? 'rij' : +w; tab = 'wissels' }
  if (!app.me) {
    $('prRij').innerHTML = `<div class="empty"><akkoord-mascot></akkoord-mascot><p>Oefenen werkt binnen een band: meld je eerst aan.</p></div>`;
    setTab('rij'); return;
  }
  await flushPending();
  await fetchAll();
  setTab(tab);
}

// ---------- Vandaag ----------
const MINUTES = [10, 20, 30, 45, 60, 0];
function gigLine(): string {
  const g = data.gig;
  if (!g) return '';
  const d = daysBetween(dayKey(now()), g.day);
  const when = new Date(g.day + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
  return `<p class="prgig">${icon('flag')} <span>Volgende optreden: <b>${esc(when)}</b>${g.place ? ' · ' + esc(g.place) : ''} · setlijst <b>${esc(g.setlist_name)}</b> <span class="small">(${gigLabel(d).replace('optreden ', '')})</span></span></p>`;
}
function entryHtml(e: QEntry, i: number): string {
  return `<li><a href="${songHref(e.song, e.section)}" class="prq-a" data-song="${e.song}" data-sec="${esc(e.section)}"><span class="n">${i + 1}</span>
    <span class="t"><b>${esc(e.title)}</b>${e.section ? ` <span class="prsec">${esc(e.section)}</span>` : ''}<span class="small">${e.reasons.map(esc).join(' · ')}</span></span>
    <span class="small prmin">${e.minutes} min</span></a>
    <button class="sm" data-wissel="${e.song}" aria-label="Wissels van ${esc(e.title)}" data-tip="Wisseltrainer: de lastigste akkoordwissels uit dit liedje">${icon('repeat')}</button></li>`;
}
function drawRij() {
  if (!app.me) return;
  const q = queue();
  const opts = MINUTES.map(m => `<option value="${m}"${m === pref.minutes ? ' selected' : ''}>${m ? m + ' minuten' : 'zoveel als nodig'}</option>`).join('');
  const s = streak(fullLog(), now());
  $('prRij').innerHTML = `${gigLine()}
    <div class="row prtime"><label for="prMin">Ik heb</label><select id="prMin">${opts}</select>
      ${q.items.length > 1 ? `<button class="sm" data-wissel="rij" data-tip="De lastigste wissels uit alle liedjes van vandaag">${icon('repeat')} Wissels van vandaag</button>` : ''}
      <span class="sp"></span>${s >= 2 ? `<span class="small">${s} dagen op rij</span>` : ''}</div>
    ${q.items.length ? `<ol class="prq" id="prQueue">${q.items.map(entryHtml).join('')}</ol>
      <p class="small">${q.minutes} minuten${q.more ? ` · nog ${q.more} ${q.more === 1 ? 'ding' : 'dingen'} als je meer tijd hebt` : ''}. Tik een liedje: het opent op de goede plek, en onderaan zeg je hoe het ging.</p>`
    : `<div class="empty"><akkoord-mascot></akkoord-mascot><p>Niets aan de beurt vandaag. Speel waar je zin in hebt!</p><p class="small">Liedjes met status <b>Oefenen</b>, liedjes voor het volgende optreden en wat je eerder oefende komen hier vanzelf terug.</p></div>`}`;
}

// ---------- Logboek ----------
function drawLog() {
  const log = fullLog(), t = now(), cal = calendar(log, t, 16), s = streak(log, t);
  const lvl = (d: { ratings: number; drills: number }) => Math.min(4, d.ratings + d.drills);
  const recent = [...log].sort((a, b) => b.at - a.at).slice(0, 30);
  const what = (e: PEntry) => e.kind === 'drill'
    ? `wissel ${esc(e.change!.replace('>', ' → '))}: <b>${e.count}</b>${e.seconds && e.seconds !== 60 ? ` in ${e.seconds} s` : ''}${e.bpm ? ` · ${e.bpm} BPM` : ''}`
    : `${RATINGS.find(r => r[0] === e.rating)?.[1] ?? ''}`;
  const days = cal.flat().filter(d => d.ratings + d.drills > 0).length;
  $('prLog').innerHTML = `<p>${days ? `Je oefende op ${days} ${days === 1 ? 'dag' : 'dagen'} in de laatste 16 weken${s >= 2 ? `, nu ${s} dagen op rij` : ''}.` : 'Nog niets geoefend. Hier zie je straks wanneer je oefende.'}</p>
    <div class="prcal" role="img" aria-label="Oefendagen, laatste 16 weken">${cal.map(w => `<div>${w.map(d => `<i class="l${lvl(d)}${d.future ? ' fut' : ''}" title="${d.day}${d.ratings + d.drills ? `: ${d.ratings} keer beoordeeld, ${d.drills} wisseloefeningen` : ''}"></i>`).join('')}</div>`).join('')}</div>
    ${recent.length ? `<h3>Laatst</h3><ul class="prlog">${recent.map(e => `<li><span class="small">${esc(new Date(e.at * 1000).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }))}</span>
      <a href="${songHref(e.song, e.section)}">${esc(songTitle(e.song))}</a>${e.section ? ` <span class="prsec">${esc(e.section)}</span>` : ''} <span>${what(e)}</span></li>`).join('')}</ul>` : ''}
    <p class="small">Alleen jij ziet je oefeningen.</p>`;
}

// ---------- Wisseltrainer ----------
interface Row { song: number; title: string; c: Change<Grip>; best: number; last: PEntry | null }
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
async function drawWissel() {
  const el = $('prWissel');
  if (!app.me) return;
  const q = queue(0).items;
  if (drillSong === null) drillSong = q[0]?.song ?? songs[0]?.id ?? null;
  const opt = (v: string, l: string) => `<option value="${v}"${String(drillSong) === v ? ' selected' : ''}>${esc(l)}</option>`;
  const head = `<div class="row"><label for="prSong">Liedje</label><select id="prSong">${q.length ? opt('rij', 'Alles van vandaag') : ''}${songs.map(s => opt(String(s.id), s.title)).join('')}</select></div>
    <div id="prDrillBox"></div>`;
  if (drillSong === null) { el.innerHTML = head + `<p class="small">Nog geen liedjes.</p>`; return }
  el.innerHTML = head + `<p class="small">Wissels zoeken…</p>`;
  const ids = drillSong === 'rij' ? [...new Set(q.map(e => e.song))] : [drillSong];
  const want = drillSong;
  const out: Row[] = [];
  const log = fullLog();
  for (const id of ids) {
    const d = await songDoc(id);
    if (!d || want !== drillSong) continue;
    useTuning(parseTuning(d.song.meta.tuning));
    for (const c of changesOf(d.song, (sym, sec) => resolve(sym, sec || null, d.sheet, d.song).grip)) {
      const mine = log.filter(e => e.kind === 'drill' && e.song === id && e.change === changeId(c));
      out.push({ song: id, title: songTitle(id), c, best: Math.max(0, ...mine.map(e => Math.round((e.count ?? 0) * 60 / (e.seconds || 60)))), last: mine[mine.length - 1] ?? null });
    }
  }
  if (want !== drillSong) return;
  rows = out.sort((a, b) => b.c.cost.score - a.c.cost.score || b.c.count - a.c.count);
  const small = (g: Grip | null, n: string) => g ? dia({ ...g, n }, { ...look(), title: false }) : `<span class="prq-unk">?</span>`;
  el.querySelector('p.small')?.remove();
  el.insertAdjacentHTML('beforeend', rows.length ? `<ol class="prch" id="prChanges">${rows.map((r, i) => `<li data-key="${esc(r.c.key)}">
      <span class="prpair"><span class="dg">${small(r.c.a, r.c.from)}</span><b>${esc(r.c.from)}</b>${icon('right')}<b>${esc(r.c.to)}</b><span class="dg">${small(r.c.b, r.c.to)}</span></span>
      <span class="t"><span><span class="lv lv-${r.c.cost.level}">${r.c.cost.level}</span> ${r.c.count}× · ${r.c.sections.map(s => esc(s || 'zonder naam')).join(', ')}${drillSong === 'rij' ? ` · ${esc(r.title)}` : ''}</span>
        <span class="small">${r.c.cost.hints.map(esc).join(' · ')}</span>
        ${r.best ? `<span class="small">beste: ${r.best} per minuut${r.last?.bpm ? ` · laatst ${r.last.count} op ${r.last.bpm} BPM` : ''}</span>` : ''}</span>
      <button class="sm pri" data-drill="${i}">${icon('play')} Oefenen</button></li>`).join('')}</ol>`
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
  const ok = await send('/api/practice/drills', body);
  if (!ok) return;
  const e: PEntry = { ...body, kind: 'drill' };
  data.log.push(e);
  const perMin = Math.round(d.count * 60 / secs), target = drillTarget(body.bpm);
  const prevBest = d.row.best;
  d.row.best = Math.max(prevBest, perMin); d.row.last = e;
  const hist = data.log.filter(x => x.kind === 'drill' && x.song === d.row.song && x.change === body.change).map(x => ({ bpm: x.bpm ?? 0, count: x.count ?? 0, seconds: x.seconds }));
  const up = suggestBpm(hist, body.bpm);
  const res = $('prRes');
  res.hidden = false;
  res.innerHTML = `<b>${d.count}</b> wissels${secs !== 60 ? ` in ${secs} s (${perMin} per minuut)` : ''}${body.bpm ? ` · doel op ${body.bpm} BPM: ${Math.round(target)}` : ''}${perMin > prevBest && prevBest ? ' · nieuw record!' : ''}.
    ${up ? ` Het gaat goed: <button class="sm" data-up="${up}">${up} BPM proberen</button>` : perMin < 0.7 * target ? ' Blijft lastig? Hij komt terug in je oefenrij.' : ''}`;
  mascot(perMin >= target ? 'sing' : 'nod');
}

// ---------- rating bar in the song view ----------
let barSong: number | null = null, sectionsOf: () => string[] = () => [], started = 0, lastRated: number | null = null;

/**
 * Called by the song view whenever a song is shown (songs.ts). With
 * ?oefen=<section> in the URL (from the queue) the rating bar opens and the
 * sheet scrolls to the section; a small button in the song bar opens it too.
 */
export function practiceSong(id: number | null, sections: () => string[]) {
  sectionsOf = sections;
  let btn = document.getElementById('sPractice');
  const bar = $('vSongs').querySelector('.sbar');
  if (!btn && bar) {
    btn = document.createElement('button');
    btn.id = 'sPractice'; btn.className = 'sm'; btn.innerHTML = icon('check'); btn.setAttribute('aria-label', 'Geoefend');
    btn.dataset.tip = 'Geoefend? Zeg hoe het ging: dan weet je oefenrij wanneer dit (of een sectie) terugkomt';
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
function scrollTo(sec: string, tries = 12) {
  const el = [...document.querySelectorAll<HTMLElement>('#pages [data-sec]')].find(x => x.dataset.sec === sec);
  if (!el) { if (tries) setTimeout(() => scrollTo(sec, tries - 1), 150); return }
  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'center' });
  el.animate([{ background: 'rgba(230,80,40,.18)' }, { background: 'transparent' }], { duration: 1600 });
}

function openBar(section: string) {
  let bar = document.getElementById('prBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'prBar'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Hoe ging het?');
    $('vSongs').querySelector('.song')!.append(bar);
    bar.addEventListener('click', e => {
      const t = e.target as HTMLElement;
      const r = t.closest<HTMLElement>('[data-rate]')?.dataset.rate;
      if (r) rate(+r);
      if (t.closest('[data-undo]')) undo();
      if (t.closest('[data-x]')) bar!.hidden = true;
    });
  }
  started = now();
  const secs = [...new Set(sectionsOf().filter(Boolean))];
  if (section && !secs.includes(section)) secs.push(section);
  const it = barSong ? itemOf(barSong, section) : undefined;
  bar.innerHTML = `<span class="lbl">Hoe ging</span><select id="prBarSec" aria-label="Wat je oefende"><option value="">het hele liedje</option>${secs.map(s => `<option${s === section ? ' selected' : ''}>${esc(s)}</option>`).join('')}</select>
    <span class="rb">${RATINGS.map(([v, l]) => `<button data-rate="${v}" class="r${v}">${l}</button>`).join('')}</span>
    <span class="small" id="prBarMsg">${it ? `vorige keer ${esc(RATINGS.find(r => r[0] === it.last_rating)?.[1].toLowerCase() ?? '')}` : ''}</span>
    <button class="sm" data-x aria-label="Sluiten">${icon('x')}</button>`;
  bar.hidden = false;
}

async function rate(r: number) {
  if (!barSong) return;
  const section = $<HTMLSelectElement>('prBarSec').value, song = barSong;
  const at = now();
  const res = await send('/api/practice/ratings', { song, section, rating: r, seconds: Math.max(0, Math.min(3600, at - started)), at });
  if (!res) return;
  lastRated = res.id ?? null;
  if (res.item) {
    data.items = [...data.items.filter(i => !(i.song === song && i.section === section)), res.item];
    data.log.push({ id: res.id, song, section, kind: 'rating', rating: r, at });
  } else await fetchAll();
  if (r >= 3) mascot('nod');
  const next = queue().items.find(e => !(e.song === song && e.section === section));
  const when = res.item ? `weer aan de beurt ${dueLabel(res.item.due, now())}` : 'bewaard';
  $('prBarMsg').innerHTML = `<b>Bewaard</b>: ${when}. ${lastRated ? `<button class="sm" data-undo>Ongedaan maken</button>` : ''}
    ${next ? `<a href="${songHref(next.song, next.section)}" class="prnext">Volgende: ${esc(next.title)}${next.section ? ' · ' + esc(next.section) : ''} ${icon('right')}</a>` : `<a href="/oefenen" class="prnext">Klaar voor vandaag ${icon('right')}</a>`}`;
  started = now();
}
async function undo() {
  if (!lastRated) return;
  const r = await api('DELETE', `/api/practice/log/${lastRated}`);
  lastRated = null;
  if (r.ok) { await fetchAll(); $('prBarMsg').textContent = 'Ongedaan gemaakt.' }
}

// Keep the session lazy: data for the bar's "next" link loads on first use.
on('me', () => { if (app.me && !songs.length) fetchAll() });

const CSS = `
#vPrac{overflow:auto;width:100%}
.prwrap{padding:14px 18px 40px;max-width:980px;width:100%;display:grid;gap:12px;align-content:start}
.prhead{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between}
.prgig{display:flex;gap:8px;align-items:center;margin:0;background:color-mix(in srgb,var(--acc) 10%,var(--card));border-radius:10px;padding:8px 10px}
.prgig .ic{color:var(--acc);flex:none}
.prtime label{font-weight:600}
.prq{list-style:none;margin:0;padding:0;display:grid;gap:5px}
.prq li{display:flex;gap:6px;align-items:center}
.prq-a{flex:1;display:flex;gap:10px;align-items:center;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px;color:inherit;text-decoration:none}
.prq-a:hover{border-color:var(--mut)}
.prq-a .n{width:1.4em;text-align:right;color:var(--mut);font-variant-numeric:tabular-nums}
.prq-a .t{flex:1;display:flex;flex-wrap:wrap;gap:2px 8px;align-items:baseline}.prq-a .t .small{flex-basis:100%}
.prsec{font-size:12px;font-weight:700;background:var(--ink);color:var(--bg);border-radius:6px;padding:1px 6px}
.prmin{white-space:nowrap}
.prcal{display:flex;gap:3px;overflow-x:auto;padding:4px 0}.prcal>div{display:grid;gap:3px}
.prcal i{width:14px;height:14px;border-radius:3px;background:var(--card);border:1px solid var(--line)}
.prcal i.l1{background:color-mix(in srgb,#2f9e44 35%,var(--bg))}.prcal i.l2{background:color-mix(in srgb,#2f9e44 55%,var(--bg))}
.prcal i.l3{background:color-mix(in srgb,#2f9e44 75%,var(--bg))}.prcal i.l4{background:#2f9e44}.prcal i.fut{opacity:.3}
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
#prBar .lbl{font-weight:600}#prBar select{min-height:34px}
#prBar .rb{display:inline-flex;gap:4px}#prBar .rb button{min-height:36px}
#prBar .r1{border-color:var(--acc);color:var(--acc)}#prBar .r4{border-color:#2f9e44;color:#2f9e44}
#prBar .prnext{color:var(--sup);font-weight:600;display:inline-flex;align-items:center;gap:2px;text-decoration:none}
.song{position:relative}
@media (max-width:700px){.prwrap{padding:10px 8px 30px}.prpair .dg{width:44px}#prBar{bottom:6px}}
`;
